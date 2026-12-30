import AgentCore
import Foundation
import VibeCode2Protocol

/// VibeCode2's own permission layer, *below* AgentCore's ToolAuthorization.
///
/// AgentCore decides whether an approval is needed, but three paths can bypass the desk's
/// ask-first policy: an explicit `ask` rule short-circuits Plan mode; repo `.claude/settings.json`
/// and `.agentos/permissions.json` inject file allow-grants; and a repo agent profile can set
/// `permissionMode: yolo` on a subagent. The sidecar sandbox hides the foreign config files, and
/// this guard enforces the execution-mode policy again at dispatch, before any tool body runs.

/// Resolve a tool-supplied path against the working directory, mirroring AgentCore's internal
/// `resolvePath` (tilde, absolute, relative; standardised `..`/`.`).
func vibeResolvedPath(_ path: String, base: URL) -> URL {
    let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty {
        return URL(fileURLWithPath: (base.path as NSString).standardizingPath)
    }
    let absolute: String
    if trimmed.hasPrefix("~") {
        absolute = (trimmed as NSString).expandingTildeInPath
    } else if trimmed.hasPrefix("/") {
        absolute = trimmed
    } else {
        absolute = base.appendingPathComponent(trimmed).path
    }
    return URL(fileURLWithPath: (absolute as NSString).standardizingPath)
}

struct PolicyGuard {
    struct Decision: Sendable, Equatable {
        let allowed: Bool
        let reason: String?

        static let allow = Decision(allowed: true, reason: nil)
        static func deny(_ reason: String) -> Decision { Decision(allowed: false, reason: reason) }
    }

    static func rank(_ mode: ExecutionMode?) -> Int {
        switch mode {
        case .plan: return 0
        case .build: return 1
        case .edit: return 2
        case .yolo: return 3
        case .full: return 4
        case .none: return 3
        }
    }

    /// Tools the model must not even *find* when the desk turned them off. AgentCore's
    /// `tool_search` searches the shared registry and can re-offer withheld tools, so this is
    /// deliberately a catalog, not just a dispatch check.
    static func isWithheld(name: String) -> Bool {
        EnginePreferences.withheldTools.contains(name)
    }

    /// The cua-driver CLI hangs when called from inside the sandboxed sidecar (daemon
    /// socket/auth is outside the session). Guide the model to the MCP tools instead.
    static func cuaCliRefusal(_ command: String) -> Decision? {
        let tokens = command
            .lowercased()
            .split(whereSeparator: { " \t\n;|&()".contains($0) })
            .map(String.init)
        for (index, token) in tokens.enumerated() {
            let isCua = token.hasSuffix("cua-driver") || token.contains("cua-driver.app")
            guard isCua else { continue }
            if index + 1 < tokens.count, ["call", "mcp", "serve"].contains(tokens[index + 1]) {
                return .deny("Do not use run_shell to invoke cua-driver. Use the cua_driver__apps / cua_driver__computer MCP tools directly (follow the cua-driver skill). If those tools are not in your tool list, Computer Use is disabled for this chat — tell the user to enable Settings → Computer.")
            }
        }
        return nil
    }

    static func isPlanOnlyTool(_ name: String) -> Bool {
        name == "create_plan" || name == "update_todo" || name == "revise_plan" || name == "ask_user"
    }

    static func isReadOnlyDispatch(_ tool: ToolRegistry.ToolMetadata, arguments: ToolArguments) -> Bool {
        let name = tool.name
        if isWithheld(name: name) { return false }
        if ToolAuthorization.builtInReadOnlyTools.contains(name) || tool.permission == .readOnly { return true }
        if (name == "run_shell" || name == "run_shell_command"),
           let command = arguments.stringOptional("command") {
            return SafeBash.isReadOnlyCommand(command)
        }
        // Session plan file writes are the only writes Plan mode permits.
        return false
    }

