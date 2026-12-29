import Foundation

/// Deterministic, UTF-8-safe head+tail truncation for tool output. Keeping both ends matters
/// for command output: builds and test runs put the useful failure near the end while their
/// headers live at the top. The marker states exactly how many bytes were omitted.
enum OutputBudget {
    static func trim(_ text: String, maxBytes: Int) -> String {
        let limit = max(0, maxBytes)
        let data = Data(text.utf8)
        guard data.count > limit else { return text }

        // Reserve enough room for an informative marker; for tiny limits fall back to a short
        // head with the simple marker so the bound is still honoured.
        let minimumMarker = "\n… [truncated]"
        guard limit >= minimumMarker.utf8.count else { return safePrefix(data, bytes: limit) }
        let markerBudgetProbe = "\n… [output truncated: \(data.count) bytes omitted; showing head + tail] …\n"
        if limit < minimumMarker.utf8.count + 32 || markerBudgetProbe.utf8.count + 32 >= limit {
            // Compact marker that still states the omitted byte count, bounded for tiny limits.
            var reserve = 24
            while reserve < limit {
                let head = safePrefix(data, bytes: limit - reserve)
                let omitted = max(0, data.count - head.utf8.count)
                let marker = "\n… [\(omitted) B omitted]"
                if head.utf8.count + marker.utf8.count <= limit { return head + marker }
                reserve += 4
            }
            let headBudget = max(0, limit - minimumMarker.utf8.count)
            return safePrefix(data, bytes: headBudget) + minimumMarker
        }

        let available = limit - markerBudgetProbe.utf8.count
        var headBudget = max(1, (available * 3) / 4)
        var tailBudget = max(1, available - headBudget)
        for _ in 0..<16 {
            let head = safePrefix(data, bytes: headBudget)
            let tail = safeSuffix(data, bytes: tailBudget)
            let omitted = max(0, data.count - head.utf8.count - tail.utf8.count)
            let marker = "\n… [output truncated: \(omitted) bytes omitted; showing head \(head.utf8.count) B + tail \(tail.utf8.count) B] …\n"
            let combined = head + marker + tail
            if combined.utf8.count <= limit { return combined }
            // Shrink whichever end still has room, using the *actual* UTF-8 byte counts so a
            // multi-byte boundary (or a longer final marker) can never push us over the cap.
            let over = combined.utf8.count - limit
            if head.utf8.count > 1 {
                headBudget = max(0, min(headBudget - over, head.utf8.count - over))
            } else if tail.utf8.count > 1 {
                tailBudget = max(0, min(tailBudget - over, tail.utf8.count - over))
            } else {
                return String(combined.prefix(limit))
            }
        }
        // Last-resort hard cap if the marker itself was unexpectedly large.
        let fallbackMarker = "… [truncated] …"
        let budget = max(0, limit - fallbackMarker.utf8.count)
        let fallbackTail = budget / 4
        let fallbackHead = budget - fallbackTail
        return safePrefix(data, bytes: fallbackHead) + fallbackMarker + safeSuffix(data, bytes: fallbackTail)
    }

    private static func safePrefix(_ data: Data, bytes: Int) -> String {
        guard bytes > 0, !data.isEmpty else { return "" }
        var count = min(bytes, data.count)
        while count > 0 {
            if let value = String(data: data.prefix(count), encoding: .utf8) { return value }
            count -= 1
        }
        return ""
    }

    private static func safeSuffix(_ data: Data, bytes: Int) -> String {
        guard bytes > 0, !data.isEmpty else { return "" }
        var count = min(bytes, data.count)
        while count > 0 {
            if let value = String(data: data.suffix(count), encoding: .utf8) { return value }
            count -= 1
        }
        return ""
    }
}
