import AgentCore
import Foundation
import VibeCode2Protocol

/// Session-scoped tool interception. AgentCore uses `ToolRegistry.shared` for both the
/// parent loop and `task` subagents, so these dynamic executors are the one place where
/// VibeCode2 can enforce its own policy for every tool body (including `run_shell` and MCP).
actor DeskToolPolicy {
    private struct FailedCall {
        let signature: String
        let tool: String
        let message: String
    }

    private var ownedRules: [AuthorizationRule] = []
    private var installed = false
    /// The protocol-level permission selected in the UI. Legacy build/edit/yolo keep their
    /// historical server behavior; ask/approve/auto/full get Unsloth-style semantics here.
    private var sessionPermission: ProtocolV0.ExecutionMode = .ask
    /// The immediately preceding tool failure, used to stop an identical retry loop.
    private var lastFailedCall: FailedCall?

    private func signature(tool: String, arguments: ToolArguments) -> String {
        let canonical: String
        if JSONSerialization.isValidJSONObject(arguments.raw),
           let data = try? JSONSerialization.data(withJSONObject: arguments.raw, options: [.sortedKeys]),
           let text = String(data: data, encoding: .utf8) {
            canonical = text
        } else {
            canonical = String(describing: arguments.raw)
        }
        return "\(tool)\0\(canonical)"
    }

    /// Refuse one immediate identical retry after a tool-body failure. Any intervening call
    /// (successful or different) clears the lock, so read-before-edit retry flows still work.
    func repeatRefusal(tool: String, arguments: ToolArguments) -> PolicyGuard.Decision? {
        let callSignature = signature(tool: tool, arguments: arguments)
        guard let last = lastFailedCall, last.signature == callSignature else { return nil }
        let oneLine = last.message
            .replacingOccurrences(of: "\n", with: " ")
            .split(whereSeparator: { $0 == " " || $0 == "\t" })
            .joined(separator: " ")
        let preview = oneLine.count > 240 ? String(oneLine.prefix(240)) + "…" : oneLine
        return .deny(
            "Refusing to repeat the identical `\(tool)` call that just failed. Last error: \(preview). "
                + "Change the arguments, use a different tool, or explain the blocker — do not resend the same call unchanged.")
    }

    func recordToolOutcome(tool: String, arguments: ToolArguments, content: String?, isError: Bool) {
        let callSignature = signature(tool: tool, arguments: arguments)
        if isError {
            let firstLines = (content ?? "tool failed")
                .split(separator: "\n", omittingEmptySubsequences: true)
                .prefix(3)
                .joined(separator: " ")
            lastFailedCall = FailedCall(signature: callSignature, tool: tool, message: firstLines)
        } else {
            lastFailedCall = nil
        }
    }

    private func record(result: ToolResult, tool: String, arguments: ToolArguments) {
        recordToolOutcome(tool: tool, arguments: arguments, content: result.content, isError: result.isError)
    }

    private func record(error: Error, tool: String, arguments: ToolArguments) {
        recordToolOutcome(tool: tool, arguments: arguments, content: error.localizedDescription, isError: true)
    }

    func setPermission(_ permission: ProtocolV0.ExecutionMode) {
        sessionPermission = permission
    }

    func setRules(_ rules: [ProtocolV0.PermissionRule]) {
        ownedRules = rules.map {
            AuthorizationRule(
                kind: AuthorizationRule.Kind(rawValue: $0.kind.rawValue) ?? .ask,
                toolName: $0.tool,
                commandContains: $0.commandContains,
                ruleContent: $0.ruleContent ?? $0.commandPrefix ?? $0.host ?? $0.domain)
        }
    }

    private func rememberedGrants(for context: ToolContext) async -> [GrantKey: GrantDecision] {
        let key = RememberedGrants.projectKey(from: context)
        var grants = await RememberedGrants.shared.snapshot(projectKey: key)
        for (k, v) in await DurableGrantStore.shared.snapshot(projectKey: key) { grants[k] = v }
        return grants
    }

    func decision(
        tool: ToolRegistry.ToolMetadata,
        arguments: ToolArguments,
        context: ToolContext
    ) async -> PolicyGuard.Decision {
        if PolicyGuard.isWithheld(name: tool.name) {
            return .deny("\(tool.name) is not offered by VibeCode2")
        }
        if context.disabledToolNames.contains(tool.name) {
            return .deny("tool `\(tool.name)` is disabled in Settings → Tools")
        }
        if context.executionMode == .plan {
            return PolicyGuard.planDecision(tool: tool, arguments: arguments, context: context)
        }
        if tool.name == "task" {
            let task = PolicyGuard.taskDecision(arguments: arguments, context: context)
            if !task.allowed { return task }
        }
        if tool.name == RunShellTool.name, let command = arguments.stringOptional("command"),
           let refusal = PolicyGuard.cuaCliRefusal(command) {
            return refusal
        }

        if PolicyGuard.isModernPermission(sessionPermission) {
            return await modernDecision(tool: tool, arguments: arguments, context: context)
        }

        // Evaluate the desk's own deny/ask rules and remembered grants, never repo `.claude` /
        // `.agentos` files (also hidden by Seatbelt). Allow rules are deliberately left out of
        // this second pass: AgentCore's registry already applied them (and Safe Mode's allow-list)
        // when they existed at turn start; a rule added mid-turn after an explicit approval must
        // not turn the approved command into a Safe Mode rejection here.
        let deskGateRules = ownedRules.filter { $0.kind != .allow }
        let config = AuthorizationConfig(rules: deskGateRules, remembered: [:], useInlineRememberedOnly: false)
        let remembered = await rememberedGrants(for: context)
        let outcome = ToolAuthorization.evaluate(
            toolName: tool.name,
            permission: tool.permission,
            arguments: arguments,
            context: context,
            config: config,
            remembered: remembered
        )
        switch outcome {
        case .deny(let reason):
            return .deny(reason)
        case .allow:
            return confineMutation(tool: tool, arguments: arguments, context: context)
        case .ask(let reason):
            // The registry already evaluated with AgentCore's full AuthorizationConfig, which
            // may include repo `.claude/settings.json` / `.agentos/permissions.json` grants the
            // desk never wrote. If that made the registry treat this as allowed (no row yet),
            // raise the desk's own approval row now. If the registry itself decided `.ask`, its
            // coordinator already has the row open, so letting it continue avoids a double row.
            var engineRemembered = context.authorization.remembered
            for (key, value) in remembered { engineRemembered[key] = value }
            let engineOutcome = ToolAuthorization.evaluate(
                toolName: tool.name,
                permission: tool.permission,
                arguments: arguments,
                context: context,
                config: context.authorization,
                remembered: engineRemembered
            )
            if case .ask = engineOutcome { return .allow }
            let command = arguments.stringOptional("command") ?? arguments.stringOptional("path")
                ?? arguments.stringOptional("file_path") ?? tool.name
            let gate = await ShellApprovalGate.resolve(
                toolName: tool.name,
                reason: reason,
                kind: ShellApprovalGate.kind(for: tool.name),
                command: command,
                argumentsSummary: "VibeCode2 Ask — confirm \(tool.name)",
                context: context)
            guard gate.allowed else { return .deny(gate.denialMessage) }
            return confineMutation(tool: tool, arguments: arguments, context: context)
        }
    }


    /// Unsloth Studio-style permission behavior for the modern input-card modes:
    ///   ask     — ask before using tools or the internet (engine .build already asks
    ///             mutations/executes; this layer adds approval rows for read/network/read shell)
    ///   approve — routine tools run; credentials, privilege escalation, destructive commands
    ///             and MCP ask first
    ///   auto    — never ask while the sandbox is on (risky calls ask only when the sandbox is off)
    ///   full    — explicit Full access: no asks, no workspace confinement
    private func modernDecision(
        tool: ToolRegistry.ToolMetadata,
        arguments: ToolArguments,
        context: ToolContext
    ) async -> PolicyGuard.Decision {
        let name = tool.name
        let command = arguments.stringOptional("command")
        let deskRules = ownedRules.filter { $0.kind != .allow }
        let deskConfig = AuthorizationConfig(rules: deskRules, remembered: [:], useInlineRememberedOnly: true)
        let deskOutcome = ToolAuthorization.evaluate(
            toolName: name,
            permission: tool.permission,
            arguments: arguments,
            context: context,
            config: deskConfig,
            remembered: [:])
        if case .deny(let reason) = deskOutcome { return .deny(reason) }

        let engineOutcome = ToolAuthorization.evaluate(
            toolName: name,
            permission: tool.permission,
            arguments: arguments,
            context: context,
            config: context.authorization,
            remembered: context.authorization.remembered)

        if sessionPermission == .full { return .allow }
        if case .ask = engineOutcome {
            // The registry's permission check already raised and settled the approval row.
            return confineMutation(tool: tool, arguments: arguments, context: context)
        }
        if case .ask = deskOutcome {
            // An explicit user ask rule raises one row; do not double-prompt.
            let gate = await ShellApprovalGate.resolve(
                toolName: name,
                reason: "Ask rule requires approval for '\(name)'",
                kind: ShellApprovalGate.kind(for: name),
                command: command,
                argumentsSummary: "Confirm \(name)",
                context: context)
            guard gate.allowed else { return .deny(gate.denialMessage) }
            return confineMutation(tool: tool, arguments: arguments, context: context)
        }

        switch sessionPermission {
        case .ask:
            if name == "ask_user" {
                return confineMutation(tool: tool, arguments: arguments, context: context)
            }
            let gate = await ShellApprovalGate.resolve(
                toolName: name,
                reason: "Ask for approval — confirm \(name)",
                kind: ShellApprovalGate.kind(for: name),
                command: command,
                argumentsSummary: "Ask for approval — \(name)",
                context: context)
            guard gate.allowed else { return .deny(gate.denialMessage) }
            return confineMutation(tool: tool, arguments: arguments, context: context)
        case .approve:
            if let risk = PolicyGuard.riskReason(tool: tool, arguments: arguments) {
                let gate = await ShellApprovalGate.resolve(
                    toolName: name,
                    reason: "Approve for me — \(risk)",
                    kind: ShellApprovalGate.kind(for: name),
                    command: command,
                    argumentsSummary: "Approve for me — \(name)",
                    context: context)
                guard gate.allowed else { return .deny(gate.denialMessage) }
            }
            return confineMutation(tool: tool, arguments: arguments, context: context)
        case .auto:
            if PolicyGuard.sandboxDisabled,
               let risk = PolicyGuard.riskReason(tool: tool, arguments: arguments) {
                let gate = await ShellApprovalGate.resolve(
                    toolName: name,
                    reason: "Run automatically without OS isolation — \(risk)",
                    kind: ShellApprovalGate.kind(for: name),
                    command: command,
                    argumentsSummary: "Confirm risky action — \(name)",
                    context: context)
                guard gate.allowed else { return .deny(gate.denialMessage) }
            }
            return confineMutation(tool: tool, arguments: arguments, context: context)
        default:
            return .allow
        }
    }

    /// File mutators stay inside the workspace even when a rule allows them.
    private func confineMutation(
        tool: ToolRegistry.ToolMetadata,
        arguments: ToolArguments,
        context: ToolContext
    ) -> PolicyGuard.Decision {
        if sessionPermission == .full { return .allow }
        if tool.permission == .mutates || tool.name == "apply_patch" || tool.name == "create_directory" {
            for raw in ToolAuthorization.pathArgumentKeys.compactMap({ arguments.stringOptional($0) }).filter({ !$0.isEmpty }) {
                let resolved = vibeResolvedPath(raw, base: context.workingDirectory)
                if !PathConfinement.isInsideWorkspace(resolved, context: context) {
                    return .deny("Path '\(raw)' is outside the project/worktree root. VibeCode2 confines writes to the open project.")
                }
            }
        }
        return .allow
    }

    /// Construct the built-in implementation by name. `registerDynamicTool` removes the
    /// built-in factory for a same-named tool, so wrappers instantiate the real type here
    /// instead of calling back into the registry (which would recurse).
    private static func makeTool(_ name: String) -> (any Tool)? {
        switch name {
        case ReadFileTool.name: return ReadFileTool()
        case WriteFileTool.name: return WriteFileTool()
        case EditFileTool.name: return EditFileTool()
        case ApplyPatchTool.name: return ApplyPatchTool()
        case ListDirectoryTool.name: return ListDirectoryTool()
        case GrepCodeTool.name: return GrepCodeTool()
        case GlobFilesTool.name: return GlobFilesTool()
        case GitStatusTool.name: return GitStatusTool()
        case GitDiffTool.name: return GitDiffTool()
        case GitCommitTool.name: return GitCommitTool()
        case CreatePullRequestTool.name: return CreatePullRequestTool()
        case WebSearchTool.name: return WebSearchTool()
        case FetchURLTool.name: return FetchURLTool()
        case AppleDocsTool.name: return AppleDocsTool()
        case FetchRSSTool.name: return FetchRSSTool()
        case DeleteFileTool.name: return DeleteFileTool()
        case MoveFileTool.name: return MoveFileTool()
        case CreateDirectoryTool.name: return CreateDirectoryTool()
        case XcodeBuildTool.name: return XcodeBuildTool()
        case XcodeProjectEditorTool.name: return XcodeProjectEditorTool()
        case CreatePlanTool.name: return CreatePlanTool()
        case UpdateTodoTool.name: return UpdateTodoTool()
        case RevisePlanTool.name: return RevisePlanTool()
        case AskUserTool.name: return AskUserTool()
        case TaskTool.name: return TaskTool()
        case GetTaskOutputTool.name: return GetTaskOutputTool()
        case WaitTasksTool.name: return WaitTasksTool()
        case KillTaskTool.name: return KillTaskTool()
        case ListBackgroundJobsTool.name: return ListBackgroundJobsTool()
        case MonitorJobsTool.name: return MonitorJobsTool()
        case MemoryTool.name: return MemoryTool()
        case MemorySearchTool.name: return MemorySearchTool()
        case MemoryGetTool.name: return MemoryGetTool()
        case FindSymbolTool.name: return FindSymbolTool()
        case ProjectDiagnosticsTool.name: return ProjectDiagnosticsTool()
        case LoadSkillTool.name: return LoadSkillTool()
        case RestoreCheckpointTool.name: return RestoreCheckpointTool()
        case ReadSessionContextTool.name: return ReadSessionContextTool()
        case CronCreateTool.name: return CronCreateTool()
        case CronListTool.name: return CronListTool()
        case CronUpdateTool.name: return CronUpdateTool()
        case CronDeleteTool.name: return CronDeleteTool()
        case SendMessageTool.name: return SendMessageTool()
        case EnterPlanModeTool.name: return EnterPlanModeTool()
        case ExitPlanModeTool.name: return ExitPlanModeTool()
        case ScreenshotTool.name: return ScreenshotTool()
        case ClickTool.name: return ClickTool()
        case TypeTool.name: return TypeTool()
        case ScrollTool.name: return ScrollTool()
        case BrowserNavigateTool.name: return BrowserNavigateTool()
        case BrowserSnapshotTool.name: return BrowserSnapshotTool()
        case BrowserClickTool.name: return BrowserClickTool()
        case BrowserTypeTool.name: return BrowserTypeTool()
        case ToolSearchTool.name: return ToolSearchTool()
        default: return nil
        }
    }

    // An internal diagnostics call has no preceding registry approval. Resolve
    // both authorization layers here before launching the configured process.
    private func allowDiagnostics(_ command: String, context: ToolContext) async -> Bool {
        let name = ProjectDiagnosticsTool.name
        guard context.executionMode != .plan, !PolicyGuard.isWithheld(name: name),
              !context.disabledToolNames.contains(name) else { return false }
        let args = ToolArguments(dictionary: ["command": command])
        let grants = await rememberedGrants(for: context)
        let desk = AuthorizationConfig(rules: ownedRules.filter { $0.kind != .allow }, remembered: [:], useInlineRememberedOnly: false)
        var reason: String?
        for config in [context.authorization, desk] {
            switch ToolAuthorization.evaluate(toolName: name, permission: .executes, arguments: args,
                                              context: context, config: config, remembered: grants) {
            case .deny: return false
            case .ask(let why): reason = why
            case .allow: break
            }
        }
        guard let reason else { return true }
        return await ShellApprovalGate.resolve(toolName: name, reason: reason, command: command,
            argumentsSummary: "Post-edit language server", context: context).allowed
    }

    private func annotated(_ result: ToolResult, documents: [DiagnosticLSP], context: ToolContext) async -> ToolResult {
        guard !result.isError, !documents.isEmpty,
              let root = PathConfinement.usableWorkspaceRoot(worktree: context.worktreeRoot, project: context.projectRoot) else { return result }
        let changed = Set(result.mutatedPaths.map { vibeResolvedPath($0, base: context.workingDirectory).path })
        var lines = [String]()
        for doc in documents where changed.contains(doc.file.path) {
            guard !Task.isCancelled, await allowDiagnostics(doc.executable, context: context),
                  PathConfinement.isInsideWorkspace(doc.file, context: context),
                  let issues = try? await doc.compare(root: root) else { continue }
            lines += issues.prefix(5 - lines.count)
            if lines.count == 5 { break }
        }
        guard !lines.isEmpty else { return result }
        let body = OutputBudget.trim(lines.joined(separator: "\n"), maxBytes: 1500)
        return ToolResult(content: result.content + "\n\n[auto diagnostics]\n" + body,
                          mutatedPaths: result.mutatedPaths, extras: result.extras, images: result.images)
    }

    /// Replace built-in executors with guarded ones. Dynamic registration replaces a same-named
    /// built-in and keeps its original schema/permission, so tool lists and loop behavior are
    /// unchanged except for this policy layer and the sandbox-aware shell launch.
    func install() async {
        guard !installed else { return }
        installed = true
        let registry = ToolRegistry.shared
        await registry.registerBuiltins()
        let all = await registry.all()
        for meta in all {
            guard meta.name != RunShellTool.name, meta.name != ToolSearchTool.name,
                  let tool = Self.makeTool(meta.name) else { continue }
            let policy = self
            await registry.registerDynamicTool(
                metadata: meta,
                executor: { arguments, context in
                    let decision = await policy.decision(tool: meta, arguments: arguments, context: context)
                    guard decision.allowed else {
                        throw ToolError.permissionDenied(decision.reason ?? "Denied by VibeCode2 policy")
                    }
                    if let repeatRefusal = await policy.repeatRefusal(tool: meta.name, arguments: arguments) {
                        throw ToolError.permissionDenied(repeatRefusal.reason ?? "Repeated failing call refused")
                    }
                    do {
                        let result: ToolResult
                        if meta.name == LoadSkillTool.name {
                            result = await EngineSkills.loadTool(arguments: arguments, context: context)
                        } else if meta.name == ReadSessionContextTool.name {
                            result = try await DeskSessionContext.execute(arguments: arguments, context: context)
                        } else {
                            let documents = DiagnosticLSP.capture(tool: meta.name, arguments: arguments, context: context)
                            let raw = try await tool.execute(arguments: arguments, context: context)
                            result = await policy.annotated(raw, documents: documents, context: context)
                        }
                        await policy.record(result: result, tool: meta.name, arguments: arguments)
                        return result
                    } catch {
                        await policy.record(error: error, tool: meta.name, arguments: arguments)
                        throw error
                    }
                }
            )
        }
        await installShell()
        await installToolSearch()
        await installSessionSearch()
    }

    private func installSessionSearch() async {
        let registry = ToolRegistry.shared
        let policy = self
        await registry.registerDynamicTool(
            metadata: DeskSessionContext.searchMetadata,
            executor: { arguments, context in
                let decision = await policy.decision(tool: DeskSessionContext.searchMetadata, arguments: arguments, context: context)
                guard decision.allowed else {
                    throw ToolError.permissionDenied(decision.reason ?? "Denied by VibeCode2 policy")
                }
                return try DeskSessionContext.search(arguments: arguments)
            }
        )
    }

    /// The sidecar already runs inside a Seatbelt profile supplied by main. AgentCore would
    /// wrap run_shell in `sandbox-exec` again, which the kernel rejects; use its public
    /// ShellRunner with the outer sandbox's write fence instead.
    private func installShell() async {
        let registry = ToolRegistry.shared
        let policy = self
        guard let meta = await registry.metadata(for: RunShellTool.name) else { return }
        await registry.registerDynamicTool(
            metadata: meta,
            executor: { arguments, context in
                let decision = await policy.decision(tool: meta, arguments: arguments, context: context)
                guard decision.allowed else {
                    throw ToolError.permissionDenied(decision.reason ?? "Denied by VibeCode2 policy")
                }
                if let repeatRefusal = await policy.repeatRefusal(tool: meta.name, arguments: arguments) {
                    throw ToolError.permissionDenied(repeatRefusal.reason ?? "Repeated failing call refused")
                }
                do {
                    let result = try await DeskShell.run(arguments: arguments, context: context)
                    await policy.record(result: result, tool: meta.name, arguments: arguments)
                    return result
                } catch {
                    await policy.record(error: error, tool: meta.name, arguments: arguments)
                    throw error
                }
            }
        )
    }

    /// `tool_search` is read-only, but its result is how a model discovers tools. Never return
    /// a tool VibeCode2 withheld (computer-use verbs) or one this run switched off; build the
    /// same result shape as AgentCore's ToolSearchTool from the filtered registry.
    private func installToolSearch() async {
        let registry = ToolRegistry.shared
        let policy = self
        guard let meta = await registry.metadata(for: ToolSearchTool.name) else { return }
        await registry.registerDynamicTool(
            metadata: meta,
            executor: { arguments, context in
                let decision = await policy.decision(tool: meta, arguments: arguments, context: context)
                guard decision.allowed else {
                    throw ToolError.permissionDenied(decision.reason ?? "Denied by VibeCode2 policy")
                }
                let query = (try arguments.string("query")).lowercased()
                let limit = arguments.intOptional("limit") ?? 8
                let all = await registry.all()
                let blocks: (ToolRegistry.ToolMetadata) -> Bool = { candidate in
                    if PolicyGuard.isWithheld(name: candidate.name) { return false }
                    if context.disabledToolNames.contains(candidate.name) { return false }
                    return true
                }
                let matches = Array(all.filter { candidate in
                    blocks(candidate) && (candidate.name.lowercased().contains(query)
                        || candidate.schema.description.lowercased().contains(query))
                }.prefix(limit))
                if matches.isEmpty {
                    return ToolResult(content: "No tools match '\(query)'.")
                }
                var deferredNames: [String] = []
                var lines: [String] = []
                for candidate in matches {
                    let avail: String
                    switch candidate.availability {
                    case .core: avail = "core"
                    case .deferred:
                        avail = "deferred"
                        deferredNames.append(candidate.name)
                    case .platformGated: avail = "platform-gated"
                    }
                    lines.append("\(candidate.name) [\(candidate.category.rawValue) · \(avail)]: \(candidate.schema.description)")
                }
                var content = "Matches (unlocked for this conversation):\n" + lines.joined(separator: "\n")
                if !deferredNames.isEmpty {
                    content += "\n\nDeferred tools unlocked: " + deferredNames.joined(separator: ", ")
                }
                return ToolResult(
                    content: content,
                    extras: deferredNames.isEmpty ? [:] : ["unlocked_deferred": deferredNames.joined(separator: ",")])
            }
        )
    }
}

