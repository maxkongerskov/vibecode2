import AgentCore
import Foundation

/// Budgets for background compaction, derived from the model capability profile.
/// Recent conversation is retained verbatim up to ~15k tokens (capped to one third of
/// smaller windows); summaries start at 60% of the compaction trigger and are reused at
/// the trigger when the summarized prefix is intact and growth stayed within budget.
enum CompactionPolicy {
    static let maxRetentionTokens = 15_000

    static func retentionTokens(for capabilities: ModelCapabilityProfile) -> Int {
        max(512, min(maxRetentionTokens, capabilities.contextWindow / 3))
    }

    static func triggerTokens(for capabilities: ModelCapabilityProfile) -> Int {
        max(1, capabilities.contextWindow * capabilities.compactionTriggerPercent / 100)
    }

    static func prepareTokens(for capabilities: ModelCapabilityProfile) -> Int {
        max(1, triggerTokens(for: capabilities) * 60 / 100)
    }

    static func maxGrowthTokens(for capabilities: ModelCapabilityProfile) -> Int {
        max(1, triggerTokens(for: capabilities) * 45 / 100)
    }

    static func estimateTokens(_ messages: [ChatMessage]) -> Int {
        ChatLoop.estimateTotalTokens(systemPromptTokens: 0, messages: messages)
    }
}

/// A summary generated ahead of time in the background, held until compaction is due.
struct HeldCompactionSummary: Sendable {
    let sessionId: String
    let activeStartID: UUID?
    let prefixCount: Int
    let prefixLastID: UUID
    let summary: String
    let droppedCount: Int
    let generatedAt: Date
}

/// LLM-backed summarizer for `FullReplaceCompactor`. Uses the session's own backend/model
/// with no tools and fails open to the extractive summarizer inside FullReplaceCompactor
/// when the request errors or returns empty text.
struct LLMHistorySummarizer: HistorySummarizing {
    let backend: any InferenceBackend
    let model: ModelDescriptor
    var promptCacheKey: String? = nil
    /// Opt-in OpenAI Responses native compaction; attempted first, with the local LLM
    /// summary below as the fail-open fallback.
    var nativeResponsesBackend: OpenAIResponsesBackend? = nil

    static let marker = "[vibecode2-compaction-summary]"

    func summarize(messages: [ChatMessage], systemHint: String) async throws -> String {
        let context = model.contextLength ?? 32_768
        let maxChars = max(4_000, min(60_000, context * 2))
        let transcript = Self.renderTranscript(messages: messages, maxChars: maxChars)
        let system = """
        # VibeCode2 compaction summary
        \(Self.marker)
        You are summarizing an earlier coding-agent conversation so work can continue after context compaction.
        Respond with plain text only. Do not call tools. Preserve the user's objective, requirements, decisions, files and paths, commands, verification results, errors, blockers, pending tasks and next step. Never invent anything not present.
        \(systemHint)
        """
        let user = "Summarize the following earlier conversation:\n\n\(transcript)"
        let maxTokens = max(512, min(2048, context / 8))
        if let native = nativeResponsesBackend {
            let nativeRequest = ChatRequest(
                model: model,
                messages: messages,
                tools: [],
                sampling: SamplingParams(temperature: 0.2, topP: 0.9, maxTokens: maxTokens),
                promptCacheKey: promptCacheKey)
            if let nativeSummary = try? await native.compact(request: nativeRequest) {
                let formatted = FullReplaceCompactor.formatCompactSummary(nativeSummary)
                if !formatted.isEmpty { return formatted }
            }
        }
        let request = ChatRequest(
            model: model,
            messages: [
                ChatMessage(role: .system, content: system),
                ChatMessage(role: .user, content: user)
            ],
            tools: [],
            sampling: SamplingParams(temperature: 0.2, topP: 0.9, maxTokens: maxTokens),
            streamID: UUID(),
            promptCacheKey: promptCacheKey)
        let streamID = request.streamID
        return try await withTaskCancellationHandler {
            var out = ""
            let stream = backend.stream(request: request)
            for try await chunk in stream {
                if Task.isCancelled { throw BackendError.cancelled }
                if case .contentDelta(let text) = chunk { out += text }
            }
            let formatted = FullReplaceCompactor.formatCompactSummary(out)
            guard !formatted.isEmpty else {
                throw BackendError.decoding("empty compaction summary")
            }
            return formatted
        } onCancel: {
            Task { await backend.cancel(streamID: streamID) }
        }
    }

    /// Bound the summary input for small context windows while keeping the start and the
    /// most recent part of the older conversation.
    static func renderTranscript(messages: [ChatMessage], maxChars: Int) -> String {
        var lines: [String] = []
        for message in messages {
            if message.isWireOnlySystemReminder { continue }
            let role = message.role.rawValue.uppercased()
            if message.role == .assistant, !message.toolCalls.isEmpty {
                let calls = message.toolCalls.map { call in
                    "\(call.name)(\(String(call.arguments.prefix(400))))"
                }.joined(separator: ", ")
                lines.append("[\(role) tool calls] \(calls)")
            }
            let content = message.content.trimmingCharacters(in: .whitespacesAndNewlines)
            if !content.isEmpty {
                lines.append("[\(role)] \(String(content.prefix(1600)))")
            }
        }
        let joined = lines.joined(separator: "\n")
        guard joined.count > maxChars else { return joined }
        let half = max(1, maxChars / 2)
        return String(joined.prefix(half)) + "\n…[middle omitted for size]…\n" + String(joined.suffix(half))
    }
}
