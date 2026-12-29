import AppKit
import Foundation
import VibeCode2Protocol

/// A stdio MCP proxy placed between AgentCore and an MCP server. It is deliberately a separate
/// executable mode of the sidecar so the pinned AgentCore checkout stays untouched.
///
/// Modes:
///   • computer use (`--cua-proxy`): enforce VibeCode2's per-app computer-use policy before
///     forwarding any `tools/call` (`apps` selection, `computer` actions, and `browser` targeting),
///     add the Codex-style confirmation-policy / app-identity metadata, and append a local audit
///     line for allowed and denied calls;
///   • generic stdio MCP (`--mcp-proxy`): forward calls unchanged while bounding huge tool text
///     output, refusing an immediate identical failed retry, and optionally auditing decisions.
enum CuaProxy {
    enum Mode {
        case computerUse
        case generic
    }

    /// Thread-safe request/response correlation for the proxy's repeat-failure guard.
    private final class Tracker: @unchecked Sendable {
        private let lock = NSLock()
        private var pending: [String: String] = [:]
        private var lastFailure: (signature: String, message: String)?

        private func key(_ id: Any?) -> String? {
            guard let id else { return nil }
            if let number = id as? NSNumber { return number.stringValue }
            if let text = id as? String { return text }
            return String(describing: id)
        }

        func repeatRefusal(signature: String) -> String? {
            lock.lock()
            defer { lock.unlock() }
            guard let lastFailure, lastFailure.signature == signature else { return nil }
            return lastFailure.message
        }

        func register(id: Any?, signature: String) {
            guard let key = key(id) else { return }
            lock.lock()
            pending[key] = signature
            lock.unlock()
        }

        func recordLocalFailure(signature: String, message: String) {
            lock.lock()
            lastFailure = (signature, message)
            lock.unlock()
        }

