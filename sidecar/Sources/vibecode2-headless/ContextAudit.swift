import Foundation

/// Optional final-wire accounting record, enabled by VIBECODE2_CONTEXT_AUDIT=<path>.
/// One JSON line per backend request makes budget overhead measurable without changing
/// the model-facing protocol.
enum ContextAudit {
    private static let lock = NSLock()

    static func record(
        model: String,
        window: Int,
        outputReserve: Int,
        systemTokens: Int,
        schemaTokens: Int,
        historyTokens: Int,
        toolCount: Int,
        messageCount: Int,
        impossibleBudget: Bool
    ) {
        guard let raw = ProcessInfo.processInfo.environment["VIBECODE2_CONTEXT_AUDIT"],
              raw.hasPrefix("/") else { return }
        let inputTokens = systemTokens + schemaTokens + historyTokens
        let row: [String: Any] = [
            "timestamp": ISO8601DateFormatter().string(from: Date()),
            "model": model,
            "window": window,
            "outputReserve": outputReserve,
            "systemTokens": systemTokens,
            "schemaTokens": schemaTokens,
            "historyTokens": historyTokens,
            "inputTokens": inputTokens,
            "toolCount": toolCount,
            "messageCount": messageCount,
            "overBudget": inputTokens + outputReserve > window,
            "impossibleBudget": impossibleBudget
        ]
        guard JSONSerialization.isValidJSONObject(row),
              var data = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]) else { return }
        data.append(0x0A)
        let url = URL(fileURLWithPath: raw)
        lock.lock()
        defer { lock.unlock() }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let fd = open(url.path, O_WRONLY | O_CREAT | O_APPEND, 0o600)
        guard fd >= 0 else { return }
        data.withUnsafeBytes { bytes in
            var offset = 0
            while offset < bytes.count {
                let n = write(fd, bytes.baseAddress!.advanced(by: offset), bytes.count - offset)
                if n <= 0 { break }
                offset += n
            }
        }
        fsync(fd)
        close(fd)
    }
}
