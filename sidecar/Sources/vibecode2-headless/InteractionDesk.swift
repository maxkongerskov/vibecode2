import AgentCore
import Foundation

/// Suspends the reviewer callbacks until the host sends the matching decision/answer
/// line. One desk per sidecar process; only one turn runs at a time.
actor InteractionDesk {
    private var approvals: [UUID: CheckedContinuation<ShellApprovalDecision, Never>] = [:]
    private var questions: [UUID: CheckedContinuation<String, Never>] = [:]
    private var patches: [UUID: CheckedContinuation<PatchDecision, Never>] = [:]

    func waitForApproval(_ id: UUID) async -> ShellApprovalDecision {
        await withCheckedContinuation { (continuation: CheckedContinuation<ShellApprovalDecision, Never>) in
            approvals[id] = continuation
        }
    }

    /// Returns false when no approval with that id is pending.
    func decide(_ id: UUID, _ decision: ShellApprovalDecision) -> Bool {
        guard let continuation = approvals.removeValue(forKey: id) else { return false }
        continuation.resume(returning: decision)
        return true
    }

    func waitForAnswer(_ id: UUID) async -> String {
        await withCheckedContinuation { (continuation: CheckedContinuation<String, Never>) in
            questions[id] = continuation
        }
    }

    /// Returns false when no question with that id is pending.
    func answer(_ id: UUID, _ answer: String) -> Bool {
        guard let continuation = questions.removeValue(forKey: id) else { return false }
        continuation.resume(returning: answer)
        return true
    }

    func waitForPatch(_ id: UUID) async -> PatchDecision {
        await withCheckedContinuation { (continuation: CheckedContinuation<PatchDecision, Never>) in
            patches[id] = continuation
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
