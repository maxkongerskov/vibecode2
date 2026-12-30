import AgentCore
import Foundation

/// Apply the final wire budget after AgentCore has assembled tools, memory,
/// reminders and structural compaction. The persisted transcript stays intact.
struct PlannedBackend: InferenceBackend {
    let base: any InferenceBackend
    let plan: ContextPlanner
    /// False when the model explicitly reports no tool calling; no tool schemas are sent.
    var allowTools = true
    /// True for compact/tiny-window profiles: only core coding schemas (+ MCP namespaced tools).
    var coreToolsOnly = false

    static let coreToolNames: Set<String> = [
        "tool_search", "read_file", "read_file_range", "write_file", "edit_file", "apply_patch",
        "run_shell", "grep_code", "glob_files", "list_directory", "delete_file", "move_file",
        "create_directory", "project_diagnostics", "execute_code", "ask_user", "load_skill",
        "create_plan", "update_todo", "revise_plan"
    ]
    var identifier: BackendIdentifier { base.identifier }
    func listModels() async throws -> [ModelDescriptor] { try await base.listModels() }
    func warmUp(model: ModelDescriptor) async throws { try await base.warmUp(model: model) }
    func unload(model: ModelDescriptor) async throws { try await base.unload(model: model) }
    func cancel(streamID: UUID) async { await base.cancel(streamID: streamID) }

    func stream(request: ChatRequest) -> AsyncThrowingStream<ChatChunk, Error> {
        var groups = [[ChatMessage]]()
        var reminders = Set<String>()
        var calls = Set<String>()
        var required = Set<Int>()
        var lastUser: Int?
        var system = 0
        for var message in request.messages {
            if message.isWireOnlySystemReminder && !reminders.insert(message.content).inserted { continue }
            if message.role == .tool {
                guard let id = message.toolCallID, calls.remove(id) != nil else { continue }
                message.content = OutputBudget.trim(message.content, maxBytes: plan.toolBytes)
                groups[groups.count - 1].append(message)
                continue
            }
            calls = Set(message.toolCalls.map(\.id))
            if message.role == .system {
                system += ChatLoop.estimateMessageTokens(message)
                required.insert(groups.count)
            } else if message.role == .user && !message.isWireOnlySystemReminder { lastUser = groups.count }
            groups.append([message])
        }
        if let lastUser { required.insert(lastUser) }
        if let last = groups.indices.last { required.insert(last) }
        let costs = groups.map { group in
            group[0].role == .system ? 0 : ChatLoop.estimateTotalTokens(systemPromptTokens: 0, messages: group)
        }
        let budget = plan.schemaBudget(system: system, pinned: required.reduce(0) { $0 + costs[$1] })
        let encoder = JSONEncoder()
        let priority = ["tool_search", "read_file", "grep_code", "edit_file", "write_file", "run_shell"]
        let candidates = allowTools
            ? request.tools.indices.filter { index in
                !coreToolsOnly
                    || Self.coreToolNames.contains(request.tools[index].name)
                    || request.tools[index].name.contains("__")
            }
            : []
        let ranked = candidates.sorted {
            (priority.firstIndex(of: request.tools[$0].name) ?? priority.count) <
                (priority.firstIndex(of: request.tools[$1].name) ?? priority.count)
        }
        var schemas = 0
        var included = Set<Int>()
        for i in ranked {
            guard let bytes = try? encoder.encode(request.tools[i]).count else { continue }
            let cost = (bytes + 3) / 4 + 10
            if schemas + cost <= budget { included.insert(i); schemas += cost }
        }
        let tools: [ToolSchema]
        let selected: [Int]
        var impossibleBudget = false
        if let fitted = plan.retain(costs: costs, system: system, schemas: schemas, required: required) {
            tools = included.sorted().map { request.tools[$0] }
            selected = fitted
        } else {
            // Fixed host prompt and mandatory recent messages can exceed a very small
            // advertised window. Keep the turn alive with mandatory context only and no
            // tool schemas; the backend can still answer or report its own context error.
            impossibleBudget = true
            tools = []
            selected = Array(required).sorted()
        }
        ContextAudit.record(
            model: request.model.id,
            window: plan.window,
            outputReserve: plan.output,
            systemTokens: system,
            schemaTokens: schemas,
            historyTokens: selected.reduce(0) { $0 + costs[$1] },
            toolCount: tools.count,
            messageCount: selected.reduce(0) { $0 + groups[$1].count },
            impossibleBudget: impossibleBudget)
        var sampling = request.sampling
        sampling.maxTokens = min(sampling.maxTokens ?? plan.output, plan.output)
        return base.stream(request: ChatRequest(model: request.model, messages: selected.flatMap { groups[$0] },
            tools: tools, sampling: sampling, streamID: request.streamID, thinking: request.thinking,
            promptCacheKey: request.promptCacheKey))
    }
}

actor TurnCallBudget {
    private var remaining: Int
    private let limit: Int
    private var stopped = false

    init(_ limit: Int) { self.limit = limit; remaining = limit }

    func accept(_ event: LoopEvent) -> LoopEvent {
        // AgentLoop awaits assistantMessage before dispatch, then pairs each
        // cancelled invocation with a synthetic result. Reject a batch atomically.
        if case .toolResult = event, !stopped { remaining -= 1 }
        if case .assistantMessage(let message) = event, message.toolCalls.count > remaining { stopped = true }
        if !stopped && remaining == 0 { stopped = true }
        if stopped && !Task.isCancelled {
            withUnsafeCurrentTask { $0?.cancel() }
        }
        if case .finished = event, stopped { return .finished(reason: "tool call limit (\(limit))") }
        return event
    }
}
