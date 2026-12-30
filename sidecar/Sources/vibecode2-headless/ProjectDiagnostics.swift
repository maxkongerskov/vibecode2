import AgentCore
import Foundation

/// Model-callable project diagnostics: runs the project's own fast check command inside the
/// session workspace (TypeScript `tsc --noEmit`, Python syntax compile, or Swift package build),
/// returns capped file:line diagnostics, and never escapes the project/worktree root. It carries
/// `.executes` permission, so Plan refuses it and Ask/Auto route through the normal approval desk.
struct ProjectDiagnosticsTool: Tool {
    static let name = "project_diagnostics"
    static let category: ToolCategory = .debug
    static let permission: ToolPermission = .executes
    static let availability: ToolAvailability = .core

    static let schema = ToolSchema(
        name: name,
        description: """
        Run a bounded project diagnostics check in the open project/worktree: TypeScript \
        `tsc --noEmit` when tsconfig.json and a local node_modules/.bin/tsc exist; Python \
        syntax compile of project .py files (or selected files); or `swift build` for a \
        Package.swift project. Auto picks the project type in that order. Returns capped, \
        project-relative file:line diagnostics with an explicit truncation notice. \
        Requires execution permission (blocked in Plan mode; Ask/Auto prompt once).
        """,
        parameters: .init(
            properties: [
                "language": .init(
                    type: "string",
                    description: "auto (default), typescript, python, or swift.",
                    enum: ["auto", "typescript", "python", "swift"]),
                "files": .init(
                    type: "string",
                    description: "Optional project-relative files to check (Python); paths outside the project/worktree are rejected.",
                    items: .init(type: "string")),
                "timeoutSeconds": .init(
                    type: "integer",
                    description: "Hard timeout per check in seconds. Default 20, max 60."),
                "maxDiagnostics": .init(
                    type: "integer",
                    description: "Max diagnostics returned. Default 40, max 100."),
                "maxBytes": .init(
                    type: "integer",
                    description: "Max output bytes. Default 12000, max 40000."),
            ])
    )

    init() {}

    func execute(arguments: ToolArguments, context: ToolContext) async throws -> ToolResult {
        try await ProjectDiagnosticsRunner.run(arguments: arguments, context: context)
    }
}

enum ProjectDiagnosticsRunner {
    private static let defaultTimeout: TimeInterval = 20
    private static let maxTimeout: TimeInterval = 60
    private static let defaultMaxDiagnostics = 40
    private static let maxDiagnosticsLimit = 100
    private static let defaultMaxBytes = 12_000
    private static let maxBytesLimit = 40_000
    private static let maxPythonFiles = 40
    private static let maxScanPythonFiles = 5_000
    private static let skippedDirectories: Set<String> = [
        ".git", "node_modules", ".build", ".vibecoder", "__pycache__",
        ".venv", "venv", "dist", "build", "target"
    ]

    private struct Diagnostic {
        let file: String
        let line: Int
        let column: Int?
        let severity: String
        let code: String?
        let message: String
    }

    private struct CheckOutcome {
        let label: String
        let command: String
        let exitCode: Int32
        let timedOut: Bool
        let cancelled: Bool
        let diagnostics: [Diagnostic]
        let rawOutput: String
        let note: String?
    }

    private enum CheckKind: String {
        case typescript = "typescript"
        case python = "python"
        case swift = "swift"

        var label: String {
            switch self {
            case .typescript: return "typescript (tsc --noEmit)"
            case .python: return "python (syntax compile)"
            case .swift: return "swift (swift build)"
            }
        }
    }

    /* ── Path safety ─────────────────────────────────────────────────────────── */

    /// Canonicalize through realpath so /var vs /private/var and symlinks agree with Seatbelt.
    private static func canonical(_ url: URL) -> URL {
        var buffer = [CChar](repeating: 0, count: Int(PATH_MAX))
        if realpath(url.path, &buffer) != nil {
            return URL(fileURLWithPath: String(cString: buffer))
        }
        return url.standardizedFileURL
    }

