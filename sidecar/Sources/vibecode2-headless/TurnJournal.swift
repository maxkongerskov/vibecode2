import AgentCore
import CryptoKit
import Darwin
import Foundation

/// Canonical terminal outcome shared with the renderer's instrument mapping.
enum TurnOutcome: String, Sendable {
    case completed
    case cancelled
    case maxTurnRequests = "max_turn_requests"
    case maxTokens = "max_tokens"
    case error

    static func classify(reason: String?, cancelled: Bool = false) -> TurnOutcome {
        let text = reason ?? ""
        if cancelled || text == "cancelled" { return .cancelled }
        if text == "stop" { return .completed }
        if text.range(of: #"length|max[_-]?tokens|truncat"#, options: .regularExpression) != nil { return .maxTokens }
        if text.range(of: #"iteration cap|tool call limit|budget|max[ _-]?(steps|turns|iterations)"#, options: .regularExpression) != nil {
            return .maxTurnRequests
        }
        return .error
    }
}

/// Append-only JSONL record of one turn: lifecycle boundaries, tool calls, durable
/// effect receipts (path + SHA-256 after mutation), approvals and patch decisions.
/// A later session reconciles unfinished files and records an explicit interrupted
/// boundary with each effect's on-disk status.
final class TurnJournal: @unchecked Sendable {
    let turnId: String
    let fileURL: URL
    private let base: URL
    private let lock = NSLock()
    private let encoder: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    static func directory(projectRoot: URL) -> URL {
        projectRoot.appendingPathComponent(".vibecoder", isDirectory: true)
            .appendingPathComponent("turns", isDirectory: true)
    }

    // MARK: - Pre-turn conversation boundaries (message-aware rewind)

    private struct BeforeConversation: Codable {
        let sessionId: String
        let conversation: Conversation
    }

    private var beforeFileURL: URL {
        fileURL.deletingPathExtension().appendingPathExtension("before.json")
    }

    /// Persist the conversation as it stood before this turn starts. A later
    /// `/undo` / `/rewind` restores this exact engine history together with the
    /// turn's file checkpoint so the model and transcript stay coherent.
    func recordConversationBefore(_ conversation: Conversation, sessionId: String) {
        let payload = BeforeConversation(sessionId: sessionId, conversation: conversation)
        guard let data = try? JSONEncoder().encode(payload) else { return }
        try? FileManager.default.createDirectory(at: beforeFileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: beforeFileURL, options: .atomic)
    }

