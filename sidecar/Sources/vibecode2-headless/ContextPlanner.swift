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
        self.init(
            window: advertised,
            fallbackWindow: compact ? 32_768 : 128_000,
            output: compact ? 2048 : 8192,
            triggerPercent: compact ? 70 : 80,
            toolBytes: compact ? 8192 : 32768,
            maxSteps: compact ? 16 : 30,
            maxCalls: compact ? 24 : 64,
            keepHead: !compact,
            threshold: threshold)
    }

    init(
        window advertised: Int?,
        fallbackWindow: Int = 32_768,
        output outputReserve: Int,
        triggerPercent: Int,
        toolBytes toolBytesLimit: Int,
        maxSteps steps: Int,
        maxCalls calls: Int,
        keepHead keep: Bool,
        threshold: Int? = nil
    ) {
        window = min(16_777_216, max(1, advertised ?? fallbackWindow))
        output = min(max(1, outputReserve), max(1, window / 8))
        trigger = min(max(1, threshold ?? window), max(1, window * triggerPercent / 100))
        toolBytes = min(max(0, toolBytesLimit), window / 2)
        maxSteps = max(1, steps)
        maxCalls = max(1, calls)
        keepHead = keep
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