/// Foreground/background shell execution on the sidecar. Mirrors RunShellTool's
/// result format while using AgentCore's public ShellRunner and BackgroundJobManager only.
enum DeskShell {
    /// A hook can replace a command. Never attach the replacement's exit status
    /// to the original invocation or to a request that started a background job.
    static func exitCode(for invocation: ToolCallInvocation, result: ToolResult) -> Int? {
        guard invocation.name == "run_shell", let args = try? ToolArguments(json: invocation.arguments),
              !args.bool("background"), let command = args.stringOptional("command"),
              result.extras["shell_command"] == command else { return nil }
        return result.extras["shell_exit_code"].flatMap(Int.init)
    }

    private static var seatbelt: String {
        if ProcessInfo.processInfo.environment["VIBECODE2_SESSION_SANDBOX"] == "1" { return "session" }
        return PolicyGuard.sandboxDisabled ? "off" : "unconfirmed"
    }

    static func run(arguments: ToolArguments, context: ToolContext) async throws -> ToolResult {
        let command = try arguments.string("command")
        if let refusal = PolicyGuard.cuaCliRefusal(command) {
            return ToolResult(content: refusal.reason ?? "Use cua_driver MCP tools instead.", isError: true)
        }
        if let denied = GitHubPRStatusPolicy.preferGhDenial(forShellCommand: command) {
            return ToolResult(content: denied, isError: true)
        }
        let background = arguments.bool("background", default: false)
        let maxBytes = max(256, min(200_000, arguments.intOptional("maxBytes") ?? 65_536))
        let cwd = context.worktreeRoot ?? context.workingDirectory

        if background {
            let timeout = TimeInterval(arguments.intOptional("timeoutSeconds") ?? 3600)
            let id = try await BackgroundJobManager.shared.startShell(
                command: command,
                workingDirectory: cwd,
                timeout: timeout,
                conversationID: context.conversationID)
            return ToolResult(
                content: "Background job started.\ntask_id: \(id.uuidString)\ncommand: \(command)\nUse get_task_output / wait_tasks / kill_task.\n[seatbelt: \(seatbelt)]",
                isError: false)
        }

        let timeout = TimeInterval(arguments.intOptional("timeoutSeconds") ?? 60)
        let snapshotRoot = DeskWorkspaceSnapshot.root(for: context)
        let snapshotBefore = await DeskWorkspaceSnapshot.captureBefore(root: snapshotRoot, context: context)
        let result = ShellRunner.run(
            executable: "/bin/zsh",
            arguments: ["-c", command],
            workingDirectory: cwd,
            timeout: timeout,
            shouldCancel: { Task.isCancelled },
            cancellationNote: { AgentCancellation.shellNote(for: context.conversationID) }
        )
        let snapshotAfter = DeskWorkspaceSnapshot.listFiles(root: snapshotRoot)
        await DeskWorkspaceSnapshot.recordCreated(after: snapshotAfter, before: snapshotBefore, context: context)
        var combined = result.stdout
        if !result.stderr.isEmpty { combined += "\n--- stderr ---\n" + result.stderr }
        if result.exitCode != 0,
           ProcessInfo.processInfo.environment["VIBECODE2_SESSION_SANDBOX"] == "1",
           combined.contains("Operation not permitted") {
            combined += "\n--- note ---\nThe sandbox blocked a filesystem write outside the workspace. Tell the user to switch Permission to Full access or bind the destination folder as a project."
        }
        combined = OutputBudget.trim(combined, maxBytes: maxBytes)
        var body = "$ \(command)\n[seatbelt: \(seatbelt)]\n[exit \(result.exitCode)]\n" + combined
        if GitHubPRStatusPolicy.shouldAnnotateShellCommand(command) {
            body = GitHubPRStatusPolicy.decorateIfMerged(body)
        }
        let cancelled = result.exitCode == 130 || AgentCancellation.shellNoteContainsCancelled(combined)
        return ToolResult(content: body, isError: result.exitCode != 0 || cancelled,
                          extras: ["shell_exit_code": String(result.exitCode), "shell_command": command])
    }
}
