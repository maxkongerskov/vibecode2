import AgentCore
import Darwin
import Foundation

/// One process per document comparison. Only the host selects an executable;
/// neither project configuration nor tool arguments supply launch commands.
struct DiagnosticLSP {
    let file: URL
    let language: String
    let executable: String
    let original: String

    static func capture(tool: String, arguments: ToolArguments, context: ToolContext) -> [DiagnosticLSP] {
        guard context.executionMode != .plan,
              !context.disabledToolNames.contains(ProjectDiagnosticsTool.name) else { return [] }
        let paths: [String]
        switch tool {
        case WriteFileTool.name, EditFileTool.name: paths = [arguments.stringOptional("path") ?? ""]
        case ApplyPatchTool.name: paths = UnifiedDiff.parse(arguments.stringOptional("patch") ?? "").map(\.path)
        default: return []
        }
        let languages = ["ts": "typescript", "js": "javascript", "swift": "swift", "py": "python", "rs": "rust"]
        return paths.prefix(8).compactMap { path in
            let file = vibeResolvedPath(path, base: context.workingDirectory)
            guard let language = languages[file.pathExtension.lowercased()],
                  let executable = ProcessInfo.processInfo.environment["VIBECODE2_LSP_" + language.uppercased()],
                  executable.hasPrefix("/"), FileManager.default.isExecutableFile(atPath: executable),
                  PathConfinement.isInsideWorkspace(file, context: context),
                  let original = FileManager.default.fileExists(atPath: file.path) ? read(file) : "" else { return nil }
            return DiagnosticLSP(file: file, language: language, executable: executable, original: original)
        }
    }

    private static func read(_ file: URL) -> String? {
        guard let info = try? file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              info.isRegularFile == true, let size = info.fileSize, size <= 1_000_000 else { return nil }
        return try? String(contentsOf: file, encoding: .utf8)
    }

    func compare(root: URL) async throws -> [String] {
        guard let text = Self.read(file), text != original else { return [] }
        let session = try DiagnosticSession(executable: executable, root: root)
        defer { session.close() }
        try session.send("initialize", id: 1, params: ["processId": getpid(), "rootUri": root.absoluteString,
            "capabilities": ["textDocument": ["publishDiagnostics": ["versionSupport": true]]]])
        try await session.response(1)
        try session.send("initialized")
        let uri = file.absoluteString
        try session.send("textDocument/didOpen", params: ["textDocument": ["uri": uri, "languageId": language,
            "version": 1, "text": original]])
        let before = try await session.diagnostics(uri, version: 1)
        try session.send("textDocument/didChange", params: ["textDocument": ["uri": uri, "version": 2],
            "contentChanges": [["text": text]]])
        let after = try await session.diagnostics(uri, version: 2)
        try? session.send("shutdown", id: 2)
        try? await session.response(2)
        try? session.send("exit")
        await session.waitForExit()

        // Match occurrences, ignoring position changes caused by inserted lines.
        var counts = Dictionary(before.map { ($0.key, 1) }, uniquingKeysWith: +)
        return after.compactMap { issue in
            if counts[issue.key, default: 0] > 0 { counts[issue.key, default: 0] -= 1; return nil }
            return "\(file.lastPathComponent):\(issue.line):\(issue.column): \(issue.message)"
        }
    }
}

private final class DiagnosticSession {
    private let child = Process()
    private let input = Pipe(), output = Pipe()
    private var buffer = Data()
    private var pending: [Data] = []
    private let deadline = ContinuousClock.now + .seconds(4)
    private enum Failure: Error { case unavailable }

    init(executable: String, root: URL) throws {
        child.executableURL = URL(fileURLWithPath: executable)
        child.currentDirectoryURL = root
        child.standardInput = input
        child.standardOutput = output
        child.standardError = FileHandle.nullDevice
        let writer = input.fileHandleForWriting.fileDescriptor
        guard fcntl(writer, F_SETNOSIGPIPE, 1) == 0,
              fcntl(writer, F_SETFL, O_NONBLOCK) == 0,
              fcntl(output.fileHandleForReading.fileDescriptor, F_SETFL, O_NONBLOCK) == 0 else { throw Failure.unavailable }
        try child.run()
    }