    static func rewindBoundary(projectRoot: URL, sessionId: String, turnId: String? = nil) -> (turnId: String, conversation: Conversation)? {
        let dir = directory(projectRoot: projectRoot.standardizedFileURL)
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else {
            return nil
        }
        let sorted = files.filter { $0.pathExtension == "jsonl" }.sorted {
            let d0 = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let d1 = (try? $1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return d0 > d1
        }
        for file in sorted {
            let candidateId = file.deletingPathExtension().lastPathComponent
            if let turnId, candidateId != turnId { continue }
            guard let text = try? String(contentsOf: file, encoding: .utf8) else { continue }
            let rows = parseRows(text)
            let starts = rows.filter { $0["event"] as? String == "turn.start" }
            guard let start = starts.first, (start["sessionId"] as? String) == sessionId else { continue }
            let names = rows.compactMap { $0["event"] as? String }
            guard names.contains("turn.finish") else { continue }
            let beforeURL = file.deletingPathExtension().appendingPathExtension("before.json")
            guard let data = try? Data(contentsOf: beforeURL),
                  let payload = try? JSONDecoder().decode(BeforeConversation.self, from: data),
                  payload.sessionId == sessionId else { continue }
            return (candidateId, payload.conversation)
        }
        return nil
    }


    init(projectRoot: URL, turnId: String) {
        self.turnId = turnId
        self.base = projectRoot.standardizedFileURL
        self.fileURL = Self.directory(projectRoot: base).appendingPathComponent("\(turnId).jsonl")
    }

    func start(sessionId: String, permission: String, text: String) {
        append([
            "event": "turn.start",
            "turnId": turnId,
            "sessionId": sessionId,
            "permission": permission,
            "inputDigest": Self.sha256(Data(text.utf8))
        ])
    }

    func finish(reason: String, outcome: TurnOutcome) {
        append([
            "event": "turn.finish",
            "turnId": turnId,
            "reason": reason,
            "outcome": outcome.rawValue
        ])
    }

    func record(loopEvent: LoopEvent) {
        switch loopEvent {
        case .toolStarted(let id, let name, let label):
            append(["event": "tool.start", "callId": id, "tool": name, "label": label])
        case .toolResult(let invocation, let result):
            let files = result.mutatedPaths.compactMap { raw -> [String: Any]? in
                let url = Self.resolve(raw, base: base)
                guard Self.isInside(url, base) else { return nil }
                return [
                    "path": url.path,
                    "exists": FileManager.default.fileExists(atPath: url.path),
                    "sha256": Self.sha256(file: url) as Any
                ]
            }
            append([
                "event": "tool.result",
                "callId": invocation.id,
                "tool": invocation.name,
                "isError": result.isError,
                "mutatedPaths": result.mutatedPaths,
                "files": files,
                "contentDigest": Self.sha256(Data(result.content.utf8)),
                "contentBytes": result.content.utf8.count
            ])
        case .contextCompacted(let summaryPreview, let droppedMessages):
            append([
                "event": "context.compacted",
                "droppedMessages": droppedMessages,
                "summaryBytes": summaryPreview.utf8.count
            ])
        case .finished(let reason):
            append(["event": "turn.loop_finished", "reason": reason])
        default:
            break
        }
    }

    func recordApprovalEvent(_ event: AgentEvent) {
        switch event {
        case .approvalRequested(let request):
            append(["event": "approval.requested", "id": request.id.uuidString, "tool": request.toolName])
        case .approvalSettled(let id, let decision):
            append(["event": "approval.settled", "id": id.uuidString, "decision": "\(decision)"])
        default:
            break
        }
    }

    func recordPatchRequested(id: String, path: String, fileCount: Int) {
        append(["event": "patch.requested", "id": id, "path": path, "fileCount": fileCount])
    }

    func recordPatchSettled(id: String, decision: String) {
        append(["event": "patch.settled", "id": id, "decision": decision])
    }

    func recordSafePoint(_ conversation: Conversation, iteration: Int) {
        let snapshotURL = fileURL.deletingPathExtension().appendingPathExtension("snapshot.json")
        let snapshot = SnapshotFile(conversation: conversation, iteration: iteration)
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        try? data.write(to: snapshotURL, options: .atomic)
        append(["event": "safe_point", "iteration": iteration, "snapshot": snapshotURL.lastPathComponent])
    }

    struct Resumable: Sendable {
        let turnId: String
        let conversation: Conversation
        let iteration: Int
    }

    /// Find the most recent unfinished turn with a persisted safe-point snapshot.
    static func resumable(projectRoot: URL, sessionId: String, turnId: String? = nil) -> Resumable? {
        let dir = directory(projectRoot: projectRoot.standardizedFileURL)
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else {
            return nil
        }
        let sorted = files.filter { $0.pathExtension == "jsonl" }.sorted {
            let d0 = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let d1 = (try? $1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return d0 > d1
        }
        for file in sorted {
            let id = file.deletingPathExtension().lastPathComponent
            if let turnId, id != turnId { continue }
            guard let text = try? String(contentsOf: file, encoding: .utf8) else { continue }
            let rows = parseRows(text)
            let starts = rows.filter { $0["event"] as? String == "turn.start" }
            guard let start = starts.first,
                  (start["sessionId"] as? String) == sessionId else { continue }
            let names = rows.compactMap { $0["event"] as? String }
            guard !names.contains("turn.finish"), !names.contains("turn.resumed") else { continue }
            guard let point = rows.last(where: { $0["event"] as? String == "safe_point" }),
                  let snapshotName = point["snapshot"] as? String else { continue }
            let snapshotURL = dir.appendingPathComponent(snapshotName)
            guard let data = try? Data(contentsOf: snapshotURL),
                  let snapshot = try? JSONDecoder().decode(SnapshotFile.self, from: data) else { continue }
            return Resumable(turnId: id, conversation: snapshot.conversation, iteration: snapshot.iteration)
        }
        return nil
    }

    static func markResumed(projectRoot: URL, turnId: String, by newTurnId: String) {
        let dir = directory(projectRoot: projectRoot.standardizedFileURL)
        let file = dir.appendingPathComponent("\(turnId).jsonl")
        append(["event": "turn.resumed", "turnId": turnId, "resumedBy": newTurnId], to: file)
    }

    private struct SnapshotFile: Codable {
        let conversation: Conversation
        let iteration: Int
    }

    private static func parseRows(_ text: String) -> [[String: Any]] {
        text.split(separator: "\n").compactMap { line in
            guard let data = line.data(using: .utf8) else { return nil }
            return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        }
    }

    /// Close any journal file left without a terminal boundary and record each receipt's
    /// current on-disk status: match, diverged, or missing.
    static func reconcileUnfinished(projectRoot: URL) {
        let dir = directory(projectRoot: projectRoot.standardizedFileURL)
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) else { return }
        for file in files where file.pathExtension == "jsonl" {
            guard let text = try? String(contentsOf: file, encoding: .utf8) else { continue }
            let rows = text.split(separator: "\n").compactMap { line -> [String: Any]? in
                guard let data = line.data(using: .utf8) else { return nil }
                return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            }
            let names = rows.compactMap { $0["event"] as? String }
            guard !names.contains("turn.finish"), !names.contains("turn.interrupted"),
                  !names.contains("turn.resumed") else { continue }
            var effects: [[String: Any]] = []
            for row in rows where row["event"] as? String == "tool.result" {
                for fileRow in row["files"] as? [[String: Any]] ?? [] {
                    guard let path = fileRow["path"] as? String else { continue }
                    let expected = fileRow["sha256"] as? String
                    let actual = sha256(file: URL(fileURLWithPath: path))
                    let status: String
                    if actual == nil { status = "missing" }
                    else if let expected, expected == actual { status = "match" }
                    else { status = "diverged" }
                    effects.append([
                        "callId": row["callId"] as? String ?? "",
                        "tool": row["tool"] as? String ?? "",
                        "path": path,
                        "status": status,
                        "expectedSha256": expected as Any,
                        "actualSha256": actual as Any
                    ])
                }
            }
            append([
                "event": "turn.interrupted",
                "turnId": file.deletingPathExtension().lastPathComponent,
                "effects": effects
            ], to: file)
        }
    }

    // MARK: - file helpers

    private func append(_ fields: [String: Any]) {
        Self.append(fields, to: fileURL, timestamp: encoder.string(from: Date()), lock: lock)
    }

    private static func append(
        _ fields: [String: Any],
        to file: URL,
        timestamp: String = ISO8601DateFormatter().string(from: Date()),
        lock: NSLock? = nil
    ) {
        var row = fields
        if row["timestamp"] == nil { row["timestamp"] = timestamp }
        guard JSONSerialization.isValidJSONObject(row),
              let data = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]) else { return }
        var line = data
        line.append(0x0A)
        let write = {
            try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            let path = file.path
            // Ensure a previous truncated tail cannot swallow the new record.
            if let attrs = try? FileManager.default.attributesOfItem(atPath: path),
               let size = attrs[.size] as? NSNumber, size.int64Value > 0 {
                let readFd = open(path, O_RDONLY)
                if readFd >= 0 {
                    if lseek(readFd, -1, SEEK_END) >= 0 {
                        var last: UInt8 = 0
                        if read(readFd, &last, 1) == 1, last != 0x0A {
                            let separator = Data([0x0A])
                            let sepFd = open(path, O_WRONLY | O_APPEND)
                            if sepFd >= 0 {
                                _ = separator.withUnsafeBytes { write(sepFd, $0.baseAddress, 1) }
                                close(sepFd)
                            }
                        }
                    }
                    close(readFd)
                }
            }
            let fd = open(path, O_WRONLY | O_CREAT | O_APPEND, 0o600)
            guard fd >= 0 else { return }
            line.withUnsafeBytes { bytes in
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
        if let lock {
            lock.lock()
            write()
            lock.unlock()
        } else {
            write()
        }
    }

    private static func resolve(_ raw: String, base: URL) -> URL {
        if raw.hasPrefix("/") { return URL(fileURLWithPath: raw).standardizedFileURL }
        return URL(fileURLWithPath: raw, relativeTo: base).standardizedFileURL
    }

    private static func isInside(_ url: URL, _ base: URL) -> Bool {
        let root = base.path.hasSuffix("/") ? base.path : base.path + "/"
        return url.path == base.path || url.path.hasPrefix(root)
    }

    private static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private static func sha256(file: URL) -> String? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return sha256(data)
    }
}
