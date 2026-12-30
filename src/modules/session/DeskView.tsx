// DeskView — the live desk: real transcript, state line, HUD pill and Composer over one
// DeskController. The composer's chips drive the engine's modes, the model picker lists
// the local backend's /v1/models, and every protocol event flows through the transcript +
// instrument reducers. Phase 6 lets the shell hand in its own controller (so checkpoints
// persist to VibeCode2's store), a session-title node, the worktree chip and a restored
// transcript; the legacy #/desk gate route still builds its own controller.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import type { BackendConfig, EngineReport, EngineSettings, PermissionRule, ProviderCompatibility,
  EventMessage
} from '@modules/protocol'
import { Badge, Icon } from '@modules/design-system'
import { Composer, TerminalPanel, expandContextRefs, type BackgroundJobView, type SlashCommand } from '@modules/composer'
import { HudPill, StateLine, contextView, isInstrumentActive } from '@modules/instrument'
import {
  THINK_EFFORTS,
  setPermission,
  setThink,
  setVerbose,
  toggleFocus,
  viewOptions,
  type ModesState,
  type PermissionMode,
  type ThinkEffort,
  type Verbosity
} from '@modules/modes'
import { Transcript, type PendingUserComment } from '@modules/transcript'
import { upsertRule, type BlockedEntry } from '@modules/permissions'
import { DeskController, activeModel, capabilityOf, modelLabel, type DeskControllerOptions } from './controller'
import { backendLabel } from './defaults'
import { windowWorkspace, type DiagnosticsReport, type WorkspaceAttachment } from './workspace-bridge'
import { CheckpointsPanel } from './CheckpointsPanel'

export interface DeskWorktreeView {
  branch: string
  base?: string
  onReview(): void
}

export interface DeskRestore {
  blocks: unknown[]
  /** Exact AgentCore ChatMessage JSON restored from the previous launch (Phase 6 resume). */
  history?: string
}

export interface DeskViewProps {
  /** Where the sidecar runs: the session worktree when isolated, else the project folder. */
  projectRoot: string
  /** The bound main checkout when this chat runs in a worktree (sandbox write fence). */
  mainCheckout?: string | null
  /** Per-project mode memory key (the bound folder); defaults to projectRoot. */
  modesKey?: string
  backend: BackendConfig
  modelId?: string
  resetModes?: boolean
  /** Stored transcript to show immediately (relaunch restore). */
  restore?: DeskRestore
  /** undefined → window bridge (null outside Electron); null → no engine. */
  bridge?: DeskControllerOptions['bridge']
  storage?: DeskControllerOptions['storage']
  now?: () => number
  /** Shell-owned controller; DeskView creates its own when omitted (legacy gate route). */
  controller?: DeskController
  /** Session title node (the shell wraps it in the title menu). */
  title?: ReactNode
  /** Optional control rendered first in the title bar (e.g. reopen sidebar). */
  leading?: ReactNode
  /** Worktree chip on the composer row; clicking it opens the review sheet. */
  worktree?: DeskWorktreeView | null
  /** Permission rules for this project (Phase 7); pushed to the engine on change. */
  rules?: PermissionRule[]
  /** Tools, hooks, skills, MCP and memory for this project (Phase 8); pushed on change. */
  engine?: EngineSettings
  /** User-stated context windows per model id (override catalog metadata). */
  modelContext?: Record<string, number>
  /** User compatibility overrides per model id. */
  modelCompatibility?: Record<string, ProviderCompatibility>
  /** Effective sandbox setting for this chat (Settings or permission menu). */
  sandbox?: boolean
  /** Toggle the sandbox from the input-card permission menu (persisted by shell). */
  onSandboxChange?(enabled: boolean): void
  /** Handed the desk's capabilities inspector so the shell can ask on demand. */
  onCapabilitiesReady?(inspect: () => Promise<EngineReport | null>): void
  /** A rule was added from an approval row (the shell persists the full list). */
  onRulesChange?(rules: PermissionRule[]): void
  /** Opens the permissions sheet (rules + recently blocked). */
  onOpenPermissions?(): void
  /** A denial happened: the shell records it in the workspace blocked log. */
  onBlocked?(entry: BlockedEntry): void
  /** One browser visit happened (Phase 9 browse log). */
  onBrowseVisit?(event: Extract<EventMessage, { type: 'browser.visit' }>): void
  hint?: ReactNode
  /** Called after a message is accepted (the shell titles an untitled chat from it). */
  onFirstMessage?(text: string): void
  onForkTurn?(turnId: string): void
}