    func waitForExit() async {
        let end = ContinuousClock.now + .milliseconds(150)
        while child.isRunning && !Task.isCancelled && ContinuousClock.now < end { try? await Task.sleep(for: .milliseconds(5)) }
    }

    func close() {
        try? input.fileHandleForWriting.close()
        // The normal shutdown already had a bounded grace period. Foundation
        // reaps the task; waitUntilExit can park a Swift worker's run loop
        // indefinitely when the child exits between the check and the wait.
        if child.isRunning { kill(child.processIdentifier, SIGKILL) }
        try? output.fileHandleForReading.close()
    }

    func send(_ method: String, id: Int? = nil, params: [String: Any] = [:]) throws {
        var message: [String: Any] = ["jsonrpc": "2.0", "method": method, "params": params]
        message["id"] = id
        let frame = LSPFraming.encode(try JSONSerialization.data(withJSONObject: message))
        var fd = pollfd(fd: input.fileHandleForWriting.fileDescriptor, events: Int16(POLLOUT), revents: 0)
        try frame.withUnsafeBytes { bytes in
            var offset = 0
            while offset < bytes.count {
                guard !Task.isCancelled, ContinuousClock.now < deadline else { throw Failure.unavailable }
                if poll(&fd, 1, 20) == 0 { continue }
                let n = write(fd.fd, bytes.baseAddress!.advanced(by: offset), bytes.count - offset)
                if n < 0 && (errno == EAGAIN || errno == EINTR) { continue }
                guard n > 0 else { throw Failure.unavailable }
                offset += n
            }
        }
    }

    private func next(until end: ContinuousClock.Instant) async throws -> [String: Any]? {
        var bytes = [UInt8](repeating: 0, count: 16384)
        while ContinuousClock.now < end {
            try Task.checkCancellation()
            if !pending.isEmpty {
                return try JSONSerialization.jsonObject(with: pending.removeLast()) as? [String: Any]
            }
            let n = read(output.fileHandleForReading.fileDescriptor, &bytes, bytes.count)
            if n < 0 && (errno == EAGAIN || errno == EINTR) {
                try await Task.sleep(for: .milliseconds(5))
                continue
            }
            guard n > 0, buffer.count + n <= 4_194_304 else { throw Failure.unavailable }
            buffer.append(contentsOf: bytes.prefix(n))
            pending = LSPFraming.decode(buffer: &buffer).reversed()
        }
        return nil
    }

    func response(_ id: Int) async throws {
        while let message = try await next(until: deadline) {
            if message["id"] as? Int == id, message["result"] != nil { return }
        }
        throw Failure.unavailable
    }

    struct Issue {
        let line: Int, column: Int, message: String, key: String
        init?(_ value: [String: Any]) {
            guard let range = value["range"] as? [String: Any], let start = range["start"] as? [String: Int],
                  let row = start["line"], let col = start["character"], row >= 0,
                  row < Int.max, col >= 0, col < Int.max, let text = value["message"] as? String else { return nil }
            line = row + 1
            column = col + 1
            message = text.split(whereSeparator: \.isNewline).joined(separator: " ")
            key = ["source", "code", "severity"].map { String(describing: value[$0] ?? "") }.joined(separator: ":") + ":" + message
        }
    }

    func diagnostics(_ uri: String, version: Int) async throws -> [Issue] {
        var latest: [Issue]?
        var end = deadline
        while let message = try await next(until: end) {
            guard message["method"] as? String == "textDocument/publishDiagnostics",
                  let params = message["params"] as? [String: Any], params["uri"] as? String == uri,
                  params["version"] as? Int == version,
                  let issues = params["diagnostics"] as? [[String: Any]] else { continue }
            latest = issues.compactMap(Issue.init)
            end = min(deadline, ContinuousClock.now + .milliseconds(60))
        }
        guard let latest else { throw Failure.unavailable }
        return latest
    }
}
