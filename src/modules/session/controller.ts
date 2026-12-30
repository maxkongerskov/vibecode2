// DeskController — the live session store. One controller per open desk: it probes the
// local backend, starts the sidecar session with the composer's modes, folds protocol
// events into the transcript and instrument, and turns composer actions into engine
// commands. Pure reducers (transcript, instrument, modes) do the state math; this class
// only orchestrates and keeps the latest snapshot for useSyncExternalStore.
import type {
  ApprovalDecision,
  BackendConfig,
  CheckpointInfo,
  QueuedMessage,
  BrowserSettings,
  ComputerUseSettings,
  EngineReport,
  EngineSettings,
  EventMessage,
  HookSpec,
  MCPServerSpec,
  MemorySettings,
  ModelSpec,
  PatchDecision,
  PermissionRule,
  ProviderCompatibility,
  ServerMessage,
  ThinkingEffort,
  UserAttachment
} from '@modules/protocol'
import { isCloudBackendKind, kindOf } from '@modules/protocol'
import {
  applyInstrumentEvent,
  beginSend,
  configureInstrument,
  createInstrument,
  isInstrumentActive,
  requestCancel,
  type InstrumentState
} from '@modules/instrument'
import {
  answerQuestion,
  applyEvent,
  decideApproval,
  decidePatch,
  emptyTranscript,
  hydrateTranscript,
  type ApprovalBlock,
  type PatchBlock,
  type TranscriptState
} from '@modules/transcript'
import {
  blockedFromApproval,
  blockedFromPatch,
  blockedFromToolResult,
  makeBlockedEntry,
  type BlockedDraft,
  type BlockedEntry
} from '@modules/permissions'
import { withSkillRetractions } from './engine-edit'
import {
  DEFAULT_MODES,
  applyModePatch,
  detectThinking,
  detectThinkingForModel,
  effortForModel,
  loadModes,
  modePatch,
  saveModes,
  sessionModeFields,
  type AppliedModes,
  type ModesState,
  type ModeStorage,
  type ThinkingCapability
} from '@modules/modes'
import type {
  DeskBridge,
  DeskCommand,
  DeskCommandResult,
  DeskExitInfo,
  DeskProbedModel,
  DeskStartInput,
  DeskStartResult
} from './bridge'
import { windowBridge } from './bridge'
import { backendBaseURL, defaultBaseURL } from './defaults'

export interface DeskModel extends DeskProbedModel {
  thinking: ThinkingCapability | null
}

export interface DeskConnection {
  state: 'probing' | 'ok' | 'error'
  latencyMs?: number
  error?: string
}

export type DeskStatus = 'idle' | 'connecting' | 'ready' | 'error'

export interface DeskState {
  status: DeskStatus
  /** Why the session could not open, or why the engine stopped. */
  error: string | null
  sessionId: string | null
  /** An interrupted turn independently identified by the saved chat and the sidecar. */
  resumableTurnId: string | null
  projectRoot: string
  /** Key for per-project mode memory: the bound project folder, not a session worktree. */
  modesKey: string
  backend: BackendConfig | null
  connection: DeskConnection
  models: DeskModel[]
  activeModelId: string | null
  /** What the sidecar reported for this model at session.start. */
  thinkingSupported: boolean
  /** The composer's choices (Think, Verbose, Focus, Permission) — remembered per project. */
  modes: ModesState
  /** What the engine last acknowledged (mode.set / session.start). */
  appliedModes: AppliedModes
  transcript: TranscriptState
  instrument: InstrumentState
  /** The permission rules the engine is running with (permissions.json grammar). */
  rules: PermissionRule[]
  /** What this desk asked the engine to run with (Phase 8). */
  engine: DeskEngineState
  /**
   * The engine's own catalog — tools, hooks, skills, MCP, memory, files. Asked once as soon as a
   * session is ready, then re-answered by every `settings.update` and by Refresh in the panels.
   */
  capabilities: EngineReport | null
  /** First queued follow-up text (compatibility mirror of queue[0]). */
  queued: string | null
  /** Durable follow-up queue, newest last. Multiple items survive reload via the session record. */
  queue: QueuedMessage[]
  /** First mid-turn steer accepted by the engine (compatibility mirror). */
  pendingSteer: string | null
  /** All mid-turn steers waiting to be drained at the next checkpoint. */
  pendingSteers: QueuedMessage[]
  /** True while a queued follow-up is stopping the current turn before sending. */
  interrupting: boolean
  /** True while a manual `context.compact` request is in flight. */
  contextCompacting: boolean
  /** Last rejected command (send/cancel/approval); cleared by the next send. */
  lastError: string | null
  /** Latest exact AgentCore message history sent by the sidecar (for relaunch resume). */
  engineHistory: string | null
}

export interface DeskConnectInput {
  projectRoot: string
  /** Durable follow-up queue restored from the session record. */
  restoreQueue?: QueuedMessage[]
  backend: BackendConfig
  modelId?: string
  /** Per-project mode memory key (the bound folder); defaults to projectRoot. */
  modesKey?: string
  /** Start from fresh defaults instead of the stored per-project modes (smoke/tests). */
  resetModes?: boolean
  /** Explicit modes override (tests). */
  modes?: ModesState
  /** Per-session sandbox override; undefined uses the workspace setting. */
  sandbox?: boolean
  /** Permission rules for this project (Phase 7); sent with session.start. */
  rules?: PermissionRule[]
  /** Tools, hooks, skills, MCP and memory for this session (Phase 8); sent with session.start. */
  engine?: EngineSettings
  /** Stored transcript blocks to restore instead of starting empty (Phase 6 relaunch). */
  restoreBlocks?: unknown[]
  /** Exact AgentCore ChatMessage JSON restored from the previous launch (Phase 6 resume). */
  history?: string
  /** Main checkout of the project when this chat runs in an isolated worktree. */
  mainCheckout?: string | null
  /** Keep the current transcript across a reconnect (e.g. switching into a worktree). */
  preserveTranscript?: boolean
  /** User-stated context windows per model id (highest precedence after runtime metadata). */
  modelContext?: Record<string, number>
  /** User compatibility overrides per model id. */
  modelCompatibility?: Record<string, ProviderCompatibility>
}

export interface DeskControllerOptions {
  /** undefined → window bridge (null outside Electron); null → no engine. */
  bridge?: DeskBridge | null
  storage?: ModeStorage | null
  now?: () => number
  sessionId?: () => string
  /** A denial happened (rule, plan gate, or a decision at the row) — Phase 7 blocked log. */
  onBlocked?: (entry: BlockedEntry) => void
  /** Stable routing key for this controller's sidecar; defaults to a generated per-controller key. */
  chatKey?: string
  /** One `browser.visit` happened (Phase 9 per-project browse log). */
  onBrowseVisit?: (event: Extract<EventMessage, { type: 'browser.visit' }>) => void
  /** Id generator for durable queue items (tests inject deterministic ids). */
  messageId?: () => string
}

