import Foundation

/// Costs are estimated tokens. Each group is indivisible (an assistant call
/// and all its tool replies, or a single standalone history message).
struct ContextPlanner: Sendable {
    let window: Int
    let output: Int
    let trigger: Int
    let toolBytes: Int
    let maxSteps: Int
    let maxCalls: Int
    let keepHead: Bool

    init(window advertised: Int?, compact: Bool, threshold: Int? = nil) {
        window = min(16_777_216, max(1, advertised ?? (compact ? 32_768 : 128_000)))
        output = min(compact ? 2048 : 8192, max(1, window / 8))
        trigger = min(max(1, threshold ?? window), max(1, window * (compact ? 70 : 80) / 100))
        toolBytes = min(compact ? 8192 : 32768, window / 2)
        maxSteps = compact ? 16 : 30
        maxCalls = compact ? 24 : 64
        keepHead = !compact
    }

    func retain(costs: [Int], system: Int, schemas: Int, required: Set<Int>) -> [Int]? {
        let fixed = system + schemas
        let hard = window - output - fixed
        let total = costs.reduce(0, +)
        if total <= hard && total + fixed < trigger { return Array(costs.indices) }
        var kept = required
        let pinned = required.reduce(0) { $0 + costs[$1] }
        guard pinned <= hard else { return nil }
        var remaining = min(hard, trigger - 1 - fixed) - pinned
        if keepHead, let head = costs.first, !kept.contains(0), head <= remaining / 4 {
            kept.insert(0)
            remaining -= head
        }
        for i in costs.indices.reversed() where !kept.contains(i) {
            guard costs[i] <= remaining else { break }
            kept.insert(i)
            remaining -= costs[i]
        }
        return kept.sorted()
    }

    func schemaBudget(system: Int, pinned: Int) -> Int {
        max(0, min(window - output - system - pinned, trigger - system - window / 10))
    }
}
