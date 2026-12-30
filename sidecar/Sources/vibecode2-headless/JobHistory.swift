import AgentCore
import Foundation
import VibeCode2Protocol

/// Durable background-job history for one chat. Live process state still comes from
/// AgentCore's BackgroundJobManager; this file keeps terminal jobs (status, output, exit
/// code, timestamps) after a sidecar/process restart so the Jobs surface can reopen them.
struct DeskJobRecord: Codable, Sendable, Equatable {
    let id: String
    let kind: String
    var status: String
    let command: String
    var output: String
    var exitCode: Int?
    let startedAt: String
    var finishedAt: String?

    init(
        id: String, kind: String, status: String, command: String, output: String,
        exitCode: Int?, startedAt: String, finishedAt: String?
    ) {
        self.id = id
        self.kind = kind
        self.status = status
        self.command = command
        self.output = output
        self.exitCode = exitCode
        self.startedAt = startedAt
        self.finishedAt = finishedAt
    }

    init(snapshot: BackgroundJobSnapshot, iso: ISO8601DateFormatter) {
        id = snapshot.id.uuidString
        kind = snapshot.kind.rawValue
        status = snapshot.status.rawValue
        command = snapshot.command
        output = String(snapshot.output.suffix(65_536))
        exitCode = snapshot.exitCode.map { Int($0) }
        startedAt = iso.string(from: snapshot.startedAt)
        finishedAt = snapshot.finishedAt.map { iso.string(from: $0) }
    }

    func info() -> ProtocolV0.BackgroundJobInfo {
        ProtocolV0.BackgroundJobInfo(
            id: id,
            kind: kind,
            status: status,
            command: command,
            outputPreview: String(output.suffix(500)),
            exitCode: exitCode,
            startedAt: startedAt,
            finishedAt: finishedAt,
            output: output)
    }
}

enum JobHistory {
    private static func directory(projectRoot: URL) -> URL {
        projectRoot.standardizedFileURL
            .appendingPathComponent(".vibecoder", isDirectory: true)
            .appendingPathComponent("jobs", isDirectory: true)
    }

    static func fileURL(projectRoot: URL, sessionId: String) -> URL {
        let safe = sessionId.replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: ":", with: "_")
        return directory(projectRoot: projectRoot).appendingPathComponent("\(safe).json")
    }

    static func load(projectRoot: URL, sessionId: String) -> [DeskJobRecord] {
        let url = fileURL(projectRoot: projectRoot, sessionId: sessionId)
        guard let data = try? Data(contentsOf: url),
              let rows = try? JSONDecoder().decode([DeskJobRecord].self, from: data) else { return [] }
        return rows
    }

    static func save(_ records: [DeskJobRecord], projectRoot: URL, sessionId: String) {
        let url = fileURL(projectRoot: projectRoot, sessionId: sessionId)
        let sorted = records.sorted { $0.startedAt > $1.startedAt }
        guard let data = try? JSONEncoder().encode(Array(sorted.prefix(100))) else { return }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: url, options: .atomic)
    }
}