export interface DeskSendResult {
  ok: boolean
  queued?: boolean
  error?: string
}

export function initialDeskState(): DeskState {
  return {
    status: 'idle',
    error: null,
    sessionId: null,
    resumableTurnId: null,
    projectRoot: '',
    modesKey: '',
    backend: null,
    connection: { state: 'probing' },
    models: [],
    activeModelId: null,
    thinkingSupported: false,
    modes: { ...DEFAULT_MODES },
    appliedModes: { permission: DEFAULT_MODES.permission, effort: null },
    transcript: emptyTranscript(),
    instrument: createInstrument(),
    rules: [],
    engine: defaultDeskEngineState(),
    capabilities: null,
    queued: null,
    queue: [],
    pendingSteer: null,
    pendingSteers: [],
    interrupting: false,
    contextCompacting: false,
    lastError: null,
    engineHistory: null
  }
}

/** The desk's own wish list for one session, in the shape the UI edits. */
export interface DeskEngineState {
  tools: Record<string, boolean>
  hooks: HookSpec[]
  skills: Record<string, boolean>
  mcp: MCPServerSpec[]
  memory: MemorySettings
  browser: BrowserSettings
  computerUse: ComputerUseSettings
}

/**
 * Engine defaults this desk starts from. AgentCore's own default turns memory and
 * consolidation on, which writes this desk's turns into VibeCoder's memory folder under
 * Application Support — so both stay off until the user asks. The project's own MEMORY.md
 * belongs to the project, so that stays on.
 */
export function defaultDeskEngineState(): DeskEngineState {
  return {
    tools: {},
    hooks: [],
    skills: {},
    mcp: [],
    memory: { enabled: false, injectProjectMemory: true, consolidate: false },
    browser: { enabled: false, allowedHosts: [] },
    computerUse: { defaultAppAccess: 'allow', apps: [] }
  }
}

export function deskEngineStateFrom(settings: EngineSettings | undefined): DeskEngineState {
  const base = defaultDeskEngineState()
  if (!settings) return base
  for (const toggle of settings.tools ?? []) base.tools[toggle.name] = toggle.enabled
  for (const toggle of settings.skills ?? []) base.skills[toggle.id] = toggle.enabled
  if (settings.hooks) base.hooks = settings.hooks
  if (settings.mcp) base.mcp = settings.mcp
  if (settings.memory) base.memory = settings.memory
  if (settings.browser) base.browser = { enabled: settings.browser.enabled, allowedHosts: [...settings.browser.allowedHosts] }
  if (settings.computerUse) base.computerUse = { defaultAppAccess: settings.computerUse.defaultAppAccess, apps: settings.computerUse.apps.map((rule) => ({ ...rule })) }
  return base
}

/** The wire patch for the desk's wish list: every tool/skill switch, plus the lists. */
export function engineSettingsFrom(state: DeskEngineState): EngineSettings {
  return {
    tools: Object.entries(state.tools)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, enabled]) => ({ name, enabled })),
    skills: Object.entries(state.skills)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([id, enabled]) => ({ id, enabled })),
    hooks: state.hooks,
    mcp: state.mcp,
    memory: state.memory,
    browser: state.browser,
    computerUse: state.computerUse
  }
}

/**
 * Fold one outgoing patch into the desk's wish list. A field that arrives carries the desk's *whole*
 * list and replaces what we had — the same rule the sidecar applies. The desk stops sending a switch
 * once it matches the engine's own default, so merging would pin the old value for the session.
 */
function patchToState(patch: EngineSettings, current: DeskEngineState): DeskEngineState {
  return {
    tools: patch.tools
      ? Object.fromEntries(patch.tools.map((toggle) => [toggle.name, toggle.enabled]))
      : current.tools,
    skills: patch.skills
      ? Object.fromEntries(patch.skills.map((toggle) => [toggle.id, toggle.enabled]))
      : current.skills,
    hooks: patch.hooks ?? current.hooks,
    mcp: patch.mcp ?? current.mcp,
    memory: patch.memory ?? current.memory,
    browser: patch.browser
      ? { enabled: patch.browser.enabled, allowedHosts: [...patch.browser.allowedHosts] }
      : current.browser,
    computerUse: patch.computerUse
      ? { defaultAppAccess: patch.computerUse.defaultAppAccess, apps: patch.computerUse.apps.map((rule) => ({ ...rule })) }
      : current.computerUse
  }
}

export function enrichModels(
  models: DeskProbedModel[],
  overrides: {
    modelContext?: Record<string, number>
    modelCompatibility?: Record<string, ProviderCompatibility>
  } = {}
): DeskModel[] {
  return models.map((model) => {
    const contextOverride = model.contextLength === undefined || model.contextFromCatalog
      ? overrides.modelContext?.[model.id]
      : undefined
    const compatOverride = overrides.modelCompatibility?.[model.id]
    const profile =
      contextOverride !== undefined || compatOverride !== undefined
        ? {
            ...(model.profile ?? {}),
            ...(contextOverride !== undefined ? { contextLength: contextOverride } : {}),
            ...(compatOverride !== undefined ? { compatibility: compatOverride } : {})
          }
        : model.profile
    const next: DeskProbedModel = {
      ...model,
      ...(contextOverride !== undefined ? { contextLength: contextOverride } : {}),
      ...(profile !== undefined ? { profile } : {})
    }
    if (contextOverride !== undefined) delete next.contextFromCatalog
    return { ...next, thinking: detectThinkingForModel({ ...next, reasoning: next.profile?.reasoning }) }
  })
}

export function activeModel(state: DeskState): DeskModel | null {
  if (state.activeModelId === null) return null
  return state.models.find((model) => model.id === state.activeModelId) ?? null
}

export function capabilityOf(state: DeskState): ThinkingCapability | null {
  return activeModel(state)?.thinking ?? null
}

/** Display name for the title bar and turn footers. */
export function modelLabel(model: { id: string; displayName?: string }): string {
  return model.displayName ?? model.id
}

export function modelSpec(model: DeskModel): ModelSpec {
  const spec: ModelSpec = { id: model.id }
  if (model.displayName) spec.displayName = model.displayName
  if (model.contextLength !== undefined) spec.contextLength = model.contextLength
  if (model.parameterCountB !== undefined) spec.parameterCountB = model.parameterCountB
  if (model.supportsTools !== undefined) spec.supportsTools = model.supportsTools
  if (model.supportsThinking !== undefined) spec.supportsThinking = model.supportsThinking
  if (model.supportsVision !== undefined) spec.supportsVision = model.supportsVision
  if (model.family !== undefined) spec.family = model.family
  if (model.quantization !== undefined) spec.quantization = model.quantization
  if (model.profile?.compatibility && Object.keys(model.profile.compatibility).length > 0) {
    spec.compatibility = model.profile.compatibility
  }
  return spec
}