    private static func isInside(_ path: String, root: String) -> Bool {
        path == root || path.hasPrefix(root.hasSuffix("/") ? root : root + "/")
    }

    private static func relativePath(_ path: String, root: String) -> String {
        guard path.hasPrefix(root) else { return path }
        let start = path.index(path.startIndex, offsetBy: root.count)
        var relative = String(path[start...])
        while relative.hasPrefix("/") { relative.removeFirst() }
        return relative.isEmpty ? "." : relative
    }

    private static func normalizeFile(_ raw: String, root: URL) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("/") else {
            return trimmed.replacingOccurrences(of: "\\", with: "/")
        }
        let resolved = canonical(URL(fileURLWithPath: trimmed))
        if isInside(resolved.path, root: root.path) {
            return relativePath(resolved.path, root: root.path)
        }
        let standardized = URL(fileURLWithPath: trimmed).standardizedFileURL
        if isInside(standardized.path, root: root.path) {
            return relativePath(standardized.path, root: root.path)
        }
        return trimmed
    }

    private static func findExecutable(_ names: [String]) -> String? {
        let fm = FileManager.default
        let pathDirs = (ProcessInfo.processInfo.environment["PATH"] ?? "")
            .split(separator: ":").map(String.init)
        let extra = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
        for dir in pathDirs + extra {
            for name in names {
                let candidate = (dir as NSString).appendingPathComponent(name)
                if fm.isExecutableFile(atPath: candidate) { return candidate }
            }
        }
        return nil
    }

    private static func localTsc(_ root: URL) -> String? {
        let bin = root.appendingPathComponent("node_modules/.bin/tsc").path
        return FileManager.default.isExecutableFile(atPath: bin) ? bin : nil
    }

    /* ── Entry point ─────────────────────────────────────────────────────────── */

    static func run(arguments: ToolArguments, context: ToolContext) async throws -> ToolResult {
        let workspace = PathConfinement.usableWorkspaceRoot(
            worktree: context.worktreeRoot, project: context.projectRoot)
            ?? PathConfinement.usableWorkspaceRoot(context.workingDirectory)
        guard let workspace else {
            return ToolResult(content: "project_diagnostics: no usable project/worktree root is open.", isError: true)
        }
        let root = canonical(workspace)

        let rawLanguage = (arguments.stringOptional("language") ?? "auto")
            .trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let requested: CheckKind?
        switch rawLanguage {
        case "", "auto": requested = nil
        case "typescript", "ts", "tsc": requested = .typescript
        case "python", "py", "python3": requested = .python
        case "swift": requested = .swift
        default:
            return ToolResult(
                content: "project_diagnostics: unknown language '\(rawLanguage)'. Use auto, typescript, python, or swift.",
                isError: true)
        }

        let timeout = TimeInterval(max(1, min(Int(maxTimeout), arguments.intOptional("timeoutSeconds") ?? Int(defaultTimeout))))
        let maxDiagnostics = max(1, min(maxDiagnosticsLimit, arguments.intOptional("maxDiagnostics") ?? defaultMaxDiagnostics))
        let maxBytes = max(256, min(maxBytesLimit, arguments.intOptional("maxBytes") ?? defaultMaxBytes))
        let kinds = requested.map { [$0] } ?? autoDetectedKinds(root: root)
        guard !kinds.isEmpty else {
            return ToolResult(
                content: "project_diagnostics: no supported check found (need tsconfig.json + node_modules/.bin/tsc, .py files, or Package.swift in the project root).",
                isError: true)
        }

        var pythonFiles: [String] = []
        var pythonNote: String?
        if kinds.contains(.python) {
            let requestedFiles = arguments.stringArray("files")
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            if !requestedFiles.isEmpty {
                let validated = validateRequestedFiles(requestedFiles, root: root)
                if let error = validated.error {
                    return ToolResult(content: "project_diagnostics: \(error)", isError: true)
                }
                if validated.files.count > maxPythonFiles {
                    pythonFiles = Array(validated.files.prefix(maxPythonFiles))
                    pythonNote = "… [truncated: checked first \(pythonFiles.count) of \(validated.files.count) requested Python files] …"
                } else {
                    pythonFiles = validated.files
                }
            } else {
                let discovered = discoverPythonFiles(root: root)
                pythonFiles = Array(discovered.files.prefix(maxPythonFiles))
                if discovered.total > maxPythonFiles {
                    pythonNote = "… [truncated: checked first \(pythonFiles.count) of \(discovered.total) Python files] …"
                }
            }
        }

        var sections: [String] = []
        var anyFailure = false
        for kind in kinds {
            let outcome = runCheck(
                kind: kind,
                root: root,
                pythonFiles: pythonFiles,
                pythonNote: pythonNote,
                timeout: timeout)
            anyFailure = anyFailure || outcome.exitCode != 0 || outcome.timedOut || outcome.cancelled
            sections.append(formatOutcome(outcome, maxDiagnostics: maxDiagnostics, timeout: timeout))
        }
        let body = OutputBudget.trim(sections.joined(separator: "\n\n"), maxBytes: maxBytes)
        // Python diagnostics cover exactly the selected, bounded list. A green
        // section or truncated report cannot establish a project-wide pass.
        var extras: [String: String] = [:]
        if kinds == [.python] {
            extras["diagnostics_files"] = String(decoding: try JSONEncoder().encode(pythonFiles), as: UTF8.self)
        } else if kinds == [.swift] || kinds == [.typescript] {
            extras["diagnostics_project"] = kinds == [.swift] ? "swift" : "typescript"
        }
        return ToolResult(content: body, isError: anyFailure, extras: extras)
    }

    private static func autoDetectedKinds(root: URL) -> [CheckKind] {
        let fm = FileManager.default
        let hasTsconfig = fm.fileExists(atPath: root.appendingPathComponent("tsconfig.json").path)
        if hasTsconfig, localTsc(root) != nil { return [.typescript] }
        if fm.fileExists(atPath: root.appendingPathComponent("Package.swift").path) { return [.swift] }
        if discoverPythonFiles(root: root).total > 0 { return [.python] }
        if hasTsconfig { return [.typescript] }
        return []
    }

    /* ── File selection ──────────────────────────────────────────────────────── */

    private static func validateRequestedFiles(_ rawFiles: [String], root: URL) -> (files: [String], error: String?) {
        var files: [String] = []
        var seen = Set<String>()
        let fm = FileManager.default
        for raw in rawFiles {
            guard raw.count <= 500 else { return ([], "a file path is too long (max 500 characters).") }
            guard !raw.contains("\0") else { return ([], "a file path contains a NUL byte.") }
            let resolved = canonical(vibeResolvedPath(raw, base: root))
            guard isInside(resolved.path, root: root.path) else {
                return ([], "path '\(raw)' is outside the project/worktree root; refusing to check it.")
            }
            var isDirectory: ObjCBool = false
            guard fm.fileExists(atPath: resolved.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
                return ([], "file '\(raw)' does not exist inside the project.")
            }
            guard seen.insert(resolved.path).inserted else { continue }
            files.append(relativePath(resolved.path, root: root.path))
        }
        return (files, nil)
    }

    private static func discoverPythonFiles(root: URL) -> (files: [String], total: Int) {
        let fm = FileManager.default
        let keys: [URLResourceKey] = [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey]
        guard let enumerator = fm.enumerator(
            at: root,
            includingPropertiesForKeys: keys,
            options: [.skipsHiddenFiles, .skipsPackageDescendants]) else {
            return ([], 0)
        }
        var found: [String] = []
        var total = 0
        for case let url as URL in enumerator {
            guard let values = try? url.resourceValues(forKeys: Set(keys)) else { continue }
            if values.isDirectory == true {
                if skippedDirectories.contains(url.lastPathComponent) {
                    enumerator.skipDescendants()
                }
                continue
            }
            guard values.isRegularFile == true, values.isSymbolicLink != true,
                  url.pathExtension.lowercased() == "py" else { continue }
            let canonicalURL = canonical(url)
            guard isInside(canonicalURL.path, root: root.path) else { continue }
            total += 1
            if found.count < maxScanPythonFiles {
                found.append(relativePath(canonicalURL.path, root: root.path))
            }
        }
        return (found.sorted(), total)
    }

    /* ── Checks ──────────────────────────────────────────────────────────────── */

    private static func runCheck(
        kind: CheckKind,
        root: URL,
        pythonFiles: [String],
        pythonNote: String?,
        timeout: TimeInterval
    ) -> CheckOutcome {
        switch kind {
        case .typescript:
            return runTypeScript(root: root, timeout: timeout)
        case .python:
            return runPython(root: root, files: pythonFiles, note: pythonNote, timeout: timeout)
        case .swift:
            return runSwift(root: root, timeout: timeout)
        }
    }

    private static func runTypeScript(root: URL, timeout: TimeInterval) -> CheckOutcome {
        let fm = FileManager.default
        let label = CheckKind.typescript.label
        let command = "tsc --noEmit --pretty false --incremental false"
        guard fm.fileExists(atPath: root.appendingPathComponent("tsconfig.json").path) else {
            return failure(label: label, command: command, message: "Error: tsconfig.json not found in the project root.")
        }
        guard let tsc = localTsc(root) else {
            return failure(
                label: label,
                command: command,
                message: "Error: TypeScript is not installed in this project (node_modules/.bin/tsc).")
        }
        let started = Date()
        let result = ShellRunner.run(
            executable: tsc,
            arguments: ["--noEmit", "--pretty", "false", "--incremental", "false"],
            workingDirectory: root,
            timeout: timeout,
            shouldCancel: { Task.isCancelled })
        let elapsed = Date().timeIntervalSince(started)
        let raw = combinedOutput(result)
        return CheckOutcome(
            label: label,
            command: command,
            exitCode: result.exitCode,
            timedOut: elapsed >= timeout - 0.1 && result.exitCode != 0 && result.exitCode != 130,
            cancelled: result.exitCode == 130,
            diagnostics: parseTsc(raw, root: root),
            rawOutput: raw,
            note: nil)
    }

    private static func runPython(
        root: URL,
        files: [String],
        note: String?,
        timeout: TimeInterval
    ) -> CheckOutcome {
        let label = CheckKind.python.label
        let command = "python3 -B -c <syntax-check> (\(files.count) file\(files.count == 1 ? "" : "s"))"
        guard !files.isEmpty else {
            return CheckOutcome(
                label: label, command: command, exitCode: 0, timedOut: false, cancelled: false,
                diagnostics: [], rawOutput: "No Python files found in the project.", note: note)
        }
        guard let python = findExecutable(["python3"]) else {
            return failure(label: label, command: command, message: "Error: python3 was not found on this Mac.")
        }
        let script = """
        import sys
        bad = 0
        for path in sys.argv[1:]:
            try:
                with open(path, "rb") as handle:
                    source = handle.read()
                compile(source, path, "exec")
            except SyntaxError as error:
                bad += 1
                line = error.lineno or 1
                column = error.offset or 1
                print("%s:%d:%d: error: %s" % (path, line, column, error.msg))
            except Exception as error:
                bad += 1
                print("%s:1:1: error: %s" % (path, error))
        sys.exit(1 if bad else 0)
        """
        let started = Date()
        let result = ShellRunner.run(
            executable: python,
            arguments: ["-B", "-c", script] + files,
            workingDirectory: root,
            timeout: timeout,
            shouldCancel: { Task.isCancelled })
        let elapsed = Date().timeIntervalSince(started)
        let raw = combinedOutput(result)
        return CheckOutcome(
            label: label,
            command: command,
            exitCode: result.exitCode,
            timedOut: elapsed >= timeout - 0.1 && result.exitCode != 0 && result.exitCode != 130,
            cancelled: result.exitCode == 130,
            diagnostics: parsePython(raw, root: root),
            rawOutput: raw,
            note: note)
    }

    private static func runSwift(root: URL, timeout: TimeInterval) -> CheckOutcome {
        let fm = FileManager.default
        let label = CheckKind.swift.label
        let command = "swift build --package-path . --scratch-path <temp> --disable-automatic-resolution"
        guard fm.fileExists(atPath: root.appendingPathComponent("Package.swift").path) else {
            return failure(label: label, command: command, message: "Error: Package.swift not found in the project root.")
        }
        guard let swift = findExecutable(["swift"]) else {
            return failure(label: label, command: command, message: "Error: swift was not found on this Mac.")
        }
        let tempRoot = root
            .appendingPathComponent(".vibecoder", isDirectory: true)
            .appendingPathComponent(".tmp", isDirectory: true)
            .appendingPathComponent("diagnostics-\(UUID().uuidString)", isDirectory: true)
        let scratch = tempRoot.appendingPathComponent("scratch", isDirectory: true)
        let cache = tempRoot.appendingPathComponent("cache", isDirectory: true)
        do {
            try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
            try fm.createDirectory(at: cache, withIntermediateDirectories: true)
        } catch {
            return failure(
                label: label, command: command,
                message: "Error: could not prepare a temporary Swift scratch directory: \(error.localizedDescription)")
        }
        defer { try? fm.removeItem(at: tempRoot) }
        let started = Date()
        let result = ShellRunner.run(
            executable: swift,
            arguments: [
                "build",
                "--package-path", root.path,
                "--scratch-path", scratch.path,
                "--cache-path", cache.path,
                "--disable-automatic-resolution",
                "--disable-dependency-cache"
            ],
            workingDirectory: root,
            timeout: timeout,
            shouldCancel: { Task.isCancelled })
        let elapsed = Date().timeIntervalSince(started)
        let raw = combinedOutput(result)
        return CheckOutcome(
            label: label,
            command: command,
            exitCode: result.exitCode,
            timedOut: elapsed >= timeout - 0.1 && result.exitCode != 0 && result.exitCode != 130,
            cancelled: result.exitCode == 130,
            diagnostics: parseSwift(raw, root: root),
            rawOutput: raw,
            note: nil)
    }

    private static func combinedOutput(_ result: ShellResult) -> String {
        var combined = result.stdout
        if !result.stderr.isEmpty {
            combined += (combined.isEmpty ? "" : "\n") + result.stderr
        }
        return combined
    }

    private static func failure(label: String, command: String, message: String) -> CheckOutcome {
        CheckOutcome(
            label: label, command: command, exitCode: 1, timedOut: false, cancelled: false,
            diagnostics: [], rawOutput: message, note: nil)
    }

    /* ── Parsing ─────────────────────────────────────────────────────────────── */

    private static func parseTsc(_ output: String, root: URL) -> [Diagnostic] {
        let patterns = [
            #"^(.+?)\((\d+),(\d+)\):\s+(error|warning|info)\s+(TS\d+):\s+(.*)$"#,
            #"^(.+?):(\d+):(\d+)\s*-\s*(error|warning|info)\s+(TS\d+):\s+(.*)$"#
        ]
        var diagnostics: [Diagnostic] = []
        var seen = Set<String>()
        for rawLine in output.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = String(rawLine).trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            let ns = line as NSString
            for pattern in patterns {
                guard let regex = try? NSRegularExpression(pattern: pattern) else { continue }
                guard let match = regex.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) else { continue }
                let file = normalizeFile(ns.substring(with: match.range(at: 1)), root: root)
                let lineNo = Int(ns.substring(with: match.range(at: 2))) ?? 1
                let column = Int(ns.substring(with: match.range(at: 3)))
                let severity = ns.substring(with: match.range(at: 4))
                let code = ns.substring(with: match.range(at: 5))
                let message = ns.substring(with: match.range(at: 6)).trimmingCharacters(in: .whitespaces)
                let key = "\(file):\(lineNo):\(column ?? 0):\(severity):\(message)"
                if seen.insert(key).inserted {
                    diagnostics.append(Diagnostic(
                        file: file, line: lineNo, column: column,
                        severity: severity, code: code, message: message))
                }
                break
            }
        }
        return diagnostics
    }

    private static func parsePython(_ output: String, root: URL) -> [Diagnostic] {
        let pattern = #"^(.+?):(\d+):(\d+):\s+(error|warning|info):\s+(.*)$"#
        let regex = try? NSRegularExpression(pattern: pattern)
        var diagnostics: [Diagnostic] = []
        var seen = Set<String>()
        for rawLine in output.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = String(rawLine).trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            let ns = line as NSString
            guard let regex,
                  let match = regex.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) else { continue }
            let file = normalizeFile(ns.substring(with: match.range(at: 1)), root: root)
            let lineNo = Int(ns.substring(with: match.range(at: 2))) ?? 1
            let column = Int(ns.substring(with: match.range(at: 3)))
            let severity = ns.substring(with: match.range(at: 4))
            let message = ns.substring(with: match.range(at: 5)).trimmingCharacters(in: .whitespaces)
            let key = "\(file):\(lineNo):\(column ?? 0):\(severity):\(message)"
            if seen.insert(key).inserted {
                diagnostics.append(Diagnostic(
                    file: file, line: lineNo, column: column,
                    severity: severity, code: nil, message: message))
            }
        }
        return diagnostics
    }

    private static func parseSwift(_ output: String, root: URL) -> [Diagnostic] {
        let pattern = #"^(.+?):(\d+):(\d+):\s+(error|warning):\s+(.*)$"#
        let regex = try? NSRegularExpression(pattern: pattern)
        var diagnostics: [Diagnostic] = []
        var seen = Set<String>()
        for rawLine in output.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = String(rawLine).trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            let ns = line as NSString
            guard let regex,
                  let match = regex.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) else { continue }
            let file = normalizeFile(ns.substring(with: match.range(at: 1)), root: root)
            let lineNo = Int(ns.substring(with: match.range(at: 2))) ?? 1
            let column = Int(ns.substring(with: match.range(at: 3)))
            let severity = ns.substring(with: match.range(at: 4))
            let message = ns.substring(with: match.range(at: 5)).trimmingCharacters(in: .whitespaces)
            let key = "\(file):\(lineNo):\(column ?? 0):\(severity):\(message)"
            if seen.insert(key).inserted {
                diagnostics.append(Diagnostic(
                    file: file, line: lineNo, column: column,
                    severity: severity, code: nil, message: message))
            }
        }
        return diagnostics
    }

    /* ── Formatting ──────────────────────────────────────────────────────────── */

    private static func formatDiagnostic(_ diagnostic: Diagnostic) -> String {
        var location = "\(diagnostic.file):\(diagnostic.line)"
        if let column = diagnostic.column { location += ":\(column)" }
        let code = diagnostic.code.map { " \($0)" } ?? ""
        return "\(location): \(diagnostic.severity)\(code): \(diagnostic.message)"
    }

    private static func formatOutcome(_ outcome: CheckOutcome, maxDiagnostics: Int, timeout: TimeInterval) -> String {
        var header = "project_diagnostics [\(outcome.label)]\n$ \(outcome.command)\n[exit \(outcome.exitCode)]"
        if outcome.timedOut { header += " [timed out after \(Int(timeout))s]" }
        if outcome.cancelled { header += " [cancelled]" }
        var lines = [header]

        if !outcome.diagnostics.isEmpty {
            let shown = Array(outcome.diagnostics.prefix(maxDiagnostics))
            lines.append(contentsOf: shown.map(formatDiagnostic))
            if outcome.diagnostics.count > shown.count {
                lines.append("… [diagnostics truncated: showing \(shown.count) of \(outcome.diagnostics.count) problems; fix these and re-run, or raise maxDiagnostics] …")
            }
            if let note = outcome.note { lines.append(note) }
        } else {
            let raw = outcome.rawOutput.trimmingCharacters(in: .whitespacesAndNewlines)
            if !raw.isEmpty {
                lines.append(raw)
                if let note = outcome.note { lines.append(note) }
            } else if let note = outcome.note {
                lines.append(note)
            } else if outcome.exitCode == 0 {
                lines.append("No diagnostics.")
            } else {
                lines.append("Check failed with exit \(outcome.exitCode).")
            }
        }
        return lines.joined(separator: "\n")
    }
}
