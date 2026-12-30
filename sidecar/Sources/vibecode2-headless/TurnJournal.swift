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
    private var incomplete = false
    private let encoder: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let store: URL? = {
        guard let path = ProcessInfo.processInfo.environment["VIBECODE2_STORE_DIR"], !path.isEmpty else { return nil }
        return URL(fileURLWithPath: path, isDirectory: true).standardizedFileURL
    }()

    static var isDesktop: Bool { store != nil }

    private static func directory(projectRoot: URL, sessionId: String) -> URL {
        // Desktop snapshots can contain file attachments and earlier messages.
        // Keep them with their chat. Never load a checkout's journal into the app.
        if let store {
            return store.appendingPathComponent("recovery-\(sha256(Data(sessionId.utf8)))", isDirectory: true)
                .appendingPathComponent("turns", isDirectory: true)
        }
        return projectRoot.appendingPathComponent(".vibecoder", isDirectory: true)
            .appendingPathComponent("turns", isDirectory: true)
    }

    // The standalone protocol keeps project-local journals. In either location,
    // refuse links in the two owned components and special files as receipts.
    private static func usableDirectory(_ dir: URL, create: Bool = false) -> Bool {
        let parent = dir.deletingLastPathComponent()
        guard dir.lastPathComponent == "turns" else { return false }
        if let store {
            guard parent.deletingLastPathComponent().standardizedFileURL.path == store.path,
                  parent.lastPathComponent.range(of: #"^recovery-[0-9a-f]{64}$"#, options: .regularExpression) != nil else { return false }
        } else if parent.lastPathComponent != ".vibecoder" { return false }
        for part in [parent, dir] {
            if create, mkdir(part.path, 0o700) != 0, errno != EEXIST { return false }
            var info = stat()
            guard lstat(part.path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR else { return false }
            if isDesktop && (info.st_uid != geteuid() || info.st_mode & 0o077 != 0) { return false }
        }
        return true
    }

    private static func regularFile(_ url: URL) -> Bool {
        var info = stat()
        return lstat(url.path, &info) == 0 && info.st_mode & S_IFMT == S_IFREG && info.st_nlink == 1
    }

    private static func restored(_ original: Conversation, root: URL) -> Conversation? {
        guard original.projectRoot?.standardizedFileURL.path == root.standardizedFileURL.path,
              original.worktreeOptOut, original.worktreeBranch == nil else { return nil }
        var conversation = original
        conversation.verification = PortableHistory.restoreVerification(original.verification, in: root)
        // A checkpoint can outlive the process, workspace contents and permissions.
        conversation.sessionReadPaths = []
        conversation.stickyContextPins = []
        conversation.systemPromptOverride = nil
        conversation.samplingOverride = nil
        return conversation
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
        guard Self.usableDirectory(beforeFileURL.deletingLastPathComponent(), create: true),
              let data = try? JSONEncoder().encode(payload) else { return }
        try? data.write(to: beforeFileURL, options: .atomic)
    }

    static func rewindBoundary(projectRoot: URL, sessionId: String, turnId: String? = nil) -> (turnId: String, conversation: Conversation)? {
        let dir = directory(projectRoot: projectRoot.standardizedFileURL, sessionId: sessionId)
        guard usableDirectory(dir), let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else {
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
            guard regularFile(file), let text = try? String(contentsOf: file, encoding: .utf8) else { continue }
            let rows = parseRows(text)
            let starts = rows.filter { $0["event"] as? String == "turn.start" }
            guard let start = starts.first, (start["sessionId"] as? String) == sessionId else { continue }
            let names = rows.compactMap { $0["event"] as? String }
            guard names.contains("turn.finish") else { continue }
            let beforeURL = file.deletingPathExtension().appendingPathExtension("before.json")
            guard regularFile(beforeURL), let data = try? Data(contentsOf: beforeURL),
                  let payload = try? JSONDecoder().decode(BeforeConversation.self, from: data),
                  payload.sessionId == sessionId, let conversation = restored(payload.conversation, root: projectRoot) else { return nil }
            return (candidateId, conversation)
        }
        return nil
    }


    init(projectRoot: URL, sessionId: String, turnId: String) {
        self.turnId = turnId
        self.base = projectRoot.standardizedFileURL
        self.fileURL = Self.directory(projectRoot: base, sessionId: sessionId).appendingPathComponent("\(turnId).jsonl")
    }

    static func scope(_ components: [String]) -> String? {
        guard let data = try? JSONEncoder().encode(components) else { return nil }
        return sha256(data)
    }

    func start(sessionId: String, permission: String, text: String, scope: String?) {
        var row: [String: Any] = [
            "event": "turn.start",
            "turnId": turnId,
            "sessionId": sessionId,
            "pid": getpid(),
            "permission": permission,
            "inputDigest": Self.sha256(Data(text.utf8))
        ]
        if Self.isDesktop {
            // Store the latest turn explicitly. Reconciliation touches old files;
            // their mtime cannot determine which request is safe to continue.
            let dir = fileURL.deletingLastPathComponent()
            if Self.usableDirectory(dir, create: true),
               (try? Data(turnId.utf8).write(to: dir.appendingPathComponent("latest"), options: .atomic)) != nil,
               let scope { row["scope"] = scope }
        }
        append(row)
    }

    private static func latestDesktopJournal(in dir: URL) -> URL? {
        let marker = dir.appendingPathComponent("latest")
        guard regularFile(marker), let id = try? String(contentsOf: marker, encoding: .utf8),
              UUID(uuidString: id)?.uuidString == id else { return nil }
        return dir.appendingPathComponent("\(id).jsonl")
    }

    func blockResume() {
        append(["event": "resume.blocked"])
    }

    func finish(reason: String, outcome: TurnOutcome) {
        append([
            "event": "turn.finish",
            "turnId": turnId,
            "reason": reason,
            "outcome": outcome.rawValue
        ])
        // Rewind has its own pre-turn history. A completed desktop turn no
        // longer needs a second copy of the conversation and its attachments.
        discardDesktopSnapshot()
    }

    private func discardDesktopSnapshot() {
        let snapshot = fileURL.deletingPathExtension().appendingPathExtension("snapshot.json")
        if Self.isDesktop, Self.usableDirectory(snapshot.deletingLastPathComponent()), Self.regularFile(snapshot) {
            _ = unlink(snapshot.path)
        }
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
            var receipt: [String: Any] = [
                "event": "tool.result",
                "callId": invocation.id,
                "tool": invocation.name,
                "isError": result.isError,
                "mutatedPaths": result.mutatedPaths,
                "files": files,
                "contentDigest": Self.sha256(Data(result.content.utf8)),
                "contentBytes": result.content.utf8.count
            ]
            if let code = DeskShell.exitCode(for: invocation, result: result) {
                receipt["shellExitCode"] = code
            }
            if Self.isDesktop, invocation.name == "read_file", !result.isError,
               let args = try? ToolArguments(json: invocation.arguments), let path = args.stringOptional("path") {
                let file = Self.resolve(path, base: base)
                if Self.isInside(file, base), let digest = Self.sha256(file: file) {
                    receipt["readPath"] = file.path
                    receipt["readSHA256"] = digest
                }
            }
            append(receipt)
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

    func recordSafePoint(_ conversation: Conversation, iteration: Int) -> Bool {
        guard Self.usableDirectory(fileURL.deletingLastPathComponent()), Self.regularFile(fileURL) else {
            _ = append(["event": "safe_point.failed", "iteration": iteration])
            return false
        }
        let snapshotURL = fileURL.deletingPathExtension().appendingPathExtension("snapshot.json")
        let snapshot = SnapshotFile(conversation: conversation, iteration: iteration)
        do {
            let data = try JSONEncoder().encode(snapshot)
            try data.write(to: snapshotURL, options: .atomic)
            return append(["event": "safe_point", "iteration": iteration, "snapshot": snapshotURL.lastPathComponent,
                           "snapshotSHA256": Self.sha256(data)])
        } catch {
            append(["event": "safe_point.failed", "iteration": iteration])
            return false
        }
    }

    struct Resumable: Sendable {
        let turnId: String
        let sessionId: String
        let conversation: Conversation
        let iteration: Int
        let journalBytes: Int
    }

    /// Multiple edits to the same file supersede one another. Validate only
    /// the last recorded state, including deletions, before offering a replay.
    private static func effectsMatch(_ rows: [[String: Any]], root: URL) -> Bool {
        var checked = Set<String>()
        for row in rows.reversed() where row["event"] as? String == "tool.result" {
            if isDesktop, row["tool"] as? String == "read_file" {
                guard let raw = row["readPath"] as? String, let expected = row["readSHA256"] as? String else { return false }
                let file = resolve(raw, base: root)
                guard isInside(file, root) else { return false }
                if checked.insert(file.path).inserted, sha256(file: file) != expected { return false }
            }
            guard let receipts = row["files"] as? [[String: Any]],
                  let paths = row["mutatedPaths"] as? [String], receipts.count == paths.count else { return false }
            for (raw, receipt) in zip(paths, receipts) {
                let url = resolve(raw, base: root)
                guard receipt["path"] as? String == url.path, isInside(url, root) else { return false }
                guard checked.insert(url.path).inserted else { continue }
                if receipt["exists"] as? Bool == false {
                    var info = stat()
                    guard lstat(url.path, &info) != 0, errno == ENOENT else { return false }
                } else {
                    guard let expected = receipt["sha256"] as? String, sha256(file: url) == expected else { return false }
                }
            }
        }
        return true
    }

    /// Only closed pairs of local operations with known effects may be resumed
    /// from the desk. A shell, review, steer, external tool or missing receipt
    /// requires human inspection even when the last snapshot itself is intact.
    private static func closedDesktopCalls(_ rows: [[String: Any]]) -> Bool {
        var open: [String: String] = [:]
        for row in rows {
            switch row["event"] as? String {
            case "turn.start", "safe_point", "context.compacted", "turn.interrupted": break
            case "tool.start":
                guard let id = row["callId"] as? String, !id.isEmpty, open[id] == nil,
                      let tool = row["tool"] as? String,
                      ["read_file", "list_directory", "grep_code", "write_file", "edit_file"].contains(tool) else { return false }
                open[id] = tool
            case "tool.result":
                guard let id = row["callId"] as? String, let tool = open.removeValue(forKey: id),
                      tool == row["tool"] as? String, row["isError"] as? Bool == false,
                      let effects = row["mutatedPaths"] as? [String],
                      effects.count == (["write_file", "edit_file"].contains(tool) ? 1 : 0) else { return false }
            default: return false
            }
        }
        return open.isEmpty
    }

    /// Find the most recent unfinished turn with a persisted safe-point snapshot.
    static func resumable(projectRoot: URL, sessionId: String, turnId: String? = nil, scope: String? = nil) -> Resumable? {
        let dir = directory(projectRoot: projectRoot.standardizedFileURL, sessionId: sessionId)
        guard usableDirectory(dir) else { return nil }
        let sorted: [URL]
        if isDesktop {
            guard let latest = latestDesktopJournal(in: dir) else { return nil }
            sorted = [latest]
        } else {
            guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return nil }
            sorted = files.filter { $0.pathExtension == "jsonl" }.sorted {
                let d0 = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                let d1 = (try? $1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                return d0 > d1
            }
        }
        for file in sorted {
            let id = file.deletingPathExtension().lastPathComponent
            guard regularFile(file), let text = try? String(contentsOf: file, encoding: .utf8) else { continue }
            let rows = parseRows(text)
            let starts = rows.filter { $0["event"] as? String == "turn.start" }
            guard let start = starts.first,
                  (start["sessionId"] as? String) == sessionId else { continue }
            let names = rows.compactMap { $0["event"] as? String }
            guard turnId == nil || id == turnId, starts.count == 1, start["turnId"] as? String == id,
                  !names.contains("turn.finish"), !names.contains("turn.resumed") else { return nil }
            // A later dispatch or decision could already have had an effect. Never
            // replay it from a stale snapshot or silently resume an older turn.
            guard rows.count == text.split(separator: "\n").count,
                  let index = names.lastIndex(of: "safe_point"), names.count == rows.count,
                  names.dropFirst(index + 1).allSatisfy({ $0 == "turn.interrupted" || $0 == "turn.loop_finished" })
            else { return nil }
            let point = rows[index]
            let snapshotURL = file.deletingPathExtension().appendingPathExtension("snapshot.json")
            guard point["snapshot"] as? String == snapshotURL.lastPathComponent else { return nil }
            guard regularFile(snapshotURL), let data = try? Data(contentsOf: snapshotURL),
                  point["snapshotSHA256"] as? String == sha256(data),
                  let snapshot = try? JSONDecoder().decode(SnapshotFile.self, from: data),
                  snapshot.iteration == point["iteration"] as? Int,
                  let conversation = restored(snapshot.conversation, root: projectRoot),
                  effectsMatch(rows, root: projectRoot)
            else { return nil }
            if isDesktop {
                guard let scope, start["scope"] as? String == scope, UUID(uuidString: id) != nil,
                      names.first == "turn.start", names.last == "turn.interrupted", closedDesktopCalls(rows),
                      let user = conversation.messages.last(where: { $0.role == .user }),
                      sha256(Data(user.content.utf8)) == start["inputDigest"] as? String,
                      conversation.messages.last?.role == .user || conversation.messages.last?.role == .tool else { return nil }
            }
            return Resumable(turnId: id, sessionId: sessionId, conversation: conversation, iteration: snapshot.iteration, journalBytes: text.utf8.count)
        }
        return nil
    }

    static func markResumed(projectRoot: URL, checkpoint: Resumable, by newTurnId: String) -> Bool {
        let turnId = checkpoint.turnId
        let dir = directory(projectRoot: projectRoot.standardizedFileURL, sessionId: checkpoint.sessionId)
        let file = dir.appendingPathComponent("\(turnId).jsonl")
        guard !isDesktop || (usableDirectory(dir) && latestDesktopJournal(in: dir)?.path == file.path) else { return false }
        return append(["event": "turn.resumed", "turnId": turnId, "resumedBy": newTurnId], to: file,
                      expectedBytes: checkpoint.journalBytes)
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
    static func reconcileUnfinished(projectRoot: URL, sessionId: String) {
        let dir = directory(projectRoot: projectRoot.standardizedFileURL, sessionId: sessionId)
        guard usableDirectory(dir) else { return }
        let files: [URL]
        if isDesktop {
            guard let latest = latestDesktopJournal(in: dir) else { return }
            files = [latest]
        } else {
            files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
        }
        for file in files where file.pathExtension == "jsonl" {
            guard regularFile(file), let text = try? String(contentsOf: file, encoding: .utf8) else { continue }
            let rows = parseRows(text)
            let names = rows.compactMap { $0["event"] as? String }
            guard !names.contains("turn.finish"), !names.contains("turn.interrupted"),
                  !names.contains("turn.resumed") else { continue }
            if isDesktop {
                guard let start = rows.first, start["sessionId"] as? String == sessionId,
                      let pid = start["pid"] as? Int32, pid > 0, kill(pid, 0) != 0, errno == ESRCH else { continue }
            }
            var effects: [[String: Any]] = []
            for row in rows where row["event"] as? String == "tool.result" {
                for fileRow in row["files"] as? [[String: Any]] ?? [] {
                    guard let path = fileRow["path"] as? String else { continue }
                    let url = URL(fileURLWithPath: path).standardizedFileURL
                    guard isInside(url, projectRoot) else { continue }
                    let expected = fileRow["sha256"] as? String
                    let actual = sha256(file: url)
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
            ], to: file, expectedBytes: text.utf8.count)
        }
    }

    // MARK: - file helpers

    @discardableResult
    private func append(_ fields: [String: Any]) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        let saved = Self.append(fields, to: fileURL, timestamp: encoder.string(from: Date()))
        // A missed tool or decision cannot be recovered by logging a later
        // safe point. Invalidate the stale snapshot even if logging is offline.
        if Self.isDesktop {
            if !saved || fields["event"] as? String == "safe_point.failed" { incomplete = true }
            if incomplete {
                discardDesktopSnapshot()
                return false
            }
        }
        return saved
    }

    @discardableResult
    private static func append(
        _ fields: [String: Any],
        to file: URL,
        timestamp: String = ISO8601DateFormatter().string(from: Date()),
        expectedBytes: Int? = nil
    ) -> Bool {
        var row = fields
        if row["timestamp"] == nil { row["timestamp"] = timestamp }
        guard JSONSerialization.isValidJSONObject(row),
              let data = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]) else { return false }
        var line = data
        line.append(0x0A)
        let appendLine = { () -> Bool in
            guard usableDirectory(file.deletingLastPathComponent(), create: expectedBytes == nil) else { return false }
            let flags = O_RDWR | O_APPEND | O_NOFOLLOW | O_NONBLOCK | (expectedBytes == nil ? O_CREAT : 0)
            let fd = open(file.path, flags, 0o600)
            guard fd >= 0 else { return false }
            defer { close(fd) }
            // Serialize claims across processes. If a writer already advanced
            // this journal since validation, the old recovery point is stale.
            var info = stat()
            guard flock(fd, LOCK_EX | LOCK_NB) == 0, fstat(fd, &info) == 0,
                  info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1 else { return false }
            if let expectedBytes, info.st_size != Int64(expectedBytes) { return false }
            if info.st_size > 0 {
                var last: UInt8 = 0
                guard pread(fd, &last, 1, info.st_size - 1) == 1 else { return false }
                if last != 0x0A { line.insert(0x0A, at: 0) }
            }
            return line.withUnsafeBytes { bytes in
                var offset = 0
                while offset < bytes.count {
                    let n = write(fd, bytes.baseAddress!.advanced(by: offset), bytes.count - offset)
                    if n <= 0 { return false }
                    offset += n
                }
                return fsync(fd) == 0
            }
        }
        return appendLine()
    }

    private static func resolve(_ raw: String, base: URL) -> URL {
        if raw.hasPrefix("/") { return URL(fileURLWithPath: raw).standardizedFileURL }
        return URL(fileURLWithPath: raw, relativeTo: base).standardizedFileURL
    }

    private static func isInside(_ url: URL, _ base: URL) -> Bool {
        let root = base.standardizedFileURL.path + "/"
        let resolvedRoot = base.resolvingSymlinksInPath().standardizedFileURL.path + "/"
        return url.standardizedFileURL.path.hasPrefix(root) &&
            url.resolvingSymlinksInPath().standardizedFileURL.path.hasPrefix(resolvedRoot)
    }

    private static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private static func sha256(file: URL) -> String? {
        guard regularFile(file), let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? handle.close() }
        var hash = SHA256()
        do {
            while let chunk = try handle.read(upToCount: 64 * 1024), !chunk.isEmpty { hash.update(data: chunk) }
            return hash.finalize().map { String(format: "%02x", $0) }.joined()
        } catch { return nil }
    }
}