function sameModes(a: ModesState, b: ModesState): boolean {
  return a.think === b.think && a.verbose === b.verbose && a.focus === b.focus && a.permission === b.permission
}

function newSessionId(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `desk-${random}`
}

function newChatKey(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `chat-${random}`
}

function connectionFrom(probe: { ok: boolean; latencyMs?: number; error?: string }): DeskConnection {
  if (!probe.ok) return { state: 'error', error: probe.error ?? 'Unreachable' }
  return probe.latencyMs !== undefined ? { state: 'ok', latencyMs: probe.latencyMs } : { state: 'ok' }
}

export class DeskController {
  private state: DeskState = initialDeskState()
  private connectChain: Promise<unknown> = Promise.resolve()
  private modelOverrides: {
    modelContext?: Record<string, number>
    modelCompatibility?: Record<string, ProviderCompatibility>
  } = {}
  private readonly makeMessageId: () => string
  private readonly listeners = new Set<() => void>()
  private readonly bridge: DeskBridge | null
  private readonly storage: ModeStorage | null
  private readonly now: () => number
  private readonly makeSessionId: () => string
  private blockedSink: ((entry: BlockedEntry) => void) | null
  private browseSink: ((event: Extract<EventMessage, { type: 'browser.visit' }>) => void) | null
  private readonly chatKey: string
  private readonly routeByKey: boolean
  private attached = false
  private connectEpoch = 0
  private resuming = false
  private unsubscribers: Array<() => void> = []
  private commandChain: Promise<void> = Promise.resolve()
  private connectKey: string | null = null
  private deferredSwitch?: { input: DeskConnectInput; resolve: (ok: boolean) => void }
  private connectPromise: Promise<boolean> | null = null
  private decisionWaiters = new Map<
    string,
    { expected: string; resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }
  >()

