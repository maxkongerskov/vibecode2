// WorkspaceShell — the Phase 6 app shell (DIRECTION §7): Sidebar (Chats · Projects ·
// Models), the live desk for the active chat, and the sheets/overlays that hang off it
// (title menu, ⌘K palette, Settings, worktree review). It owns the WorkspaceController;
// each chat's DeskHost owns one DeskController and checkpoints it into the store.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button, Icon, useToast } from '@modules/design-system'
import { isInstrumentActive } from '@modules/instrument'
import { shortWorktreeBranch } from '@modules/composer'
import type { BackendConfig, BackendKind, EngineReport, EngineSettings, PermissionRule } from '@modules/protocol'
import type { BlockedEntry } from '@modules/permissions'
import {
  DeskController,
  DeskView,
  WorkspaceController,
  acpStopReasonForOutcome,
  approvalDecisionFromRemote,
  defaultEngineSettings,
  patchDecisionFromRemote,
  engineSettingsFrom,
  pruneSkillSwitches,
  loadAutomations,
  saveAutomations,
  type Automation,
  type ThemeChoice,
  type WorkspaceSettings,
  type WorkspaceEngineSettings,
  type WorkspaceSearchResult,
  type WorkspaceSession,
  windowWorkspace
} from '@modules/session'
import { Palette, type PaletteAction } from './Palette'
import { PermissionsSheet } from './PermissionsSheet'
import { ReviewSheet } from './ReviewSheet'
import { SettingsSheet, type SettingsGroup } from './SettingsSheet'
import { useFullDiskAccess } from './use-full-disk-access'
import { Sidebar, type SidebarSection } from './Sidebar'
import { TitleMenu } from './TitleMenu'
import './shell.css'

function useClock(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}

interface Restore {
  sessionId: string
  blocks: unknown[]
  history?: string
}

type NoticeTone = 'ok' | 'err' | 'warn'

interface DeskHostProps {
  controller: WorkspaceController
  desk: DeskController
  session: WorkspaceSession
  initialBlocks: unknown[]
  initialHistory?: string
  initialQueue?: import('@modules/protocol').QueuedMessage[]
  scrollTarget?: { turnId: string; nonce: number }
  experience?: 'assistant' | 'developer'
  title: ReactNode
  /** Rendered inside the title bar so the sidebar toggle stays clickable above the drag region. */
  sidebarToggle?: ReactNode
  onFirstMessage(text: string): void
  onReviewWorktree(): void
  rules: PermissionRule[]
  onRulesChange(rules: PermissionRule[]): void
  /** This project's engine settings, pushed to the sidecar on change (Phase 8). */
  engine: EngineSettings
  modelContext: Record<string, number>
  modelCompatibility: WorkspaceSettings['modelCompatibility']
  sandbox: boolean
  onSandboxChange(enabled: boolean): void
  onCapabilitiesReady(inspect: () => Promise<EngineReport | null>): void
  /** The desk answers with its catalog at session start and after every settings.update. */
  onCapabilities(report: EngineReport | null): void
  onOpenPermissions(): void
  onBlocked(entry: BlockedEntry): void
  onForkTurn(turnId: string): void
  onCreateAutomation?(prompt: string): void
  /** Bumped when the user explicitly switches the open chat's provider. */
  providerEpoch: number
  /** Switch this chat to a model discovered on another local provider. */
  onSwitchProviderModel?(backend: BackendConfig, modelId: string): void | Promise<void>
}

/** One chat's live desk: its own DeskController over the workspace mode store. */
function DeskHost({
  controller,
  desk,
  session,
  initialBlocks,
  initialHistory,
  initialQueue,
  scrollTarget,
  experience = 'assistant',
  title,
  sidebarToggle,
  onFirstMessage,
  onReviewWorktree,
  rules,
  onRulesChange,
  engine,
  modelContext,
  modelCompatibility,
  sandbox,
  onSandboxChange,
  onCapabilitiesReady,
  onCapabilities,
  onOpenPermissions,
  onBlocked,
  onForkTurn,
  onCreateAutomation,
  onSwitchProviderModel,
  providerEpoch
}: DeskHostProps) {
  // Freeze the connect inputs the chat was opened with. The desk checkpoints its active
  // model (and resolved backend) back into the session record; feeding those store
  // updates back in as connect inputs would restart the engine session mid-turn.
  const [opened, setOpened] = useState(() => ({ backend: session.backend, modelId: session.modelId ?? undefined }))
  const firstEpoch = useRef(providerEpoch)
  const sessionBackend = session.backend
  const sessionModelId = session.modelId ?? undefined
  useEffect(() => {
    if (providerEpoch === firstEpoch.current) return
    firstEpoch.current = providerEpoch
    setOpened({ backend: sessionBackend, modelId: sessionModelId })
  }, [providerEpoch, sessionBackend, sessionModelId])

  useEffect(() => {
    let lastReport: EngineReport | null = null
    const sync = (): void => {
      const state = desk.getSnapshot()
      // Capabilities live with the session, not with the sheet: hand every new report up so
      // Settings shows the engine's real catalog without the user asking for it.
      if (state.capabilities !== lastReport) {
        lastReport = state.capabilities
        onCapabilities(state.capabilities)
      }
      controller.noteDeskState(session.id, {
        transcript: state.transcript,
        modes: state.modes,
        backend: state.backend,
        activeModelId: state.activeModelId,
        status: state.status,
        engineHistory: state.engineHistory,
        queue: state.queue
      })
    }
    const unsubscribe = desk.subscribe(sync)
    sync()
    return unsubscribe
  }, [controller, desk, session.id, onCapabilities])

  return (
    <DeskView
      controller={desk}
      projectRoot={session.workdir}
      mainCheckout={session.worktree ? session.projectRoot : null}
      modesKey={session.projectRoot}
      backend={opened.backend}
      modelId={opened.modelId}
      restore={{
        blocks: initialBlocks,
        ...(initialHistory ? { history: initialHistory } : {}),
        ...(initialQueue && initialQueue.length > 0 ? { queue: initialQueue } : {})
      }}
      title={title}
      leading={sidebarToggle}
      worktree={
        session.worktree
          ? { branch: session.worktree.branch, base: session.worktree.base, onReview: onReviewWorktree }
          : null
      }
      onFirstMessage={onFirstMessage}
      rules={rules}
      onRulesChange={onRulesChange}
      engine={engine}
      modelContext={modelContext}
      modelCompatibility={modelCompatibility}
      onSwitchProviderModel={onSwitchProviderModel}
      sandbox={sandbox}
      onSandboxChange={onSandboxChange}
      onCapabilitiesReady={onCapabilitiesReady}
      onOpenPermissions={onOpenPermissions}
      onBlocked={onBlocked}
      onBrowseVisit={(event) =>
        controller.recordBrowseVisit({
          ...event,
          projectRoot: session.projectRoot,
          sessionId: session.id
        })
      }
      hint="Tell VibeCode2 what you want to make or fix · saved on this Mac"
      onForkTurn={onForkTurn}
      onCreateAutomation={onCreateAutomation}
      scrollTarget={scrollTarget}
      experience={experience}
    />
  )
}

