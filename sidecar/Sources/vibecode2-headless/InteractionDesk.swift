import AgentCore
import Foundation

/// Suspends the reviewer callbacks until the host sends the matching decision/answer
/// line. One desk per sidecar process; only one turn runs at a time.
actor InteractionDesk {
    private var approvals: [UUID: CheckedContinuation<ShellApprovalDecision, Never>] = [:]
    private var questions: [UUID: CheckedContinuation<String, Never>] = [:]
    private var patches: [UUID: CheckedContinuation<PatchDecision, Never>] = [:]
    /// Rows announced but not yet waited on, and the answers that arrived in that gap. The
    /// browser gate announces its row on the main actor and only then awaits the desk here, so a
    /// user (or a smoke) answering the instant the row appears can beat the waiter.
    private var expectedApprovals: Set<UUID> = []
    private var earlyDecisions: [UUID: ShellApprovalDecision] = [:]

    /// Announce an approval row before `waitForApproval`, so a decision that arrives immediately
    /// is stored for the waiter instead of being refused as unknown.
    func expectApproval(_ id: UUID) {
        expectedApprovals.insert(id)
    }

    func waitForApproval(_ id: UUID) async -> ShellApprovalDecision {
        expectedApprovals.remove(id)
        if let early = earlyDecisions.removeValue(forKey: id) {
            return early
        }
        guard !Task.isCancelled else { return .deny }
        return await withCheckedContinuation { (continuation: CheckedContinuation<ShellApprovalDecision, Never>) in
            approvals[id] = continuation
        }
    }

    /// Returns false when no approval with that id is pending or expected.
    func decide(_ id: UUID, _ decision: ShellApprovalDecision) -> Bool {
        if let continuation = approvals.removeValue(forKey: id) {
            continuation.resume(returning: decision)
            return true
        }
        guard expectedApprovals.remove(id) != nil else { return false }
        earlyDecisions[id] = decision
        return true
    }

    func waitForAnswer(_ id: UUID, announce: @Sendable () -> Void) async -> String {
        guard !Task.isCancelled else { return "" }
        return await withCheckedContinuation { (continuation: CheckedContinuation<String, Never>) in
            questions[id] = continuation
            announce()
        }
    }

    /// Returns false when no question with that id is pending.
    func answer(_ id: UUID, _ answer: String) -> Bool {
        guard let continuation = questions.removeValue(forKey: id) else { return false }
        continuation.resume(returning: answer)
        return true
    }

    func waitForPatch(_ id: UUID, announce: @Sendable () -> Void) async -> PatchDecision {
        guard !Task.isCancelled else { return .rejectAll }
        return await withCheckedContinuation { (continuation: CheckedContinuation<PatchDecision, Never>) in
            patches[id] = continuation
            announce()
        }
    }

    /// Returns false when no patch request with that id is pending.
    func decidePatch(_ id: UUID, _ decision: PatchDecision) -> Bool {
        guard let continuation = patches.removeValue(forKey: id) else { return false }
        continuation.resume(returning: decision)
        return true
    }

    /// Unblocks every waiter on cancel: approvals deny, patches reject, questions come
    /// back empty (AskUserTool turns that into "dismissed"). The loop then observes
    /// Task.isCancelled.
    func cancelAll() {
        for (_, continuation) in approvals {
            continuation.resume(returning: .deny)
        }
        approvals.removeAll()
        // A row announced but not yet waited on denies as well, so its waiter never hangs.
        for id in expectedApprovals {
            earlyDecisions[id] = .deny
        }
        expectedApprovals.removeAll()
        for (_, continuation) in questions {
            continuation.resume(returning: "")
        }
        questions.removeAll()
        for (_, continuation) in patches {
            continuation.resume(returning: .rejectAll)
        }
        patches.removeAll()
    }

    var pendingCount: Int { approvals.count + questions.count + patches.count }
}