        /// Records the tool-call outcome and returns a bounded rewrite of the response line
        /// (without trailing newline) when its text content was too large, or nil to pass through.
        func observe(_ line: Data, maxOutputBytes: Int, failureFallback: String) -> String? {
            guard let object = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any],
                  let responseKey = key(object["id"]),
                  let signature = pending.removeValue(forKey: responseKey) else { return nil }
            let result = object["result"] as? [String: Any]
            let error = object["error"] as? [String: Any]
            let isError = (result?["isError"] as? Bool == true) || error != nil
            lock.lock()
            if isError {
                let content = (result?["content"] as? [[String: Any]] ?? [])
                    .compactMap { $0["text"] as? String }
                    .joined(separator: " ")
                let message = SecretRedactor.redact(!content.isEmpty
                    ? content
                    : (error?["message"] as? String ?? failureFallback))
                let oneLine = message
                    .replacingOccurrences(of: "\n", with: " ")
                    .split(whereSeparator: { $0 == " " || $0 == "\t" })
                    .joined(separator: " ")
                lastFailure = (signature, String(oneLine.prefix(240)))
            } else {
                lastFailure = nil
            }
            lock.unlock()
            guard let bounded = MCPOutputBudget.boundToolResult(object, maxBytes: maxOutputBytes) else {
                return nil
            }
            return CuaProxy.encode(bounded)
        }
    }

    private struct Target {
        let label: String
        let identifiers: Set<String>
    }

    private struct Decision {
        let allowed: Bool
        let reason: String?
        let target: Target?
    }

    private final class OutputRelay: @unchecked Sendable {
        private let lock = NSLock()
        private var pending = Data()
        private let tracker: Tracker
        private let done: DispatchSemaphore
        private let maxOutputBytes: Int
        private let failureFallback: String

        init(
            tracker: Tracker,
            done: DispatchSemaphore,
            maxOutputBytes: Int,
            failureFallback: String
        ) {
            self.tracker = tracker
            self.done = done
            self.maxOutputBytes = maxOutputBytes
            self.failureFallback = failureFallback
        }

        private func writeLine(_ lineData: Data, originalPacket: Data) {
            if let rewritten = tracker.observe(
                lineData,
                maxOutputBytes: maxOutputBytes,
                failureFallback: failureFallback),
               let data = (rewritten + "\n").data(using: .utf8) {
                FileHandle.standardOutput.write(data)
            } else {
                FileHandle.standardOutput.write(originalPacket)
            }
        }

        func consume(_ chunk: Data) {
            lock.lock()
            defer { lock.unlock() }
            if chunk.isEmpty {
                if !pending.isEmpty {
                    writeLine(pending, originalPacket: pending)
                    pending = Data()
                }
                done.signal()
                return
            }
            pending.append(chunk)
            while let newline = pending.firstIndex(of: 0x0a) {
                let endOffset = newline - pending.startIndex
                let lineData = Data(pending.prefix(endOffset))
                let packet = Data(pending.prefix(endOffset + 1))
                writeLine(lineData, originalPacket: packet)
                pending = Data(pending.dropFirst(endOffset + 1))
            }
        }
    }

    static func run(arguments: [String], mode: Mode = .computerUse) -> Int32 {
        guard let separator = arguments.firstIndex(of: "--"), separator + 1 < arguments.count else {
            let label = mode == .computerUse ? "vibecode2-cua-proxy" : "vibecode2-mcp-proxy"
            FileHandle.standardError.write(Data("\(label): missing command after --\n".utf8))
            return 2
        }
        let command = arguments[separator + 1]
        let childArguments = Array(arguments[(separator + 2)...])
        let environment = ProcessInfo.processInfo.environment
        let policy = decodePolicy(environment["VIBECODE2_CUA_POLICY"])
        let auditPath = mode == .computerUse
            ? environment["VIBECODE2_CUA_AUDIT"]
            : environment["VIBECODE2_MCP_AUDIT"]
        let maxOutputBytes = MCPOutputBudget.limit(environment["VIBECODE2_MCP_MAX_OUTPUT_BYTES"])
        let failureFallback = mode == .computerUse ? "CUA tool call failed" : "MCP tool call failed"
        auditEvent(auditPath, tool: "_proxy", app: command, decision: "start", reason: childArguments.joined(separator: " "))

        let process = Process()
        let expanded = (command as NSString).expandingTildeInPath
        if expanded.hasPrefix("/") {
            process.executableURL = URL(fileURLWithPath: expanded)
            process.arguments = childArguments
        } else {
            process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            process.arguments = [expanded] + childArguments
        }
        process.environment = environment

        let inputPipe = Pipe()
        let outputPipe = Pipe()
        process.standardInput = inputPipe
        process.standardOutput = outputPipe
        process.standardError = FileHandle.standardError

        do {
            try process.run()
        } catch {
            let label = mode == .computerUse ? "vibecode2-cua-proxy" : "vibecode2-mcp-proxy"
            FileHandle.standardError.write(Data("\(label): could not launch \(command): \(error)\n".utf8))
            return 127
        }

        // Copy child stdout to our stdout, rewriting only tool-call responses whose text
        // output exceeds the budget. MCP framing is one JSON object per line; passing
        // untouched packets through avoids re-encoding responses (including image payloads).
        let tracker = Tracker()
        let outputDone = DispatchSemaphore(value: 0)
        let relay = OutputRelay(
            tracker: tracker,
            done: outputDone,
            maxOutputBytes: maxOutputBytes,
            failureFallback: failureFallback)
        let reader = outputPipe.fileHandleForReading
        reader.readabilityHandler = { handle in
            let chunk = handle.availableData
            relay.consume(chunk)
            if chunk.isEmpty { handle.readabilityHandler = nil }
        }

        var selectedApp: Target?
        let input = inputPipe.fileHandleForWriting
        while let line = readLine(strippingNewline: true) {
            if line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
            let (outgoing, localReply) = processLine(
                line,
                mode: mode,
                policy: policy,
                selectedApp: &selectedApp,
                auditPath: auditPath,
                tracker: tracker)
            if let localReply, let data = (localReply + "\n").data(using: .utf8) {
                FileHandle.standardOutput.write(data)
            }
            guard let outgoing, let data = (outgoing + "\n").data(using: .utf8) else { continue }
            input.write(data)
        }
        try? input.close()
        process.waitUntilExit()
        _ = outputDone.wait(timeout: .now() + 2)
        return process.terminationStatus
    }

    // MARK: - JSON-RPC interception

    private static func callSignature(tool: String, arguments: [String: Any]) -> String {
        let canonical: String
        if JSONSerialization.isValidJSONObject(arguments),
           let data = try? JSONSerialization.data(withJSONObject: arguments, options: [.sortedKeys]),
           let text = String(data: data, encoding: .utf8) {
            canonical = text
        } else {
            canonical = String(describing: arguments)
        }
        return "\(tool)\0\(canonical)"
    }

    private static func localErrorReply(id: Any?, reason: String) -> String? {
        let response: [String: Any] = [
            "jsonrpc": "2.0",
            "id": id ?? NSNull(),
            "result": [
                "isError": true,
                "content": [[
                    "type": "text",
                    "text": reason
                ]]
            ]
        ]
        return encode(response)
    }

    private static func processLine(
        _ line: String,
        mode: Mode,
        policy: ProtocolV0.ComputerUseSettings,
        selectedApp: inout Target?,
        auditPath: String?,
        tracker: Tracker
    ) -> (toChild: String?, toClient: String?) {
        guard let data = line.data(using: .utf8),
              var message = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              (message["method"] as? String) == "tools/call",
              var params = message["params"] as? [String: Any],
              let tool = params["name"] as? String else {
            return (line, nil)
        }
        let arguments = (params["arguments"] as? [String: Any]) ?? [:]
        let signature = callSignature(tool: tool, arguments: arguments)
        if let lastMessage = tracker.repeatRefusal(signature: signature) {
            let label = mode == .computerUse ? "cua_driver" : "MCP"
            let reason = "Refusing to repeat the identical \(label) `\(tool)` call that just failed. Last error: \(lastMessage). Take a fresh observation or change the action instead."
            auditEvent(auditPath, tool: tool, app: "", decision: "deny", reason: reason)
            return (nil, localErrorReply(id: message["id"], reason: reason))
        }
        if mode == .generic {
            auditEvent(auditPath, tool: tool, app: "", decision: "allow", reason: "")
            tracker.register(id: message["id"], signature: signature)
            return (line, nil)
        }
        let decision = evaluate(
            tool: tool,
            arguments: arguments,
            policy: policy,
            selectedApp: &selectedApp)

        if !decision.allowed {
            audit(auditPath, tool: tool, decision: decision)
            let reason = decision.reason ?? "denied by VibeCode2 computer-use policy"
            let text = "Denied by VibeCode2 computer-use policy: \(reason). Change Settings → Computer → App access policy if this app should be allowed."
            tracker.recordLocalFailure(signature: signature, message: text)
            return (nil, localErrorReply(id: message["id"], reason: text))
        }

        audit(auditPath, tool: tool, decision: decision)
        var meta = (params["_meta"] as? [String: Any]) ?? [:]
        var appMeta: [String: Any] = [
            "decision": "allow",
            "defaultAppAccess": policy.defaultAppAccess.rawValue
        ]
        if let target = decision.target {
            appMeta["app"] = target.label
        }
        meta["vibecode2/computerUse"] = appMeta
        // Codex-compatible surface for runtimes that read confirmation policies from MCP
        // request metadata. cua-driver ignores unknown `_meta` keys.
        meta["confirmation_policies"] = ["computer_use": "allow"]
        params["_meta"] = meta
        message["params"] = params
        tracker.register(id: message["id"], signature: signature)
        return (encode(message), nil)
    }

    private static func encode(_ object: [String: Any]) -> String? {
        guard JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes]),
              let text = String(data: data, encoding: .utf8) else { return nil }
        return text.replacingOccurrences(of: "\n", with: " ")
    }

    // MARK: - Policy evaluation

    private static func evaluate(
        tool: String,
        arguments: [String: Any],
        policy: ProtocolV0.ComputerUseSettings,
        selectedApp: inout Target?
    ) -> Decision {
        switch tool {
        case "apps":
            if let launch = arguments["launch"] as? String, !launch.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let target = target(forApp: launch)
                let decision = decide(target: target, policy: policy)
                if decision.allowed { selectedApp = target }
                return decision
            }
            if let pid = intValue(arguments["select"]) {
                guard let target = target(forPID: pid) else {
                    return Decision(
                        allowed: false,
                        reason: "could not identify the running app for PID \(pid)",
                        target: nil)
                }
                let decision = decide(target: target, policy: policy)
                if decision.allowed { selectedApp = target }
                return decision
            }
            // Listing apps is read-only and does not select a target.
            return Decision(allowed: true, reason: nil, target: selectedApp)

        case "computer":
            if boolValue(arguments["stop"]) {
                selectedApp = nil
                return Decision(allowed: true, reason: nil, target: nil)
            }
            return decide(target: selectedApp, policy: policy)

        case "browser":
            if let app = arguments["app"] as? String, !app.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return decide(target: target(forApp: app), policy: policy)
            }
            if let pid = intValue(arguments["pid"]) {
                guard let target = target(forPID: pid) else {
                    return Decision(
                        allowed: false,
                        reason: "could not identify the browser for PID \(pid)",
                        target: nil)
                }
                return decide(target: target, policy: policy)
            }
            return decide(target: selectedApp, policy: policy)

        default:
            // Unknown cua tools still follow the selected app's policy rather than bypassing it.
            return decide(target: selectedApp, policy: policy)
        }
    }

    private static func decide(
        target: Target?,
        policy: ProtocolV0.ComputerUseSettings
    ) -> Decision {
        guard let target else {
            if policy.defaultAppAccess == .allow {
                return Decision(allowed: true, reason: nil, target: nil)
            }
            return Decision(
                allowed: false,
                reason: "no allowed app is selected; call cua_driver__apps with select or launch for an app on the allow-list",
                target: nil)
        }
        for rule in policy.apps {
            let ruleKeys = variants(rule.app)
            if !ruleKeys.isDisjoint(with: target.identifiers) {
                let allowed = rule.access == .allow
                return Decision(
                    allowed: allowed,
                    reason: allowed
                        ? nil
                        : "\(target.label) is denied by the app rule '\(rule.app)'",
                    target: target)
            }
        }
        let allowed = policy.defaultAppAccess == .allow
        return Decision(
            allowed: allowed,
            reason: allowed
                ? nil
                : "\(target.label) is not on the allow-list (default app access is deny)",
            target: target)
    }

    // MARK: - Targets and identifiers

    private static func variants(_ raw: String) -> Set<String> {
        let cleaned = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .lowercased()
        guard !cleaned.isEmpty else { return [] }
        var out: Set<String> = [cleaned]
        if cleaned.hasSuffix(".app") {
            out.insert(String(cleaned.dropLast(4)))
        }
        return out
    }

    private static func identifiers(forBundleURL url: URL, extra: [String] = []) -> Set<String> {
        var names: Set<String> = []
        let fileName = url.deletingPathExtension().lastPathComponent
        names.insert(fileName)
        extra.forEach { names.insert($0) }
        let plist = url.appendingPathComponent("Contents/Info.plist", isDirectory: false)
        if let data = try? Data(contentsOf: plist),
           let info = (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any] {
            for key in ["CFBundleIdentifier", "CFBundleName", "CFBundleDisplayName", "CFBundleExecutable"] {
                if let value = info[key] as? String, !value.isEmpty {
                    names.insert(value)
                }
            }
        }
        var out = Set<String>()
        for name in names {
            out.formUnion(variants(name))
        }
        return out
    }

    private static func target(forPID rawPID: Int) -> Target? {
        guard rawPID > 0, rawPID <= Int(Int32.max) else { return nil }
        guard let app = NSRunningApplication(processIdentifier: pid_t(rawPID)) else { return nil }
        var ids = Set<String>(["pid:\(rawPID)"])
        if let bundleID = app.bundleIdentifier, !bundleID.isEmpty {
            ids.formUnion(variants(bundleID))
        }
        if let name = app.localizedName, !name.isEmpty {
            ids.formUnion(variants(name))
        }
        if let url = app.bundleURL {
            ids.formUnion(identifiers(forBundleURL: url))
        }
        let label = app.localizedName ?? app.bundleIdentifier ?? "PID \(rawPID)"
        return Target(label: label, identifiers: ids)
    }

    private static func target(forApp raw: String) -> Target {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let expanded = (trimmed as NSString).expandingTildeInPath
        if expanded.hasPrefix("/") {
            let url = URL(fileURLWithPath: expanded)
            if FileManager.default.fileExists(atPath: url.path) {
                let label = url.deletingPathExtension().lastPathComponent
                var identifiers = identifiers(forBundleURL: url)
                identifiers.formUnion(variants(trimmed))
                return Target(label: label.isEmpty ? trimmed : label, identifiers: identifiers)
            }
        }
        if let found = installedApp(named: trimmed) {
            return found
        }
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: trimmed) {
            let label = url.deletingPathExtension().lastPathComponent
            var identifiers = identifiers(forBundleURL: url)
            identifiers.formUnion(variants(trimmed))
            return Target(label: label.isEmpty ? trimmed : label, identifiers: identifiers)
        }
        return Target(label: trimmed, identifiers: variants(trimmed))
    }

    private static let installedApps: [String: Target] = {
        let fm = FileManager.default
        let home = fm.homeDirectoryForCurrentUser
        let roots = [
            URL(fileURLWithPath: "/Applications", isDirectory: true),
            URL(fileURLWithPath: "/Applications/Utilities", isDirectory: true),
            URL(fileURLWithPath: "/System/Applications", isDirectory: true),
            URL(fileURLWithPath: "/System/Applications/Utilities", isDirectory: true),
            home.appendingPathComponent("Applications", isDirectory: true)
        ]
        var byName: [String: Target] = [:]
        for root in roots {
            guard let entries = try? fm.contentsOfDirectory(
                at: root,
                includingPropertiesForKeys: nil,
                options: [.skipsHiddenFiles]) else { continue }
            for entry in entries where entry.pathExtension.lowercased() == "app" {
                let label = entry.deletingPathExtension().lastPathComponent
                let identifiers = identifiers(forBundleURL: entry)
                let target = Target(label: label, identifiers: identifiers)
                for key in variants(label) {
                    if byName[key] == nil { byName[key] = target }
                }
                for key in identifiers where byName[key] == nil {
                    byName[key] = target
                }
            }
        }
        return byName
    }()

    private static func installedApp(named raw: String) -> Target? {
        for key in variants(raw) {
            if let found = installedApps[key] { return found }
        }
        return nil
    }

    private static func intValue(_ raw: Any?) -> Int? {
        if let value = raw as? Int { return value }
        if let value = raw as? Double, value.isFinite, value >= Double(Int.min), value <= Double(Int.max) {
            return Int(value)
        }
        if let value = raw as? NSNumber { return value.intValue }
        return nil
    }

    private static func boolValue(_ raw: Any?) -> Bool {
        if let value = raw as? Bool { return value }
        if let value = raw as? String {
            return ["true", "1", "yes"].contains(value.lowercased())
        }
        return false
    }

    private static func decodePolicy(_ raw: String?) -> ProtocolV0.ComputerUseSettings {
        guard let raw, !raw.isEmpty else {
            return ProtocolV0.ComputerUseSettings(defaultAppAccess: .allow, apps: [])
        }
        guard let data = raw.data(using: .utf8),
              let decoded = try? JSONDecoder().decode(ProtocolV0.ComputerUseSettings.self, from: data) else {
            // Fail closed when the host supplied a malformed policy.
            return ProtocolV0.ComputerUseSettings(defaultAppAccess: .deny, apps: [])
        }
        return decoded
    }

    // MARK: - Audit

    private static func auditEvent(_ path: String?, tool: String, app: String, decision: String, reason: String) {
        guard let path, !path.isEmpty else { return }
        let entry: [String: Any] = [
            "timestamp": ISO8601DateFormatter().string(from: Date()),
            "tool": tool,
            "app": app,
            "decision": decision,
            "reason": SecretRedactor.redact(reason)
        ]
        writeAudit(path, entry)
    }

    private static func writeAudit(_ path: String, _ entry: [String: Any]) {
        // Audit lines persist locally and may quote tool errors or screen text; scrub
        // obvious credentials before writing so a token never lands in the log.
        let redacted = entry.mapValues { value -> Any in
            if let text = value as? String { return SecretRedactor.redact(text) }
            return value
        }
        guard let data = try? JSONSerialization.data(withJSONObject: redacted, options: [.sortedKeys]) else { return }
        let url = URL(fileURLWithPath: path)
        do {
            try FileManager.default.createDirectory(
                at: url.deletingLastPathComponent(),
                withIntermediateDirectories: true)
            if !FileManager.default.fileExists(atPath: url.path) {
                FileManager.default.createFile(atPath: url.path, contents: nil)
            }
            let handle = try FileHandle(forWritingTo: url)
            try handle.seekToEnd()
            handle.write(data)
            handle.write(Data([0x0a]))
            try handle.close()
        } catch {
            // Audit failure must never break the tool call.
        }
    }

    private static func audit(_ path: String?, tool: String, decision: Decision) {
        guard let path, !path.isEmpty else { return }
        let entry: [String: Any] = [
            "timestamp": ISO8601DateFormatter().string(from: Date()),
            "tool": tool,
            "app": decision.target?.label ?? "",
            "decision": decision.allowed ? "allow" : "deny",
            "reason": SecretRedactor.redact(decision.reason ?? "")
        ]
        writeAudit(path, entry)
    }
}
