import Foundation

/// Bounded output for MCP tool results: trims every text block with the same UTF-8-safe
/// head+tail elision used for shell output, leaving image and other binary blocks untouched.
enum MCPOutputBudget {
    static let defaultMaxBytes = 65_536

    static func limit(_ raw: String?) -> Int {
        guard let raw, !raw.isEmpty, let value = Int(raw), value > 0 else { return defaultMaxBytes }
        return max(64, min(1_000_000, value))
    }

    /// Returns a rewritten JSON-RPC object only when at least one text field was trimmed.
    static func boundToolResult(_ object: [String: Any], maxBytes: Int) -> [String: Any]? {
        let limit = max(64, maxBytes)
        var output = object
        var changed = false

        if var result = output["result"] as? [String: Any] {
            if var content = result["content"] as? [Any] {
                let textCount = countTextSlots(in: content) + ((result["content"] as? String) != nil ? 1 : 0)
                let perTextLimit = max(64, limit / max(1, textCount))
                for index in content.indices {
                    guard var item = content[index] as? [String: Any] else { continue }
                    var itemChanged = false
                    if let text = item["text"] as? String, let trimmed = trimIfNeeded(text, perTextLimit) {
                        item["text"] = trimmed
                        itemChanged = true
                    }
                    if var resource = item["resource"] as? [String: Any],
                       let text = resource["text"] as? String,
                       let trimmed = trimIfNeeded(text, perTextLimit) {
                        resource["text"] = trimmed
                        item["resource"] = resource
                        itemChanged = true
                    }
                    if itemChanged {
                        content[index] = item
                        changed = true
                    }
                }
                if changed { result["content"] = content }
            } else if let text = result["content"] as? String, let trimmed = trimIfNeeded(text, limit) {
                result["content"] = trimmed
                changed = true
            }
            if changed { output["result"] = result }
        }

        if var error = output["error"] as? [String: Any],
           let message = error["message"] as? String,
           let trimmed = trimIfNeeded(message, limit) {
            error["message"] = trimmed
            output["error"] = error
            changed = true
        }
        return changed ? output : nil
    }

    private static func countTextSlots(in content: [Any]) -> Int {
        var count = 0
        for raw in content {
            guard let item = raw as? [String: Any] else { continue }
            if item["text"] is String { count += 1 }
            if let resource = item["resource"] as? [String: Any], resource["text"] is String { count += 1 }
        }
        return count
    }

    private static func trimIfNeeded(_ text: String, _ limit: Int) -> String? {
        let trimmed = OutputBudget.trim(text, maxBytes: limit)
        return trimmed == text ? nil : trimmed
    }
}