function useLiveClock(active: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [active])
  return nowMs
}

export function DeskView({
  projectRoot,
  mainCheckout,
  modesKey,
  backend,
  modelId,
  resetModes,
  restore,
  bridge,
  storage,
  now,
  controller,
  title = 'New session',
  leading,
  worktree = null,
  rules,
  engine,
  modelContext,
  modelCompatibility,
  sandbox = true,
  onSandboxChange,
  onCapabilitiesReady,
  onRulesChange,
  onOpenPermissions,
  onBlocked,
  onBrowseVisit,
  hint = 'Phase 7 gate · live desk · local or provider models',
  onFirstMessage,
  onForkTurn
}: DeskViewProps) {
  const blockedRef = useRef(onBlocked)
  blockedRef.current = onBlocked
  const [owned] = useState(
    () =>
      controller ??
      new DeskController({
        bridge,
        storage: storage === undefined ? (typeof window !== 'undefined' ? window.localStorage : null) : storage,
        now
      })
  )
  const ctrl = controller ?? owned
  const state = useSyncExternalStore(ctrl.subscribe, ctrl.getSnapshot, ctrl.getSnapshot)
  const [draft, setDraft] = useState('')
  const [customCommands, setCustomCommands] = useState<SlashCommand[]>([])
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([])
  const [attachments, setAttachments] = useState<WorkspaceAttachment[]>([])
  const [jobs, setJobs] = useState<BackgroundJobView[]>([])
  const [activityOpen, setActivityOpen] = useState(false)
  const activityRef = useRef<HTMLDivElement>(null)
  const activityButtonRef = useRef<HTMLButtonElement>(null)
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [problemsOpen, setProblemsOpen] = useState(false)
  const dockRef = useRef<HTMLDivElement>(null)
  const [dockHeight, setDockHeight] = useState(0)
  const [composerMid, setComposerMid] = useState(27)
  useLayoutEffect(() => {
    const node = dockRef.current
    if (!node) return
    const update = (): void => {
      const dockBox = node.getBoundingClientRect()
      setDockHeight(Math.ceil(dockBox.height))
      const card = node.querySelector<HTMLElement>('.vc-composer')
      if (card) {
        const cardBox = card.getBoundingClientRect()
        setComposerMid(Math.max(1, Math.round(cardBox.top - dockBox.top + cardBox.height / 2)))
      }
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(node)
    const card = node.querySelector<HTMLElement>('.vc-composer')
    if (card) observer.observe(card)
    return () => observer.disconnect()
  }, [])
  const [checkpointsOpen, setCheckpointsOpen] = useState(false)
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null)
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false)
  const rootRef = useRef<string | null>(null)
  const backendRef = useRef(`${backend.kind}\0${backend.baseURL ?? ''}`)
  const modelRef = useRef(modelId)
  const overridesKey = `${JSON.stringify(modelContext ?? {})}\0${JSON.stringify(modelCompatibility ?? {})}`
  const overridesRef = useRef(overridesKey)
  const sandboxRef = useRef(sandbox)
  const sandboxBeforeFullRef = useRef(true)
  const permissionBeforeFullRef = useRef<PermissionMode>('approve')
  const restoreRef = useRef<DeskRestore | undefined>(restore)
  const blockedBrowseRef = useRef(onBrowseVisit)
  blockedBrowseRef.current = onBrowseVisit
  const rulesRef = useRef<string | null>(null)
  const firstMessageRef = useRef(onFirstMessage)
  firstMessageRef.current = onFirstMessage

  useEffect(() => {
    const changedRoot = rootRef.current !== null && rootRef.current !== projectRoot
    rootRef.current = projectRoot
    const backendKey = `${backend.kind}\0${backend.baseURL ?? ''}`
    const changedBackend = backendRef.current !== backendKey
    const changedModel = modelRef.current !== modelId
    const changedOverrides = overridesRef.current !== overridesKey
    const changedSandbox = sandboxRef.current !== sandbox
    modelRef.current = modelId
    backendRef.current = backendKey
    overridesRef.current = overridesKey
    sandboxRef.current = sandbox
    const pendingRestore = restoreRef.current
    restoreRef.current = undefined
    if (changedRoot || changedBackend || changedModel || changedOverrides || changedSandbox) {
      // The session moved into/out of its worktree or the user switched provider: reconnect
      // but keep the conversation on screen and the engine's own message history.
      const history = ctrl.getSnapshot().engineHistory
      void ctrl.connect({
        projectRoot,
        modesKey,
        backend,
        modelId,
        resetModes,
        preserveTranscript: true,
        ...(mainCheckout !== undefined ? { mainCheckout } : {}),
        ...(history ? { history } : {}),
        ...(rules ? { rules } : {}),
        ...(engine ? { engine } : {}),
        ...(modelContext ? { modelContext } : {}),
        ...(modelCompatibility ? { modelCompatibility } : {}),
        sandbox
      })
      return
    }
    void ctrl.connect({
      projectRoot,
      modesKey,
      backend,
      modelId,
      resetModes,
      ...(pendingRestore?.blocks ? { restoreBlocks: pendingRestore.blocks } : {}),
      ...(pendingRestore?.history ? { history: pendingRestore.history } : {}),
      ...(mainCheckout !== undefined ? { mainCheckout } : {}),
      ...(rules ? { rules } : {}),
      ...(engine ? { engine } : {}),
      ...(modelContext ? { modelContext } : {}),
      ...(modelCompatibility ? { modelCompatibility } : {}),
      sandbox
    })
    // Primitives only: callers may rebuild the backend object (and rules array) every render.
  }, [ctrl, projectRoot, modesKey, backend.kind, backend.baseURL, modelId, resetModes, overridesKey, sandbox])

  // Rules edited while the session runs: push permissions.set (never reconnect).
  useEffect(() => {
    ctrl.setBlockedSink((entry) => blockedRef.current?.(entry))
    ctrl.setBrowseSink((event) => blockedBrowseRef.current?.(event))
    return () => {
      // A shell-owned controller may outlive this mount (cached chats keep running);
      // keep the last sink bound so background denials still land in the workspace log.
      if (controller === undefined) {
        ctrl.setBlockedSink(null)
        ctrl.setBrowseSink(null)
      }
    }
  }, [ctrl, controller])

  const serializedRules = JSON.stringify(rules ?? [])
  useEffect(() => {
    if (rulesRef.current === null) {
      rulesRef.current = serializedRules
      return
    }
    if (rulesRef.current === serializedRules) return
    rulesRef.current = serializedRules
    void ctrl.setRules(JSON.parse(serializedRules) as PermissionRule[])
  }, [ctrl, serializedRules])

  // Engine settings edited while the session runs: settings.update, never a reconnect.
  const engineRef = useRef<string | null>(null)
  const serializedEngine = JSON.stringify(engine ?? null)
  useEffect(() => {
    if (engine === undefined) return
    if (engineRef.current === null) {
      engineRef.current = serializedEngine
      return
    }
    if (engineRef.current === serializedEngine) return
    engineRef.current = serializedEngine
    void ctrl.updateEngine(JSON.parse(serializedEngine) as EngineSettings)
  }, [ctrl, engine, serializedEngine])

  // Project/user custom slash commands (Markdown templates) live beside the project.
  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.listCommands) {
      setCustomCommands([])
      return
    }
    let live = true
    void workspace
      .listCommands(mainCheckout ?? projectRoot)
      .then((list) => {
        if (!live) return
        setCustomCommands(
          list.map((command) => ({
            name: command.name,
            description: command.description,
            source: command.source,
            ...(command.plugin ? { plugin: command.plugin } : {}),
            ...(command.args ? { args: command.args } : {}),
            ...(command.template !== undefined ? { template: command.template } : {})
          }))
        )
      })
      .catch(() => {
        if (live) setCustomCommands([])
      })
    return () => {
      live = false
    }
  }, [projectRoot, mainCheckout])

  // Workspace file index for the composer's @ mention picker.
  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.listFiles) {
      setWorkspaceFiles([])
      return
    }
    let live = true
    void workspace
      .listFiles(mainCheckout ?? projectRoot)
      .then((files) => {
        if (live) setWorkspaceFiles(files)
      })
      .catch(() => {
        if (live) setWorkspaceFiles([])
      })
    return () => {
      live = false
    }
  }, [projectRoot, mainCheckout])

  // The shell reads capabilities through the desk that owns the session.
  useEffect(() => {
    onCapabilitiesReady?.(() => ctrl.inspectCapabilities())
  }, [ctrl, onCapabilitiesReady])

  // Activity: poll running background jobs while the desk is live.
  useEffect(() => {
    if (state.status !== 'ready') {
      setJobs([])
      return
    }
    let live = true
    const refresh = (): void => {
      void ctrl
        .listJobs()
        .then((list) => {
          if (live) setJobs(list)
        })
        .catch(() => undefined)
    }
    refresh()
    const timer = window.setInterval(refresh, 3000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [ctrl, state.status])

  useEffect(() => {
    if (!activityOpen) return
    const onPointer = (event: PointerEvent): void => {
      if (!activityRef.current?.contains(event.target as Node) && !activityButtonRef.current?.contains(event.target as Node)) {
        setActivityOpen(false)
      }
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setActivityOpen(false)
        activityButtonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [activityOpen])

  const changeModes = (next: ModesState): void => {
    const prev = state.modes.permission
    if (next.permission !== prev) {
      if (next.permission === 'full') {
        if (sandbox !== false) sandboxBeforeFullRef.current = sandbox
        if (prev !== 'full') permissionBeforeFullRef.current = prev
        ctrl.updateModes(next)
        if (sandbox !== false) onSandboxChange?.(false)
        return
      }
      if (prev === 'full') {
        const restore = sandboxBeforeFullRef.current
        ctrl.updateModes(next)
        if (sandbox !== restore) onSandboxChange?.(restore)
        return
      }
    }
    ctrl.updateModes(next)
  }

  const changeSandbox = (enabled: boolean): void => {
    if (enabled) {
      if (state.modes.permission === 'full') {
        const restore = permissionBeforeFullRef.current === 'full' ? 'approve' : permissionBeforeFullRef.current
        ctrl.updateModes(setPermission(state.modes, restore))
      }
      onSandboxChange?.(true)
      return
    }
    onSandboxChange?.(false)
  }

  const changeRules = (next: PermissionRule[]): void => {
    void ctrl.setRules(next)
    onRulesChange?.(next)
  }

  const addRule = (rule: PermissionRule): void => {
    changeRules(upsertRule(state.rules.length > 0 ? state.rules : (rules ?? []), rule))
  }

  const busy = isInstrumentActive(state.instrument)
  const nowMs = useLiveClock(busy)
  const model = activeModel(state)
  const capability = capabilityOf(state)
  const displayModel = model ? modelLabel(model) : undefined
  const projectLabel = ((mainCheckout ?? projectRoot).split('/').filter(Boolean).pop() ?? 'Workspace')
  const changedCount = useMemo(() => {
    const paths = new Set<string>()
    for (const block of state.transcript.blocks) {
      if (block.kind === 'tool') for (const path of block.mutatedPaths ?? []) paths.add(path)
    }
    return paths.size
  }, [state.transcript.blocks])
  const ready = state.status === 'ready'
  const view = viewOptions(state.modes)
  const { lastPromptTokens, contextLength, lastCompactedAtMs } = state.instrument
  const context = useMemo(
    () => contextView({ lastPromptTokens, contextLength, lastCompactedAtMs }, state.engineHistory),
    [lastPromptTokens, contextLength, lastCompactedAtMs, state.engineHistory]
  )

  const dispatch = (text: string): void => {
    const displayText = text
    const send = (modelText: string, attached: number): void => {
      const options = {
        ...(attached > 0 ? { displayText } : {}),
        ...(attachments.length > 0 ? { images: attachments.map((entry) => entry.path) } : {})
      }
      void ctrl.send(modelText, options).then((result) => {
        if (result.ok) {
          setDraft((current) => (current.trim() === displayText.trim() ? '' : current))
          if (!result.queued && attachments.length > 0) setAttachments([])
          firstMessageRef.current?.(displayText)
        }
      })
    }
    const workspace = windowWorkspace()
    const root = mainCheckout ?? projectRoot
    if (!workspace?.expandContext || !text.includes('@')) {
      send(text, 0)
      return
    }
    void expandContextRefs(text, (ref) => workspace.expandContext!(root, ref))
      .then(({ text: expanded, attached }) => send(expanded, attached))
      .catch(() => send(text, 0))
  }
  const submit = (text: string): void => dispatch(text)

  const refreshDiagnostics = (): void => {
    const workspace = windowWorkspace()
    const root = mainCheckout ?? projectRoot
    if (!workspace?.runDiagnostics) return
    setDiagnosticsBusy(true)
    void workspace
      .runDiagnostics(root)
      .then((report) => setDiagnostics(report))
      .catch(() => setDiagnostics({ ok: false, command: null, diagnostics: [], error: 'Diagnostics failed.', durationMs: 0 }))
      .finally(() => setDiagnosticsBusy(false))
  }

  const runCommand = (name: string, args: string): void => {
    if (name === 'compact') {
      void ctrl.compactContext(args)
      return
    }
    if (name === 'stop') {
      void ctrl.stop()
      return
    }
    if (name === 'undo' || name === 'rewind') {
      void ctrl.restoreCheckpoint()
      return
    }
    {
      const permissionByCommand: Record<string, PermissionMode> = {
        plan: 'plan',
        ask: 'ask',
        approve: 'approve',
        auto: 'auto',
        full: 'full',
        build: 'ask',
        edit: 'approve',
        yolo: 'full'
      }
      const mapped = permissionByCommand[name]
      if (mapped) {
        changeModes(setPermission(state.modes, mapped))
        return
      }
    }
    if (name === 'focus') {
      ctrl.updateModes(toggleFocus(state.modes))
      return
    }
    if (name === 'think') {
      const effort = args.toLowerCase() as ThinkEffort
      if ((THINK_EFFORTS as readonly string[]).includes(effort)) ctrl.updateModes(setThink(state.modes, effort))
      return
    }
    if (name === 'verbose') {
      const level = args.toLowerCase() as Verbosity
      if (level === 'quiet' || level === 'standard' || level === 'verbose') {
        ctrl.updateModes(setVerbose(state.modes, level))
      }
      return
    }
    if (name === 'model') {
      const wanted = args.trim().toLowerCase()
      if (!wanted) return
      const target = state.models.find(
        (entry) =>
          entry.id.toLowerCase() === wanted ||
          (entry.displayName ?? '').toLowerCase() === wanted ||
          entry.id.toLowerCase().endsWith(`/${wanted}`)
      )
      if (target) void ctrl.chooseModel(target.id)
    }
  }

  const pendingComments: PendingUserComment[] = []
  if (state.pendingSteer) {
    pendingComments.push({ id: 'steer', content: state.pendingSteer, state: 'steered' })
  }
  if (state.queued) {
    pendingComments.push({
      id: 'queue',
      content: state.queued,
      state: state.interrupting ? 'steering' : 'queued',
      ...(busy && !state.interrupting ? { onSteer: () => void ctrl.steerQueued() } : {}),
      ...(state.interrupting ? {} : { onDismiss: () => ctrl.clearQueue() })
    })
  }

  return (
    <div
      className="vc-desk"
      data-testid="desk"
      data-status={state.status}
      data-focus={state.modes.focus ? 'on' : 'off'}
      data-model={state.activeModelId ?? ''}
      data-verbose={state.modes.verbose}
      data-permission={state.modes.permission}
      data-applied-permission={state.appliedModes.permission}
      data-applied-effort={state.appliedModes.effort ?? 'none'}
      data-thinking={state.thinkingSupported ? 'yes' : 'no'}
      data-read-only={state.appliedModes.permission === 'plan' ? 'true' : 'false'}
      data-rules={state.rules.length}
    >
      <header className="vc-desk__bar">
        {leading}
        <span className="vc-desk__crumb">
          <Icon name="folder" size={14} className="vc-desk__crumb-icon" />
          <span className="vc-desk__project">{projectLabel}</span>
          <span className="vc-desk__crumb-sep" aria-hidden="true">/</span>
        </span>
        <span className="vc-desk__title" data-testid="desk-title">
          {title}
        </span>
        {displayModel ? (
          <span className="vc-desk__model" data-testid="desk-model-label">
            {displayModel}
          </span>
        ) : null}
        {state.backend ? <span className="vc-desk__backend">{backendLabel(state.backend.kind)}</span> : null}
        {state.appliedModes.permission === 'plan' ? (
          <Badge tone="neutral">
            <Icon name="shield" size={12} /> Read-only plan
          </Badge>
        ) : null}
        <span className="vc-desk__spacer" />
        <button
          type="button"
          className="vc-desk__changes"
          data-testid="desk-changes"
          title="Review changes"
          onClick={() => {
            if (worktree) worktree.onReview()
            else setActivityOpen(true)
          }}
        >
          <Icon name="file" size={13} />
          <span>Changes</span>
          {changedCount > 0 ? <small>{changedCount}</small> : null}
        </button>
        <button
          type="button"
          className={`vc-desk__terminal-toggle${checkpointsOpen ? ' is-active' : ''}`}
          data-testid="checkpoints-toggle"
          aria-pressed={checkpointsOpen}
          title="File checkpoints"
          onClick={() => setCheckpointsOpen(true)}
        >
          <Icon name="clock" size={13} />
          <span>Checkpoints</span>
        </button>
        <button
          type="button"
          className={`vc-desk__terminal-toggle${problemsOpen ? ' is-active' : ''}`}
          data-testid="problems-toggle"
          aria-pressed={problemsOpen}
          title="TypeScript problems"
          onClick={() => {
            const next = !problemsOpen
            setProblemsOpen(next)
            if (next) refreshDiagnostics()
          }}
        >
          <Icon name="shield" size={13} />
          <span>Problems{diagnostics ? ` ${diagnostics.diagnostics.length}` : ''}</span>
        </button>
        <button
          type="button"
          className={`vc-desk__terminal-toggle${terminalOpen ? ' is-active' : ''}`}
          data-testid="terminal-toggle"
          aria-pressed={terminalOpen}
          title={terminalOpen ? 'Hide terminal' : 'Show terminal'}
          onClick={() => setTerminalOpen((open) => !open)}
        >
          <Icon name="terminal" size={13} />
          <span>Terminal</span>
        </button>
        {ready ? <HudPill state={state.instrument} nowMs={nowMs} compact={state.modes.focus} /> : null}
        <button
          ref={activityButtonRef}
          type="button"
          className={`vc-desk__activity-toggle${activityOpen ? ' is-active' : ''}`}
          data-testid="activity-toggle"
          aria-label="Activity"
          title="Activity"
          aria-haspopup="dialog"
          aria-expanded={activityOpen}
          aria-controls="vc-activity-panel"
          onClick={() => setActivityOpen((value) => !value)}
        >
          <Icon name="menu" size={16} />
        </button>
        {activityOpen ? (
          <div
            ref={activityRef}
            id="vc-activity-panel"
            className="vc-activity-panel"
            data-testid="activity-panel"
            role="dialog"
            aria-label="Activity"
          >
            <div className="vc-activity-panel__head">
              <span className="vc-activity-panel__title">Activity</span>
              <button
                type="button"
                className="vc-activity-panel__close"
                aria-label="Close activity"
                onClick={() => setActivityOpen(false)}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
            <div className="vc-activity-panel__section">
              <span className="vc-activity-panel__label">Current run</span>
              <div className="vc-activity-panel__row">
                <span className={`vc-activity-panel__phase vc-activity-panel__phase--${state.instrument.phase}`}>
                  {state.instrument.phase}
                </span>
                {state.instrument.activeToolLabel ? (
                  <span className="vc-activity-panel__detail">{state.instrument.activeToolLabel}</span>
                ) : null}
              </div>
              <div className="vc-activity-panel__stats">
                <span>Σ {(state.instrument.promptTokens + state.instrument.completionTokens).toLocaleString('en-US')}</span>
                <span>ctx {context.percent === null ? '—' : `${context.percent}%`}</span>
                {displayModel ? <span>{displayModel}</span> : null}
              </div>
            </div>
            <div className="vc-activity-panel__section">
              <span className="vc-activity-panel__label">Background jobs</span>
              {jobs.length === 0 ? (
                <span className="vc-activity-panel__empty">No background jobs.</span>
              ) : (
                <div className="vc-activity-panel__jobs">
                  {jobs.map((job) => (
                    <div className="vc-activity-panel__job" key={job.id} data-testid="activity-job">
                      <span className="vc-activity-panel__detail">{job.command || job.kind}</span>
                      <span className="vc-activity-panel__job-meta">{job.status}</span>
                      {job.status === 'running' ? (
                        <button
                          type="button"
                          className="vc-activity-panel__stop"
                          onClick={() => {
                            void ctrl.killJob(job.id).then((ok) => {
                              if (ok) void ctrl.listJobs().then(setJobs)
                            })
                          }}
                        >
                          Stop
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="vc-activity-panel__section">
              <span className="vc-activity-panel__label">Recent tools</span>
              {state.transcript.blocks.filter((block) => block.kind === 'tool').slice(-5).reverse().map((block) =>
                block.kind === 'tool' ? (
                  <div className="vc-activity-panel__job" key={block.id}>
                    <span className="vc-activity-panel__detail">{block.label}</span>
                    <span className="vc-activity-panel__job-meta">{block.state}</span>
                  </div>
                ) : null
              )}
              {state.transcript.blocks.every((block) => block.kind !== 'tool') ? (
                <span className="vc-activity-panel__empty">No tool activity yet.</span>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>
      <div
        className="vc-desk__main"
        style={
          {
            '--vc-dock-height': `${dockHeight > 0 ? dockHeight : 112}px`,
            '--vc-composer-mid': `${composerMid}px`
          } as CSSProperties
        }
      >
        {state.status === 'error' ? (
          <div className="vc-desk__error" data-testid="desk-error" role="alert">
            {state.error ?? 'The session could not be opened.'}
          </div>
        ) : null}
        <Transcript
          state={state.transcript}
          view={view}
          follow
          pendingComments={pendingComments}
          modelName={displayModel}
          empty={
            state.status === 'connecting'
              ? 'Connecting to your provider…'
              : state.status === 'error'
                ? 'The session could not be opened.'
                : state.status === 'idle'
                  ? 'No session is open.'
                  : 'Ask, plan, or paste a diff — your model runs on this machine.'
          }
          onAnswer={(questionId, answer) => {
            void ctrl.answer(questionId, answer)
          }}
          onDecideApproval={(requestId, decision) => {
            void ctrl.approve(requestId, decision)
          }}
          onDecidePatch={(requestId, decision) => {
            void ctrl.approvePatch(requestId, decision)
          }}
          onAddRule={onOpenPermissions || onRulesChange ? addRule : undefined}
          onForkTurn={onForkTurn}
        />
        <div className="vc-desk__dock" ref={dockRef}>
          {problemsOpen ? (
            <div className="vc-problems" data-testid="problems-panel">
              <div className="vc-problems__head">
                <span className="vc-problems__title">Problems</span>
                <span className="vc-problems__meta">
                  {diagnostics?.command ?? 'tsc --noEmit'}
                  {diagnostics ? ` · ${diagnostics.durationMs} ms` : ''}
                </span>
                <button type="button" className="vc-problems__refresh" disabled={diagnosticsBusy} onClick={refreshDiagnostics}>
                  {diagnosticsBusy ? 'Checking…' : 'Refresh'}
                </button>
                <button type="button" className="vc-problems__close" aria-label="Close problems" onClick={() => setProblemsOpen(false)}>
                  <Icon name="close" size={13} />
                </button>
              </div>
              {diagnostics?.error ? <div className="vc-problems__error">{diagnostics.error}</div> : null}
              {diagnostics && diagnostics.diagnostics.length === 0 && !diagnostics.error ? (
                <div className="vc-problems__clean">No TypeScript errors.</div>
              ) : null}
              {diagnostics && diagnostics.diagnostics.length > 0 ? (
                <ul className="vc-problems__list">
                  {diagnostics.diagnostics.map((item, index) => (
                    <li key={`${item.file}:${item.line}:${item.column ?? 0}:${index}`} className={`vc-problem vc-problem--${item.severity}`}>
                      <span className="vc-problem__loc">{item.file}:{item.line}{item.column ? `:${item.column}` : ''}</span>
                      <span className="vc-problem__msg">{item.message}</span>
                      <span className="vc-problem__code">{item.source}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {terminalOpen ? <TerminalPanel cwd={projectRoot} onClose={() => setTerminalOpen(false)} /> : null}
          {state.lastError ? (
            <div className="vc-desk__notice" data-testid="desk-notice" role="status">
              {state.lastError}
            </div>
          ) : null}
          <StateLine state={state.instrument} nowMs={nowMs} />
          <Composer
            value={draft}
            onChange={setDraft}
            onSubmit={submit}
            onQueue={submit}
            busy={busy}
            onStop={() => {
              void ctrl.stop()
            }}
            modes={state.modes}
            onModesChange={changeModes}
            sandbox={sandbox}
            {...(onSandboxChange ? { onSandboxChange: changeSandbox } : {})}
            capability={capability}
            models={state.models}
            activeModelId={state.activeModelId}
            onPickModel={(id) => {
              void ctrl.chooseModel(id)
            }}
            connection={state.connection}
            onTestConnection={() => {
              void ctrl.refreshModels()
            }}
            worktree={worktree}
            rules={rules ?? state.rules}
            ruleCount={(rules ?? state.rules).length}
            onRulesChange={changeRules}
            onOpenPermissions={onOpenPermissions}
            context={context}
            contextCompacting={state.contextCompacting}
            onCompactContext={() => {
              void ctrl.compactContext()
            }}
            commands={customCommands}
            files={workspaceFiles}
            attachments={attachments}
            onRemoveAttachment={(path) => setAttachments((current) => current.filter((entry) => entry.path !== path))}
            jobs={jobs}
            onKillJob={(taskId) => {
              void ctrl.killJob(taskId).then((ok) => {
                if (!ok) return
                void ctrl.listJobs().then(setJobs)
              })
            }}
            onAttach={() => {
              const workspace = windowWorkspace()
              const root = mainCheckout ?? projectRoot
              if (!workspace?.pickAttachments) return
              void workspace.pickAttachments(root).then((picked) => {
                setAttachments((current) => {
                  const seen = new Set(current.map((entry) => entry.path))
                  return [...current, ...picked.filter((entry) => !seen.has(entry.path))].slice(0, 4)
                })
              })
            }}
            onAttachImage={(dataUrl, name) => {
              const workspace = windowWorkspace()
              const root = mainCheckout ?? projectRoot
              if (!workspace?.saveAttachment) return
              void workspace.saveAttachment(root, dataUrl, name).then((saved) => {
                if (!saved.ok || !saved.path) return
                const entry: WorkspaceAttachment = { path: saved.path, name: saved.name ?? name }
                setAttachments((current) =>
                  current.some((existing) => existing.path === entry.path) ? current : [...current, entry].slice(0, 4)
                )
              })
            }}
            onCommand={runCommand}
            onMention={() => {
              setDraft((current) => `${current}${current && !/\s$/.test(current) ? ' ' : ''}@`)
            }}
            disabled={!ready}
          />
          <span className="vc-desk__hint" data-testid="desk-hint">
            {hint}
          </span>
        </div>
      </div>
      {checkpointsOpen ? (
        <CheckpointsPanel open controller={ctrl} onClose={() => setCheckpointsOpen(false)} />
      ) : null}
    </div>
  )
}
