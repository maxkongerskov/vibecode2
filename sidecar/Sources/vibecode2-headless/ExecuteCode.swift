import AgentCore
import Foundation

/// Sandboxed script runner exposed as the `execute_code` model tool. Runs Python or
/// JavaScript with a strict timeout and reduced output, inside the same Seatbelt write
/// fence as `run_shell`, while exposing a small `call_tool(name, args)` bridge that
/// dispatches allowlisted AgentCore tools through the normal permission/checkpoint path.
enum ExecuteCodeRunner {
    static let toolName = "execute_code"
    private static let allowedRpcTools: Set<String> = [
        "read_file", "list_directory", "glob_files", "grep_code", "find_symbol",
        "write_file", "edit_file", "apply_patch", "delete_file", "move_file",
        "git_status", "git_diff", "memory_search", "memory_get"
    ]

    private final class Flag: @unchecked Sendable {
        private let lock = NSLock()
        private var stopped = false
        func stop() { lock.lock(); stopped = true; lock.unlock() }
        var isStopped: Bool { lock.lock(); defer { lock.unlock() }; return stopped }
    }

    private final class ResponseBox: @unchecked Sendable {
        private let lock = NSLock()
        private var payload: [String: Any] = ["error": "Tool call failed."]
        private var mutated: [String] = []
        func set(payload: [String: Any], mutated: [String] = []) {
            lock.lock()
            self.payload = payload
            self.mutated = mutated
            lock.unlock()
        }
        var value: [String: Any] { lock.lock(); defer { lock.unlock() }; return payload }
        var mutatedPaths: [String] { lock.lock(); defer { lock.unlock() }; return mutated }
    }

    private final class PathBox: @unchecked Sendable {
        private let lock = NSLock()
        private var paths: [String] = []
        func add(_ new: [String]) {
            guard !new.isEmpty else { return }
            lock.lock()
            for path in new where !paths.contains(path) { paths.append(path) }
            lock.unlock()
        }
        var value: [String] { lock.lock(); defer { lock.unlock() }; return paths }
    }

    static func register() async {
        let metadata = ToolRegistry.ToolMetadata(
            name: toolName,
            category: .shell,
            permission: .executes,
            availability: .core,
            schema: ToolSchema(
                name: toolName,
                description: "Run a bounded Python or JavaScript script in the sandbox. Use call_tool(name, args) inside the script to invoke allowlisted coding tools through the normal permission/checkpoint path. Returns only the script's output, not the code.",
                parameters: .init(
                    properties: [
                        "language": .init(type: "string", description: "python or javascript.", enum: ["python", "javascript"]),
                        "code": .init(type: "string", description: "Script source to run. In JavaScript use await-less code; in Python standard library is available."),
                        "timeoutSeconds": .init(type: "integer", description: "Hard timeout in seconds. Default 30, max 120."),
                        "maxBytes": .init(type: "integer", description: "Max bytes of combined output to return. Default 16000.")
                    ],
                    required: ["language", "code"]
                )
            )
        )
        await ToolRegistry.shared.registerDynamicTool(metadata: metadata) { arguments, context in
            try await run(arguments: arguments, context: context)
        }
    }

    /// `URL.resolvingSymlinksInPath()` leaves `/var` alone on macOS; Seatbelt matches the
    /// kernel's `/private/var`, so canonicalize through POSIX realpath for the write fence.
    private static func canonical(_ url: URL) -> URL {
        var buffer = [CChar](repeating: 0, count: Int(PATH_MAX))
        if realpath(url.path, &buffer) != nil {
            return URL(fileURLWithPath: String(cString: buffer))
        }
        return url.standardizedFileURL
    }

    private static func isInside(_ path: String, _ root: String) -> Bool {
        path == root || path.hasPrefix(root.hasSuffix("/") ? root : root + "/")
    }