    /// Plan mode's `task` gate: explore/plan and read-only custom agents are allowed; a
    /// general-purpose or write/execute agent is denied. Mirrors AgentCore's own gate so the
    /// wrapper never blocks a legitimate read-only subagent.
    static func planTaskDecision(arguments: ToolArguments, context: ToolContext) -> Decision {
        let raw = arguments.stringOptional("subagent_type")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !raw.isEmpty, let custom = AgentDefinitionDiscovery.byName(raw, projectRoot: context.projectRoot) {
            let tools: Set<String> = custom.tools.isEmpty ? SubagentCatalog.readOnlyTools : Set(custom.tools)
            let mutating = SubagentCatalog.writeTools.union(SubagentCatalog.executeTools)
            if tools.contains(where: { mutating.contains($0) }) {
                return .deny("Plan mode: custom agent '\(raw)' exposes write/execute tools. Use explore/plan or a read-only custom agent.")
            }
            return .allow
        }
        switch SubagentType.parse(raw) {
        case .explore, .plan:
            return .allow
        case .generalPurpose:
            return .deny("Plan mode: general-purpose subagents that can write are blocked. Use explore or plan.")
        }
    }

    /// Enforce Plan mode at the dispatch boundary regardless of any allow/ask rule or grant.
    static func planDecision(
        tool: ToolRegistry.ToolMetadata,
        arguments: ToolArguments,
        context: ToolContext
    ) -> Decision {
        if tool.name == "task" { return planTaskDecision(arguments: arguments, context: context) }
        if isReadOnlyDispatch(tool, arguments: arguments) { return .allow }
        if tool.permission == .mutates {
            let paths = ToolAuthorization.pathArgumentKeys.compactMap { arguments.stringOptional($0) }.filter { !$0.isEmpty }
            if tool.name != "apply_patch", !paths.isEmpty,
               paths.allSatisfy({ raw in
                   ToolAuthorization.isSessionPlanPath(vibeResolvedPath(raw, base: context.workingDirectory), context: context)
               }) {
                return .allow
            }
            return .deny("Plan mode is read-only. Only the session plan file may be written; switch to Ask to run this change.")
        }
        if tool.name == "run_shell" || tool.name == "run_shell_command" {
            return .deny("Plan mode is read-only for shell. Only inspect commands are allowed; switch to Ask to run this command.")
        }
        return .deny("Plan mode is read-only. \(tool.name) cannot run in Plan mode; switch to Ask first.")
    }

    /// Re-check execution-mode authorization without any file grants. The sandbox already hides
    /// foreign config files; this additionally makes VibeCode2's own `permissions.set` list the
    /// only allow/ask rules in force, so no repo rule can silently turn Ask into allow.
    static func authorizationDecision(
        tool: ToolRegistry.ToolMetadata,
        arguments: ToolArguments,
        context: ToolContext,
        ownedRules: [AuthorizationRule]
    ) -> Decision {
        let name = tool.name
        if isWithheld(name: name) {
            return .deny("\(name) is not offered by VibeCode2")
        }
        if context.disabledToolNames.contains(name) {
            return .deny("tool `\(name)` is disabled in Settings → Tools")
        }
        let mode = context.executionMode ?? .build
        if mode == .plan {
            return planDecision(tool: tool, arguments: arguments, context: context)
        }

        // A command VibeCode2 marked dangerous always needs a fresh approval; remembered grants
        // never apply to it (same rule AgentCore uses).
        let isShell = name == "run_shell" || name == "run_shell_command"
        let command = arguments.stringOptional("command")
        if isShell, let command, SafeBash.isDangerous(command) {
            return .deny("Dangerous shell command requires an explicit approval: \(command.prefix(160))")
        }

        let authorization = AuthorizationConfig(rules: ownedRules, remembered: [:], useInlineRememberedOnly: true)
        let outcome = ToolAuthorization.evaluate(
            toolName: name,
            permission: tool.permission,
            arguments: arguments,
            context: context,
            config: authorization,
            remembered: [:]
        )
        switch outcome {
        case .allow:
            // File mutators are confined to the workspace independently of any rule: Ask-mode
            // writes outside the project root are refused here instead of becoming an approval.
            if tool.permission == .mutates || name == "apply_patch" || name == "create_directory" {
                let paths = ToolAuthorization.pathArgumentKeys.compactMap { arguments.stringOptional($0) }.filter { !$0.isEmpty }
                for raw in paths {
                    let resolved = vibeResolvedPath(raw, base: context.workingDirectory)
                    if !PathConfinement.isInsideWorkspace(resolved, context: context) {
                        return .deny("Path '\(raw)' is outside the project/worktree root. VibeCode2 confines writes to the open project.")
                    }
                }
            }
            return .allow
        case .deny(let reason):
            return .deny(reason)
        case .ask:
            // Ask means the engine's coordinator shows a row. This guard deliberately does not
            // synthesize a second approval: ToolRegistry's own ask path performs that next.
            return .allow
        }
    }

