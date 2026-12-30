import AgentCore
import Foundation
import VibeCode2Protocol

/// Resolves OpenAI-compatible wire quirks from provider kind, model metadata and optional
/// per-model overrides (the OpenCode compatibility model). Defaults preserve AgentCore's
/// existing behavior for local/custom servers.
enum ProviderCompatibility {
    static func resolve(
        backend: ProtocolV0.BackendConfig,
        model: ProtocolV0.ModelSpec,
        capabilities: ModelCapabilityProfile
    ) -> OpenAICompatibility {
        var compat = OpenAICompatibility()
        let kind = backend.kind
        let id = model.id.lowercased()
        let metaFamily = (model.family ?? "").lowercased()
        let combined = "\(metaFamily) \(id)"
        let isCloud: Bool = {
            switch kind {
            case .openrouter, .openai, .anthropic, .groq, .deepseek, .xai, .mistral, .together, .fireworks, .google:
                return true
            default:
                return false
            }
        }()

        if isCloud {
            compat.requireFinishReason = true
            switch kind {
            case .openai, .groq, .fireworks, .google, .openrouter, .xai:
                compat.maxTokensField = "max_completion_tokens"
            default:
                compat.maxTokensField = "max_tokens"
            }
        }

        // DeepSeek / Kimi (Moonshot): max_tokens field, replay reasoning_content on prior
        // assistant rows, and send it even when a row has no reasoning.
        if combined.contains("deepseek") || combined.contains("kimi") || combined.contains("moonshot")
            || capabilities.family == .deepseek || capabilities.family == .kimi {
            compat.maxTokensField = "max_tokens"
            compat.reasoningField = "reasoning_content"
            compat.requireReasoning = true
        }

        // Mistral-family endpoints reject a user message directly after a tool result.
        if capabilities.family == .mistral || kind == .mistral
            || combined.contains("mistral") || combined.contains("mixtral")
            || combined.contains("magistral") || combined.contains("devstral") {
            compat.requireAssistantAfterTool = true
        }

        if let overrides = model.compatibility {
            if let field = overrides.maxTokensField,
               let normalized = OpenAICompatibility.normalizedMaxTokensField(field) {
                compat.maxTokensField = normalized
            }
            if let streamUsage = overrides.streamUsage { compat.streamUsage = streamUsage }
            if let field = overrides.reasoningField {
                compat.reasoningField = OpenAICompatibility.normalizedReasoningField(field)
                if overrides.requireReasoning == nil {
                    compat.requireReasoning = compat.reasoningField != nil
                }
            }
            if let requireReasoning = overrides.requireReasoning { compat.requireReasoning = requireReasoning }
            if let afterTool = overrides.requireAssistantAfterTool { compat.requireAssistantAfterTool = afterTool }
            if let finish = overrides.requireFinishReason { compat.requireFinishReason = finish }
            if let cacheKey = overrides.supportsPromptCacheKey { compat.supportsPromptCacheKey = cacheKey }
            if let cacheFormat = overrides.cacheFormat {
                compat.cacheFormat = OpenAICompatibility.normalizedCacheFormat(cacheFormat)
            }
            if let signature = overrides.requireSignature { compat.requireSignature = signature }
            if let effort = overrides.supportsEffortUpdates { compat.supportsEffortUpdates = effort }
            if let system = overrides.supportsSystemUpdates { compat.supportsSystemUpdates = system }
            if let media = overrides.mediaInput {
                compat.mediaInput = OpenAICompatibility.normalizedMediaInput(media)
            }
        }
        return compat
    }
}