    private static func seatbeltProfile(writableRoots: [String], deniedRoots: [String]) -> String {
        func quote(_ value: String) -> String {
            "\"" + value.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
        }
        var lines = [
            "(version 1)",
            ";; VibeCode2 execute_code write fence",
            "(allow default)",
            "(deny file-write*)",
            "(deny file-write-create)"
        ]
        if !writableRoots.isEmpty {
            lines.append("(allow file-write*")
            for root in writableRoots { lines.append("  (subpath \(quote(root)))") }
            lines.append(")")
            lines.append("(allow file-write-create")
            for root in writableRoots { lines.append("  (subpath \(quote(root)))") }
            lines.append(")")
        }
        for root in deniedRoots {
            lines.append("(deny file-write* (subpath \(quote(root))))")
            lines.append("(deny file-write-create (subpath \(quote(root))))")
        }
        lines.append("(allow file-write-data")
        for device in ["/dev/null", "/dev/zero", "/dev/tty"] {
            lines.append("  (literal \(quote(device)))")
        }
        lines.append(")")
        return lines.joined(separator: "\n") + "\n"
    }

    private static func shellQuote(_ value: String) -> String {
        "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }

    private static func findExecutable(_ names: [String]) -> String? {
        let fm = FileManager.default
        let pathDirs = (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init)
        let extra = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
        for dir in pathDirs + extra {
            for name in names {
                let candidate = (dir as NSString).appendingPathComponent(name)
                if fm.isExecutableFile(atPath: candidate) { return candidate }
            }
        }
        return nil
    }

    private static func prelude(language: String, ipcDir: String) -> String {
        let escaped = ipcDir.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
        if language == "javascript" {
            return """
            const __vcFs = require('node:fs');
            const __vcPath = require('node:path');
            const __vcIpc = '\(escaped)';
            let __vcSeq = 0;
            function call_tool(name, args) {
              const id = `${process.pid}-${++__vcSeq}-${Math.random().toString(36).slice(2, 10)}`;
              const req = __vcPath.join(__vcIpc, `req-${id}.json`);
              const res = __vcPath.join(__vcIpc, `res-${id}.json`);
              const tmp = req + '.tmp';
              __vcFs.writeFileSync(tmp, JSON.stringify({ name, args: args || {} }));
              __vcFs.renameSync(tmp, req);
              const deadline = Date.now() + 60000;
              const sleeper = new Int32Array(new SharedArrayBuffer(4));
              while (Date.now() < deadline) {
                if (__vcFs.existsSync(res)) {
                  const parsed = JSON.parse(__vcFs.readFileSync(res, 'utf8'));
                  __vcFs.unlinkSync(res);
                  if (parsed.error) throw new Error(parsed.error);
                  return parsed.result;
                }
                Atomics.wait(sleeper, 0, 0, 20);
              }
              throw new Error('call_tool timed out: ' + name);
            }

            """
        }
        return """
        import os, json, time, uuid, pathlib
        _VC_IPC = pathlib.Path('\(escaped)')
        _VC_SEQ = 0
        def call_tool(name, args=None):
            global _VC_SEQ
            _VC_SEQ += 1
            _id = f"{os.getpid()}-{_VC_SEQ}-{uuid.uuid4().hex[:8]}"
            req = _VC_IPC / f"req-{_id}.json"
            res = _VC_IPC / f"res-{_id}.json"
            tmp = _VC_IPC / f"req-{_id}.tmp"
            tmp.write_text(json.dumps({"name": name, "args": args or {}}), encoding="utf-8")
            os.replace(tmp, req)
            deadline = time.time() + 60
            while time.time() < deadline:
                if res.exists():
                    parsed = json.loads(res.read_text(encoding="utf-8"))
                    try:
                        res.unlink()
                    except OSError:
                        pass
                    if parsed.get("error"):
                        raise RuntimeError(parsed["error"])
                    return parsed.get("result")
                time.sleep(0.02)
            raise TimeoutError("call_tool timed out: " + str(name))

        """
    }

    private static func run(arguments: ToolArguments, context: ToolContext) async throws -> ToolResult {
        let rawLanguage = try arguments.string("language").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let language: String
        switch rawLanguage {
        case "python", "python3", "py": language = "python"
        case "javascript", "js", "node": language = "javascript"
        default: throw ToolError.invalidArguments("language must be python or javascript")
        }
        let code = try arguments.string("code")
        guard !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw ToolError.invalidArguments("code must not be empty")
        }
        guard code.utf8.count <= 200_000 else {
            throw ToolError.invalidArguments("code is too large (max 200000 bytes)")
        }
        let timeout = TimeInterval(max(1, min(120, arguments.intOptional("timeoutSeconds") ?? 30)))
        let maxBytes = max(256, min(200_000, arguments.intOptional("maxBytes") ?? 16_000))
        let cwd = canonical(context.workingDirectory)

        let executable: String
        let extensionName: String
        if language == "python" {
            guard let python = findExecutable(["python3"]) else {
                return ToolResult(content: "execute_code: python3 was not found on this Mac.", isError: true)
            }
            executable = python
            extensionName = "py"
        } else {
            guard let node = findExecutable(["node"]) else {
                return ToolResult(content: "execute_code: node was not found on this Mac.", isError: true)
            }
            executable = node
            extensionName = "js"
        }

        let fm = FileManager.default
        let tempRoot = cwd
            .appendingPathComponent(".vibecoder", isDirectory: true)
            .appendingPathComponent(".tmp", isDirectory: true)
            .appendingPathComponent("execute-code-\(UUID().uuidString)", isDirectory: true)
        let ipcDir = tempRoot.appendingPathComponent("ipc", isDirectory: true)
        let scriptURL = tempRoot.appendingPathComponent("script.\(extensionName)", isDirectory: false)
        do {
            try fm.createDirectory(at: ipcDir, withIntermediateDirectories: true)
            let source = prelude(language: language, ipcDir: ipcDir.path) + code
            try source.write(to: scriptURL, atomically: true, encoding: .utf8)
        } catch {
            return ToolResult(content: "execute_code: could not prepare script: \(error.localizedDescription)", isError: true)
        }
        defer {
            try? fm.removeItem(at: tempRoot)
        }

        let command = "\(shellQuote(executable)) \(shellQuote(scriptURL.path))"
        let environment = ProcessInfo.processInfo.environment
        let outerSandbox = environment["VIBECODE2_SESSION_SANDBOX"] == "1"
        let sandboxDisabled = environment["VIBECODE2_SANDBOX_DISABLED"] == "1"
        var launchExecutable = "/bin/zsh"
        var launchArguments = ["-c", command]
        if !outerSandbox, !sandboxDisabled {
            let sandboxExec = "/usr/bin/sandbox-exec"
            guard fm.isExecutableFile(atPath: sandboxExec) else {
                return ToolResult(content: "execute_code: sandbox-exec is missing; refusing to run unsandboxed code.", isError: true)
            }
            var roots: [String] = [cwd.path]
            let tempCandidates: [String] = [
                "/tmp",
                "/private/tmp",
                "/private/var/folders",
                NSTemporaryDirectory()
            ]
            for raw in tempCandidates {
                let root = canonical(URL(fileURLWithPath: raw)).path
                guard !isInside(cwd.path, root) else { continue }
                if !roots.contains(root) { roots.append(root) }
            }
            var denied: [String] = []
            if let worktree = context.worktreeRoot, let project = context.projectRoot {
                let worktreePath = canonical(worktree).path
                let projectPath = canonical(project).path
                if worktreePath != projectPath { denied.append(projectPath) }
            }
            let profile = seatbeltProfile(writableRoots: roots, deniedRoots: denied)
            launchExecutable = sandboxExec
            launchArguments = ["-p", profile, "/bin/zsh", "-c", command]
        }

        let stop = Flag()
        let mutated = PathBox()
        let contextCopy = context
        let worker = Thread {
            let fm = FileManager.default
            while !stop.isStopped {
                guard let files = try? fm.contentsOfDirectory(
                    at: ipcDir,
                    includingPropertiesForKeys: nil,
                    options: [.skipsHiddenFiles]) else {
                    Thread.sleep(forTimeInterval: 0.01)
                    continue
                }
                let requests = files.filter { $0.lastPathComponent.hasPrefix("req-") && $0.pathExtension == "json" }
                for file in requests where !stop.isStopped {
                    let name = file.lastPathComponent
                    let id = String(name.dropFirst(4).dropLast(5))
                    defer { try? fm.removeItem(at: file) }
                    guard let data = try? Data(contentsOf: file),
                          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          let toolName = object["name"] as? String,
                          !toolName.isEmpty else {
                        writeResponse(ipcDir: ipcDir, id: id, payload: ["error": "Malformed tool request."])
                        continue
                    }
                    guard allowedRpcTools.contains(toolName) else {
                        writeResponse(ipcDir: ipcDir, id: id, payload: ["error": "Tool not allowed from execute_code: \(toolName)"])
                        continue
                    }
                    let argsObject = object["args"] as? [String: Any] ?? [:]
                    let toolArguments = ToolArguments(dictionary: argsObject)
                    let semaphore = DispatchSemaphore(value: 0)
                    let response = ResponseBox()
                    Task.detached {
                        do {
                            let result = try await ToolRegistry.shared.execute(
                                name: toolName,
                                arguments: toolArguments,
                                context: contextCopy)
                            response.set(
                                payload: result.isError ? ["error": result.content] : ["result": result.content],
                                mutated: result.mutatedPaths)
                        } catch {
                            response.set(payload: ["error": error.localizedDescription])
                        }
                        semaphore.signal()
                    }
                    semaphore.wait()
                    mutated.add(response.mutatedPaths)
                    writeResponse(ipcDir: ipcDir, id: id, payload: response.value)
                }
                Thread.sleep(forTimeInterval: 0.015)
            }
        }
        worker.name = "vibecode2-execute-code-rpc"
        worker.start()

        let snapshotRoot = DeskWorkspaceSnapshot.root(for: context)
        let snapshotBefore = await DeskWorkspaceSnapshot.captureBefore(root: snapshotRoot, context: context)
        let result = ShellRunner.run(
            executable: launchExecutable,
            arguments: launchArguments,
            workingDirectory: cwd,
            timeout: timeout,
            shouldCancel: { Task.isCancelled },
            cancellationNote: { AgentCancellation.shellNote(for: context.conversationID) })
        let snapshotAfter = DeskWorkspaceSnapshot.listFiles(root: snapshotRoot)
        await DeskWorkspaceSnapshot.recordCreated(after: snapshotAfter, before: snapshotBefore, context: context)
        stop.stop()

        var combined = result.stdout
        if !result.stderr.isEmpty { combined += "\n--- stderr ---\n" + result.stderr }
        combined = OutputBudget.trim(combined, maxBytes: maxBytes)
        let cancelled = result.exitCode == 130 || AgentCancellation.shellNoteContainsCancelled(combined)
        let header = "execute_code \(language) [seatbelt: \(sandboxDisabled ? "off" : "on")] [exit \(result.exitCode)]\n"
        return ToolResult(
            content: header + combined,
            isError: result.exitCode != 0 || cancelled,
            mutatedPaths: mutated.value)
    }

    private static func writeResponse(ipcDir: URL, id: String, payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return }
        let target = ipcDir.appendingPathComponent("res-\(id).json")
        let temp = ipcDir.appendingPathComponent("res-\(id).tmp")
        try? data.write(to: temp, options: .atomic)
        try? FileManager.default.moveItem(at: temp, to: target)
    }
}