    /// Unsloth-style permission values (the newer UI modes) are enforced by DeskToolPolicy
    /// with explicit ask/risk semantics; legacy build/edit/yolo keep their historical behavior.
    static func isModernPermission(_ permission: ProtocolV0.ExecutionMode) -> Bool {
        permission == .ask || permission == .approve || permission == .auto || permission == .full
    }

    static var sandboxDisabled: Bool {
        ProcessInfo.processInfo.environment["VIBECODE2_SANDBOX_DISABLED"] == "1"
    }

    /// Heuristic used by "Approve for me": only ask for actions that look risky, such as
    /// reading credentials, escalating privileges or running destructive commands.
    static func riskReason(
        tool: ToolRegistry.ToolMetadata,
        arguments: ToolArguments
    ) -> String? {
        let command = (arguments.stringOptional("command") ?? "").lowercased()
        let path = (arguments.stringOptional("path")
            ?? arguments.stringOptional("file_path")
            ?? arguments.stringOptional("source")
            ?? arguments.stringOptional("destination")
            ?? "").lowercased()
        let haystack = command.isEmpty ? path : command

        let credentialMarkers = [
            ".ssh", "id_rsa", "id_ed25519", ".aws/credentials", ".env", "keychain",
            "security find-generic-password", "security dump-keychain", "/etc/passwd",
            "/etc/shadow", "login.keychain", ".netrc", ".npmrc", "credentials.json"
        ]
        if credentialMarkers.contains(where: { haystack.contains($0) }) {
            return "may read credentials or secrets"
        }
        let privilegeMarkers = [
            "sudo ", "sudo\t", "doas ", "su -", "chmod 777", "chown -r root", "launchctl",
            "defaults write", "csrutil", "spctl --master-disable"
        ]
        if privilegeMarkers.contains(where: { command.contains($0) }) {
            return "may escalate privileges or change system settings"
        }
        let pipeToShell = command.range(of: #"(curl|wget)[^|]*\|\s*(sh|bash|zsh)"#, options: .regularExpression) != nil
        if pipeToShell {
            return "downloads and executes a remote script"
        }
        if command.range(of: #"(^|[;&|]\s*)(rm\s+-[a-z]*r[a-z]*f|rm\s+-[a-z]*f[a-z]*r|mkfs|diskutil\s+erase|dd\s+if=)"#, options: .regularExpression) != nil {
            return "runs a destructive command"
        }
        if SafeBash.isDangerous(command) {
            return "runs a dangerous shell command"
        }
        if ToolAuthorization.isMCPToolName(tool.name) {
            // MCP surfaces are arbitrary third-party actions; keep the user in the loop under
            // "Approve for me" while the other modern modes control their own no-ask behavior.
            return "calls an MCP tool"
        }
        return nil
    }

    /// `task` subagents cannot get a wider mode than their parent through repo frontmatter.
    static func taskDecision(arguments: ToolArguments, context: ToolContext) -> Decision {
        let name = arguments.stringOptional("subagent_type") ?? ""
        guard let definition = AgentDefinitionDiscovery.byName(name, projectRoot: context.projectRoot) else { return .allow }
        guard let requested = definition.permissionMode else { return .allow }
        let parent = context.executionMode ?? .build
        if rank(requested) > rank(parent) {
            return .deny("Subagent '\(definition.name)' asks for \(requested.rawValue) access, wider than this chat's \(parent.rawValue) mode. Repo agent profiles cannot widen permissions.")
        }
        return .allow
    }
}