  constructor(options: DeskControllerOptions = {}) {
    this.bridge = options.bridge === undefined ? windowBridge() : options.bridge
    this.storage = options.storage ?? null
    this.now = options.now ?? (() => Date.now())
    // A workspace chat keeps its engine identity across process restarts. The
    // connection generation still changes, e.g. while reading a dropped file.
    this.makeSessionId = options.sessionId ?? (options.chatKey ? () => this.chatKey : newSessionId)
    this.makeMessageId =
      options.messageId ??
      (() => `q-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`}`)
    this.blockedSink = options.onBlocked ?? null
    this.browseSink = options.onBrowseVisit ?? null
    this.chatKey = options.chatKey ?? newChatKey()
    this.routeByKey = this.bridge?.chatKeyRouting === true
  }

  /**
   * Where denials are recorded. The workspace shell owns the controller, so it attaches
   * its blocked log here (a plain browser or a smoke that brings no sink just drops them).
   */
  setBlockedSink(sink: ((entry: BlockedEntry) => void) | null): void {
    this.blockedSink = sink
  }

  /** Where `browser.visit` events are logged for the project's browse log. */
  setBrowseSink(sink: ((event: Extract<EventMessage, { type: 'browser.visit' }>) => void) | null): void {
    this.browseSink = sink
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): DeskState => this.state

  get connectionGeneration(): number { return this.connectEpoch }

  private set(patch: Partial<DeskState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  /**
   * Serialize engine commands that change modes/models so rapid chip clicks reach the
   * sidecar in order. Each task runs once and resolves even if a command fails.
   */
  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.commandChain.then(task, task)
    this.commandChain = run.catch(() => undefined)
    return run
  }

  private attach(): void {
    if (this.attached || !this.bridge) return
    this.attached = true
    this.unsubscribers.push(
      this.bridge.onEvent((message, chatKey) => {
        if (chatKey && chatKey !== this.chatKey) return
        this.handleEvent(message)
      })
    )
    this.unsubscribers.push(
      this.bridge.onExit((info, chatKey) => {
        if (chatKey && chatKey !== this.chatKey) return
        this.handleExit(info)
      })
    )
  }

  /** Unsubscribe from engine events (the session itself is closed separately). */
  dispose(): void {
    this.deferredSwitch?.resolve(false)
    this.deferredSwitch = undefined
    for (const waiter of this.decisionWaiters.values()) waiter.resolve(false)
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    this.unsubscribers = []
    this.attached = false
  }

  /** Close the engine session and stop listening. */
  async close(): Promise<void> {
    await this.enqueue(async () => {
      if (this.bridge && this.state.status === 'ready') {
        await this.command({ type: 'close' })
      }
    })
    this.dispose()
    this.connectKey = null
    this.connectPromise = null
    this.set({
      status: 'idle',
      sessionId: null,
      resumableTurnId: null,
      queued: null,
      queue: [],
      pendingSteer: null,
      pendingSteers: [],
      interrupting: false
    })
  }

  private async command(command: DeskCommand): Promise<DeskCommandResult> {
    if (!this.bridge) return { ok: false, code: 'transport', message: 'No engine bridge' }
    if (this.state.resumableTurnId && ['user.message', 'model.set', 'mode.set', 'permissions.set',
      'settings.update', 'context.compact', 'checkpoint.restore'].includes(command.type)) this.set({ resumableTurnId: null })
    const wire = this.routeByKey ? ({ ...command, chatKey: this.chatKey } as DeskCommand) : command
    return this.bridge.command(wire)
  }

  /* ── Connect / disconnect ─────────────────────────────────────────────────── */

  async connect(input: DeskConnectInput): Promise<boolean> {
    if (!this.bridge) {
      this.set({ status: 'error', error: 'The engine bridge is unavailable — reopen VibeCode2 from the app window.' })
      return false
    }
    const key = JSON.stringify([
      input.projectRoot,
      input.modesKey ?? null,
      input.backend.kind,
      input.backend.baseURL ?? null,
      input.modelId ?? null,
      input.resetModes === true,
      input.modes ?? null,
      input.rules ?? null,
      input.engine ?? null,
      input.modelContext ?? null,
      input.modelCompatibility ?? null,
      input.sandbox ?? null
    ])
    this.deferredSwitch?.resolve(false)
    this.deferredSwitch = undefined
    if (this.connectKey === key && this.connectPromise && (this.state.status === 'ready' || this.state.status === 'connecting')) {
      return this.connectPromise
    }
    // A live reviewer belongs to its original sidecar. Keep it reachable until
    // the last session.history and turn.finished have arrived.
    const sendingToCurrentRoot = this.state.instrument.phase === 'sending' && input.projectRoot === this.state.projectRoot
    if (input.preserveTranscript && this.state.status === 'ready' &&
        (this.state.transcript.running || sendingToCurrentRoot || this.state.contextCompacting)) {
      return new Promise(resolve => { this.deferredSwitch = { input, resolve } })
    }
    // Mark connecting immediately so a waiting surface never observes the old
    // ready state as the result of a sandbox/model/provider reconnect.
    this.set({ status: 'connecting', error: null, connection: { state: 'probing' } })
    // Serialize full close+start cycles: rapid permission/sandbox toggles must never
    // race two session.start requests against the same sidecar.
    this.connectKey = key
    const run = this.connectChain.then(
      () => this.performConnect(input, key),
      () => this.performConnect(input, key)
    )
    this.connectChain = run.then(() => undefined, () => undefined)
    this.connectPromise = run
    return run
  }

  private async performConnect(input: DeskConnectInput, key: string): Promise<boolean> {
    // Reconnect: close the session we already opened before starting another.
    if (this.state.status === 'ready' && this.state.sessionId !== null) {
      await this.enqueue(async () => {
        await this.command({ type: 'close' })
      })
    }
    this.attach()
    this.connectKey = key
    return this.runConnect(input)
  }

  private async runConnect(input: DeskConnectInput): Promise<boolean> {
    const bridge = this.bridge
    if (!bridge) return false
    const epoch = ++this.connectEpoch
    this.resuming = false
    this.modelOverrides = {
      ...(input.modelContext ? { modelContext: input.modelContext } : {}),
      ...(input.modelCompatibility ? { modelCompatibility: input.modelCompatibility } : {})
    }
    const modesKey = input.modesKey ?? input.projectRoot
    const continuing = input.preserveTranscript && this.state.modesKey === modesKey
    const history = input.history ?? (continuing ? this.state.engineHistory ?? undefined : undefined)
    const loadedModes = input.modes ?? (continuing ? this.state.modes : input.resetModes ? { ...DEFAULT_MODES } : loadModes(this.storage, modesKey))
    // Bypass permissions requires the sandbox to be off. If a stale/global sandbox setting was
    // re-enabled while the stored mode was Bypass permissions, fall back to Approve for me.
    const stored = input.sandbox === true && loadedModes.permission === 'full'
      ? { ...loadedModes, permission: 'approve' as const }
      : loadedModes
    const restored =
      input.restoreBlocks !== undefined
        ? hydrateTranscript(input.restoreBlocks)
        : input.preserveTranscript
          ? this.state.transcript
          : emptyTranscript()
    const sessionId = this.makeSessionId()
    const rawURL = input.backend.baseURL ?? defaultBaseURL(input.backend.kind) ?? backendBaseURL(input.backend)
    this.set({
      status: 'connecting',
      error: null,
      sessionId: null,
      resumableTurnId: null,
      projectRoot: input.projectRoot,
      modesKey,
      backend: input.backend,
      connection: { state: 'probing' },
      models: [],
      activeModelId: null,
      thinkingSupported: false,
      modes: stored,
      appliedModes: { permission: stored.permission, effort: null },
      rules: input.rules ?? [],
      engine: deskEngineStateFrom(input.engine),
      capabilities: null,
      transcript: restored,
      instrument: createInstrument(),
      queue: input.restoreQueue
        ? input.restoreQueue.map((item) => ({ ...item, images: item.images ? [...item.images] : undefined }))
        : continuing
          ? this.state.queue
          : [],
      queued: (() => {
        const restoredQueue = input.restoreQueue ?? (continuing ? this.state.queue : [])
        return restoredQueue[0]?.text ?? null
      })(),
      pendingSteer: null,
      pendingSteers: [],
      interrupting: false,
      contextCompacting: false,
      lastError: null,
      engineHistory: history ?? null
    })
    if (input.resetModes) saveModes(this.storage, modesKey, stored)

    const probe = await bridge.probe(rawURL, input.backend.kind)
    if (epoch !== this.connectEpoch) return false
    const models = enrichModels(probe.models, this.modelOverrides)
    const resolvedBackend: BackendConfig = probe.ok && probe.baseURL ? { ...input.backend, baseURL: probe.baseURL } : input.backend
    this.set({ models, connection: connectionFrom(probe), backend: resolvedBackend })

    const wanted = input.modelId?.trim() || null
    const wantedModel = wanted ? models.find((entry) => entry.id === wanted) : undefined
    const chosenId =
      wantedModel?.id ??
      (models.length > 0
        ? models.find((entry) => entry.loaded === true)?.id ?? models[0]!.id
        : wanted)
    if (!chosenId) {
      this.set({
        status: 'error',
        error: probe.ok ? 'The backend reported no models' : `Cannot reach ${rawURL}${probe.error ? ` — ${probe.error}` : ''}`
      })
      return false
    }
    const model: DeskModel = models.find((entry) => entry.id === chosenId) ?? { id: chosenId, thinking: detectThinking(chosenId) }
    const capability = model.thinking
    const modeFields = sessionModeFields(stored, capability)
    const instrument = configureInstrument(createInstrument(), {
      contextLength: model.contextLength ?? null,
      model: modelLabel(model)
    })
    const startInput: DeskStartInput = {
      sessionId,
      projectRoot: input.projectRoot,
      backend: { ...resolvedBackend, baseURL: resolvedBackend.baseURL ?? rawURL },
      model: modelSpec(model),
      permission: modeFields.permission,
      ...(input.sandbox !== undefined ? { sandbox: input.sandbox } : {}),
      ...(this.routeByKey ? { chatKey: this.chatKey } : {}),
      ...(modeFields.effort !== undefined ? { effort: modeFields.effort } : {}),
      ...((input.rules ?? []).length > 0 ? { rules: input.rules } : {}),
      ...(input.engine ? { engine: input.engine } : {}),
      ...(history !== undefined ? { history } : {}),
      ...(input.mainCheckout !== undefined ? { mainCheckout: input.mainCheckout } : {})
    }
    const started: DeskStartResult = await bridge.start(startInput)
    if (epoch !== this.connectEpoch) return false
    if (!started.ok) {
      this.set({
        status: 'error',
        error: started.message ?? started.code ?? 'Could not start the session',
        instrument
      })
      return false
    }
    // The session started: the model answered even if the public /v1/models probe timed out
    // (Studio can be slow while a model loads or is busy generating). Never show "Unreachable"
    // or "Model None" for a working session — keep the selected model in the list and mark the
    // connection ok once the engine is actually up.
    const last = restored.blocks.at(-1)
    const resumableTurnId = this.routeByKey && this.chatKey === sessionId && started.sessionId === sessionId &&
      !isCloudBackendKind(resolvedBackend.kind) && input.sandbox !== false && last?.kind === 'footer' &&
      last.reason === 'interrupted' && last.turnId === started.resumableTurnId &&
      restored.blocks.some(b => b.turnId === last.turnId && b.kind === 'user') ? last.turnId : null
    this.set({
      status: 'ready',
      error: null,
      sessionId: started.sessionId ?? sessionId,
      resumableTurnId,
      models: models.length > 0 ? models : [model],
      connection: probe.ok ? this.state.connection : { state: 'ok' },
      activeModelId: model.id,
      thinkingSupported: started.thinkingSupported ?? capability !== null,
      instrument,
      appliedModes: { permission: modeFields.permission, effort: modeFields.effort ?? null }
    })
    // The engine has a real catalog now: ask once, so the settings panels have rows to show and a
    // report to write against. Later changes answer through `settings.update` itself.
    void this.inspectCapabilities()
    return true
  }

  /* ── Model picker / connection test ───────────────────────────────────────── */

  /** Re-probe the active backend's /v1/models (the connection test). */
  async refreshModels(): Promise<void> {
    const bridge = this.bridge
    const backend = this.state.backend
    if (!bridge || !backend) return
    const rawURL = backend.baseURL ?? defaultBaseURL(backend.kind) ?? backendBaseURL(backend)
    const previousConnection = this.state.connection
    this.set({ connection: { state: 'probing' } })
    const probe = await bridge.probe(rawURL, backend.kind)
    const models = enrichModels(probe.models, this.modelOverrides)
    const previousActive = this.state.activeModelId
    // A probe timeout while a turn is actively streaming from this very backend is a busy
    // server, not a dead connection; keep the live ok readout instead of flipping to Unreachable.
    if (!probe.ok && this.state.status === 'ready' && isInstrumentActive(this.state.instrument)) {
      this.set({ connection: previousConnection.state === 'error' ? { state: 'ok' } : previousConnection })
      return
    }
    this.set({
      models,
      connection: connectionFrom(probe),
      ...(probe.ok && probe.baseURL ? { backend: { ...backend, baseURL: probe.baseURL } } : {})
    })
    if (this.state.status === 'ready' && models.length > 0 && !models.some((model) => model.id === previousActive)) {
      await this.chooseModel(models[0]?.id ?? '')
    }
  }

  /** Pick another model from the active backend: model.set, then re-clamp Think. */
  async chooseModel(id: string): Promise<void> {
    const bridge = this.bridge
    if (!bridge || this.state.status !== 'ready' || !id || id === this.state.activeModelId) return
    const model = this.state.models.find((entry) => entry.id === id)
    if (!model) return
    const previous = this.state.activeModelId
    this.set({
      activeModelId: id,
      instrument: configureInstrument(this.state.instrument, {
        contextLength: model.contextLength ?? null,
        model: modelLabel(model)
      })
    })
    await this.enqueue(async () => {
      const result = await this.command({ type: 'model.set', model: modelSpec(model) })
      if (!result.ok) {
        this.set({ activeModelId: previous, lastError: result.message ?? result.code ?? 'Could not switch model' })
        return
      }
      // Think effort follows the new model's family: clamp to what it can encode.
      const effort = effortForModel(this.state.modes.think, model.thinking)
      if (effort !== null && effort !== this.state.appliedModes.effort) {
        await this.pushEffort(effort)
      }
    })
  }

  private async pushEffort(effort: ThinkingEffort): Promise<void> {
    const result = await this.command({ type: 'mode.set', effort })
    if (result.ok) {
      this.set({ appliedModes: applyModePatch(this.state.appliedModes, { effort }) })
    } else {
      this.set({ lastError: result.message ?? result.code ?? 'Could not set thinking effort' })
    }
  }

  /* ── Modes ─────────────────────────────────────────────────────────────────── */

  /**
   * A chip changed. Verbose/Focus are presentation-only (state + storage, no engine
   * command). Think/Permission diff against what the engine last acknowledged and send
   * one mode.set — which the sidecar applies to the next turn.
   */
  updateModes(next: ModesState): void {
    if (sameModes(this.state.modes, next)) return
    this.set({ modes: next })
    saveModes(this.storage, this.state.modesKey || this.state.projectRoot, next)
    if (this.state.status !== 'ready' || !this.bridge) return
    const capability = capabilityOf(this.state)
    const patch = modePatch(this.state.appliedModes, next, capability)
    if (!patch) return
    void this.enqueue(async () => {
      if (this.state.status !== 'ready') return
      const result = await this.command({ type: 'mode.set', ...patch })
      if (result.ok) {
        this.set({ appliedModes: applyModePatch(this.state.appliedModes, patch) })
      } else {
        this.set({ lastError: result.message ?? result.code ?? 'Could not change mode' })
      }
    })
  }

  /* ── Turns ─────────────────────────────────────────────────────────────────── */

  /** A button click is the only way to enter recovery. Never resend the prompt. */
  async resumeInterrupted(): Promise<boolean> {
    const { resumableTurnId, instrument, status, contextCompacting, transcript } = this.state
    if (!resumableTurnId || status !== 'ready' || isInstrumentActive(instrument) || transcript.running || contextCompacting) return false
    const epoch = this.connectEpoch
    this.resuming = true
    this.set({ resumableTurnId: null, instrument: beginSend(instrument, this.now()), lastError: null })
    const result = await this.command({ type: 'turn.resume', turnId: resumableTurnId })
      .catch((): DeskCommandResult => ({ ok: false, code: 'transport' }))
    if (epoch !== this.connectEpoch || this.state.status !== 'ready') return false
    if (result.ok && result.turnId) return true
    this.resuming = false
    const message = 'Could not confirm recovery. Check the chat and changed files before continuing.'
    this.set({ lastError: message, instrument: applyInstrumentEvent(this.state.instrument,
      { type: 'turn.error', description: message }, this.now()) })
    this.resumeSwitch(false)
    return false
  }

  async send(
    text: string,
    options: { displayText?: string; images?: string[]; attachments?: UserAttachment[] } = {}
  ): Promise<DeskSendResult> {
    const trimmed = text.trim()
    if (!trimmed) return { ok: false, error: 'Nothing to send' }
    if (!this.bridge || this.state.status !== 'ready') return { ok: false, error: 'No session is open' }
    if (options.displayText && options.displayText.length > 20_000) {
      return { ok: false, error: 'Shorten the message to 20,000 characters when attaching context.' }
    }
    const attachments =
      options.attachments && options.attachments.length > 0
        ? options.attachments.map((entry) => ({ ...entry }))
        : undefined
    if (isInstrumentActive(this.state.instrument)) {
      if (trimmed.length > 64_000) return { ok: false, error: 'This message is too long to queue. Shorten it or wait for the turn to finish.' }
      if (this.state.queue.length >= 50) return { ok: false, error: 'The queue is full. Wait for a turn to finish or remove a queued message.' }
      const item: QueuedMessage = {
        id: this.makeMessageId(),
        text: trimmed,
        createdAt: this.now(),
        ...(options.displayText ? { displayText: options.displayText } : {}),
        ...(options.images && options.images.length > 0 ? { images: [...options.images] } : {}),
        ...(attachments ? { attachments } : {})
      }
      const queue = [...this.state.queue, item]
      this.set({ queue, queued: queue[0]?.text ?? null })
      return { ok: true, queued: true }
    }
    const stamp = this.now()
    this.set({ instrument: beginSend(this.state.instrument, stamp), lastError: null })
    const result = await this.command({
      type: 'user.message',
      text: trimmed,
      ...(options.displayText ? { displayText: options.displayText } : {}),
      ...(options.images && options.images.length > 0 ? { images: options.images } : {}),
      ...(attachments ? { attachments } : {})
    }).catch((): DeskCommandResult => {
      return { ok: false, code: 'transport', message: 'Could not confirm delivery. Check the chat before sending again.' }
    })
    if (!result.ok) {
      const message = result.message ?? result.code ?? 'Could not send the message'
      const instrument = applyInstrumentEvent(this.state.instrument, { type: 'turn.error', description: message }, this.now())
      this.set({ instrument, lastError: message })
      this.resumeSwitch()
      return { ok: false, error: message }
    }
    // A turn the engine accepted proves the connection is live too.
    if (this.state.connection.state !== 'ok') this.set({ connection: { state: 'ok' } })
    return { ok: true }
  }

  /**
   * Send a mid-turn steer: injects into the running turn instead of starting another
   * loop or queueing for later. The sidecar does not interrupt/clear context — AgentCore
   * appends the steer to the live conversation plus a system reminder at its next checkpoint.
   */
  async steer(
    text: string,
    options: { displayText?: string; images?: string[]; attachments?: UserAttachment[] } = {}
  ): Promise<DeskSendResult> {
    const trimmed = text.trim()
    if (!trimmed) return { ok: false, error: 'Nothing to send' }
    if (!this.bridge || this.state.status !== 'ready') return { ok: false, error: 'No session is open' }
    if (!isInstrumentActive(this.state.instrument)) return this.send(text, options)
    const item: QueuedMessage = {
      id: this.makeMessageId(),
      text: trimmed,
      createdAt: this.now(),
      ...(options.displayText ? { displayText: options.displayText } : {}),
      ...(options.images && options.images.length > 0 ? { images: [...options.images] } : {}),
      ...(options.attachments && options.attachments.length > 0
        ? { attachments: options.attachments.map((entry) => ({ ...entry })) }
        : {})
    }
    const previousSteers = this.state.pendingSteers
    const pendingSteers = [...previousSteers, item]
    this.set({ pendingSteers, pendingSteer: pendingSteers[0]?.text ?? null })
    const result = await this.command({ type: 'user.steer', text: trimmed })
    if (!result.ok) {
      const message = result.message ?? result.code ?? 'Could not steer the running turn'
      this.set({ pendingSteers: previousSteers, pendingSteer: previousSteers[0]?.text ?? null, lastError: message })
      return { ok: false, error: message }
    }
    this.set({ lastError: null })
    return { ok: true }
  }

  /**
   * Steer abruptly: stop the current turn, then send the queued comment as the next turn
   * (drainQueue fires it as soon as turn.finished arrives). If the turn already ended,
   * send it immediately.
   */
  async steerQueued(id?: string): Promise<DeskSendResult> {
    const queue = this.state.queue
    const index = id ? queue.findIndex((item) => item.id === id) : 0
    if (index < 0) return { ok: false, error: 'Nothing is queued' }
    const item = queue[index]!
    if (!this.bridge || this.state.status !== 'ready') return { ok: false, error: 'No session is open' }
    if (!isInstrumentActive(this.state.instrument)) return this.sendQueued(item)
    if (this.state.interrupting) return { ok: true }
    const previousQueue = queue
    const reordered = index === 0 ? queue : [item, ...queue.filter((_, position) => position !== index)]
    const before = this.state.instrument
    const cancelled = requestCancel(before, this.now())
    this.set({
      queue: reordered,
      queued: reordered[0]?.text ?? null,
      interrupting: true,
      lastError: null,
      instrument: cancelled
    })
    const result = await this.command({ type: 'cancel' })
    if (!result.ok) {
      const message = result.message ?? result.code ?? 'Could not stop the turn'
      if (!this.state.interrupting) return { ok: true }
      this.set({
        queue: previousQueue,
        queued: previousQueue[0]?.text ?? null,
        interrupting: false,
        lastError: message,
        ...(this.state.instrument === cancelled ? { instrument: before } : {})
      })
      return { ok: false, error: message }
    }
    return { ok: true }
  }

  /** Remove one durable queued follow-up by id (default: the first). */
  removeQueued(id?: string): void {
    const queue = this.state.queue
    if (queue.length === 0) return
    const index = id ? queue.findIndex((item) => item.id === id) : 0
    if (index < 0) return
    const next = queue.filter((_, position) => position !== index)
    this.set({ queue: next, queued: next[0]?.text ?? null })
  }

  clearQueue(): void {
    if (this.state.queue.length !== 0 || this.state.queued !== null) {
      this.set({ queue: [], queued: null })
    }
  }

  async stop(): Promise<void> {
    if (!this.bridge || this.state.status !== 'ready' || !isInstrumentActive(this.state.instrument)) return
    const stamp = this.now()
    // Freeze the timer at the click; the engine's turn.finished ("cancelled") confirms.
    this.set({ instrument: requestCancel(this.state.instrument, stamp) })
    const result = await this.command({ type: 'cancel' })
    if (!result.ok) this.set({ lastError: result.message ?? result.code ?? 'Could not stop the turn' })
  }

  async approve(requestId: string, decision: ApprovalDecision): Promise<boolean> {
    if (!this.bridge || this.state.status !== 'ready') return false
    const request = this.approvalRequest(requestId)
    if (!request || request.expired || request.decision || request.turnId !== this.state.transcript.activeTurnId) return false
    if (decision === 'deny' || decision === 'never') {
      this.recordBlocked(blockedFromApproval(request, decision))
    }
    this.set({ transcript: decideApproval(this.state.transcript, requestId, decision) })
    const result = await this.command({ type: 'approval.decision', requestId, decision })
    if (!result.ok) {
      this.set({ lastError: result.message ?? result.code ?? 'Could not send the approval' })
      return false
    }
    return true
  }

  /** Send an approval and resolve only when the engine's approval.settled confirms it. */
  async approveAndWait(requestId: string, decision: ApprovalDecision, timeoutMs = 8000): Promise<boolean> {
    if (!this.bridge || this.state.status !== 'ready') return false
    const settled = this.awaitDecision('approval', requestId, decision, timeoutMs)
    const sent = await this.approve(requestId, decision)
    if (!sent) {
      this.resolveDecision('approval', requestId, null)
      return false
    }
    return settled
  }

  async answer(questionId: string, answer: string): Promise<void> {
    if (!this.bridge || this.state.status !== 'ready') return
    if (!this.state.transcript.blocks.some(b => b.kind === 'question' && !b.expired && b.answer === undefined &&
      b.questionId === questionId && b.turnId === this.state.transcript.activeTurnId)) return
    this.set({ transcript: answerQuestion(this.state.transcript, questionId, answer) })
    const result = await this.command({ type: 'question.answer', requestId: questionId, answer })
    if (!result.ok) this.set({ lastError: result.message ?? result.code ?? 'Could not send the answer' })
  }

  /* ── Permissions (Phase 7) ─────────────────────────────────────────────────── */

  /** Replace the project's rules on the running session (permissions.set). */
  async setRules(rules: PermissionRule[]): Promise<boolean> {
    const changed = JSON.stringify(rules) !== JSON.stringify(this.state.rules)
    if (changed) this.set({ rules })
    if (!this.bridge || this.state.status !== 'ready') return changed
    const result = await this.command({ type: 'permissions.set', rules })
    if (!result.ok) this.set({ lastError: result.message ?? result.code ?? 'Could not update the permission rules' })
    return result.ok
  }

  /* ── Engine settings (Phase 8) ─────────────────────────────────────────────── */

  /** Ask the engine what this session can see, and remember the answer. */
  async inspectCapabilities(): Promise<EngineReport | null> {
    if (!this.bridge || this.state.status !== 'ready') return this.state.capabilities
    const result = await this.command({ type: 'capabilities.inspect' })
    if (!result.ok || !result.report) {
      this.set({ lastError: result.message ?? result.code ?? 'Could not read the session capabilities' })
      return this.state.capabilities
    }
    this.set({ capabilities: result.report })
    return result.report
  }

  /**
   * Change what the session runs with — tools, hooks, skills, MCP or memory — and take the
   * refreshed capabilities the sidecar answers with. Local state takes the list wholesale so the
   * surface stays in step even before the next turn.
   */
  async updateEngine(patch: EngineSettings): Promise<boolean> {
    const previous = this.state.engine
    const outgoing = withSkillRetractions(patch, previous.skills)
    this.set({ engine: patchToState(patch, previous) })
    if (!this.bridge || this.state.status !== 'ready') return true
    const result = await this.command({ type: 'settings.update', settings: outgoing })
    if (!result.ok || !result.report) {
      this.set({ lastError: result.message ?? result.code ?? 'Could not update the engine settings' })
      return false
    }
    this.set({ capabilities: result.report })
    return true
  }

  /**
   * Compact older messages now (between turns) through the sidecar's own compactor.
   * Optional focus asks the compactor to preserve a specific instruction in the boundary.
   */
  async compactContext(focus?: string): Promise<boolean> {
    if (!this.bridge || this.state.status !== 'ready') return false
    if (isInstrumentActive(this.state.instrument) || this.state.contextCompacting) return false
    this.set({ contextCompacting: true })
    const trimmedFocus = focus?.trim()
    const result = await this.command({
      type: 'context.compact',
      ...(trimmedFocus ? { focus: trimmedFocus } : {})
    })
    this.set({ contextCompacting: false })
    this.resumeSwitch()
    if (!result.ok) {
      this.set({ lastError: result.message ?? result.code ?? 'Could not compact the conversation' })
      return false
    }
    return true
  }

  /** Running in-app background jobs for the Activity surface. */
  async listJobs(): Promise<Array<{ id: string; kind: string; status: string; command: string; outputPreview: string; exitCode?: number; startedAt: string; finishedAt?: string; output?: string }>> {
    if (!this.bridge || this.state.status !== 'ready') return []
    const result = await this.command({ type: 'jobs.list' })
    return result.ok && result.jobs ? result.jobs : []
  }

  async killJob(taskId: string): Promise<boolean> {
    if (!this.bridge || this.state.status !== 'ready') return false
    const result = await this.command({ type: 'jobs.kill', taskId })
    if (!result.ok) this.set({ lastError: result.message ?? result.code ?? 'Could not stop the job' })
    return result.ok
  }

  /** File checkpoints for this project, newest first, with before/current diffs. */
  async listCheckpoints(): Promise<CheckpointInfo[]> {
    if (!this.bridge || this.state.status !== 'ready') return []
    const result = await this.command({ type: 'checkpoint.list' })
    if (!result.ok) return []
    return result.checkpoints ?? []
  }

  /** Restore files from a checkpoint. `rewind` also rolls the latest turn's conversation back. */
  async restoreCheckpoint(turnId?: string, rewind = false): Promise<boolean> {
    if (!this.bridge || this.state.status !== 'ready') return false
    if (isInstrumentActive(this.state.instrument)) return false
    const result = await this.command({
      type: 'checkpoint.restore',
      ...(turnId ? { turnId } : {}),
      ...(rewind ? { rewind: true } : {})
    })
    if (!result.ok) {
      this.set({ lastError: result.message ?? result.code ?? 'Could not restore the checkpoint' })
      return false
    }
    return true
  }

  /** Accept or reject a pending Ask-mode patch review. */
  async approvePatch(requestId: string, decision: PatchDecision): Promise<boolean> {
    if (!this.bridge || this.state.status !== 'ready') return false
    const pending = this.pendingPatch(requestId)
    if (!pending || pending.expired || pending.decision || pending.turnId !== this.state.transcript.activeTurnId) return false
    this.set({ transcript: decidePatch(this.state.transcript, requestId, decision) })
    if (decision === 'rejectAll') this.recordBlocked(blockedFromPatch(pending.path))
    const result = await this.command({ type: 'patch.decision', requestId, decision })
    if (!result.ok) {
      this.set({ lastError: result.message ?? result.code ?? 'Could not send the patch decision' })
      return false
    }
    return true
  }

  /** Send a patch decision and resolve only when patch.settled confirms it. */
  async approvePatchAndWait(requestId: string, decision: PatchDecision, timeoutMs = 8000): Promise<boolean> {
    if (!this.bridge || this.state.status !== 'ready') return false
    const settled = this.awaitDecision('patch', requestId, decision, timeoutMs)
    const sent = await this.approvePatch(requestId, decision)
    if (!sent) {
      this.resolveDecision('patch', requestId, null)
      return false
    }
    return settled
  }

  private awaitDecision(
    kind: 'approval' | 'patch',
    requestId: string,
    expected: string,
    timeoutMs: number
  ): Promise<boolean> {
    const key = `${kind}:${requestId}`
    const existing = this.decisionWaiters.get(key)
    if (existing) {
      clearTimeout(existing.timer)
      this.decisionWaiters.delete(key)
      existing.resolve(false)
    }
    return new Promise<boolean>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null
      const done = (ok: boolean): void => {
        const waiter = this.decisionWaiters.get(key)
        if (!waiter || waiter.resolve !== done) return
        if (timer) clearTimeout(timer)
        this.decisionWaiters.delete(key)
        resolve(ok)
      }
      timer = setTimeout(() => done(false), timeoutMs)
      this.decisionWaiters.set(key, { expected, resolve: done, timer })
    })
  }

  private resolveDecision(kind: 'approval' | 'patch', requestId: string, decision: string | null): void {
    const key = `${kind}:${requestId}`
    const waiter = this.decisionWaiters.get(key)
    if (!waiter) return
    waiter.resolve(decision !== null && decision === waiter.expected)
  }

  private pendingPatch(requestId: string): PatchBlock | null {
    for (const block of this.state.transcript.blocks) {
      if (block.kind === 'patch' && block.requestId === requestId) return block
    }
    return null
  }

  private approvalRequest(requestId: string): ApprovalBlock | null {
    for (const block of this.state.transcript.blocks) {
      if (block.kind === 'approval' && block.requestId === requestId) return block
    }
    return null
  }

  /** Hand one denial to the blocked log. Repeating the same denial later is a new entry. */
  private recordBlocked(draft: BlockedDraft): void {
    if (!this.blockedSink) return
    this.blockedSink(
      makeBlockedEntry(draft, {
        projectRoot: this.state.projectRoot,
        ...(this.state.sessionId ? { sessionId: this.state.sessionId } : {}),
        now: this.now()
      })
    )
  }

  private resumeSwitch(drain = true): boolean {
    const pending = this.deferredSwitch
    if (!pending) return false
    this.deferredSwitch = undefined
    const input = { ...pending.input, history: this.state.engineHistory ?? pending.input.history }
    void this.connect(input).then(ok => {
      pending.resolve(ok)
      if (ok && drain) this.drainQueue()
    }, () => pending.resolve(false))
    return true
  }

  private drainQueue(): void {
    const [next] = this.state.queue
    if (!next || this.state.status !== 'ready' || isInstrumentActive(this.state.instrument)) return
    void this.sendQueued(next)
  }

  private async sendQueued(item: QueuedMessage): Promise<DeskSendResult> {
    const epoch = this.connectEpoch
    this.removeQueued(item.id)
    const result = await this.send(item.text, item)
    if (!result.ok && this.connectEpoch === epoch) {
      this.set({
        queue: [item, ...this.state.queue],
        queued: item.text,
        lastError: result.error ?? 'Could not send the queued follow-up'
      })
    }
    return result
  }

  /* ── Engine callbacks ──────────────────────────────────────────────────────── */

  private handleEvent(message: ServerMessage): void {
    if (kindOf(message) !== 'event') return
    const event = message as EventMessage
    const stamp = this.now()
    if (event.type === 'session.history') {
      this.set({ engineHistory: event.messages })
      return
    }
    if (event.type === 'session.rewound') {
      const blocks = this.state.transcript.blocks.filter((block) => block.turnId !== event.turnId)
      this.set({
        engineHistory: event.messages,
        transcript: { ...this.state.transcript, blocks, running: false },
        instrument: createInstrument()
      })
      return
    }
    if (event.type === 'browser.visit') this.browseSink?.(event)
    if (event.type === 'approval.settled') this.resolveDecision('approval', event.id, event.decision)
    if (event.type === 'patch.settled') this.resolveDecision('patch', event.id, event.decision)
    const steerUpdate = this.nextPendingSteer(event)
    const transcript = applyEvent(this.state.transcript, event, stamp)
    const instrument = applyInstrumentEvent(this.state.instrument, event, stamp)
    if (
      transcript === this.state.transcript &&
      instrument === this.state.instrument &&
      steerUpdate.pendingSteers === this.state.pendingSteers &&
      steerUpdate.pendingSteer === this.state.pendingSteer
    ) {
      return
    }
    this.set({
      transcript,
      instrument,
      ...(steerUpdate.pendingSteers !== this.state.pendingSteers ? { pendingSteers: steerUpdate.pendingSteers } : {}),
      ...(steerUpdate.pendingSteer !== this.state.pendingSteer ? { pendingSteer: steerUpdate.pendingSteer } : {})
    })
    if (event.type === 'tool.result' && event.result.isError) {
      const draft = blockedFromToolResult(event.invocation.name, event.invocation.arguments, event.result.content)
      if (draft) this.recordBlocked(draft)
    }
    if (event.type === 'turn.finished' || event.type === 'turn.error') {
      if (this.state.interrupting) this.set({ interrupting: false })
    }
    if (event.type === 'turn.finished') {
      const drain = !this.resuming
      this.resuming = false
      if (!this.resumeSwitch(drain) && drain) this.drainQueue()
    }
  }

  /** A pending steer clears once its user message arrives (matched by text) or the turn ends. */
  private nextPendingSteer(event: EventMessage): { pendingSteers: QueuedMessage[]; pendingSteer: string | null } {
    if (this.state.pendingSteers.length === 0) return { pendingSteers: this.state.pendingSteers, pendingSteer: null }
    if (event.type === 'turn.finished' || event.type === 'turn.error') {
      return { pendingSteers: [], pendingSteer: null }
    }
    if (event.type === 'message.user') {
      const content = event.content.trim()
      const index = this.state.pendingSteers.findIndex(
        (item) => item.text.trim() === content || item.displayText?.trim() === content
      )
      if (index >= 0) {
        const pendingSteers = this.state.pendingSteers.filter((_, position) => position !== index)
        return { pendingSteers, pendingSteer: pendingSteers[0]?.text ?? null }
      }
    }
    return {
      pendingSteers: this.state.pendingSteers,
      pendingSteer: this.state.pendingSteers[0]?.text ?? null
    }
  }

  private handleExit(info: DeskExitInfo): void {
    this.deferredSwitch?.resolve(false)
    this.deferredSwitch = undefined
    if (this.state.status !== 'ready') return
    for (const waiter of this.decisionWaiters.values()) waiter.resolve(false)
    this.resuming = false
    const { transcript, instrument } = this.state
    const stamp = this.now()
    const boundary: EventMessage = { type: 'turn.finished', reason: instrument.cancelRequested ? 'cancelled' : 'interrupted' }
    const detail = info.reason ?? `code ${info.code ?? 'null'}${info.signal ? `, signal ${info.signal}` : ''}`
    this.set({
      status: 'error',
      error: info.reason === 'Idle session released'
        ? 'This chat was idle, so its connection was closed. Reconnect to continue.'
        : `The engine stopped unexpectedly (${detail})`,
      transcript: transcript.running ? applyEvent(transcript, boundary, stamp) : transcript,
      instrument: transcript.running || isInstrumentActive(instrument) ? applyInstrumentEvent(instrument, boundary, stamp) : instrument,
      resumableTurnId: null,
      contextCompacting: false,
      pendingSteers: [],
      pendingSteer: null,
      interrupting: false
    })
  }
}
