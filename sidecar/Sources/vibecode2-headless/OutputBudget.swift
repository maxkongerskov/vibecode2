import Foundation

/// Deterministic, UTF-8-safe head+tail truncation for tool output. Keeping both ends matters
/// for command output: builds and test runs put the useful failure near the end while their
/// headers live at the top. The marker states exactly how many bytes were omitted.
enum OutputBudget {
    static func trim(_ text: String, maxBytes: Int) -> String {
        let limit = max(64, maxBytes)
        let data = Data(text.utf8)
        guard data.count > limit else { return text }

        // Reserve enough room for an informative marker; for tiny limits fall back to a short
        // head with the simple marker so the bound is still honoured.
        let minimumMarker = "\n… [truncated]"
        let markerBudgetProbe = "\n… [output truncated: \(data.count) bytes omitted; showing head + tail] …\n"
        if limit < minimumMarker.utf8.count + 32 || markerBudgetProbe.utf8.count + 32 >= limit {
            let marker = minimumMarker
            let headBudget = max(0, limit - marker.utf8.count)
            return safePrefix(data, bytes: headBudget) + marker
        }

        let marker = markerBudgetProbe
        let available = limit - marker.utf8.count
        let headBudget = max(1, (available * 3) / 4)
        let tailBudget = max(1, available - headBudget)
        let omitted = max(0, data.count - headBudget - tailBudget)
        let finalMarker = "\n… [output truncated: \(omitted) bytes omitted; showing head \(headBudget) B + tail \(tailBudget) B] …\n"
        let head = safePrefix(data, bytes: headBudget)
        let tail = safeSuffix(data, bytes: tailBudget)
        let combined = head + finalMarker + tail
        // The marker may differ slightly from the probe's length; trim any tiny overshoot.
        if combined.utf8.count > limit {
            let over = combined.utf8.count - limit
            let adjustedHead = max(0, headBudget - over)
            return safePrefix(data, bytes: adjustedHead) + finalMarker + tail
        }
        return combined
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