export function WorkspaceShell() {
  const [controller] = useState(() => new WorkspaceController())
  const ws = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const toast = useToast()
  const fullDiskAccess = useFullDiskAccess()
  const now = useClock(30_000)
  const [section, setSection] = useState<SidebarSection>('chats')
  const [sidebarFolded, setSidebarFolded] = useState(false)
  const [settingsInitialGroup, setSettingsInitialGroup] = useState<SettingsGroup | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState<WorkspaceSearchResult[]>([])
  const [scrollTarget, setScrollTarget] = useState<{ sessionId: string; turnId: string; nonce: number } | null>(null)
  const [automations, setAutomations] = useState<Automation[]>([])
  const automationsLoadedRef = useRef(false)
  const executeAutomationRef = useRef<(task: Automation, runId?: string) => Promise<void>>(async () => undefined)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [reviewSessionId, setReviewSessionId] = useState<string | null>(null)
  const [permissionsOpen, setPermissionsOpen] = useState(false)
  const [restore, setRestore] = useState<Restore | null>(null)
  const [binding, setBinding] = useState(false)
  const [providerEpoch, setProviderEpoch] = useState(0)
  // Phase 8: the desk that owns the active chat answers `capabilities.inspect`; Settings reads
  // through this ref, so the sheet never talks to the engine on its own.
  const inspectRef = useRef<(() => Promise<EngineReport | null>) | null>(null)
  const [report, setReport] = useState<EngineReport | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  // One live DeskController per chat for the whole shell lifetime: switching chats keeps
  // background turns running and their checkpoints flowing into the store.
  const desksRef = useRef(new Map<string, DeskController>())
  const remoteActiveRef = useRef(new Map<string, { desk: DeskController; sessionId: string }>())
  const remoteControlReply = useCallback(
    (requestId: string, result: { ok: boolean; sessionId?: string; title?: string; projectRoot?: string; closed?: number; error?: string }): void => {
      const workspace = windowWorkspace()
      if (!workspace?.remoteControlReply) return
      void workspace.remoteControlReply(requestId, result).catch(() => false)
    },
    []
  )
  const deskFor = useCallback(
    (sessionId: string): DeskController => {
      const existing = desksRef.current.get(sessionId)
      if (existing) return existing
      const desk = new DeskController({ storage: controller.modeStorage(), chatKey: sessionId })
      desksRef.current.set(sessionId, desk)
      desk.subscribe(() => {
        const state = desk.getSnapshot()
        controller.noteDeskState(sessionId, {
          transcript: state.transcript,
          modes: state.modes,
          backend: state.backend,
          activeModelId: state.activeModelId,
          status: state.status,
          engineHistory: state.engineHistory,
          queue: state.queue
        })
      })
      return desk
    },
    [controller]
  )

  useEffect(() => {
    void controller.load()
  }, [controller])

  useEffect(() => {
    if (ws.saveError) toast.push(ws.saveError, 'err')
  }, [ws.saveError, toast])

  useEffect(() => {
    const onUnload = (): void => {
      controller.flushSync()
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      for (const desk of desksRef.current.values()) desk.dispose()
      desksRef.current.clear()
      controller.dispose()
    }
  }, [controller])

  // Sidebar search: title filtering stays instant; stored transcripts are searched in main.
  useEffect(() => {
    const text = query.trim()
    if (text.length < 2) {
      setSearchResults([])
      return
    }
    let live = true
    const timer = window.setTimeout(() => {
      const workspace = windowWorkspace()
      if (!workspace?.search) return
      void workspace
        .search(text)
        .then((results) => {
          if (live) setSearchResults(results)
        })
        .catch(() => {
          if (live) setSearchResults([])
        })
    }, 120)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [query, ws.sessions])

  // Automations live in the workspace store and are ticked by main; main emits a due event
  // with the owning chat so scheduled prompts never drift into whichever chat is active.
  useEffect(() => {
    let live = true
    const workspace = windowWorkspace()
    const load = async (): Promise<void> => {
      if (workspace?.listAutomations) {
        try {
          const list = await workspace.listAutomations()
          if (live) setAutomations(list)
        } catch {
          if (live) setAutomations(loadAutomations())
        }
      } else {
        setAutomations(loadAutomations())
      }
      automationsLoadedRef.current = true
    }
    void load()
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!automationsLoadedRef.current) return
    const workspace = windowWorkspace()
    if (workspace?.saveAutomations) void workspace.saveAutomations(automations).catch(() => false)
    else saveAutomations(automations)
  }, [automations])

  const refreshAutomations = useCallback((): void => {
    const workspace = windowWorkspace()
    if (!workspace?.listAutomations) return
    void workspace.listAutomations().then(setAutomations).catch(() => undefined)
  }, [])

  const completeAutomationRun = useCallback((task: Automation, runId: string | undefined, ok: boolean, error?: string): void => {
    const workspace = windowWorkspace()
    if (workspace?.completeAutomation) {
      void workspace
        .completeAutomation({ id: task.id, ...(runId ? { runId } : {}), ok, ...(error ? { error } : {}) })
        .then(() => refreshAutomations())
        .catch(() => undefined)
      return
    }
    // Local fallback (plain browser/tests): update the record in memory.
    setAutomations((current) =>
      current.map((entry) => {
        if (entry.id !== task.id) return entry
        const runs = [...(entry.runs ?? [])]
        const index = runId ? runs.findIndex((run) => run.id === runId) : runs.length - 1
        if (index >= 0) {
          runs[index] = {
            ...runs[index]!,
            status: ok ? 'completed' : 'failed',
            finishedAt: Date.now(),
            ...(error ? { error } : {})
          }
        }
        return { ...entry, runs }
      })
    )
  }, [refreshAutomations])

  const ensureDeskConnected = useCallback(
    async (session: WorkspaceSession): Promise<DeskController> => {
      const desk = deskFor(session.id)
      if (desk.getSnapshot().status === 'ready') return desk
      const [conversation, snapshot] = await Promise.all([controller.getConversation(session.id), Promise.resolve(controller.getSnapshot())])
      const root = session.projectRoot
      const rules = controller.permissionRulesFor(root)
      const engine = snapshot.engineSettings[root] ?? defaultEngineSettings()
      const ok = await desk.connect({
        projectRoot: session.workdir,
        modesKey: root,
        backend: session.backend,
        modelId: session.modelId ?? undefined,
        modes: session.modes,
        rules,
        engine: engineSettingsFrom(engine),
        modelContext: snapshot.settings.modelContext,
        modelCompatibility: snapshot.settings.modelCompatibility,
        sandbox: snapshot.settings.sandbox !== false,
        ...(conversation?.engineMessages ? { history: conversation.engineMessages } : {}),
        ...(Array.isArray(conversation?.blocks) ? { restoreBlocks: conversation.blocks } : {}),
        ...(session.queued && session.queued.length > 0 ? { restoreQueue: session.queued } : {})
      })
      if (!ok) throw new Error(desk.getSnapshot().lastError ?? 'Could not connect that chat.')
      return desk
    },
    [controller, deskFor]
  )

  const executeAutomation = useCallback(
    async (task: Automation, runId?: string): Promise<void> => {
      const session = ws.sessions.find((entry) => entry.id === task.sessionId)
      if (!session) {
        completeAutomationRun(task, runId, false, 'The target chat no longer exists.')
        toast.push(`Automation “${task.name}” skipped — its chat no longer exists.`, 'warn')
        return
      }
      try {
        const desk = await ensureDeskConnected(session)
        const result = await desk.send(task.prompt)
        if (!result.ok) {
          completeAutomationRun(task, runId, false, result.error)
          toast.push(`Automation “${task.name}” failed: ${result.error ?? 'could not send'}`, 'err')
          return
        }
        completeAutomationRun(task, runId, true)
        toast.push(`Automation “${task.name}” sent to “${session.title}”.`, 'ok')
      } catch (error) {
        const message = error instanceof Error && error.message ? error.message : 'could not connect the chat'
        completeAutomationRun(task, runId, false, message)
        toast.push(`Automation “${task.name}” failed: ${message}`, 'err')
      }
    },
    [completeAutomationRun, ensureDeskConnected, toast, ws.sessions]
  )
  executeAutomationRef.current = executeAutomation

  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.onAutomationDue) return
    return workspace.onAutomationDue((payload) => {
      void executeAutomationRef.current(payload.automation, payload.runId)
    })
  }, [])

  const changeAutomations = useCallback(
    (tasks: Automation[]): void => {
      const snapshot = controller.getSnapshot()
      const active = snapshot.sessions.find((entry) => entry.id === snapshot.activeSessionId) ?? null
      setAutomations((current) =>
        tasks.map((task) => {
          const existing = current.find((entry) => entry.id === task.id)
          if (existing || task.sessionId || !active) return task
          return {
            ...task,
            sessionId: active.id,
            projectId: active.projectId,
            projectRoot: active.projectRoot
          }
        })
      )
    },
    [controller]
  )

  const runAutomationNow = (task: Automation): void => {
    const workspace = windowWorkspace()
    if (workspace?.runAutomationNow) {
      void workspace
        .runAutomationNow(task.id)
        .then((result) => {
          if (!result.ok) toast.push(`Automation “${task.name}” skipped: ${result.error ?? 'could not run'}`, 'warn')
        })
        .catch(() => undefined)
      return
    }
    void executeAutomationRef.current(task)
  }

  const createLoopAutomation = useCallback(
    (prompt: string): void => {
      const snapshot = controller.getSnapshot()
      const active = snapshot.sessions.find((entry) => entry.id === snapshot.activeSessionId) ?? null
      if (!active) return
      const trimmed = prompt.trim()
      if (!trimmed) return
      const nowMs = Date.now()
      const task: Automation = {
        id: `a-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: trimmed.replace(/\s+/g, ' ').slice(0, 48) || 'Loop',
        prompt: trimmed,
        frequency: 'hourly',
        enabled: true,
        createdAt: nowMs,
        sessionId: active.id,
        projectId: active.projectId,
        projectRoot: active.projectRoot,
        runs: []
      }
      setAutomations((current) => [...current, task])
      toast.push(`Created an hourly automation in “${active.title}”.`, 'ok')
    },
    [controller, toast]
  )

  // Remote API / Telegram messages → active chat, replying when done. Streaming ACP
  // requests also receive live session/update events derived from the desk transcript.
  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.onRemoteMessage) return
    return workspace.onRemoteMessage((message) => {
      const requested = typeof message.sessionId === 'string' && message.sessionId.length > 0
      const session = requested
        ? ws.sessions.find((entry) => entry.id === message.sessionId) ?? null
        : ws.sessions.find((entry) => entry.id === ws.activeSessionId) ?? ws.sessions[0] ?? null
      if (!session) {
        void workspace.remoteReply?.(
          message.id,
          requested ? `No such chat: ${message.sessionId}` : 'No chat is open in VibeCode2.'
        )
        return
      }
      const desk = deskFor(session.id)
      remoteActiveRef.current.set(message.id, { desk, sessionId: session.id })
      const emit = (update: { sessionUpdate: string; [key: string]: unknown }): void => {
        if (message.stream) void workspace.remoteEvent?.(message.id, update)
      }
      if (!requested) emit({ sessionUpdate: 'session_bound', sessionId: session.id })
      const seen = new Map<string, { kind: string; content?: string; state?: string; decision?: string; answer?: string }>()
      for (const block of desk.getSnapshot().transcript.blocks) {
        seen.set(block.id, {
          kind: block.kind,
          ...(block.kind === 'assistant' || block.kind === 'thinking' ? { content: block.content } : {}),
          ...(block.kind === 'tool' ? { state: block.state, content: block.resultContent ?? '' } : {}),
          ...(block.kind === 'approval' || block.kind === 'patch' ? { decision: block.decision } : {}),
          ...(block.kind === 'question' ? { answer: block.answer } : {})
        })
      }
      let lastPhase = desk.getSnapshot().instrument.phase
      const sync = (): void => {
        if (!message.stream) return
        const snapshot = desk.getSnapshot()
        for (const block of snapshot.transcript.blocks) {
          const prev = seen.get(block.id)
          if (block.kind === 'assistant') {
            const previous = prev?.content ?? ''
            if (block.content.length > previous.length) {
              emit({
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: block.content.slice(previous.length) }
              })
            }
            seen.set(block.id, { kind: block.kind, content: block.content })
          } else if (block.kind === 'thinking') {
            const previous = prev?.content ?? ''
            if (block.content.length > previous.length) {
              emit({
                sessionUpdate: 'agent_thought_chunk',
                content: { type: 'text', text: block.content.slice(previous.length) }
              })
            }
            seen.set(block.id, { kind: block.kind, content: block.content })
          } else if (block.kind === 'tool') {
            const status = block.state === 'error' ? 'failed' : block.state === 'ok' ? 'completed' : 'in_progress'
            if (!prev) {
              emit({
                sessionUpdate: 'tool_call',
                toolCallId: block.callId,
                title: block.label || block.name,
                kind: 'other',
                status,
                ...(block.arguments ? { rawInput: block.arguments } : {})
              })
            } else if (prev.state !== block.state || prev.content !== (block.resultContent ?? '')) {
              emit({
                sessionUpdate: 'tool_call_update',
                toolCallId: block.callId,
                title: block.label || block.name,
                status,
                ...(block.resultContent
                  ? { content: [{ type: 'text', text: block.resultContent.slice(0, 4000) }] }
                  : {})
              })
            }
            seen.set(block.id, { kind: block.kind, state: block.state, content: block.resultContent ?? '' })
          } else if (block.kind === 'approval') {
            if (!prev) {
              emit({
                sessionUpdate: 'approval_requested',
                approvalId: block.requestId,
                toolName: block.toolName,
                command: block.command ?? '',
                detail: block.detail,
                reason: block.reason
              })
            } else if (block.decision && prev.decision !== block.decision) {
              emit({ sessionUpdate: 'approval_settled', approvalId: block.requestId, decision: block.decision })
            }
            seen.set(block.id, { kind: block.kind, decision: block.decision })
          } else if (block.kind === 'patch') {
            if (!prev) {
              emit({
                sessionUpdate: 'patch_requested',
                patchId: block.requestId,
                path: block.path,
                diff: block.diff.slice(0, 12_000),
                fileCount: block.fileCount
              })
            } else if (block.decision && prev.decision !== block.decision) {
              emit({ sessionUpdate: 'patch_settled', patchId: block.requestId, decision: block.decision })
            }
            seen.set(block.id, { kind: block.kind, decision: block.decision })
          } else if (block.kind === 'question') {
            if (!prev) {
              emit({
                sessionUpdate: 'question_requested',
                questionId: block.questionId,
                question: block.question,
                options: block.options
              })
            } else if (block.answer !== undefined && prev.answer !== block.answer) {
              emit({ sessionUpdate: 'question_answered', questionId: block.questionId, answer: block.answer })
            }
            seen.set(block.id, { kind: block.kind, answer: block.answer })
          }
        }
        const phase = snapshot.instrument.phase
        if (phase !== lastPhase) {
          lastPhase = phase
          emit({ sessionUpdate: 'state', phase })
        }
      }
      let unsubscribe = (): void => undefined
      if (message.stream) unsubscribe = desk.subscribe(sync)
      let finished = false
      const release = (): void => {
        if (finished) return
        finished = true
        unsubscribe()
        remoteActiveRef.current.delete(message.id)
      }
      // Follow-ups while a turn is live steer instead of starting a second loop.
      void desk.steer(message.text).then((result) => {
        if (!result.ok) {
          release()
          void workspace.remoteReply?.(message.id, `VibeCode2 could not accept that: ${result.error ?? 'unknown error'}`)
          return
        }
        const started = Date.now()
        const timer = window.setInterval(() => {
          const snapshot = desk.getSnapshot()
          const phase = snapshot.instrument.phase
          const terminal = phase === 'done' || phase === 'error' || phase === 'interrupted'
          if (!terminal && Date.now() - started < 5 * 60_000) return
          window.clearInterval(timer)
          sync()
          release()
          const assistants = snapshot.transcript.blocks.filter((block) => block.kind === 'assistant')
          const last = assistants[assistants.length - 1] as { content?: string } | undefined
          const text = terminal
            ? last?.content?.trim() || (phase === 'error' ? snapshot.lastError ?? 'Turn failed.' : 'Done.')
            : 'Still working — check VibeCode2.'
          const stopReason = terminal
            ? acpStopReasonForOutcome(phase, snapshot.instrument.lastReason)
            : 'refusal'
          void workspace.remoteReply?.(message.id, text, stopReason)
        }, 120)
      })
    })
  }, [deskFor, ws.activeSessionId, ws.sessions])

  // ACP session/cancel: stop whichever remote turn owns this request id.
  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.onRemoteCancel) return
    return workspace.onRemoteCancel((id) => {
      const active = remoteActiveRef.current.get(id)
      if (active) void active.desk.stop()
    })
  }, [])

  // ACP session/load | session/resume: select an existing stored chat in the desktop shell.
  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.onRemoteSelect) return
    return workspace.onRemoteSelect((request) => {
      const session = ws.sessions.find((entry) => entry.id === request.sessionId)
      if (!session) {
        remoteControlReply(request.requestId, { ok: false, error: 'No such chat.' })
        return
      }
      void controller
        .selectSession(session.id)
        .then(() => {
          const latest = controller.getSnapshot().sessions.find((entry) => entry.id === session.id) ?? session
          remoteControlReply(request.requestId, {
            ok: true,
            sessionId: latest.id,
            title: latest.title,
            projectRoot: latest.projectRoot
          })
        })
        .catch((error: unknown) => {
          remoteControlReply(request.requestId, {
            ok: false,
            error: error instanceof Error && error.message ? error.message : 'Could not select that chat.'
          })
        })
    })
  }, [controller, remoteControlReply, ws.sessions])

  // ACP session/new: create a real stored chat in the active project (or scratch).
  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.onRemoteNew) return
    return workspace.onRemoteNew((request) => {
      void (async () => {
        try {
          await controller.flush()
          const result = request.forkFrom ? await controller.forkSession(request.forkFrom) : await controller.createSession()
          if (!result.ok || !result.session) {
            remoteControlReply(request.requestId, { ok: false, error: result.error ?? 'Could not create a chat.' })
            return
          }
          remoteControlReply(request.requestId, {
            ok: true,
            sessionId: result.session.id,
            title: result.session.title,
            projectRoot: result.session.projectRoot
          })
        } catch (error) {
          remoteControlReply(request.requestId, {
            ok: false,
            error: error instanceof Error && error.message ? error.message : 'Could not create a chat.'
          })
        }
      })()
    })
  }, [controller, remoteControlReply])

  // ACP session/close: stop the active remote turn(s) targeting that chat (or all).
  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.onRemoteClose) return
    return workspace.onRemoteClose((request) => {
      let closed = 0
      // The legacy active-chat alias targets whichever chat the default prompt used.
      const closeAll = !request.sessionId || request.sessionId === 'vibecode2-active'
      for (const [id, active] of [...remoteActiveRef.current]) {
        if (!closeAll && active.sessionId !== request.sessionId) continue
        remoteActiveRef.current.delete(id)
        closed += 1
        void active.desk.stop()
      }
      remoteControlReply(request.requestId, { ok: true, closed })
    })
  }, [remoteControlReply])

  // ACP session/approval: answer the matching live approval or patch row and reply
  // only after the engine's *.settled event confirms the decision.
  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.onRemoteDecision) return
    return workspace.onRemoteDecision((payload) => {
      const approvalRequestId = payload.approvalRequestId ?? payload.requestId
      const reply = (result: { ok: boolean; error?: string }): void => {
        remoteControlReply(payload.requestId, result)
      }
      for (const desk of desksRef.current.values()) {
        for (const block of desk.getSnapshot().transcript.blocks) {
          if (block.kind === 'approval' && !block.expired && block.requestId === approvalRequestId && block.decision === undefined) {
            const decision = approvalDecisionFromRemote(payload.decision)
            if (!decision) {
              reply({ ok: false, error: 'Invalid approval decision.' })
              return
            }
            void desk.approveAndWait(approvalRequestId, decision).then((ok) => {
              reply(ok ? { ok: true } : { ok: false, error: 'The engine did not settle that approval.' })
            })
            return
          }
          if (block.kind === 'patch' && !block.expired && block.requestId === approvalRequestId && block.decision === undefined) {
            const decision = patchDecisionFromRemote(payload.decision)
            if (!decision) {
              reply({ ok: false, error: 'Invalid patch decision.' })
              return
            }
            void desk.approvePatchAndWait(approvalRequestId, decision).then((ok) => {
              reply(ok ? { ok: true } : { ok: false, error: 'The engine did not settle that patch decision.' })
            })
            return
          }
        }
      }
      reply({ ok: false, error: 'No pending approval or patch matches that requestId.' })
    })
  }, [remoteControlReply])

  // ⌘K / Ctrl-K opens the command palette from anywhere in the shell.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const activeSession = ws.sessions.find((session) => session.id === ws.activeSessionId) ?? null
  const activeProject =
    ws.projects.find((project) => project.id === (activeSession?.projectId ?? ws.activeProjectId)) ?? null

  // Load the stored transcript whenever the active chat changes (relaunch restore).
  useEffect(() => {
    if (!ws.loaded) return
    const id = ws.activeSessionId
    inspectRef.current = null
    setReport(null)
    if (!id) {
      setRestore(null)
      return
    }
    let cancelled = false
    setRestore(null)
    void controller.getConversation(id).then((conversation) => {
      if (cancelled) return
      const history = conversation?.engineMessages
      setRestore({
        sessionId: id,
        blocks: Array.isArray(conversation?.blocks) ? (conversation.blocks as unknown[]) : [],
        ...(typeof history === 'string' && history.length > 0 ? { history } : {})
      })
    })
    return () => {
      cancelled = true
    }
  }, [controller, ws.loaded, ws.activeSessionId])

  const notify = useCallback(
    (message: string, tone: NoticeTone = 'ok'): void => {
      toast.push(message, tone)
    },
    [toast]
  )

  const bindProject = useCallback(async (): Promise<void> => {
    if (binding) return
    setBinding(true)
    try {
      const result = await controller.addProject()
      if (result.ok && result.project) {
        const project = result.project
        const current = controller.getSnapshot()
        const active = current.sessions.find((entry) => entry.id === current.activeSessionId) ?? null
        if (!active) {
          notify(
            project.gitRoot
              ? `Bound ${project.name} · git project${project.isolateByDefault ? ' · new chats isolate in worktrees' : ''}`
              : `Bound ${project.name} · folder project`,
            'ok'
          )
          setSection('projects')
          return
        }
        const desk = desksRef.current.get(active.id)
        if (desk && isInstrumentActive(desk.getSnapshot().instrument)) {
          notify(`Bound ${project.name} — finish this turn, then bind it to the chat.`, 'warn')
          return
        }
        if (active.projectId === project.id) {
          notify(`Already working in ${project.name}.`, 'ok')
          return
        }
        const moved = await controller.moveSession(active.id, project.id)
        if (moved.ok) {
          notify(`Bound ${project.name} to this chat.`, 'ok')
        } else {
          notify(moved.error ?? `Bound ${project.name}, but could not attach this chat to it.`, 'err')
        }
      } else if (result.error !== 'cancelled') {
        notify(result.error ?? 'Could not bind that folder.', 'err')
      }
    } finally {
      setBinding(false)
    }
  }, [binding, controller, notify])

  const startChat = useCallback(async (): Promise<void> => {
    await controller.flush()
    const result = await controller.createSession()
    if (!result.ok) {
      notify(result.error ?? 'Could not start a chat.', 'err')
      return
    }
    if (result.notice) notify(result.notice, 'warn')
    setSection('chats')
  }, [controller, notify])

  const pickSession = useCallback(
    (id: string, turnId?: string): void => {
      if (turnId) setScrollTarget({ sessionId: id, turnId, nonce: Date.now() })
      else setScrollTarget(null)
      void controller.selectSession(id)
    },
    [controller]
  )

  const renameActive = async (title: string): Promise<void> => {
    if (!activeSession) return
    await controller.renameSession(activeSession.id, title)
  }

  const forkSessionById = async (id: string): Promise<void> => {
    await controller.flush()
    const result = await controller.forkSession(id)
    if (result.ok) notify('Forked chat.', 'ok')
    else notify(result.error ?? 'Could not fork the chat.', 'err')
  }

  const moveSessionById = async (id: string, projectId: string): Promise<void> => {
    const result = await controller.moveSession(id, projectId)
    if (result.ok) {
      const name = projectId === 'unbound' ? 'No folder' : ws.projects.find((project) => project.id === projectId)?.name ?? 'folder'
      notify(`Moved chat to ${name}.`, 'ok')
    } else notify(result.error ?? 'Could not move the chat.', 'err')
  }

  const togglePinById = async (id: string): Promise<void> => {
    const session = ws.sessions.find((entry) => entry.id === id)
    if (!session) return
    const pinned = !session.pinned
    const ok = await controller.setSessionPinned(id, pinned)
    if (ok) notify(pinned ? 'Pinned chat.' : 'Unpinned chat.', 'ok')
  }

  const setSessionsPinnedById = async (ids: string[], pinned: boolean): Promise<void> => {
    const wanted = new Set(ids)
    const count = ws.sessions.filter((entry) => wanted.has(entry.id)).length
    if (count === 0) return
    const ok = await controller.setSessionsPinned(ids, pinned)
    if (ok) notify(pinned ? `Pinned ${count} chats.` : `Unpinned ${count} chats.`, 'ok')
  }

  const duplicateSessionById = async (id: string): Promise<void> => {
    await controller.flush()
    const result = await controller.duplicateSession(id)
    if (result.ok) notify('Duplicated chat.', 'ok')
    else notify(result.error ?? 'Could not duplicate the chat.', 'err')
  }

  const exportSessionById = async (id: string): Promise<void> => {
    const result = await controller.exportSession(id)
    if (result.ok) notify(`Exported to ${result.path ?? 'Markdown'}`, 'ok')
    else if (result.error !== 'cancelled') notify(result.error ?? 'Export failed.', 'err')
  }

  const copySessionById = async (id: string): Promise<void> => {
    await controller.flush()
    const workspace = windowWorkspace()
    if (!workspace?.copySessionText) {
      notify('Copy chat is available in the desktop app.', 'err')
      return
    }
    const result = await workspace.copySessionText(id)
    if (result.ok) notify('Copied chat to clipboard.', 'ok')
    else notify(result.error ?? 'Could not copy the chat.', 'err')
  }

  const deleteSessionById = async (id: string): Promise<void> => {
    const session = ws.sessions.find((entry) => entry.id === id)
    if (!session) return
    const title = session.title
    const cached = desksRef.current.get(id)
    const ok = await controller.deleteSession(id)
    if (ok) {
      if (cached) {
        desksRef.current.delete(id)
        await cached.close().catch(() => undefined)
        cached.dispose()
      }
      notify(`Deleted “${title}”.`, 'ok')
    } else notify('Could not delete this chat — its worktree could not be removed.', 'err')
  }

  const deleteSessionsById = async (ids: string[]): Promise<void> => {
    if (ids.length === 0) return
    const titles = new Map(ws.sessions.map((entry) => [entry.id, entry.title]))
    const result = await controller.deleteSessions(ids)
    for (const id of result.deleted) {
      const cached = desksRef.current.get(id)
      if (!cached) continue
      desksRef.current.delete(id)
      await cached.close().catch(() => undefined)
      cached.dispose()
    }
    if (result.deleted.length === 0) {
      if (result.failed.length > 0) notify('Could not delete the selected chats — a worktree could not be removed.', 'err')
      return
    }
    if (result.failed.length > 0) {
      notify(`Deleted ${result.deleted.length} chats; ${result.failed.length} kept — worktree could not be removed.`, 'warn')
    } else if (result.deleted.length === 1) {
      notify(`Deleted “${titles.get(result.deleted[0]) ?? 'chat'}”.`, 'ok')
    } else {
      notify(`Deleted ${result.deleted.length} chats.`, 'ok')
    }
  }

  const duplicateActive = async (): Promise<void> => {
    if (activeSession) await duplicateSessionById(activeSession.id)
  }

  const exportActive = async (): Promise<void> => {
    if (activeSession) await exportSessionById(activeSession.id)
  }

  const isolateActive = async (): Promise<void> => {
    if (!activeSession || !activeProject) return
    const result = await controller.isolateSession(activeSession.id)
    if (result.ok) notify('Chat is now isolated in a worktree.', 'ok')
    else notify(result.error ?? 'Could not create a worktree.', 'err')
  }

  const deleteActive = async (): Promise<void> => {
    if (activeSession) await deleteSessionById(activeSession.id)
  }

  const removeProject = async (id: string): Promise<void> => {
    const project = ws.projects.find((entry) => entry.id === id)
    await controller.removeProject(id)
    notify(project ? `Removed ${project.name} from the sidebar. Its folder is untouched.` : 'Project removed.', 'ok')
  }

  const setIsolation = async (id: string, isolate: boolean): Promise<void> => {
    const ok = await controller.setProjectIsolation(id, isolate)
    if (!ok) notify('Worktree isolation needs a git project.', 'err')
  }

  const reviewSession = reviewSessionId ? ws.sessions.find((session) => session.id === reviewSessionId) ?? null : null

  // Phase 7: rules and the blocked log belong to the bound project folder (not a worktree).
  const rulesRoot = activeSession?.projectRoot ?? activeProject?.root ?? ''
  const projectRules = rulesRoot ? ws.permissionRules[rulesRoot] ?? [] : []

  const saveRules = useCallback(
    async (root: string, next: PermissionRule[]): Promise<void> => {
      const ok = await controller.setPermissionRules(root, next)
      if (!ok) notify('Could not save the permission rules.', 'err')
    },
    [controller, notify]
  )

  const engineSettings = (rulesRoot ? ws.engineSettings[rulesRoot] : null) ?? defaultEngineSettings()

  const saveEngineSettings = useCallback(
    async (root: string, next: WorkspaceEngineSettings): Promise<void> => {
      const ok = await controller.setEngineSettings(root, next)
      if (!ok) notify('Could not save the engine settings to this Mac.', 'err')
    },
    [controller, notify]
  )

  const recordBlocked = useCallback(
    (entry: BlockedEntry): void => {
      controller.recordBlocked(entry)
    },
    [controller]
  )

  const handleCapabilitiesReady = useCallback((inspect: () => Promise<EngineReport | null>): void => {
    inspectRef.current = inspect
    void inspect().then(setReport)
  }, [])

  const refreshCapabilities = useCallback(async (): Promise<void> => {
    const inspect = inspectRef.current
    if (!inspect) {
      setReport(null)
      notify('No engine is running in this project yet — start a chat.', 'warn')
      return
    }
    setRefreshing(true)
    const next = await inspect()
    setRefreshing(false)
    setReport(next)
    if (!next) notify('The engine did not answer.', 'err')
  }, [notify])

  const clearBlocked = async (): Promise<void> => {
    const ok = await controller.clearBlocked()
    notify(ok ? 'Cleared the blocked log.' : 'The blocked log is already empty.', ok ? 'ok' : 'warn')
  }

  // A capabilities report is also the truth about which skills still have a file to write. A switch
  // for a skill that is gone would go out with every later change and be answered by nothing, so the
  // store sheds it here, where the catalog is known.
  useEffect(() => {
    if (!report || !rulesRoot) return
    const pruned = pruneSkillSwitches(engineSettings, report)
    if (pruned !== engineSettings) void saveEngineSettings(rulesRoot, pruned)
  }, [report, rulesRoot, engineSettings, saveEngineSettings])

  // Picking a provider switches the open chat as well as the default for new chats. Other
  // chats keep their own backend; when the open chat reconnects it keeps its transcript and
  // engine history, and the new backend picks one of its own models.
  const applyProviderChange = useCallback(
    async (change: () => Promise<void>): Promise<void> => {
      const activeId = controller.getSnapshot().activeSessionId
      const before = controller.getSnapshot().settings.backend
      await change()
      const after = controller.getSnapshot().settings.backend
      if (activeId && (before.kind !== after.kind || before.baseURL !== after.baseURL)) {
        const switched = await controller.setSessionBackend(activeId, after)
        if (switched) setProviderEpoch((value) => value + 1)
      }
    },
    [controller]
  )
  const switchProvider = useCallback(
    (kind: BackendKind) => {
      void applyProviderChange(() => controller.setDefaultBackend(kind))
    },
    [applyProviderChange, controller]
  )
  const switchSessionProviderModel = useCallback(
    async (sessionId: string, backend: BackendConfig, modelId: string): Promise<void> => {
      const switched = await controller.setSessionBackend(sessionId, backend, modelId)
      if (switched) setProviderEpoch((value) => value + 1)
    },
    [controller]
  )
  const changeBackendURL = useCallback(
    (url: string) => {
      void applyProviderChange(() => controller.setBackendURL(url))
    },
    [applyProviderChange, controller]
  )
  const changeCloudProviders = useCallback(
    (enabled: boolean) => {
      void applyProviderChange(() => controller.setAllowCloudProviders(enabled))
    },
    [applyProviderChange, controller]
  )

  if (!ws.loaded) {
    return (
      <div className="vc-shell vc-shell--loading" data-testid="shell" data-loaded="false">
        <div className="vc-shell__dragstrip" aria-hidden="true" />
        <span className="vc-shell__loading">Opening your workspace…</span>
      </div>
    )
  }

  const title = activeSession ? (
    <TitleMenu
      title={activeSession.title}
      hasFolder={activeSession.projectId !== 'unbound'}
      hasWorktree={activeSession.worktree !== null}
      canIsolate={Boolean(activeProject?.gitRoot) && activeSession.worktree === null}
      onRename={(next) => void renameActive(next)}
      onDuplicate={() => void duplicateActive()}
      onBindFolder={() => void bindProject()}
      onExport={() => void exportActive()}
      onIsolate={() => void isolateActive()}
      onReviewWorktree={() => setReviewSessionId(activeSession.id)}
      onDelete={() => void deleteActive()}
    />
  ) : (
    'VibeCode2'
  )

  const paletteActions: PaletteAction[] = [
    {
      id: 'new-chat',
      label: 'New chat',
      hint: activeProject ? `in ${activeProject.name}` : 'no folder needed',
      icon: 'plus',
      run: () => void startChat()
    },
    { id: 'bind', label: 'Bind project folder…', hint: 'folder picker', icon: 'folder-open', run: () => void bindProject() },
    ...(activeSession
      ? [
          { id: 'export', label: 'Export this chat as Markdown…', icon: 'download' as const, run: () => void exportActive() },
          { id: 'duplicate', label: 'Duplicate this chat', icon: 'copy' as const, run: () => void duplicateActive() },
          ...(activeSession.worktree
            ? [
                {
                  id: 'review',
                  label: 'Review worktree changes',
                  hint: shortWorktreeBranch(activeSession.worktree.branch),
                  icon: 'git-branch' as const,
                  run: () => setReviewSessionId(activeSession.id)
                }
              ]
            : [])
        ]
      : []),
    ...(activeProject
      ? [
          {
            id: 'permissions',
            label: 'Permission rules and recently blocked',
            hint: activeProject.name,
            icon: 'shield' as const,
            run: () => setPermissionsOpen(true)
          }
        ]
      : []),
    { id: 'settings', label: 'Open settings', icon: 'settings', run: () => setSettingsOpen(true) }
  ]

  const restoreReady = activeSession !== null && restore?.sessionId === activeSession.id
  const reopenSidebar = (inline: boolean): ReactNode => (
    <button
      type="button"
      className={`vc-shell__sidebar-reopen${inline ? ' vc-shell__sidebar-reopen--inline' : ''}`}
      data-testid="sidebar-reopen"
      aria-label="Show sidebar"
      title="Show sidebar"
      onClick={() => setSidebarFolded(false)}
    >
      <Icon name="sidebar" size={15} />
    </button>
  )

  return (
    <div
      className={`vc-shell vc-shell--thread${sidebarFolded ? ' vc-shell--folded' : ''}`}
      data-testid="shell"
      data-loaded="true"
      data-session={activeSession?.id ?? ''}
    >
      <Sidebar
        state={ws}
        now={now}
        section={section}
        onSection={setSection}
        query={query}
        onQuery={setQuery}
        searchResults={searchResults}
        automations={automations}
        onToggleAutomation={(id, enabled) =>
          setAutomations((current) => current.map((entry) => (entry.id === id ? { ...entry, enabled } : entry)))
        }
        onRunAutomation={runAutomationNow}
        onOpenScheduleSettings={() => {
          setSettingsInitialGroup('automations')
          setSettingsOpen(true)
        }}
        folded={sidebarFolded}
        onToggleFold={() => setSidebarFolded((value) => !value)}
        binding={binding}
        onNewChat={() => void startChat()}
        onSelectSession={pickSession}
        onBindProject={() => void bindProject()}
        onRemoveProject={(id) => void removeProject(id)}
        onSetActiveProject={(id) => controller.setActiveProject(id)}
        onSetIsolation={(id, isolate) => void setIsolation(id, isolate)}
        onDefaultBackend={switchProvider}
        onOpenSettings={() => {
          setSettingsInitialGroup(undefined)
          setSettingsOpen(true)
        }}
        onForkSession={(id) => void forkSessionById(id)}
        onTogglePin={(id) => void togglePinById(id)}
        onSetSessionsPinned={(ids, pinned) => void setSessionsPinnedById(ids, pinned)}
        onRenameSession={(id, next) => void controller.renameSession(id, next)}
        onMoveSession={(id, projectId) => void moveSessionById(id, projectId)}
        onDuplicateSession={(id) => void duplicateSessionById(id)}
        onExportSession={(id) => void exportSessionById(id)}
        onCopySession={(id) => void copySessionById(id)}
        onDeleteSession={(id) => void deleteSessionById(id)}
        onDeleteSessions={(ids) => void deleteSessionsById(ids)}
      />
      <main className="vc-shell__stage">
        {activeSession && restoreReady ? (
          <DeskHost
            key={activeSession.id}
            controller={controller}
            desk={deskFor(activeSession.id)}
            session={activeSession}
            initialBlocks={restore?.blocks ?? []}
            initialHistory={restore?.history}
            initialQueue={activeSession.queued}
            scrollTarget={
              scrollTarget && scrollTarget.sessionId === activeSession.id
                ? { turnId: scrollTarget.turnId, nonce: scrollTarget.nonce }
                : undefined
            }
            experience={ws.settings.experience === 'developer' ? 'developer' : 'assistant'}
            title={title}
            sidebarToggle={sidebarFolded ? reopenSidebar(true) : undefined}
            onFirstMessage={(text) => {
              void controller.noteFirstMessage(activeSession.id, text)
            }}
            onReviewWorktree={() => setReviewSessionId(activeSession.id)}
            rules={projectRules}
            engine={engineSettingsFrom(engineSettings)}
            modelContext={ws.settings.modelContext}
            modelCompatibility={ws.settings.modelCompatibility}
            sandbox={ws.settings.sandbox !== false}
            onSandboxChange={(enabled) => void controller.setSandbox(enabled)}
            onCapabilitiesReady={handleCapabilitiesReady}
            onCapabilities={setReport}
            onRulesChange={(next) => void saveRules(rulesRoot, next)}
            onOpenPermissions={() => setPermissionsOpen(true)}
            onBlocked={recordBlocked}
            providerEpoch={providerEpoch}
            onSwitchProviderModel={(nextBackend, nextModelId) =>
              switchSessionProviderModel(activeSession.id, nextBackend, nextModelId)
            }
            onForkTurn={(turnId) => {
              void controller.forkSessionAtTurn(activeSession.id, turnId).then((result) => {
                if (!result.ok) toast.push(result.error ?? 'Could not fork this chat.', 'err')
                else if (result.session) toast.push('Forked chat from that turn.', 'ok')
              })
            }}
            onCreateAutomation={createLoopAutomation}
          />
        ) : activeSession ? (
          <>
            {sidebarFolded ? reopenSidebar(false) : null}
            <div className="vc-shell__restoring" data-testid="shell-restoring">
              <div className="vc-shell__dragstrip" aria-hidden="true" />
              <span>Opening chat…</span>
            </div>
          </>
        ) : (
          <>
            {sidebarFolded ? reopenSidebar(false) : null}
            <div className="vc-shell__empty" data-testid="shell-empty">
              <div className="vc-shell__dragstrip" aria-hidden="true" />
              <div className="vc-shell__hero">
                <h1 className="vc-shell__hero-title">Start a chat on your own models</h1>
                <p className="vc-shell__lede">
                  {ws.projects.length === 0
                    ? 'No folder is required. Just say what you want to build or fix, or bind a folder when you want VibeCode2 to work in it.'
                    : 'Your chats, modes and transcripts are saved in VibeCode2’s own store. Local by default; cloud providers are explicit opt-in.'}
                </p>
                <div className="vc-shell__hero-actions">
                  <Button variant="primary" icon="plus" data-testid="empty-new-chat" onClick={() => void startChat()}>
                    New chat{activeProject ? ` in ${activeProject.name}` : ''}
                  </Button>
                  <Button variant="ghost" icon="folder-open" data-testid="empty-bind" onClick={() => void bindProject()}>
                    {ws.projects.length === 0 ? 'Bind a project folder' : 'Bind another folder'}
                  </Button>
                </div>
                {fullDiskAccess.status &&
                fullDiskAccess.status.supported &&
                !fullDiskAccess.status.granted ? (
                  <div className="vc-shell__fda" data-testid="empty-fda-notice">
                    <div className="vc-shell__fda-text">
                      <strong>Full Disk Access is off</strong>
                      <span>VibeCode2 needs it to work with files anywhere on your Mac.</span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        void fullDiskAccess.openSettings().then((result) => {
                          if (!result.ok) toast.push(result.error ?? 'Could not open System Settings.', 'err')
                        })
                      }}
                    >
                      Open Settings
                    </Button>
                  </div>
                ) : null}
                <div className="vc-shell__keys" aria-label="Shortcuts">
                  <span>
                    <kbd>⌘K</kbd> command palette
                  </span>
                  <span>
                    <kbd>↩</kbd> send
                  </span>
                </div>
              </div>
            </div>
          </>
        )}
      </main>

      <Palette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        actions={paletteActions}
        sessions={ws.sessions}
        activeSessionId={ws.activeSessionId}
        now={now}
        onPickSession={pickSession}
      />
      <SettingsSheet
        open={settingsOpen}
        initialGroup={settingsInitialGroup}
        onClose={() => {
          setSettingsOpen(false)
          setSettingsInitialGroup(undefined)
        }}
        state={ws}
        projectName={activeProject?.name ?? null}
        projectRoot={rulesRoot}
        engine={engineSettings}
        report={report}
        refreshing={refreshing}
        onEngineChange={(next) => void saveEngineSettings(rulesRoot, next)}
        onRefreshCapabilities={() => void refreshCapabilities()}
        onDefaultBackend={switchProvider}
        onBackendURL={changeBackendURL}
        onTheme={(theme: ThemeChoice) => void controller.setTheme(theme)}
        onFontScale={(scale) => void controller.setFontScale(scale)}
        onSandbox={(enabled) => void controller.setSandbox(enabled)}
        onAllowCloudProviders={changeCloudProviders}
        onExperience={(experience) => void controller.setExperience(experience)}
        automations={automations}
        onAutomationsChange={changeAutomations}
        onRunAutomation={runAutomationNow}
        onModelContext={(modelId, tokens) => void controller.setModelContext(modelId, tokens)}
        onModelCompatibility={(modelId, compatibility) => void controller.setModelCompatibility(modelId, compatibility)}
        onOpenPermissions={() => {
          setSettingsOpen(false)
          setPermissionsOpen(true)
        }}
        onClearBrowse={(root) => void controller.clearBrowse(root)}
      />
      {activeSession && rulesRoot ? (
        <PermissionsSheet
          open={permissionsOpen}
          onClose={() => setPermissionsOpen(false)}
          projectName={activeProject?.name ?? 'No folder'}
          projectRoot={rulesRoot}
          rules={projectRules}
          blocked={ws.blocked}
          onSaveRules={(next) => void saveRules(rulesRoot, next)}
          onClearBlocked={() => void clearBlocked()}
        />
      ) : null}
      {reviewSession ? (
        <ReviewSheet
          controller={controller}
          session={reviewSession}
          onClose={() => setReviewSessionId(null)}
          onNotice={notify}
        />
      ) : null}
    </div>
  )
}
