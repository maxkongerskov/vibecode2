import AgentCore
import Darwin
import Foundation

private struct PluginOutput: Decodable {
    let content: String
    let isError: Bool?
}

extension PluginTool {
    /// Bound the JSON transport separately: truncating a frame would invalidate it.
    func run(_ input: Data) async throws -> ToolResult {
        try Task.checkCancellation()
        let process = Process()
        process.executableURL = command
        process.arguments = args
        process.currentDirectoryURL = root
        process.environment = ProcessInfo.processInfo.environment.filter { ["PATH", "LANG", "TMPDIR"].contains($0.key) }
        let stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        process.standardInput = stdin; process.standardOutput = stdout; process.standardError = stderr
        let writer = stdin.fileHandleForWriting
        let out = stdout.fileHandleForReading.fileDescriptor, err = stderr.fileHandleForReading.fileDescriptor
        guard fcntl(writer.fileDescriptor, F_SETNOSIGPIPE, 1) == 0,
              [writer.fileDescriptor, out, err].allSatisfy({ fcntl($0, F_SETFL, O_NONBLOCK) == 0 }) else {
            throw ToolError.execution("Cannot prepare plugin pipes")
        }
        try process.run()
        let pid = process.processIdentifier
        // Darwin Foundation launches Process in a fresh process group.
        let grouped = getpgid(pid) == pid
        defer {
            if grouped { kill(-pid, SIGKILL) }
            if process.isRunning { kill(pid, SIGKILL) }
            process.waitUntilExit()
        }
        let end = ContinuousClock.now + .seconds(timeout)
        var response = Data(), errors = Data(), offset = 0
        var buffer = [UInt8](repeating: 0, count: 16384)
        var outDone = false, errDone = false
        while process.isRunning || !outDone || !errDone {
            try Task.checkCancellation()
            guard ContinuousClock.now < end else { throw ToolError.execution("Plugin timed out") }
            var progress = false
            if offset < input.count {
                let n = input.withUnsafeBytes { write(writer.fileDescriptor, $0.baseAddress!.advanced(by: offset), input.count - offset) }
                if n > 0 { offset += n; progress = true }
                if n < 0 && errno != EAGAIN && errno != EINTR { offset = input.count }
                if offset == input.count { try writer.close() }
            }
            for fd in [out, err] where !(fd == out ? outDone : errDone) {
                let count = read(fd, &buffer, buffer.count)
                if count == 0 {
                    if fd == out { outDone = true } else { errDone = true }
                } else if count > 0 {
                    progress = true
                    if fd == out {
                        guard response.count + count <= 1_048_576 else { throw ToolError.execution("Plugin JSON exceeds 1 MiB") }
                        response.append(contentsOf: buffer.prefix(count))
                    } else {
                        errors.append(contentsOf: buffer.prefix(min(count, stderrBytes + 4 - errors.count)))
                    }
                } else if errno != EAGAIN && errno != EINTR { throw ToolError.execution("Plugin pipe failed") }
            }
            if !progress { try await Task.sleep(for: .milliseconds(5)) }
        }
        let detail = OutputBudget.trim(String(decoding: errors, as: UTF8.self), maxBytes: stderrBytes)
        guard process.terminationStatus == 0 else {
            throw ToolError.execution("Plugin exit \(process.terminationStatus): \(detail)")
        }
        guard let result = try? JSONDecoder().decode(PluginOutput.self, from: response) else {
            throw ToolError.execution("Invalid plugin JSON result: \(detail)")
        }
        return ToolResult(content: OutputBudget.trim(result.content, maxBytes: maxBytes), isError: result.isError ?? false,
                          extras: ["plugin": bundle.lastPathComponent, "tool": name])
    }
}
