import AgentCore
import Foundation
import VibeCode2Protocol

/// Protocol/v0 driver. Reads one client line at a time, writes replies and events to
/// stdout through the Outbox, and runs at most one turn at a time on a pinned
/// AgentCore loop. All diagnostics go to stderr.
actor Sidecar {
    static let version = "0.0.1"
    /// The AgentCore revision this sidecar was pinned to when built.
    static let engineRevision = "61aea75d57d655aae5220e3ee04a86b27fc7aac5"

    private struct LiveSession: Sendable {
        let id: String
        let projectRoot: URL
        var settings: AppSettings
        let modelSettings: ModelSettingsStore
        let scratchDirectory: URL
        var backend: ProtocolV0.BackendConfig
        var model: ProtocolV0.ModelSpec
        var permission: ProtocolV0.ExecutionMode
        var effort: ProtocolV0.ThinkingEffort?
        var rules: [ProtocolV0.PermissionRule]
        var engine: EnginePreferences
        var conversation: Conversation

        // Resuming sends the saved context to a model. Require the same local
        // target and authority as the interrupted request; exclude unattended or
        // external effects. Never put provider credentials in the journal.
        var recoveryScope: String? {
            guard TurnJournal.isDesktop,
                  ProcessInfo.processInfo.environment["VIBECODE2_SESSION_SANDBOX"] == "1",
                  !PolicyGuard.sandboxDisabled, [.ask, .plan, .approve, .build].contains(permission),
                  let url = LocalBackendPolicy.resolvedBaseURL(for: backend),
                  LocalBackendPolicy.baseURL(url.absoluteString) != nil,
                  engine.hooks.isEmpty, engine.mcp.isEmpty, engine.pluginTools.isEmpty,
                  !engine.browser.enabled, !engine.memory.enabled else { return nil }
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys]
            do {
                let settings = try [encoder.encode(model), encoder.encode(rules), encoder.encode(engine.tools),
                    encoder.encode(engine.skills), encoder.encode(engine.memory), encoder.encode(engine.browser),
                    encoder.encode(engine.computerUse)]
                let checkout = ProcessInfo.processInfo.environment["VIBECODE2_PROTECTED_CHECKOUT"] ?? ""
                return TurnJournal.scope([id, projectRoot.resolvingSymlinksInPath().path, checkout, backend.kind.rawValue,
                    url.absoluteString, permission.rawValue, effort?.rawValue ?? ""] + settings.map { String(decoding: $0, as: UTF8.self) })
            } catch { return nil }
        }
    }

    /// Marker that lets the sidecar update its own rules in a permissions.json that
    /// also carries rules written by other tools, without touching theirs.
    private static let ruleSource = "vibecode2"

    private var session: LiveSession?
    private var activeTask: Task<Void, Never>?
    private var activeTurnId: String?
    private let desk = InteractionDesk()
    private let outbox = Outbox()
    private let toolPolicy = DeskToolPolicy()
    private var pluginNames = Set<String>()
    /// Installed in `BrowserUseRuntime` only while the open session's project allows browsing.
    private var browserDriver: SessionBrowserDriver?
    /// The turn's emitter while a turn runs — how the browser driver raises `browser.visit` and
    /// its approval rows. Mirrors `activeTurnId`: set in `runTurn`, cleared in `finishTurn`.
    private var currentEmitter: EventEmitter?
    private var currentJournal: TurnJournal?
    /// Background compaction: a summary held ahead of the trigger for the current session.
    private var heldCompaction: HeldCompactionSummary?
    private var backgroundCompactionTask: Task<Void, Never>?
    private var backgroundCompactionToken: UUID?
    /// Durable terminal job history for the open chat (running jobs stay in AgentCore).
    private var jobHistory: [String: DeskJobRecord] = [:]
    private var jobObserverTask: Task<Void, Never>?

    // MARK: - stdio loop

    func runStdio() async {
        await ToolRegistry.shared.registerBuiltins()
        await ToolRegistry.shared.register(ProjectDiagnosticsTool.self)
        await ExecuteCodeRunner.register()
        for await line in Self.stdinLines() {
            if line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
            await handle(line: line)
        }
        await shutdown()
    }

    /// A blocking `readLine` must never run on a Swift-concurrency cooperative thread:
    /// it would pin the only worker thread this process has and stall every turn Task
    /// spawned while the loop is waiting for the next client line.
    private static func stdinLines() -> AsyncStream<String> {
        AsyncStream { continuation in
            let thread = Thread {
                while let line = readLine(strippingNewline: true) {
                    continuation.yield(line)
                }
                continuation.finish()
            }
            thread.name = "vibecode2-stdin"
            thread.start()
        }
    }

    private func shutdown() async {
        if let task = activeTask {
            if let live = session {
                AgentCancellationRegistry.shared.set(.shutdown, conversationID: live.conversation.id)
            }
            task.cancel()
            await desk.cancelAll()
            await task.value
        }
        stopJobObserver()
        resetBackgroundCompaction()
        await clearPluginTools()
        if let live = session {
            try? FileManager.default.removeItem(at: live.scratchDirectory)
            session = nil
        }
        jobHistory = [:]
        await syncBrowserDriver()
    }

    // MARK: - line dispatch

    private func handle(line: String) async {
        let data = Data(line.utf8)
        guard let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            sendError(nil, .bad_json, "line is not a JSON object")
            return
        }
        let replyTo = object["id"] as? Int
        let message: ProtocolV0.ClientMessage
        do {
            message = try ProtocolV0.ClientMessage.decode(from: data)
        } catch let error as ProtocolV0.WireError {
            switch error {
            case .missingType:
                sendError(replyTo, .bad_request, error.description)
            case .unknownMessageType(let type):
                sendError(replyTo, .unknown_type, "unknown client message type \(type)")
            }
            return
        } catch {
            sendError(replyTo, .bad_request, "invalid \(object["type"] as? String ?? "message"): \(error)")
            return
        }

        switch message {
        case .hello(let request):
            handleHello(request, replyTo: replyTo)
        case .sessionStart(let request):
            await handleSessionStart(request, replyTo: replyTo)
        case .userMessage(let request):
            await handleUserMessage(request, replyTo: replyTo)
        case .userSteer(let request):
            await handleUserSteer(request, replyTo: replyTo)
        case .turnResume(let request):
            await handleTurnResume(request, replyTo: replyTo)
        case .approvalDecision(let request):
            await handleApprovalDecision(request, replyTo: replyTo)
        case .questionAnswer(let request):
            await handleQuestionAnswer(request, replyTo: replyTo)
        case .permissionsSet(let request):
            await handlePermissionsSet(request, replyTo: replyTo)
        case .capabilitiesInspect(let request):
            handleCapabilitiesInspect(request, replyTo: replyTo)
        case .settingsUpdate(let request):
            await handleSettingsUpdate(request, replyTo: replyTo)
        case .contextCompact(let request):
            await handleContextCompact(request, replyTo: replyTo)
        case .checkpointList(let request):
            handleCheckpointList(request, replyTo: replyTo)
        case .checkpointRestore(let request):
            await handleCheckpointRestore(request, replyTo: replyTo)
        case .jobsList(let request):
            await handleJobsList(request, replyTo: replyTo)
        case .jobsKill(let request):
            await handleJobsKill(request, replyTo: replyTo)
        case .patchDecision(let request):
            await handlePatchDecision(request, replyTo: replyTo)
        case .cancel(let request):
            await handleCancel(request, replyTo: replyTo)
        case .modeSet(let request):
            await handleModeSet(request, replyTo: replyTo)
        case .modelSet(let request):
            handleModelSet(request, replyTo: replyTo)
        case .sessionClose(let request):
            await handleSessionClose(request, replyTo: replyTo)
        }
    }

    private func sendError(_ replyTo: Int?, _ code: ProtocolV0.ErrorCode, _ message: String) {
        outbox.send(ProtocolV0.ErrorReply(replyTo: replyTo, code: code, message: message))
    }

    private func ack(_ replyTo: Int?) {
        outbox.send(ProtocolV0.AckReply(replyTo: replyTo ?? 0))
    }

    /// Returns the live session on success; sends the matching error and returns nil otherwise.
    private func requireSession(_ sessionId: String, replyTo: Int?) -> LiveSession? {
        guard let live = session else {
            sendError(replyTo, .session_required, "no session is open; send session.start first")
            return nil
        }
        guard live.id == sessionId else {
            sendError(replyTo, .session_mismatch, "session id \(sessionId) does not match the open session")
            return nil
        }
        return live
    }

    // MARK: - handshake

    private func handleHello(_ request: ProtocolV0.HelloRequest, replyTo: Int?) {
        guard request.protocolVersion == ProtocolV0.protocolVersion else {
            sendError(
                replyTo,
                .wrong_version,
                "protocol v\(request.protocolVersion) is not supported; this sidecar speaks v\(ProtocolV0.protocolVersion)")
            return
        }
        outbox.send(ProtocolV0.ReadyReply(
            replyTo: replyTo ?? 0,
            protocolVersion: ProtocolV0.protocolVersion,
            sidecarVersion: Self.version,
            engine: "AgentCore",
            engineRevision: Self.engineRevision))
    }

    // MARK: - session lifecycle

    private func handleSessionStart(_ request: ProtocolV0.SessionStartRequest, replyTo: Int?) async {
        guard session == nil else {
            sendError(replyTo, .session_active, "a session is already open; close it first")
            return
        }
        guard !request.sessionId.isEmpty else {
            sendError(replyTo, .bad_request, "sessionId must not be empty")
            return
        }
        if let problem = Self.backendProblem(request.backend) {
            sendError(replyTo, problem.code, problem.message)
            return
        }
        let modelId = request.model.id.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !modelId.isEmpty else {
            sendError(replyTo, .bad_request, "model.id must not be empty")
            return
        }
        guard (request.projectRoot as NSString).isAbsolutePath else {
            sendError(replyTo, .bad_request, "projectRoot must be an absolute path")
            return
        }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: request.projectRoot, isDirectory: &isDirectory),
              isDirectory.boolValue else {
            sendError(replyTo, .bad_request, "projectRoot is not an existing directory: \(request.projectRoot)")
            return
        }

        let rootURL = URL(fileURLWithPath: request.projectRoot).standardizedFileURL
        let scratch = FileManager.default.temporaryDirectory
            .appendingPathComponent("vibecode2-headless-\(ProcessInfo.processInfo.processIdentifier)-\(UUID().uuidString)", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
        } catch {
            sendError(replyTo, .internal, "could not create scratch directory: \(error.localizedDescription)")
            return
        }

        // Defaults only: the sidecar never reads VibeCoder's persisted AppSettings.
        var settings = AppSettings()
        settings.backend = Self.agentBackend(request.backend.kind)

        let rules = request.rules ?? []
        var engine = EnginePreferences()
        do {
            try Self.materializeRules(rules, in: rootURL)
            try engine.apply(
                request.engine ?? ProtocolV0.EngineSettings(),
                projectRoot: rootURL,
                skillFiles: EnginePreferences.editableSkillFiles(projectRoot: rootURL))
        } catch let error as EngineSettingError {
            try? FileManager.default.removeItem(at: scratch)
            sendError(replyTo, .bad_request, error.message)
            return
        } catch {
            try? FileManager.default.removeItem(at: scratch)
            sendError(replyTo, .internal, "could not write engine settings: \(error.localizedDescription)")
            return
        }
        settings = engine.applying(to: settings)

        guard let history = try? PortableHistory(request.history) else {
            try? FileManager.default.removeItem(at: scratch)
            sendError(replyTo, .bad_request, "history is not a valid AgentCore ChatMessage array or has unpaired tools")
            return
        }

        var model = request.model
        model.id = modelId
        let conversation = Conversation(
            title: "VibeCode2 session",
            messages: history.messages,
            modelID: modelId,
            projectRoot: rootURL,
            worktreeOptOut: true,
            pendingPostCompactRestoration: history.pendingRestoration,
            compactionBoundaryMessageId: history.boundary,
            verification: history.verification(in: rootURL))

        TurnJournal.reconcileUnfinished(projectRoot: rootURL, sessionId: request.sessionId)

        session = LiveSession(
            id: request.sessionId,
            projectRoot: rootURL,
            settings: settings,
            modelSettings: ModelSettingsStore(directoryURL: scratch),
            scratchDirectory: scratch,
            backend: request.backend,
            model: model,
            permission: request.permission,
            effort: request.effort,
            rules: rules,
            engine: engine,
            conversation: conversation)

        // The dispatch policy wrapper is installed once per process; its owned rules are the
        // desk's own permissions.set list and nothing from the repo's config files.
        await toolPolicy.setRules(rules)
        await toolPolicy.setPermission(request.permission)
        await toolPolicy.install()
        pluginNames = await PluginTool.install(root: rootURL, policy: toolPolicy)
        session?.engine.pluginTools = pluginNames
        // Phase 9: the browser driver exists only in a session whose project allows browsing.
        await syncBrowserDriver()
        // Reopen durable job history; a job left "running" by a dead process was interrupted.
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime]
        var loaded: [String: DeskJobRecord] = [:]
        var repaired = false
        for var record in JobHistory.load(projectRoot: rootURL, sessionId: request.sessionId) {
            if record.status == "running" {
                record.status = "failed"
                record.output += "\n[interrupted when VibeCode2 closed]"
                record.finishedAt = record.finishedAt ?? iso.string(from: Date())
                repaired = true
            }
            loaded[record.id] = record
        }
        jobHistory = loaded
        if repaired { persistJobHistory() }
        startJobObserver(conversationID: conversation.id)
        let thinkingSupported = ModelCapabilityProfile.detect(model).thinking != nil
        let recovery = session?.recoveryScope.flatMap {
            TurnJournal.resumable(projectRoot: rootURL, sessionId: request.sessionId, scope: $0)
        }
        outbox.send(ProtocolV0.SessionStartedReply(
            replyTo: replyTo ?? 0,
            sessionId: request.sessionId,
            thinkingSupported: thinkingSupported,
            resumableTurnId: recovery?.turnId))
        // Merely opening a saved chat must not send its history for inference.
        if !TurnJournal.isDesktop { scheduleBackgroundCompactionIfNeeded() }
    }

    private func clearPluginTools() async {
        await ToolRegistry.shared.unregisterDynamicTools(names: pluginNames)
        pluginNames.removeAll()
    }

    private func handleSessionClose(_ request: ProtocolV0.SessionCloseRequest, replyTo: Int?) async {
        guard requireSession(request.sessionId, replyTo: replyTo) != nil else { return }
        if let task = activeTask {
            currentJournal?.blockResume()
            if let live = session {
                AgentCancellationRegistry.shared.set(.sessionClosed, conversationID: live.conversation.id)
            }
            task.cancel()
            await desk.cancelAll()
            await task.value
        }
        activeTask = nil
        activeTurnId = nil
        stopJobObserver()
        resetBackgroundCompaction()
        await clearPluginTools()
        if let live = session {
            try? FileManager.default.removeItem(at: live.scratchDirectory)
        }
        session = nil
        jobHistory = [:]
        await syncBrowserDriver()
        ack(replyTo)
    }

    // MARK: - settings for the next turn

    private func handleModeSet(_ request: ProtocolV0.ModeSetRequest, replyTo: Int?) async {
        guard requireSession(request.sessionId, replyTo: replyTo) != nil else { return }
        guard request.permission != nil || request.effort != nil else {
            sendError(replyTo, .bad_request, "mode.set needs permission, effort, or both")
            return
        }
        if let permission = request.permission {
            currentJournal?.blockResume()
            session?.permission = permission
            await toolPolicy.setPermission(permission)
        }
        if let effort = request.effort {
            currentJournal?.blockResume()
            session?.effort = effort
        }
        ack(replyTo)
    }

    private func handleModelSet(_ request: ProtocolV0.ModelSetRequest, replyTo: Int?) {
        guard requireSession(request.sessionId, replyTo: replyTo) != nil else { return }
        guard request.model != nil || request.backend != nil else {
            sendError(replyTo, .bad_request, "model.set needs model, backend, or both")
            return
        }
        if let backend = request.backend, let problem = Self.backendProblem(backend) {
            sendError(replyTo, problem.code, problem.message)
            return
        }
        if let model = request.model {
            let modelId = model.id.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !modelId.isEmpty else {
                sendError(replyTo, .bad_request, "model.id must not be empty")
                return
            }
            var normalized = model
            normalized.id = modelId
            currentJournal?.blockResume()
            session?.model = normalized
            session?.conversation.modelID = modelId
        }
        if let backend = request.backend {
            currentJournal?.blockResume()
            session?.backend = backend
            session?.settings.backend = Self.agentBackend(backend.kind)
        }
        resetBackgroundCompaction()
        ack(replyTo)
    }

    // MARK: - turns

    private func handleUserMessage(_ request: ProtocolV0.UserMessageRequest, replyTo: Int?) async {
        guard let live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        guard activeTask == nil else {
            sendError(replyTo, .turn_active, "a turn is already running; cancel it or wait for turn.finished")
            return
        }
        guard !request.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            sendError(replyTo, .bad_request, "text must not be empty")
            return
        }

        // Prepare images before accepting the turn so a missing or unreadable
        // image leaves the draft and its attachments available for correction.
        let paths = request.images ?? []
        guard paths.isEmpty || live.model.supportsVision != false else {
            sendError(replyTo, .bad_request, "This model cannot read images. Select a vision model or remove the image.")
            return
        }
        let images = VisionImageEncoder.payloads(fromPaths: paths.map { (path: $0, displayName: nil) })
        guard images.count == paths.count else {
            sendError(replyTo, .bad_request, "An image could not be read. Reattach it or remove it and try again.")
            return
        }

        let turnId = UUID().uuidString
        outbox.send(ProtocolV0.TurnAcceptedReply(replyTo: replyTo ?? 0, turnId: turnId))
        activeTurnId = turnId
        let task = Task {
            await self.runTurn(turnId: turnId, text: request.text, displayText: request.displayText, attachments: request.attachments, images: images, snapshot: live)
        }
        activeTask = task
    }

    private func handleTurnResume(_ request: ProtocolV0.TurnResumeRequest, replyTo: Int?) async {
        guard let live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        guard activeTask == nil else {
            sendError(replyTo, .turn_active, "a turn is already running; cancel it or wait for turn.finished")
            return
        }
        guard !TurnJournal.isDesktop || request.turnId != nil,
              let resumable = TurnJournal.resumable(
            projectRoot: live.projectRoot,
            sessionId: live.id,
            turnId: request.turnId,
            scope: live.recoveryScope) else {
            sendError(replyTo, .invalid_state, "no resumable safe point for this session")
            return
        }
        let turnId = UUID().uuidString
        guard TurnJournal.markResumed(projectRoot: live.projectRoot, checkpoint: resumable, by: turnId) else {
            sendError(replyTo, .invalid_state, "Recovery point changed or could not be recorded. Review the workspace before retrying.")
            return
        }
        resetBackgroundCompaction()
        outbox.send(ProtocolV0.TurnAcceptedReply(replyTo: replyTo ?? 0, turnId: turnId))
        activeTurnId = turnId
        var updated = live
        updated.conversation = resumable.conversation
        updated.conversation.modelID = live.model.id
        session = updated
        let task = Task {
            await self.runTurn(
                turnId: turnId,
                text: "",
                displayText: nil,
                attachments: nil,
                images: [],
                snapshot: updated,
                resumeConversation: updated.conversation)
        }
        activeTask = task
    }

    /// Mid-turn follow-up: inject into AgentCore's InterjectionBuffer rather than starting a
    /// second loop. AgentCore drains it at the next safe checkpoint (iteration start, after the
    /// current assistant stream, or before natural finish), appends it to the live conversation
    /// plus a system reminder, and continues the same turn so tool results/context are preserved.
    private func handleUserSteer(_ request: ProtocolV0.UserSteerRequest, replyTo: Int?) async {
        guard let live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        guard activeTask != nil else {
            sendError(replyTo, .no_turn, "no turn is active; send user.message instead")
            return
        }
        let text = request.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            sendError(replyTo, .bad_request, "text must not be empty")
            return
        }
        currentJournal?.blockResume()
        let accepted = await InterjectionBuffer.shared.enqueueCurrentEpoch(
            conversationId: live.conversation.id,
            text: text)
        guard accepted else {
            sendError(replyTo, .invalid_state, "the running turn is no longer accepting steers")
            return
        }
        ack(replyTo)
    }

    private func handleCancel(_ request: ProtocolV0.CancelRequest, replyTo: Int?) async {
        guard requireSession(request.sessionId, replyTo: replyTo) != nil else { return }
        guard let task = activeTask else {
            sendError(replyTo, .no_turn, "no turn is active")
            return
        }
        currentJournal?.blockResume()
        if let live = session {
            AgentCancellationRegistry.shared.set(.user, conversationID: live.conversation.id)
        }
        task.cancel()
        await desk.cancelAll()
        await task.value
        ack(replyTo)
    }

    private func handleApprovalDecision(_ request: ProtocolV0.ApprovalDecisionRequest, replyTo: Int?) async {
        guard requireSession(request.sessionId, replyTo: replyTo) != nil else { return }
        guard let id = UUID(uuidString: request.requestId) else {
            sendError(replyTo, .bad_request, "requestId is not a UUID: \(request.requestId)")
            return
        }
        let decision = ShellApprovalDecision(rawValue: request.decision.rawValue) ?? .deny
        guard await desk.decide(id, decision) else {
            sendError(replyTo, .invalid_state, "no pending approval with id \(request.requestId)")
            return
        }
        ack(replyTo)
    }

    private func handleQuestionAnswer(_ request: ProtocolV0.QuestionAnswerRequest, replyTo: Int?) async {
        guard requireSession(request.sessionId, replyTo: replyTo) != nil else { return }
        guard let id = UUID(uuidString: request.requestId) else {
            sendError(replyTo, .bad_request, "requestId is not a UUID: \(request.requestId)")
            return
        }
        guard await desk.answer(id, request.answer) else {
            sendError(replyTo, .invalid_state, "no pending question with id \(request.requestId)")
            return
        }
        ack(replyTo)
    }

    private func handlePermissionsSet(_ request: ProtocolV0.PermissionsSetRequest, replyTo: Int?) async {
        guard let live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        currentJournal?.blockResume()
        do {
            try Self.materializeRules(request.rules, in: live.projectRoot)
        } catch {
            sendError(replyTo, .internal, "could not write permission rules: \(error.localizedDescription)")
            return
        }
        session?.rules = request.rules
        await toolPolicy.setRules(request.rules)
        ack(replyTo)
    }

    private func handleCapabilitiesInspect(_ request: ProtocolV0.CapabilitiesInspectRequest, replyTo: Int?) {
        guard let live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        outbox.send(ProtocolV0.CapabilitiesReply(
            replyTo: replyTo ?? 0,
            report: live.engine.report(projectRoot: live.projectRoot)))
    }

    /// Tools and MCP land on the `AppSettings` the next turn gets; hooks are rewritten into
    /// the desk's own hooks file (the engine re-reads it per tool call); a skill switch writes
    /// the one frontmatter key AgentCore honours. Nothing here restarts the session.
    private func handleSettingsUpdate(_ request: ProtocolV0.SettingsUpdateRequest, replyTo: Int?) async {
        guard let live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        if activeTurnId != nil {
            sendError(replyTo, .turn_active, "wait for turn.finished before changing engine settings")
            return
        }
        var engine = live.engine
        do {
            try engine.apply(
                request.settings,
                projectRoot: live.projectRoot,
                skillFiles: EnginePreferences.editableSkillFiles(projectRoot: live.projectRoot))
        } catch let error as EngineSettingError {
            sendError(replyTo, .bad_request, error.message)
            return
        } catch {
            sendError(replyTo, .internal, "could not apply engine settings: \(error.localizedDescription)")
            return
        }
        guard var updated = session else { return }
        updated.engine = engine
        updated.settings = engine.applying(to: updated.settings)
        session = updated
        // Turning browsing on installs the driver; turning it off closes the web view.
        await syncBrowserDriver()
        outbox.send(ProtocolV0.CapabilitiesReply(
            replyTo: replyTo ?? 0,
            report: engine.report(projectRoot: live.projectRoot)))
    }

    private func stopJobObserver() {
        jobObserverTask?.cancel()
        jobObserverTask = nil
    }

    private func startJobObserver(conversationID: UUID) {
        stopJobObserver()
        jobObserverTask = Task { [weak self] in
            let stream = await BackgroundJobManager.shared.subscribeCompletions()
            for await completion in stream {
                if Task.isCancelled { break }
                guard let self else { break }
                await self.recordJobCompletion(completion, conversationID: conversationID)
            }
        }
    }

    private func persistJobHistory() {
        guard let live = session else { return }
        JobHistory.save(Array(jobHistory.values), projectRoot: live.projectRoot, sessionId: live.id)
    }

    private func recordJobCompletion(_ completion: BackgroundJobCompletion, conversationID: UUID) async {
        guard let live = session, live.conversation.id == conversationID else { return }
        if let owner = completion.conversationID, owner != conversationID { return }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime]
        let record: DeskJobRecord
        if let snapshot = await BackgroundJobManager.shared.snapshot(completion.taskId) {
            record = DeskJobRecord(snapshot: snapshot, iso: iso)
        } else {
            record = DeskJobRecord(
                id: completion.taskId.uuidString,
                kind: completion.kind.rawValue,
                status: completion.status.rawValue,
                command: completion.command,
                output: completion.outputPreview,
                exitCode: nil,
                startedAt: iso.string(from: completion.finishedAt),
                finishedAt: iso.string(from: completion.finishedAt))
        }
        jobHistory[record.id] = record
        persistJobHistory()
        outbox.send(ProtocolV0.BackgroundJobCompletedEvent(
            taskId: record.id,
            kind: record.kind,
            status: record.status,
            summary: completion.wakeMessage,
            conversationId: completion.conversationID?.uuidString))
    }

    /// In-app background shell/subagent jobs for the Activity surface.
    private func handleJobsList(_ request: ProtocolV0.JobsListRequest, replyTo: Int?) async {
        guard let live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime]
        var merged = jobHistory
        for snapshot in await BackgroundJobManager.shared.list(conversationID: live.conversation.id) {
            let record = DeskJobRecord(snapshot: snapshot, iso: iso)
            merged[record.id] = record
        }
        jobHistory = merged
        persistJobHistory()
        let jobs = merged.values
            .sorted { $0.startedAt > $1.startedAt }
            .map { $0.info() }
        outbox.send(ProtocolV0.JobsReply(replyTo: replyTo ?? 0, jobs: jobs))
    }

    private func handleJobsKill(_ request: ProtocolV0.JobsKillRequest, replyTo: Int?) async {
        guard let live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        guard let id = UUID(uuidString: request.taskId) else {
            sendError(replyTo, .bad_request, "taskId is not a UUID: \(request.taskId)")
            return
        }
        let killed = await BackgroundJobManager.shared.kill(id)
        guard killed else {
            sendError(replyTo, .invalid_state, "no running background job with id \(request.taskId)")
            return
        }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime]
        if let snapshot = await BackgroundJobManager.shared.snapshot(id) {
            jobHistory[id.uuidString] = DeskJobRecord(snapshot: snapshot, iso: iso)
            persistJobHistory()
        }
        _ = live
        ack(replyTo)
    }

    /// List file checkpoints this project has on disk (newest first), with before/current
    /// previews so the desk can show history and diffs before restoring.
    private func handleCheckpointList(_ request: ProtocolV0.CheckpointListRequest, replyTo: Int?) {
        guard let live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        let checkpoints = CheckpointHistory.list(projectRoot: live.projectRoot)
        outbox.send(ProtocolV0.CheckpointsReply(replyTo: replyTo ?? 0, checkpoints: checkpoints))
    }

    private func checkpointReportMessage(_ report: CheckpointRestoreReport) -> String {
        var message = report.statusSummary
        if !report.restoredPaths.isEmpty { message += ": " + report.restoredPaths.joined(separator: ", ") }
        if !report.deletedPaths.isEmpty {
            message += (message.isEmpty ? "" : " · ") + "removed " + report.deletedPaths.joined(separator: ", ")
        }
        if let failure = report.failedPaths.first { message += " · failed " + failure.path + " (" + failure.reason + ")" }
        return message
    }

    /// Restore files from a specific turn checkpoint, or the latest unrestored per-turn
    /// checkpoint when no turnId is supplied. With rewind=true the latest completed turn
    /// also rolls engine history back to its pre-turn snapshot (message-aware /undo).
    private func handleCheckpointRestore(_ request: ProtocolV0.CheckpointRestoreRequest, replyTo: Int?) async {
        guard var live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        guard activeTask == nil else {
            sendError(replyTo, .turn_active, "wait for turn.finished before restoring files")
            return
        }
        let rawTurnId = request.turnId?.trimmingCharacters(in: .whitespacesAndNewlines)
        let wantsRewind = request.rewind == true
        var infoParts: [String] = []
        var report: CheckpointRestoreReport?

        if wantsRewind {
            guard let boundary = TurnJournal.rewindBoundary(
                projectRoot: live.projectRoot,
                sessionId: live.id,
                turnId: rawTurnId?.isEmpty == false ? rawTurnId : nil
            ) else {
                sendError(replyTo, .invalid_state, "No completed turn is available to rewind.")
                return
            }
            if let requested = rawTurnId, !requested.isEmpty,
               let latest = TurnJournal.rewindBoundary(projectRoot: live.projectRoot, sessionId: live.id, turnId: nil),
               latest.turnId != boundary.turnId {
                sendError(replyTo, .invalid_state, "Only the latest completed turn can be rewound; restore files from an older checkpoint instead.")
                return
            }
            // Restore only the file checkpoint that belongs to this exact turn, if one exists.
            if let entry = CheckpointHistory.find(turnID: boundary.turnId, projectRoot: live.projectRoot),
               entry.turn.conversationID == live.conversation.id {
                if let backupId = CheckpointHistory.backupCurrentState(for: entry, conversationID: live.conversation.id) {
                    infoParts.append("saved current files as checkpoint \(backupId)")
                }
                let restored = await CheckpointStore.shared.restore(
                    turnID: entry.turn.id,
                    conversationID: live.conversation.id)
                report = restored
            }
            live.conversation = boundary.conversation
            live.conversation.modelID = live.model.id
            session = live
            let messages = (try? PortableHistory.encode(live.conversation)) ?? "[]"
            outbox.send(ProtocolV0.SessionRewoundEvent(turnId: boundary.turnId, messages: messages))
            infoParts.append("rewound turn \(boundary.turnId)")
            if let report {
                let fileMessage = checkpointReportMessage(report)
                if !fileMessage.isEmpty { infoParts.append(fileMessage) }
                if !report.failedPaths.isEmpty {
                    outbox.send(ProtocolV0.InfoEvent(message: infoParts.joined(separator: " · ")))
                    sendError(replyTo, .internal, "Checkpoint restore incomplete: \(fileMessage)")
                    return
                }
            }
            outbox.send(ProtocolV0.InfoEvent(message: infoParts.joined(separator: " · ")))
            ack(replyTo)
            return
        }

        if let rawTurnId, !rawTurnId.isEmpty {
            guard let entry = CheckpointHistory.find(turnID: rawTurnId, projectRoot: live.projectRoot) else {
                sendError(replyTo, .invalid_state, "Unknown checkpoint \(rawTurnId)")
                return
            }
            if let backupId = CheckpointHistory.backupCurrentState(for: entry, conversationID: live.conversation.id) {
                infoParts.append("saved current files as checkpoint \(backupId)")
            }
            if entry.turn.conversationID == live.conversation.id {
                report = await CheckpointStore.shared.restore(
                    turnID: entry.turn.id,
                    conversationID: live.conversation.id)
            } else {
                report = CheckpointHistory.restore(entry)
            }
        } else {
            // Latest unrestored checkpoint for this conversation; back up its files first.
            if let latest = CheckpointHistory.list(projectRoot: live.projectRoot).first,
               let entry = CheckpointHistory.find(turnID: latest.id, projectRoot: live.projectRoot),
               entry.turn.conversationID == live.conversation.id {
                if let backupId = CheckpointHistory.backupCurrentState(for: entry, conversationID: live.conversation.id) {
                    infoParts.append("saved current files as checkpoint \(backupId)")
                }
            }
            report = await CheckpointStore.shared.restoreLatest(conversationID: live.conversation.id)
        }
        guard let report else {
            sendError(replyTo, .invalid_state, "Nothing to restore")
            return
        }
        let message = checkpointReportMessage(report)
        let combined = ([infoParts.joined(separator: " · "), message].filter { !$0.isEmpty }).joined(separator: " · ")
        if report.statusSummary == "No file checkpoint for this turn" ||
            report.failedPaths.isEmpty && report.restoredFileCount == 0 && report.deletedPaths.isEmpty {
            sendError(replyTo, .invalid_state, combined.isEmpty ? "Nothing to restore" : combined)
            return
        }
        outbox.send(ProtocolV0.InfoEvent(message: combined))
        if !report.failedPaths.isEmpty {
            sendError(replyTo, .internal, "Checkpoint restore incomplete: \(combined)")
            return
        }
        ack(replyTo)
    }

    /// Manual "Compact now" between turns: summarize older active messages, keep the recent
    /// turns verbatim behind a compaction boundary, and emit the same events the loop's own
    /// compaction emits so the desk can update its context meter and history.
    private func handleContextCompact(_ request: ProtocolV0.ContextCompactRequest, replyTo: Int?) async {
        guard var live = requireSession(request.sessionId, replyTo: replyTo) else { return }
        guard activeTask == nil else {
            sendError(replyTo, .turn_active, "wait for turn.finished before compacting")
            return
        }
        resetBackgroundCompaction()
        let active = live.conversation.activeMessages
        let capabilities = ModelCapabilityProfile.detect(live.model)
        let result = await FullReplaceCompactor.compact(
            active,
            systemPromptTokens: 0,
            budgetTokens: 0,
            keepRecent: 6,
            keepRecentTokens: CompactionPolicy.retentionTokens(for: capabilities),
            summarizer: summarizer(for: live))
        guard result.droppedCount > 0 else {
            sendError(replyTo, .invalid_state, "Not enough conversation to compact")
            return
        }
        // An optional /compact focus is preserved in the compacted boundary itself, so every
        // later turn keeps the user's instruction without adding a synthetic turn or tool call.
        let focus = (request.focus ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let summaryText: String
        if focus.isEmpty {
            summaryText = result.summary
        } else {
            summaryText = "User asked to preserve: \(String(focus.prefix(4000)))\n\n\(result.summary)"
        }
        live.conversation.applyDeskCompaction(
            compacted: result.messages,
            summaryText: summaryText, dropped: result.droppedCount)
        session = live
        outbox.send(ProtocolV0.ContextCompactedEvent(
            summaryPreview: String(summaryText.prefix(240)),
            droppedMessages: result.droppedCount))
        if let json = try? PortableHistory.encode(live.conversation) {
            outbox.send(ProtocolV0.SessionHistoryEvent(messages: json))
        }
        ack(replyTo)
    }

    // MARK: - background compaction

    private func resetBackgroundCompaction() {
        backgroundCompactionTask?.cancel()
        backgroundCompactionTask = nil
        backgroundCompactionToken = nil
        heldCompaction = nil
    }

    private func summarizer(for live: LiveSession) -> LLMHistorySummarizer {
        let capabilities = ModelCapabilityProfile.detect(live.model)
        let compatibility = ProviderCompatibility.resolve(
            backend: live.backend,
            model: live.model,
            capabilities: capabilities)
        let backend = Self.makeBackend(
            live.backend,
            modelID: live.model.id,
            compatibility: compatibility)
        let model = Self.modelDescriptor(live.model, backend: live.backend)
        // Native provider compaction is strictly opt-in and only for the cloud OpenAI
        // Responses provider; local/custom backends always stay on the local summary path.
        let nativeEnabled = live.backend.kind == .openai
            && ProcessInfo.processInfo.environment["VIBECODE2_NATIVE_COMPACTION"] == "1"
        return LLMHistorySummarizer(
            backend: backend,
            model: model,
            promptCacheKey: "vc2-compact-\(live.id)",
            nativeResponsesBackend: nativeEnabled ? (backend as? OpenAIResponsesBackend) : nil)
    }

    /// Start generating a summary ahead of time once the active conversation reaches 60% of
    /// the compaction trigger. The held summary is swapped in later when compaction is due.
    private func scheduleBackgroundCompactionIfNeeded() {
        guard activeTask == nil,
              backgroundCompactionTask == nil,
              let live = session else { return }
        let active = live.conversation.activeMessages
        let capabilities = ModelCapabilityProfile.detect(live.model)
        let estimate = CompactionPolicy.estimateTokens(active)
        guard estimate >= CompactionPolicy.prepareTokens(for: capabilities) else { return }
        let retention = CompactionPolicy.retentionTokens(for: capabilities)
        let cut = FullReplaceCompactor.safeCutIndex(
            active,
            keepRecent: 6,
            keepRecentTokens: retention)
        guard cut > 0, cut < active.count else { return }
        let startID = active.first?.id
        let prefixLastID = active[cut - 1].id
        // An existing held summary for this conversation remains usable while its
        // summarized prefix is intact and the conversation has not grown past its budget.
        if let held = heldCompaction, held.sessionId == live.id, held.activeStartID == startID,
           held.prefixCount < active.count,
           active[held.prefixCount - 1].id == held.prefixLastID,
           CompactionPolicy.estimateTokens(Array(active.dropFirst(held.prefixCount)))
            <= CompactionPolicy.maxGrowthTokens(for: capabilities) {
            return
        }
        let prefix = Array(active.prefix(cut))
        let writer = summarizer(for: live)
        let token = UUID()
        let sessionId = live.id
        let triggerTokens = CompactionPolicy.triggerTokens(for: capabilities)
        let dropped = prefix.count
        backgroundCompactionToken = token
        backgroundCompactionTask = Task { [weak self] in
            let summary = try? await writer.summarize(
                messages: prefix,
                systemHint: FullReplaceCompactor.nineSectionInstructions)
            await self?.finishBackgroundCompaction(
                sessionId: sessionId,
                activeStartID: startID,
                prefixCount: cut,
                prefixLastID: prefixLastID,
                droppedCount: dropped,
                triggerTokens: triggerTokens,
                summary: summary,
                token: token)
        }
    }

    private func finishBackgroundCompaction(
        sessionId: String,
        activeStartID: UUID?,
        prefixCount: Int,
        prefixLastID: UUID,
        droppedCount: Int,
        triggerTokens: Int,
        summary: String?,
        token: UUID
    ) {
        guard backgroundCompactionToken == token else { return }
        backgroundCompactionTask = nil
        backgroundCompactionToken = nil
        guard let summary, !summary.isEmpty,
              let live = session, live.id == sessionId else { return }
        let active = live.conversation.activeMessages
        guard prefixCount > 0, active.count > prefixCount,
              active.first?.id == activeStartID,
              active[prefixCount - 1].id == prefixLastID else { return }
        // Keep the trigger stored for diagnostics via generated summary only; the current
        // capability profile supplies the growth check when the summary is applied.
        _ = triggerTokens
        heldCompaction = HeldCompactionSummary(
            sessionId: sessionId,
            activeStartID: activeStartID,
            prefixCount: prefixCount,
            prefixLastID: prefixLastID,
            summary: summary,
            droppedCount: droppedCount,
            generatedAt: Date())
    }

    /// Wait for an in-flight background summary when compaction is due, then either swap in
    /// the valid held summary or summarize synchronously as a fallback. Emits context.compacted
    /// so the transcript and context meter update before the turn's request is built.
    private func applyBackgroundCompactionIfDue(
        snapshot: inout LiveSession,
        emitter: EventEmitter
    ) async {
        guard activeTask != nil, let currentSession = session, currentSession.id == snapshot.id else { return }
        if let task = backgroundCompactionTask {
            await task.value
        }
        guard var live = session, live.id == snapshot.id else { return }
        let capabilities = ModelCapabilityProfile.detect(live.model)
        let trigger = CompactionPolicy.triggerTokens(for: capabilities)
        let active = live.conversation.activeMessages
        guard CompactionPolicy.estimateTokens(active) >= trigger else { return }
        let startID = active.first?.id

        if let held = heldCompaction,
           held.sessionId == live.id,
           held.activeStartID == startID,
           held.prefixCount > 0,
           active.count > held.prefixCount,
           active[held.prefixCount - 1].id == held.prefixLastID,
           CompactionPolicy.estimateTokens(Array(active.dropFirst(held.prefixCount)))
            <= CompactionPolicy.maxGrowthTokens(for: capabilities) {
            let recent = Array(active.dropFirst(held.prefixCount))
            live.conversation.applyDeskCompaction(
                compacted: recent,
                summaryText: held.summary, dropped: held.prefixCount)
            session = live
            heldCompaction = nil
            backgroundCompactionToken = nil
            backgroundCompactionTask = nil
            emitter.emit(ProtocolV0.ContextCompactedEvent(
                summaryPreview: String(held.summary.prefix(240)),
                droppedMessages: held.droppedCount))
            snapshot.conversation = live.conversation
            return
        }

        // No valid held summary (e.g. a large user message jumped straight past the trigger):
        // summarize the older prefix now, failing open to AgentCore's extractive summary.
        heldCompaction = nil
        backgroundCompactionToken = nil
        backgroundCompactionTask = nil
        let retention = CompactionPolicy.retentionTokens(for: capabilities)
        let cut = FullReplaceCompactor.safeCutIndex(
            active,
            keepRecent: 6,
            keepRecentTokens: retention)
        guard cut > 0, cut < active.count else { return }
        let prefix = Array(active.prefix(cut))
        let recent = Array(active.dropFirst(cut))
        let writer = summarizer(for: live)
        let raw = try? await writer.summarize(
            messages: prefix,
            systemHint: FullReplaceCompactor.nineSectionInstructions)
        let summary = (raw?.isEmpty == false ? raw : nil)
            ?? ExtractiveHistorySummarizer.buildNineSectionSummary(messages: prefix)
        live.conversation.applyDeskCompaction(
            compacted: recent,
            summaryText: summary, dropped: cut)
        session = live
        emitter.emit(ProtocolV0.ContextCompactedEvent(
            summaryPreview: String(summary.prefix(240)),
            droppedMessages: cut))
        snapshot.conversation = live.conversation
    }

    // MARK: - the browser driver

    /// Keep `BrowserUseRuntime` in step with the open session's browsing switch. The driver reads
    /// the live policy on every call, so a host added or removed in Settings lands on the next
    /// tool call; this only decides whether the driver is installed at all.
    private func syncBrowserDriver() async {
        let enabled = session?.engine.browser.enabled ?? false
        if enabled {
            guard browserDriver == nil else { return }
            let driver = await makeBrowserDriver()
            browserDriver = driver
            BrowserUseRuntime.install(driver)
        } else if let driver = browserDriver {
            browserDriver = nil
            BrowserUseRuntime.resetInstalled()
            await driver.shutdown()
        }
    }

    private func makeBrowserDriver() async -> SessionBrowserDriver {
        let desk = self.desk
        let projectRoot = session?.projectRoot.path ?? ""
        return await MainActor.run {
            SessionBrowserDriver(
                policy: { [weak self] in (await self?.browserPolicySnapshot()) ?? .disabled },
                visit: { [weak self] event in await self?.emitBrowserVisit(event) },
                approval: { [weak self] event in await self?.emitBrowserApprovalRequested(event) },
                settled: { [weak self] event in await self?.emitBrowserApprovalSettled(event) },
                desk: desk,
                projectRoot: projectRoot)
        }
    }

    private func browserPolicySnapshot() -> BrowserPolicy {
        guard let live = session else { return .disabled }
        return BrowserPolicy(live.engine.browser)
    }

    // Driver callbacks land on the main actor; these only read the turn's emitter.

    private func emitBrowserVisit(_ event: ProtocolV0.BrowserVisitEvent) {
        guard let emitter = currentEmitter else {
            Outbox.log("browser.visit outside a turn: \(event.host) \(event.url)")
            return
        }
        emitter.emit(event)
    }

    private func emitBrowserApprovalRequested(_ event: ProtocolV0.ApprovalRequestedEvent) {
        guard let emitter = currentEmitter else {
            Outbox.log("browser approval.requested outside a turn: \(event.toolName)")
            return
        }
        emitter.emit(event)
    }

    private func emitBrowserApprovalSettled(_ event: ProtocolV0.ApprovalSettledEvent) {
        guard let emitter = currentEmitter else { return }
        emitter.emit(event)
    }

    private func handlePatchDecision(_ request: ProtocolV0.PatchDecisionRequest, replyTo: Int?) async {
        guard requireSession(request.sessionId, replyTo: replyTo) != nil else { return }
        guard let id = UUID(uuidString: request.requestId) else {
            sendError(replyTo, .bad_request, "requestId is not a UUID: \(request.requestId)")
            return
        }
        let decision: PatchDecision = request.decision == .acceptAll ? .acceptAll : .rejectAll
        guard await desk.decidePatch(id, decision) else {
            sendError(replyTo, .invalid_state, "no pending patch with id \(request.requestId)")
            return
        }
        ack(replyTo)
    }

    // MARK: - permission rules on disk

    /// Materialise VibeCode2's rules into `<projectRoot>/.vibecoder/permissions.json`,
    /// the project-scoped path AgentCore's `PermissionRules.load` reads every turn.
    /// Rules already in the file that were not written by the sidecar stay untouched:
    /// VibeCode2 adds or removes only entries tagged `source: "vibecode2"`.
    static func materializeRules(_ rules: [ProtocolV0.PermissionRule], in rootURL: URL) throws {
        let dir = rootURL.appendingPathComponent(".vibecoder", isDirectory: true)
        let file = dir.appendingPathComponent("permissions.json")
        let fm = FileManager.default
        var root: [String: Any] = [:]
        let existed = fm.fileExists(atPath: file.path)
        if existed {
            let data = try Data(contentsOf: file)
            guard let parsed = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw NSError(
                    domain: "vibecode2-headless", code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "existing .vibecoder/permissions.json is not a JSON object"])
            }
            root = parsed
        }
        let existing = root["rules"] as? [[String: Any]] ?? []
        let foreign = existing.filter { ($0["source"] as? String) != Self.ruleSource }
        var encoded: [[String: Any]] = []
        for rule in rules {
            var item: [String: Any] = ["kind": rule.kind.rawValue, "source": Self.ruleSource]
            if let tool = rule.tool, !tool.isEmpty { item["tool"] = tool }
            if let value = rule.commandContains, !value.isEmpty { item["commandContains"] = value }
            if let value = rule.ruleContent, !value.isEmpty { item["ruleContent"] = value }
            if let value = rule.commandPrefix, !value.isEmpty { item["commandPrefix"] = value }
            if let value = rule.host, !value.isEmpty { item["host"] = value }
            if let value = rule.domain, !value.isEmpty { item["domain"] = value }
            encoded.append(item)
        }
        let combined = foreign + encoded
        if combined.isEmpty && !existed { return }
        if !combined.isEmpty { root["rules"] = combined } else { root.removeValue(forKey: "rules") }
        if root["version"] == nil { root["version"] = 1 }
        let hasOtherContent = root.keys.contains { $0 != "version" }
        if !hasOtherContent {
            if existed { try fm.removeItem(at: file) }
            return
        }
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let data = try JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys])
        try data.write(to: file, options: .atomic)
    }

    private func runTurn(
        turnId: String,
        text: String,
        displayText: String?,
        attachments: [ProtocolV0.UserAttachment]?,
        images: [ChatImagePayload],
        snapshot: LiveSession,
        resumeConversation: Conversation? = nil
    ) async {
        var liveSnapshot = snapshot
        let emitter = EventEmitter(turnId: turnId, outbox: outbox, displayText: displayText, attachments: attachments)
        let journal = TurnJournal(projectRoot: snapshot.projectRoot, sessionId: snapshot.id, turnId: turnId)
        currentJournal = journal
        AgentCancellationRegistry.shared.clear(conversationID: snapshot.conversation.id)
        journal.recordConversationBefore(snapshot.conversation, sessionId: snapshot.id)
        journal.start(
            sessionId: snapshot.id,
            permission: snapshot.permission.rawValue,
            text: resumeConversation == nil ? text : "[resume]",
            scope: resumeConversation == nil ? snapshot.recoveryScope : nil)
        currentEmitter = emitter
        emitter.emit(ProtocolV0.TurnStartedEvent(turnId: turnId))
        if resumeConversation == nil {
            await applyBackgroundCompactionIfDue(snapshot: &liveSnapshot, emitter: emitter)
        }
        var nextConversation: Conversation?
        var cancelled = false
        var failure: String?
        do {
            nextConversation = try await execute(
                turnId: turnId,
                text: text,
                images: images,
                snapshot: liveSnapshot,
                emitter: emitter,
                journal: journal,
                resumeConversation: resumeConversation)
        } catch is CancellationError {
            cancelled = true
        } catch {
            failure = error.localizedDescription
        }

        // Ordering contract: clear active-turn state (and store the updated conversation)
        // before turn.finished leaves the process. A client that sends the next
        // user.message the instant it sees turn.finished must never race turn_active.
        let recorded = emitter.finishedReason
        let finalReason: String
        let turnedError: String?
        if let recorded {
            finalReason = recorded
            turnedError = nil
        } else if cancelled {
            finalReason = "cancelled"
            turnedError = nil
        } else {
            // Setup failure or a loop that returned/threw without a terminal event.
            finalReason = "error: \(failure ?? "turn ended without a terminal event")"
            turnedError = failure ?? "turn ended without a terminal event"
        }
        let outcome = TurnOutcome.classify(reason: finalReason, cancelled: cancelled)
        journal.finish(reason: finalReason, outcome: outcome)
        finishTurn(turnId: turnId, conversation: nextConversation)
        if let live = session, let json = try? PortableHistory.encode(live.conversation) {
            emitter.emit(ProtocolV0.SessionHistoryEvent(messages: json))
        }
        if let turnedError {
            emitter.emit(ProtocolV0.TurnErrorEvent(description: turnedError))
        }
        emitter.emit(ProtocolV0.TurnFinishedEvent(
            reason: finalReason,
            outcome: ProtocolV0.TurnOutcome(rawValue: outcome.rawValue)))
        scheduleBackgroundCompactionIfNeeded()
    }

    /// Actor-isolated state update only — no awaits, so no other client line can interleave
    /// between clearing the active turn and emitting turn.finished.
    private func finishTurn(turnId: String, conversation: Conversation?) {
        if activeTurnId == turnId {
            activeTask = nil
            activeTurnId = nil
            currentEmitter = nil
            currentJournal = nil
        }
        if let conversation, session != nil {
            session?.conversation = conversation
        }
        if let live = session {
            AgentCancellationRegistry.shared.clear(conversationID: live.conversation.id)
        }
    }

    private func execute(
        turnId: String,
        text: String,
        images: [ChatImagePayload],
        snapshot: LiveSession,
        emitter: EventEmitter,
        journal: TurnJournal,
        resumeConversation: Conversation? = nil
    ) async throws -> Conversation {
        // Session start validated the backend; model.set validates it again. Each local
        // backend kind gets AgentCore's own client (custom → OpenAI-compatible at baseURL).
        let capabilities = ModelCapabilityProfile.detect(snapshot.model)
        let compatibility = ProviderCompatibility.resolve(
            backend: snapshot.backend,
            model: snapshot.model,
            capabilities: capabilities)
        let backend = Self.makeBackend(
            snapshot.backend,
            modelID: snapshot.model.id,
            compatibility: compatibility)
        let model = Self.modelDescriptor(snapshot.model, backend: snapshot.backend)
        let permission = Self.agentPermission(snapshot.permission)
        let safeMode = permission.enablesSafeMode
            ? snapshot.settings.safeModeConfig(projectRoots: [snapshot.projectRoot])
            : nil

        let desk = self.desk
        let coordinator = ShellApprovalCoordinator(
            review: { request in await desk.waitForApproval(request.id) },
            onEvent: { event in
                if case .approvalRequested(let request) = event { await desk.expectApproval(request.id) }
                journal.recordApprovalEvent(event)
                emitter.emit(approvalEvent: event)
            })
        let questionReviewer = UserQuestionReviewer(ask: { question in
            await desk.waitForAnswer(question.id) {
                emitter.emit(ProtocolV0.QuestionAskedEvent(
                    id: question.id.uuidString,
                    question: question.question,
                    options: question.options))
            }
        })
        // Ask surfaces pending file changes as patch.requested and waits for patch.decision;
        // plan never reaches review (dispatch refuses mutations); approve/auto/full and legacy
        // edit/yolo accept without per-file patch review (the modern policy layer handles risk).
        let acceptPatches = snapshot.permission == .edit || snapshot.permission == .yolo
            || snapshot.permission == .approve || snapshot.permission == .auto || snapshot.permission == .full
        let deskForPatches = self.desk
        let patchReviewer = PatchReviewer(review: { previews in
            if acceptPatches || previews.isEmpty { return .acceptAll }
            let id = UUID()
            let label = previews.count == 1 ? previews[0].path : "\(previews.count) files"
            let diff = previews.map { $0.unifiedReviewPreview() }.joined(separator: "\n")
            journal.recordPatchRequested(id: id.uuidString, path: label, fileCount: previews.count)
            let decision = await deskForPatches.waitForPatch(id) {
                emitter.emit(ProtocolV0.PatchRequestedEvent(
                    id: id.uuidString,
                    path: label,
                    diff: diff,
                    fileCount: previews.count))
            }
            journal.recordPatchSettled(id: id.uuidString, decision: decision == .acceptAll ? "acceptAll" : "rejectAll")
            emitter.emit(ProtocolV0.PatchSettledEvent(
                id: id.uuidString,
                decision: decision == .acceptAll ? .acceptAll : .rejectAll))
            return decision == .acceptAll ? .acceptAll : .rejectAll
        })
        let thinking: ThinkingRequestConfig? = {
            guard let requested = snapshot.effort,
                  let capability = capabilities.thinking else { return nil }
            let effort = ThinkingEffort(rawValue: requested.rawValue) ?? .medium
            return ThinkingRequestConfig(capability: capability, effort: effort)
        }()
        let prepared = await AgentRunBootstrap.prepareChatRun(
            workerModel: model,
            settings: snapshot.settings,
            store: snapshot.modelSettings,
            xcodeMCPLive: false,
            headless: false,
            safeMode: safeMode,
            patchReviewer: patchReviewer,
            userQuestionReviewer: questionReviewer,
            shellApprovalCoordinator: coordinator,
            orchestratorBrief: nil,
            thinking: thinking,
            executionMode: permission)
        await ToolRegistry.shared.registerBuiltins()

        var config = prepared.config
        if capabilities.contextWindow <= 16_384 {
            // Names only: small-context models need their system budget for tool schemas.
            config.skillIndexMaxEntries = 40
            config.skillIndexMaxDescriptionChars = 0
        }
        // AgentCore's implicit BuildGuard launches project commands directly.
        // Desk checks must go through the registered tools (approval, explicit
        // rules and sandbox). The ledger and bounded verification nudges remain on.
        config.verifyEdits = false
        config.promptCacheKey = "vc2-\(snapshot.id)"
        config.checkpointTurnID = UUID(uuidString: turnId)
        config.safePointHandler = { conversation, iteration in
            if !journal.recordSafePoint(conversation, iteration: iteration) {
                emitter.emit(ProtocolV0.InfoEvent(message: "Could not save the recovery point. Review changes before retrying an interrupted turn."))
            }
        }
        config.disabledToolNames.formUnion(pluginNames.filter { snapshot.engine.tools[$0] == false })
        let hasCua = snapshot.engine.mcp.contains { $0.id == "cua_driver" && $0.enabled }
        var hostBlocks: [String] = []
        if let existing = config.hostSystemPrompt?.trimmingCharacters(in: .whitespacesAndNewlines), !existing.isEmpty {
            hostBlocks.append(existing)
        }
        // Family guidance A/B validation: opt-in env switch lets benchmarks compare the
        // tuned guidance against the neutral harness prompt; production always enables it.
        let guidance = ProcessInfo.processInfo.environment["VIBECODE2_DISABLE_FAMILY_GUIDANCE"] == "1"
            ? capabilities.guidance.filter { !$0.hasPrefix("- Family guidance:") }
            : capabilities.guidance
        hostBlocks.append(HarnessPrompt.text(
            hasCuaDriver: hasCua,
            profile: capabilities.promptProfile,
            guidance: guidance))
        let modeGuidance: String = {
            switch snapshot.permission {
            case .ask:
                return "# Permission mode: Ask for approval\nAsk the user before using any tool or the internet. Wait for approval before continuing."
            case .approve:
                return "# Permission mode: Approve for me\nRoutine tool calls run automatically; risky actions (credentials, privilege escalation, destructive commands, MCP) ask first."
            case .auto:
                return PolicyGuard.sandboxDisabled
                    ? "# Permission mode: Run automatically\nThe sandbox is off. Risky actions require approval. Stay inside the workspace."
                    : "# Permission mode: Run automatically\nStay inside the workspace and respect tool policy."
            case .full:
                return "# Permission mode: Full access\nThe user explicitly confirmed Full access; the sandbox is off and every tool runs without approval prompts."
            default:
                return ""
            }
        }()
        if !modeGuidance.isEmpty { hostBlocks.append(modeGuidance) }
        if ProcessInfo.processInfo.environment["VIBECODE2_SESSION_SANDBOX"] == "1" {
            hostBlocks.append("# Sandbox write fence\nFilesystem writes are limited to the current workspace folder and app temp/state paths. If the user asks to create or change files outside the workspace (for example Desktop or Documents), do not attempt the command and pretend it worked: tell them the sandbox blocks it and they can switch Permission to Full access or bind that folder as a project.")
        }
        let protectedCheckout = ProcessInfo.processInfo.environment["VIBECODE2_PROTECTED_CHECKOUT"] ?? ""
        let workspacePath = snapshot.projectRoot.standardizedFileURL.path
        if !protectedCheckout.isEmpty,
           URL(fileURLWithPath: protectedCheckout).standardizedFileURL.path != workspacePath {
            let linked = ["node_modules", ".venv", "venv"].filter {
                FileManager.default.fileExists(atPath: snapshot.projectRoot.appendingPathComponent($0).path)
            }
            let lines = [
                "# Workspace context",
                "- You are working in an isolated git worktree: \(workspacePath)",
                "- Main checkout: \(protectedCheckout)",
                linked.isEmpty
                    ? "- Shared dependency directories are not linked in this worktree yet."
                    : "- Shared dependency directories linked from the main checkout: \(linked.joined(separator: ", "))",
                "- Missing gitignored dependencies are an environment fact, not a repository defect. For read-only audits or verification, the main checkout may be used when it has the dependencies; do not edit files in the main checkout from a worktree session."
            ]
            hostBlocks.append(lines.joined(separator: "\n"))
        }
        if let extraSkills = EngineSkills.extraIndex(
            projectRoot: snapshot.projectRoot,
            worktreeRoot: snapshot.conversation.worktreeRootURL,
            includeCua: hasCua,
            compact: capabilities.contextWindow <= 16_384) {
            hostBlocks.append(extraSkills)
        }
        config.hostSystemPrompt = hostBlocks.joined(separator: "\n\n")
        let plan = ContextPlanner(
            window: capabilities.contextWindow,
            output: capabilities.outputReserve,
            triggerPercent: capabilities.compactionTriggerPercent,
            toolBytes: capabilities.toolResultBytes,
            maxSteps: capabilities.maxSteps,
            maxCalls: capabilities.maxCalls,
            keepHead: capabilities.keepHead,
            threshold: config.contextBudgetTokens)
        config.contextBudgetTokens = plan.trigger
        config.maxIterations = min(config.maxIterations, plan.maxSteps)
        let calls = TurnCallBudget(plan.maxCalls)
        let sampling = prepared.sampling
        let conversation = snapshot.conversation
        let work = Task {
            let loop = AgentLoop(
                backend: PlannedBackend(
                    base: backend,
                    plan: plan,
                    allowTools: capabilities.supportsTools,
                    coreToolsOnly: capabilities.toolSchemaPolicy == .core),
                model: model,
                config: config)
            let handleEvent: @Sendable (LoopEvent) async -> Void = { loopEvent in
                let accepted = await calls.accept(loopEvent)
                journal.record(loopEvent: accepted)
                emitter.emit(loopEvent: accepted)
            }
            if let resumeConversation {
                return try await loop.resume(
                    conversation: resumeConversation,
                    sampling: sampling,
                    events: handleEvent)
            }
            return try await loop.run(
                userMessage: text,
                conversation: conversation,
                sampling: sampling,
                images: images,
                events: handleEvent)
        }
        return try await withTaskCancellationHandler {
            try await work.value
        } onCancel: {
            work.cancel()
        }
    }

    // MARK: - mappings

    private static func agentBackend(_ kind: ProtocolV0.BackendKind) -> BackendIdentifier {
        switch kind {
        case .ollama: return .ollama
        case .unslothStudio: return .unslothStudio
        case .lmStudio: return .lmStudio
        case .exo: return .exo
        case .omlx: return .omlx
        case .custom: return .custom
        case .openrouter, .openai, .anthropic, .groq, .deepseek, .xai, .mistral, .together, .fireworks, .google:
            return .custom
        }
    }

    private static func agentPermission(_ permission: ProtocolV0.ExecutionMode) -> ExecutionMode {
        switch permission {
        case .ask: return .build
        case .approve, .auto, .full: return .full
        case .plan: return .plan
        case .build: return .build
        case .edit: return .edit
        case .yolo: return .yolo
        }
    }

    private static func modelDescriptor(_ spec: ProtocolV0.ModelSpec, backend: ProtocolV0.BackendConfig) -> ModelDescriptor {
        ModelDescriptor(
            id: spec.id,
            displayName: spec.displayName ?? spec.id,
            backend: agentBackend(backend.kind),
            supportsTools: spec.supportsTools ?? true,
            contextLength: spec.contextLength,
            parameterCountB: spec.parameterCountB)
    }

    /// Resolve the wire endpoint for AgentCore's per-kind local backends: host/port come
    /// from the configured base URL when given, otherwise the backend's default port.
    private static func endpoint(_ raw: String?) -> (host: String, port: Int?) {
        guard let raw, !raw.isEmpty, let url = URL(string: raw), let host = url.host, !host.isEmpty else {
            return ("127.0.0.1", nil)
        }
        return (host, url.port)
    }

    /// Build the OpenAI-compatible client for a validated backend config. VibeCode2 is
    /// local-first: local kinds name loopback/LAN servers; named cloud kinds are explicit
    /// opt-in and host-validated by LocalBackendPolicy. The exact configured base URL is
    /// preserved (scheme, host, port, subpath), and no client reads a credential file outside
    /// VibeCode2's own store. All kinds share AgentCore's OpenAI-compatible wire encoding.
    private static func makeBackend(
        _ config: ProtocolV0.BackendConfig,
        modelID: String,
        compatibility: OpenAICompatibility = .default
    ) -> InferenceBackend {
        let key = config.apiKey?.trimmingCharacters(in: .whitespacesAndNewlines)
        let apiKey = (key?.isEmpty == false) ? key : nil
        let baseURL = LocalBackendPolicy.resolvedBaseURL(for: config)
            ?? URL(string: "http://127.0.0.1:1234/v1")!
        if config.kind == .anthropic {
            return AnthropicBackend(baseURL: baseURL, apiKey: apiKey)
        }
        if config.kind == .google {
            // VibeCode2's validation base URL is the OpenAI-compatible endpoint
            // (`/v1beta/openai`); the native Gemini adapter uses the versioned root.
            let native = URL(string: baseURL.absoluteString.replacingOccurrences(of: "/openai", with: "")) ?? baseURL
            return GoogleGeminiBackend(baseURL: native, apiKey: apiKey)
        }
        if config.kind == .openai {
            return OpenAIResponsesBackend(baseURL: baseURL, apiKey: apiKey)
        }
        return LocalOpenAIBackend(
            identifier: agentBackend(config.kind),
            baseURL: baseURL,
            apiKey: apiKey,
            compatibility: compatibility)
    }

    /// Validate a backend config through VibeCode2's local-first endpoint policy (mirrored in
    /// protocol's `validateLocalBackendURL`). Cloud kinds are restricted to their allowed host;
    /// unconfigured public model hosts are refused.
    private static func backendProblem(_ config: ProtocolV0.BackendConfig) -> (code: ProtocolV0.ErrorCode, message: String)? {
        LocalBackendPolicy.problem(for: config)
    }

}
