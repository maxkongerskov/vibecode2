import AgentCore
import Foundation
import VibeCode2Protocol

/// LoopEvent / approval AgentEvent → protocol/v0 event lines.
///
/// Mirrors the intent of VibeCoder's internal `AgentEvent.from(_:)` (which is not public)
/// with two deliberate differences:
///   - `iterationStarted` still opens both a protocol `iteration.started` and `step.started`;
///   - `finished` maps to `turn.finished` only (no synthetic `step.finished(iteration: 0)`).
/// `pendingQuestion` is not mapped: question.asked comes from the reviewer wrapper so the
/// id the host answers is the id the tool waits on.
struct EventEmitter: Sendable {
    let turnId: String
    let outbox: Outbox
    private let finish = FinishRecorder()
    private let display = DisplayOverride()

    init(
        turnId: String,
        outbox: Outbox,
        displayText: String? = nil,
        attachments: [ProtocolV0.UserAttachment]? = nil
    ) {
        self.turnId = turnId
        self.outbox = outbox
        display.set(displayText, attachments: attachments)
    }

    /// The loop's terminal reason, if it reached `.finished`. The line itself is written by
    /// the sidecar after it has cleared its active-turn state — see Sidecar.runTurn.
    var finishedReason: String? { finish.reason }

    func emit<T: Encodable>(_ message: T) {
        outbox.send(message)
    }

    func emit(loopEvent event: LoopEvent) {
        switch event {
        case .iterationStarted(let iteration):
            emit(ProtocolV0.IterationStartedEvent(iteration: iteration))
            emit(ProtocolV0.StepStartedEvent(iteration: iteration))

        case .stepStarted(let iteration):
            emit(ProtocolV0.StepStartedEvent(iteration: iteration))

        case .stepFinished(let iteration, let summary):
            emit(ProtocolV0.StepFinishedEvent(iteration: iteration, summary: summary))

        case .userMessage(let message):
            let override = display.consume()
            emit(ProtocolV0.MessageUserEvent(
                id: message.id.uuidString,
                content: override.text ?? message.content,
                timestamp: Self.iso8601(message.timestamp),
                attachments: override.attachments))

        case .contentDelta(let text):
            guard !text.isEmpty else { return }
            emit(ProtocolV0.TextDeltaEvent(text: text))

        case .reasoningDelta(let text):
            guard !text.isEmpty else { return }
            emit(ProtocolV0.ThinkingDeltaEvent(text: text))

        case .assistantMessage(let message):
            emit(ProtocolV0.MessageAssistantEvent(
                id: message.id.uuidString,
                content: message.content,
                reasoningContent: message.reasoningContent,
                toolCalls: message.toolCalls.map(Self.toolCall),
                timestamp: Self.iso8601(message.timestamp),
                workDurationSeconds: message.workDurationSeconds,
                thinkingDurationSeconds: message.thinkingDurationSeconds))

        case .toolStarted(let id, let name, let label):
            emit(ProtocolV0.ToolStartedEvent(id: id, name: name, label: label))

        case .toolCompleted(let id, let name, let label, let isError):
            emit(ProtocolV0.ToolFinishedEvent(id: id, name: name, label: label, isError: isError))

        case .toolResult(let invocation, let result):
            emit(ProtocolV0.ToolResultEvent(
                invocation: Self.toolCall(invocation),
                result: ProtocolV0.ToolResult(
                    content: result.content,
                    isError: result.isError,
                    mutatedPaths: result.mutatedPaths,
                    shellExitCode: DeskShell.exitCode(for: invocation, result: result))))

        case .buildPassed:
            emit(ProtocolV0.BuildPassedEvent())

        case .buildFailed(let log):
            emit(ProtocolV0.BuildFailedEvent(log: log))

        case .buildSkipped(let reason):
            emit(ProtocolV0.BuildSkippedEvent(reason: reason))

        case .stalled(let repeatedSignature):
            emit(ProtocolV0.StalledEvent(repeatedSignature: repeatedSignature))

        case .iterationCapHit(let cap):
            emit(ProtocolV0.IterationCapHitEvent(cap: cap))

        case .finished(let reason):
            // Recorded, not emitted yet: turn.finished must not reach the client before
            // the sidecar is ready to accept the next user.message.
            finish.record(reason)

        case .error(let description):
            emit(ProtocolV0.TurnErrorEvent(description: description))

        case .pendingQuestion:
            break

        case .info(let message):
            emit(ProtocolV0.InfoEvent(message: message))

        case .contextCompacted(let summaryPreview, let droppedMessages):
            emit(ProtocolV0.ContextCompactedEvent(
                summaryPreview: summaryPreview,
                droppedMessages: droppedMessages))

        case .usage(let promptTokens, let completionTokens):
            emit(ProtocolV0.UsageEvent(promptTokens: promptTokens, completionTokens: completionTokens))
        }
    }

    /// Sink for `ShellApprovalReviewer.onEvent`: approval.requested / approval.settled.
    func emit(approvalEvent event: AgentEvent) {
        switch event {
        case .approvalRequested(let request):
            emit(ProtocolV0.ApprovalRequestedEvent(
                id: request.id.uuidString,
                toolName: request.toolName,
                reason: request.reason,
                command: request.command,
                detail: request.detail,
                projectRoot: request.projectRoot?.path,
                worktreeRoot: request.worktreeRoot?.path,
                permissionRequestAlreadyEvaluated: request.permissionRequestAlreadyEvaluated))

        case .approvalSettled(let id, let decision):
            emit(ProtocolV0.ApprovalSettledEvent(
                id: id.uuidString,
                decision: Self.approvalDecision(decision)))

        default:
            Outbox.log("ignoring non-approval AgentEvent on the approval sink")
        }
    }

    static func toolCall(_ invocation: ToolCallInvocation) -> ProtocolV0.ToolCall {
        ProtocolV0.ToolCall(id: invocation.id, name: invocation.name, arguments: invocation.arguments)
    }

    static func approvalDecision(_ decision: ShellApprovalDecision) -> ProtocolV0.ApprovalDecision {
        switch decision {
        case .once: return .once
        case .always: return .always
        case .never: return .never
        case .deny: return .deny
        }
    }

    static func iso8601(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}


/// Lock-protected one-shot slot for the loop's terminal reason.
final class FinishRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: String?

    func record(_ reason: String) {
        lock.lock()
        if stored == nil { stored = reason }
        lock.unlock()
    }

    var reason: String? {
        lock.lock()
        defer { lock.unlock() }
        return stored
    }
}

/// One-shot transcript display override: the first `message.user` event shows the
/// user's draft and attachment cards while the model receives the expanded context text.
final class DisplayOverride: @unchecked Sendable {
    struct Override {
        let text: String?
        let attachments: [ProtocolV0.UserAttachment]?
    }

    private let lock = NSLock()
    private var storedText: String?
    private var storedAttachments: [ProtocolV0.UserAttachment]?

    func set(_ text: String?, attachments: [ProtocolV0.UserAttachment]? = nil) {
        lock.lock()
        storedText = text
        storedAttachments = attachments
        lock.unlock()
    }

    func consume() -> Override {
        lock.lock()
        defer { lock.unlock() }
        let value = Override(text: storedText, attachments: storedAttachments)
        storedText = nil
        storedAttachments = nil
        return value
    }
}
