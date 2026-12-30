import AgentCore
import Foundation
import VibeCode2Protocol

/// File checkpoint history for the desk: lists AgentCore's persisted per-turn checkpoint
/// files for this project and can restore any specific turn, including checkpoints written
/// by an earlier app launch (whose conversation id differs from the live AgentCore session).
enum CheckpointHistory {
    struct Entry: Sendable {
        let url: URL
        let turn: TurnCheckpoint
    }

    private static let maxCheckpoints = 40
    private static let maxFiles = 120
    private static let maxPreviewChars = 6000
    private static let maxReadBytes = 2_000_000

    /// Tests point this at a scratch folder so they never touch real checkpoints.
    static var rootDirectory: URL {
        if let raw = ProcessInfo.processInfo.environment["VIBECODE2_CHECKPOINT_ROOT"], !raw.isEmpty {
            return URL(fileURLWithPath: raw, isDirectory: true)
        }
        return AppSupport.directory("checkpoints")
    }

    private static func decoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }

    private static func encoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return encoder
    }

    private static func normalized(_ path: String) -> String {
        URL(fileURLWithPath: path).resolvingSymlinksInPath().standardizedFileURL.path
    }

    private static func entries(projectRoot: URL) -> [Entry] {
        let fm = FileManager.default
        let root = rootDirectory
        guard let conversationDirs = try? fm.contentsOfDirectory(
            at: root,
            includingPropertiesForKeys: [.isDirectoryKey],
            options: [.skipsHiddenFiles]
        ) else { return [] }
        let prefix = normalized(projectRoot.path)
        let prefixWithSlash = prefix.hasSuffix("/") ? prefix : prefix + "/"
        var out: [Entry] = []
        for dir in conversationDirs {
            let isDir = (try? dir.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
            guard isDir else { continue }
            guard let files = try? fm.contentsOfDirectory(
                at: dir,
                includingPropertiesForKeys: nil,
                options: [.skipsHiddenFiles]
            ) else { continue }
            for file in files where file.pathExtension == "json" {
                guard let data = try? Data(contentsOf: file),
                      let turn = try? decoder().decode(TurnCheckpoint.self, from: data),
                      !turn.files.isEmpty
                else { continue }
                let inProject = turn.files.contains { entry in
                    let path = normalized(entry.path)
                    return path == prefix || path.hasPrefix(prefixWithSlash)
                }
                guard inProject else { continue }
                out.append(Entry(url: file, turn: turn))
            }
        }
        out.sort { $0.turn.createdAt > $1.turn.createdAt }
        if out.count > maxCheckpoints {
            out = Array(out.prefix(maxCheckpoints))
        }
        return out
    }

    static func list(projectRoot: URL) -> [ProtocolV0.CheckpointInfo] {
        let fm = FileManager.default
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime]
        return entries(projectRoot: projectRoot).map { entry in
            let turn = entry.turn
            let files = turn.files.prefix(maxFiles).map { file -> ProtocolV0.CheckpointFileInfo in
                let currentExists: Bool
                var currentText = ""
                var isDir = file.isDirectory
                if let attrs = try? fm.attributesOfItem(atPath: file.path) {
                    currentExists = true
                    isDir = (attrs[.type] as? FileAttributeType) == .typeDirectory
                    if !isDir, !file.skipped,
                       let data = fm.contents(atPath: file.path),
                       data.count <= maxReadBytes {
                        currentText = String(data: data, encoding: .utf8) ?? ""
                    }
                } else {
                    currentExists = false
                }
                let before = file.existed ? file.content : ""
                let changed = file.skipped ? false : (file.existed != currentExists || (!isDir && before != currentText))
                return ProtocolV0.CheckpointFileInfo(
                    path: file.path,
                    existed: file.existed,
                    isDirectory: isDir,
                    skipped: file.skipped,
                    changed: changed,
                    before: String(before.prefix(maxPreviewChars)),
                    after: String(currentText.prefix(maxPreviewChars))
                )
            }
            return ProtocolV0.CheckpointInfo(
                id: turn.id.uuidString,
                createdAt: iso.string(from: turn.createdAt),
                restored: turn.restored,
                files: Array(files)
            )
        }
    }

    static func find(turnID: String, projectRoot: URL) -> Entry? {
        guard let uuid = UUID(uuidString: turnID) else { return nil }
        return entries(projectRoot: projectRoot).first { $0.turn.id == uuid }
    }

    /// Save the current on-disk state of the paths a restore is about to overwrite
    /// as a fresh checkpoint, so a restore can itself be undone. Returns the new id.
    static func backupCurrentState(for entry: Entry, conversationID: UUID) -> String? {
        let fm = FileManager.default
        var files: [FileCheckpoint] = []
        for file in entry.turn.files {
            var isDir: ObjCBool = false
            let exists = fm.fileExists(atPath: file.path, isDirectory: &isDir)
            if exists, isDir.boolValue {
                files.append(FileCheckpoint(path: file.path, existed: true, content: "", isDirectory: true, skipped: false))
            } else if exists {
                if let data = fm.contents(atPath: file.path), data.count <= maxReadBytes,
                   let text = String(data: data, encoding: .utf8) {
                    files.append(FileCheckpoint(path: file.path, existed: true, content: text, isDirectory: false, skipped: false))
                } else {
                    files.append(FileCheckpoint(path: file.path, existed: true, content: "", isDirectory: false, skipped: true))
                }
            } else {
                files.append(FileCheckpoint(path: file.path, existed: false, content: "", isDirectory: false, skipped: false))
            }
        }
        guard !files.isEmpty else { return nil }
        let backup = TurnCheckpoint(
            id: UUID(),
            conversationID: conversationID,
            createdAt: Date(),
            files: files,
            restored: false)
        let dir = rootDirectory.appendingPathComponent(conversationID.uuidString, isDirectory: true)
        do {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appendingPathComponent("\(backup.id.uuidString).json")
            let data = try encoder().encode(backup)
            try data.write(to: url, options: .atomic)
            return backup.id.uuidString
        } catch {
            return nil
        }
    }

    /// Restore a checkpoint file that AgentCore's live in-memory store may not know about
    /// (written by an earlier launch). Mirrors AgentCore's restore semantics and marks the
    /// checkpoint restored on disk.
    static func restore(_ entry: Entry) -> CheckpointRestoreReport {
        let fm = FileManager.default
        var restored: [String] = []
        var deleted: [String] = []
        var skipped: [String] = []
        var failed: [CheckpointRestoreFailure] = []
        for file in entry.turn.files.reversed() {
            if file.skipped {
                skipped.append(file.path)
                continue
            }
            let url = URL(fileURLWithPath: file.path)
            do {
                if file.existed {
                    if file.isDirectory {
                        if !fm.fileExists(atPath: file.path) {
                            try fm.createDirectory(at: url, withIntermediateDirectories: true)
                            restored.append(file.path)
                        } else {
                            skipped.append(file.path)
                        }
                    } else {
                        try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                        try file.content.write(to: url, atomically: true, encoding: .utf8)
                        restored.append(file.path)
                    }
                } else if fm.fileExists(atPath: file.path) {
                    try fm.removeItem(at: url)
                    deleted.append(file.path)
                }
            } catch {
                failed.append(CheckpointRestoreFailure(path: file.path, reason: error.localizedDescription))
            }
        }
        var updated = entry.turn
        updated.restored = failed.isEmpty
        if let data = try? encoder().encode(updated) {
            try? data.write(to: entry.url, options: .atomic)
        }
        var report = CheckpointRestoreReport(
            turnID: entry.turn.id,
            restoredPaths: restored.reversed(),
            deletedPaths: deleted.reversed(),
            skippedPaths: skipped.reversed(),
            failedPaths: failed.reversed()
        )
        report.message = report.statusSummary
        return report
    }
}
