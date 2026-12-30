// WorkspaceController — VibeCode2's workspace store on the renderer side: projects bound
// to folders, the chats (sessions) index, per-project mode memory and settings, all
// persisted through the workspace bridge into main's WorkspaceStore. It owns app-level
// state the shell renders (Sidebar, palette, recents); the live desk keeps its own
// DeskController and hands checkpoints here after every turn boundary.
import { isCloudBackendKind, type BackendConfig, type BackendKind, type PermissionRule, type QueuedMessage } from '@modules/protocol'
import {
  modesProjectFromKey,
  modesStorageKey,
  parseModes,
  type ModeStorage,
  type ModesState
} from '@modules/modes'
import type { TranscriptBlock, TranscriptState } from '@modules/transcript'
import { BACKEND_CHOICES, CUSTOM_BASE_URL_DEFAULT, defaultBaseURL } from './defaults'
import {
  defaultEngineSettings,
  windowWorkspace,
  type BlockedEntry,
  type WorkspaceEngineSettings,
  type WorkspaceActionResult,
  type WorkspaceBridge,
  type WorkspaceBrowserVisit,
  type WorkspaceConversation,
  type WorkspaceExportResult,
  type WorkspaceFontScale,
  type WorkspaceProject,
  type WorkspaceReview,
  type WorkspaceSession,
  type WorkspaceSettings,
  type WorkspaceWorktree
} from './workspace-bridge'

export type ThemeChoice = WorkspaceSettings['theme']

export interface WorkspaceState {
  /** True once the store has been read (the shell waits for this before painting the desk). */
  loaded: boolean
  /** False when no workspace bridge is available (plain browser / SSR). */
  persistent: boolean
  storePath: string
  error: string | null
  /** Most recent background save failure; null once a later save succeeds. */
  saveError: string | null
  projects: WorkspaceProject[]
  sessions: WorkspaceSession[]
  /** Per-project modes as stored: raw serialized strings keyed by project root. */
  modes: Record<string, string>
  settings: WorkspaceSettings
  permissionRules: Record<string, PermissionRule[]>
  engineSettings: Record<string, WorkspaceEngineSettings>
  blocked: BlockedEntry[]
  /** Per-project browse logs, newest first, keyed by bound project root (Phase 9). */
  browse: Record<string, WorkspaceBrowserVisit[]>
  browseLogPath: Record<string, string>
  activeSessionId: string | null
  activeProjectId: string | null
}

export interface WorkspaceControllerOptions {
  /** undefined → window bridge (null outside Electron); null → in-memory only. */
  bridge?: WorkspaceBridge | null
  now?: () => number
  sessionId?: () => string
  /** Debounce before a desk checkpoint is written to the store (ms). */
  flushDelayMs?: number
}

export interface NewSessionInput {
  projectId?: string
  title?: string
  modelId?: string
  backend?: BackendConfig
}

export interface NewSessionResult {
  ok: boolean
  session?: WorkspaceSession
  /** Non-fatal: e.g. the worktree could not be created, so the chat runs on the folder. */
  notice?: string
  error?: string
}

export interface AddProjectResult {
  ok: boolean
  project?: WorkspaceProject
  error?: string
}

export interface SendToDeskNote {
  transcript: TranscriptState
  modes: ModesState
  backend: BackendConfig | null
  activeModelId: string | null
  status: 'idle' | 'connecting' | 'ready' | 'error'
  /** Exact AgentCore ChatMessage JSON from the latest sidecar turn (resume). */
  engineHistory?: string | null
  /** Durable follow-up queue for this chat. */
  queue?: QueuedMessage[]
}

const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  backend: { kind: 'ollama' },
  theme: 'system',
  fontScale: 'default',
  modelContext: {},
  sandbox: true,
  allowCloudProviders: false
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function newId(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `s-${random}`
}

/* ── Pure helpers (shared with the shell and tests) ─────────────────────────── */

export function sortSessions(sessions: WorkspaceSession[]): WorkspaceSession[] {
  return [...sessions].sort(
    (a, b) =>
      Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
      b.updatedAt - a.updatedAt ||
      b.createdAt - a.createdAt ||
      a.id.localeCompare(b.id)
  )
}

/** The chat title a first message earns ("New chat" → the message, shortened). */
export function sessionTitleFor(text: string, max = 48): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1).trimEnd()}…`
}

const DEFAULT_TITLE = 'New chat'
/** Sessions without a bound folder live in `<store>/scratch` under this synthetic project id. */
export const UNBOUND_PROJECT_ID = 'unbound'

function isDefaultTitle(title: string): boolean {
  return title === DEFAULT_TITLE || title.trim().length === 0
}

/** Sidebar recents filter: title, preview and folder all match the search text. */
export function filterSessions(sessions: WorkspaceSession[], query: string): WorkspaceSession[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return sessions
  return sessions.filter((session) =>
    [session.title, session.preview, session.projectRoot, session.worktree?.branch ?? ''].some((field) =>
      field.toLowerCase().includes(needle)
    )
  )
}

export function filterProjects(projects: WorkspaceProject[], query: string): WorkspaceProject[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return projects
  return projects.filter((project) => project.name.toLowerCase().includes(needle) || project.root.toLowerCase().includes(needle))
}

/** A compact recents timestamp: "just now", "12m", "3h", "2d", then a short date. */
export function relativeTimeLabel(timestamp: number, now: number): string {
  const delta = Math.max(0, now - timestamp)
  const seconds = Math.floor(delta / 1000)
  if (seconds < 45) return 'just now'
  const minutes = Math.floor(delta / 60_000)
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`
  const hours = Math.floor(delta / 3_600_000)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(delta / 86_400_000)
  if (days < 7) return `${days}d ago`
  return new Date(timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** The backend a Sidebar → Models pick means for new chats. */
export function backendForKind(kind: BackendKind, current: BackendConfig): BackendConfig {
  if (kind === 'custom') {
    const baseURL = current.kind === 'custom' ? current.baseURL ?? CUSTOM_BASE_URL_DEFAULT : CUSTOM_BASE_URL_DEFAULT
    return { kind, baseURL }
  }
  const fallback = defaultBaseURL(kind)
  return fallback ? { kind, baseURL: fallback } : { kind }
}

export function backendChoiceLabel(kind: BackendKind): string {
  return BACKEND_CHOICES.find((choice) => choice.kind === kind)?.label ?? kind
}

export function sameBackend(a: BackendConfig | null, b: BackendConfig | null): boolean {
  if (!a || !b) return a === b
  return a.kind === b.kind && (a.baseURL ?? null) === (b.baseURL ?? null)
}

function sameModes(a: ModesState, b: ModesState): boolean {
  return a.think === b.think && a.verbose === b.verbose && a.focus === b.focus && a.permission === b.permission
}

/** The last user message as the recents preview (the existing preview when none yet). */
export function previewFromBlocks(blocks: TranscriptBlock[], fallback: string): string {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i]
    if (block && block.kind === 'user') return block.content.replace(/\s+/g, ' ').trim().slice(0, 140)
  }
  return fallback
}

/** Apply the stored appearance choice to the document (system → follow the OS). */
export function applyTheme(theme: ThemeChoice): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (theme === 'system') delete root.dataset.theme
  else root.dataset.theme = theme
}

/**
 * Apply the stored text-size choice. The three text tokens are px values, so the sheet only
 * has to scale them; everything in the app is derived from them.
 */
export function applyFontScale(scale: WorkspaceFontScale): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (scale === 'default') delete root.dataset.fontScale
  else root.dataset.fontScale = scale
}

/** Per-project mode memory backed by the workspace store through the given persist hook. */
export function createWorkspaceModeStorage(initial: Record<string, string>, persist: (root: string, raw: string) => void): ModeStorage {
  const data = new Map<string, string>()
  for (const [root, raw] of Object.entries(initial)) data.set(modesStorageKey(root), raw)
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      if (data.get(key) === value) return
      data.set(key, value)
      persist(modesProjectFromKey(key) ?? key, value)
    }
  }
}

/* ── The controller ─────────────────────────────────────────────────────────── */

export class WorkspaceController {
  private state: WorkspaceState = {
    loaded: false,
    persistent: false,
    storePath: '',
    error: null,
    saveError: null,
    projects: [],
    sessions: [],
    modes: {},
    settings: { ...DEFAULT_WORKSPACE_SETTINGS, backend: { ...DEFAULT_WORKSPACE_SETTINGS.backend } },
    permissionRules: {},
    engineSettings: {},
    blocked: [],
    browse: {},
    browseLogPath: {},
    activeSessionId: null,
    activeProjectId: null
  }
  private readonly listeners = new Set<() => void>()
  private readonly bridge: WorkspaceBridge | null
  private readonly now: () => number
  private readonly makeSessionId: () => string
  private readonly flushDelayMs: number
  private modeStore: ModeStorage | null = null
  private readonly pending = new Map<string, SendToDeskNote>()
  private readonly running = new Map<string, boolean>()
  private readonly engineHistory = new Map<string, string>()
  private readonly lastBlocks = new Map<string, unknown[]>()
  private readonly lastHistory = new Map<string, string | undefined>()
  /** Last local provider, restored when cloud providers are switched back off. */
  private lastLocalBackend: BackendConfig | null = null
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private flushChain: Promise<void> = Promise.resolve()

  constructor(options: WorkspaceControllerOptions = {}) {
    this.bridge = options.bridge === undefined ? windowWorkspace() : options.bridge
    this.now = options.now ?? (() => Date.now())
    this.makeSessionId = options.sessionId ?? newId
    this.flushDelayMs = options.flushDelayMs ?? 250
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): WorkspaceState => this.state

  private set(patch: Partial<WorkspaceState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  /** The per-project mode storage the live desk reads and writes. */
  modeStorage(): ModeStorage {
    if (!this.modeStore) {
      this.modeStore = createWorkspaceModeStorage(this.state.modes, (root, raw) => this.persistModes(root, raw))
    }
    return this.modeStore
  }

  private persistModes(root: string, raw: string): void {
    if (this.state.modes[root] === raw) return
    this.set({ modes: { ...this.state.modes, [root]: raw } })
    if (!this.bridge) return
    void this.bridge
      .setModes(root, raw)
      .then(
        (ok) => this.set({ saveError: ok ? null : 'Could not save mode settings — changes may be lost on restart.' }),
        () => this.set({ saveError: 'Could not save mode settings — changes may be lost on restart.' })
      )
  }

  /* ── Load / lifecycle ─────────────────────────────────────────────────────── */

  async load(): Promise<void> {
    const bridge = this.bridge
    if (!bridge) {
      this.modeStore = createWorkspaceModeStorage({}, (root, raw) => this.persistModes(root, raw))
      this.set({
        loaded: true,
        persistent: false,
        error: 'The workspace store is unavailable — reopen VibeCode2 from the app window.'
      })
      return
    }
    try {
      const snapshot = await bridge.load()
      const sessions = sortSessions(snapshot.sessions)
      const projects = [...snapshot.projects].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      const active = sessions[0] ?? null
      const activeProjectId = active?.projectId ?? projects[0]?.id ?? null
      const modes = { ...snapshot.modes }
      this.modeStore = createWorkspaceModeStorage(modes, (root, raw) => this.persistModes(root, raw))
      let settings = snapshot.settings
      if (!isCloudBackendKind(settings.backend.kind)) {
        this.lastLocalBackend = { ...settings.backend }
      } else if (!settings.allowCloudProviders) {
        // Local-only is the default: a cloud backend left behind while cloud access is off
        // heals back to the last local provider (Unsloth Studio if this install has no memory).
        settings = { ...settings, backend: this.localFallback(settings.backend) }
        void bridge.putSettings(settings).catch(() => false)
      }
      this.set({
        loaded: true,
        persistent: true,
        storePath: snapshot.storePath,
        error: null,
        projects,
        sessions,
        modes,
        settings,
        permissionRules: { ...(snapshot.permissionRules ?? {}) },
        engineSettings: { ...(snapshot.engineSettings ?? {}) },
        blocked: [...(snapshot.blocked ?? [])],
        browse: { ...(snapshot.browse ?? {}) },
        browseLogPath: { ...(snapshot.browseLogPath ?? {}) },
        activeSessionId: active?.id ?? null,
        activeProjectId
      })
      applyTheme(snapshot.settings.theme)
      applyFontScale(snapshot.settings.fontScale ?? 'default')
    } catch (error) {
      this.set({
        loaded: true,
        persistent: false,
        error: `Could not read the workspace store — ${errorText(error, 'unknown error')}`
      })
    }
  }

  /** Stop timers (tests / teardown). Pending checkpoints are flushed first by callers. */
  dispose(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
  }

  /* ── Projects ─────────────────────────────────────────────────────────────── */

  async addProject(root?: string): Promise<AddProjectResult> {
    const bridge = this.bridge
    if (!bridge) return { ok: false, error: 'The workspace store is unavailable.' }
    const path = root ?? (await bridge.pickFolder())
    if (!path) return { ok: false, error: 'cancelled' }
    const result = await bridge.addProject(path)
    if (!result.ok || !result.project) return { ok: false, error: result.error ?? 'Could not bind that folder.' }
    const project = result.project
    const exists = this.state.projects.some((entry) => entry.id === project.id)
    const projects = (exists ? this.state.projects.map((entry) => (entry.id === project.id ? project : entry)) : [project, ...this.state.projects]).sort(
      (a, b) => b.lastOpenedAt - a.lastOpenedAt
    )
    this.set({ projects, activeProjectId: project.id })
    return { ok: true, project }
  }

  async removeProject(id: string): Promise<boolean> {
    const bridge = this.bridge
    const removed = this.state.projects.find((project) => project.id === id)
    if (bridge) await bridge.removeProject(id)
    const projects = this.state.projects.filter((project) => project.id !== id)
    const activeProjectId =
      this.state.activeProjectId === id ? projects[0]?.id ?? null : this.state.activeProjectId
    const patch: Partial<WorkspaceState> = { projects, activeProjectId }
    if (removed) {
      const root = removed.root
      const permissionRules = { ...this.state.permissionRules }
      delete permissionRules[root]
      const engineSettings = { ...this.state.engineSettings }
      delete engineSettings[root]
      const modes = { ...this.state.modes }
      delete modes[root]
      const browse = { ...this.state.browse }
      delete browse[root]
      const browseLogPath = { ...this.state.browseLogPath }
      delete browseLogPath[root]
      Object.assign(patch, { permissionRules, engineSettings, modes, browse, browseLogPath })
    }
    this.set(patch)
    return true
  }

  async setProjectIsolation(id: string, isolateByDefault: boolean): Promise<boolean> {
    const bridge = this.bridge
    const current = this.state.projects.find((project) => project.id === id)
    if (!bridge || !current) return false
    const result = await bridge.updateProject(id, { isolateByDefault })
    if (!result.ok || !result.project) return false
    this.set({ projects: this.state.projects.map((project) => (project.id === id ? result.project! : project)) })
    return true
  }

  setActiveProject(id: string | null): void {
    if (id !== null && !this.state.projects.some((project) => project.id === id)) return
    if (this.state.activeProjectId === id) return
    this.set({ activeProjectId: id })
  }

  /* ── Settings ─────────────────────────────────────────────────────────────── */

  private async putSettings(settings: WorkspaceSettings): Promise<boolean> {
    this.set({ settings })
    if (!this.bridge) return true
    const ok = await this.bridge.putSettings(settings).catch(() => false)
    this.set({ saveError: ok ? null : 'Could not save settings — changes may be lost when VibeCode2 closes.' })
    return ok
  }

  private localFallback(current: BackendConfig): BackendConfig {
    if (this.lastLocalBackend) return { ...this.lastLocalBackend }
    return backendForKind('unslothStudio', current)
  }

  async setDefaultBackend(kind: BackendKind): Promise<void> {
    if (isCloudBackendKind(kind) && !this.state.settings.allowCloudProviders) return
    const backend = backendForKind(kind, this.state.settings.backend)
    if (!isCloudBackendKind(kind)) this.lastLocalBackend = { ...backend }
    if (sameBackend(backend, this.state.settings.backend)) return
    await this.putSettings({ ...this.state.settings, backend })
  }
  /**
   * Point the default backend at one exact OpenAI-compatible URL. Empty clears the override and
   * goes back to whatever the chosen kind's default is (`backendForKind`).
   */
  async setBackendURL(url: string): Promise<void> {
    const current = this.state.settings.backend
    const trimmed = url.trim()
    const backend: BackendConfig = trimmed.length === 0 ? backendForKind(current.kind, current) : { ...current, baseURL: trimmed }
    if (!isCloudBackendKind(backend.kind)) this.lastLocalBackend = { ...backend }
    if (sameBackend(backend, current)) return
    await this.putSettings({ ...this.state.settings, backend })
  }

  async setTheme(theme: ThemeChoice): Promise<void> {
    applyTheme(theme)
    if (this.state.settings.theme === theme) return
    await this.putSettings({ ...this.state.settings, theme })
  }

  /** Opt in/out of cloud model providers (local-only by default). Turning cloud off while
   *  the default is a cloud provider returns it to the last local provider. */
  async setAllowCloudProviders(enabled: boolean): Promise<void> {
    if (this.state.settings.allowCloudProviders === enabled) return
    const current = this.state.settings.backend
    const backend =
      !enabled && isCloudBackendKind(current.kind) ? this.localFallback(current) : current
    await this.putSettings({ ...this.state.settings, allowCloudProviders: enabled, backend })
  }

  /**
   * Point one chat at a different provider (used when the user picks a provider in
   * Settings/Sidebar while a chat is open). The model is cleared so the new backend picks
   * its own first model on reconnect.
   */
  async setSessionBackend(
    sessionId: string,
    backend: BackendConfig,
    modelId: string | null = null
  ): Promise<boolean> {
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!record) return false
    if (sameBackend(record.backend, backend) && record.modelId === modelId) return false
    const next: WorkspaceSession = { ...record, backend: { ...backend }, modelId, updatedAt: this.now() }
    this.replaceSession(next)
    if (this.bridge) await this.bridge.putSession(next).catch(() => false)
    return true
  }

  /** Enable or disable the engine sidecar's Seatbelt sandbox for new sessions. */
  async setSandbox(enabled: boolean): Promise<void> {
    if (this.state.settings.sandbox === enabled) return
    await this.putSettings({ ...this.state.settings, sandbox: enabled })
  }

  /** Text size for the whole desk (Appearance). */
  async setFontScale(scale: WorkspaceFontScale): Promise<void> {
    applyFontScale(scale)
    if (this.state.settings.fontScale === scale) return
    await this.putSettings({ ...this.state.settings, fontScale: scale })
  }

  /**
   * A context window the user states for one model. The HUD shows a context meter only when
   * the window is known, so this is how an unknown local model gets one — and `0` removes it
   * rather than guessing.
   */
  async setModelContext(modelId: string, tokens: number | null): Promise<void> {
    const modelContext = { ...this.state.settings.modelContext }
    if (tokens === null || tokens <= 0) delete modelContext[modelId]
    else modelContext[modelId] = tokens
    await this.putSettings({ ...this.state.settings, modelContext })
  }

  /** Switch the desktop between the default assistant surface and advanced developer controls. */
  async setExperience(experience: 'assistant' | 'developer'): Promise<void> {
    const current = this.state.settings
    const next: WorkspaceSettings = { ...current }
    if (experience === 'developer') next.experience = 'developer'
    else delete next.experience
    if (next.experience === current.experience) return
    await this.putSettings(next)
  }

  /** Compatibility override for one model id; null/empty removes it (auto defaults return). */
  async setModelCompatibility(
    modelId: string,
    compatibility: import('@modules/protocol').ProviderCompatibility | null
  ): Promise<void> {
    const modelCompatibility = { ...(this.state.settings.modelCompatibility ?? {}) }
    if (!compatibility || Object.keys(compatibility).length === 0) delete modelCompatibility[modelId]
    else modelCompatibility[modelId] = compatibility
    const next = { ...this.state.settings }
    if (Object.keys(modelCompatibility).length) next.modelCompatibility = modelCompatibility
    else delete next.modelCompatibility
    await this.putSettings(next)
  }

  /* ── Permissions and blocked log (Phase 7) ────────────────────────────────── */

  permissionRulesFor(projectRoot: string): PermissionRule[] {
    return this.state.permissionRules[projectRoot] ?? []
  }

  /** Replace a project's rule list; returns false when nothing could be persisted. */
  async setPermissionRules(projectRoot: string, rules: PermissionRule[]): Promise<boolean> {
    const next = { ...this.state.permissionRules }
    if (rules.length === 0) delete next[projectRoot]
    else next[projectRoot] = rules
    this.set({ permissionRules: next })
    if (!this.bridge) return false
    return this.bridge.setPermissionRules(projectRoot, rules).catch(() => false)
  }

  /* ── Engine settings per project (Phase 8) ────────────────────────────────── */

  /** What this project's sessions run with; the desk defaults when the store has nothing. */
  engineSettingsFor(projectRoot: string): WorkspaceEngineSettings {
    const stored = this.state.engineSettings[projectRoot]
    if (!stored) return defaultEngineSettings()
    return {
      tools: { ...stored.tools },
      hooks: stored.hooks.map((hook) => ({ ...hook })),
      skills: { ...stored.skills },
      mcp: stored.mcp.map((server) => ({ ...server })),
      memory: { ...stored.memory },
      browser: { ...stored.browser, allowedHosts: [...stored.browser.allowedHosts] },
      computerUse: { ...stored.computerUse, apps: stored.computerUse.apps.map((rule) => ({ ...rule })) }
    }
  }

  /** Replace a project's engine settings; returns false when nothing could be persisted. */
  async setEngineSettings(projectRoot: string, settings: WorkspaceEngineSettings): Promise<boolean> {
    const next = { ...this.state.engineSettings, [projectRoot]: settings }
    this.set({ engineSettings: next })
    if (!this.bridge) return false
    return this.bridge.setEngineSettings(projectRoot, settings).catch(() => false)
  }

  /** Record one blocked action (newest first, capped at 200, deduped by id). */
  recordBlocked(entry: BlockedEntry): void {
    if (this.state.blocked.some((existing) => existing.id === entry.id)) return
    const blocked = [entry, ...this.state.blocked].slice(0, 200)
    this.set({ blocked })
    if (this.bridge) void this.bridge.recordBlocked(entry).catch(() => false)
  }

  async clearBlocked(): Promise<boolean> {
    if (this.state.blocked.length === 0 && !this.bridge) return false
    this.set({ blocked: [] })
    if (!this.bridge) return false
    return this.bridge.clearBlocked().catch(() => false)
  }

  /** Log one `browser.visit` event into the project's browse log (Phase 9). */
  recordBrowseVisit(input: {
    id: string
    projectRoot: string
    sessionId?: string
    url: string
    host: string
    title: string
    ok: boolean
    detail?: string
  }): void {
    const url = input.url.trim()
    if (!/^https?:\/\//i.test(url)) return
    const entry: WorkspaceBrowserVisit = {
      id: input.id.slice(0, 120),
      timestamp: new Date(this.now()).toISOString(),
      projectRoot: input.projectRoot,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      url: url.slice(0, 2000),
      host: (input.host || 'unknown').toLowerCase().slice(0, 253),
      title: input.title.replace(/\s+/g, ' ').trim().slice(0, 300),
      ok: input.ok,
      ...(input.detail ? { detail: input.detail.slice(0, 500) } : {})
    }
    const existing = this.state.browse[input.projectRoot] ?? []
    const next = [entry, ...existing.filter((item) => item.id !== entry.id)].slice(0, 500)
    this.set({ browse: { ...this.state.browse, [input.projectRoot]: next } })
    if (this.bridge?.recordBrowse) void this.bridge.recordBrowse(entry).catch(() => false)
  }

  async clearBrowse(projectRoot: string): Promise<boolean> {
    this.set({ browse: { ...this.state.browse, [projectRoot]: [] } })
    if (!this.bridge?.clearBrowse) return false
    return this.bridge.clearBrowse(projectRoot).catch(() => false)
  }

  /* ── Chats ────────────────────────────────────────────────────────────────── */

  async selectSession(id: string | null): Promise<void> {
    if (id !== null && !this.state.sessions.some((session) => session.id === id)) return
    await this.flush()
    const session = this.state.sessions.find((entry) => entry.id === id) ?? null
    this.set({
      activeSessionId: id,
      ...(session ? { activeProjectId: session.projectId } : {})
    })
  }

  async createSession(input: NewSessionInput = {}): Promise<NewSessionResult> {
    const bridge = this.bridge
    if (!bridge) return { ok: false, error: 'The workspace store is unavailable.' }
    const requestedProjectId = input.projectId ?? this.state.activeProjectId
    const project = this.state.projects.find((entry) => entry.id === requestedProjectId) ?? null
    if (!project && !this.state.storePath) return { ok: false, error: 'The workspace store has no scratch folder.' }
    const id = this.makeSessionId()
    const scratchRoot = `${this.state.storePath.replace(/\/+$/, '')}/scratch`
    // Every unbound chat gets its own directory under scratch so two chats never
    // share a working directory or overwrite each other's files.
    const root = project ? project.root : `${scratchRoot}/${id}`
    const now = this.now()
    const modes = parseModes(this.state.modes[root])
    const backend = input.backend ?? this.state.settings.backend
    // A new chat continues with the model the user last chose on this backend instead of
    // falling back to whichever model the provider happens to list first (often not loaded).
    const lastModelId =
      sortSessions(this.state.sessions).find(
        (entry) => entry.modelId && sameBackend(entry.backend, backend)
      )?.modelId ?? null
    const modelId = input.modelId ?? lastModelId
    let worktree: WorkspaceWorktree | null = null
    let notice: string | undefined
    if (project?.gitRoot && project.isolateByDefault) {
      const created = await bridge.createWorktree(project.id, id)
      if (created.ok && created.worktree) worktree = created.worktree
      else notice = created.error ?? 'Could not create a worktree — this chat runs on the project folder instead.'
    }
    const session: WorkspaceSession = {
      id,
      title: input.title?.trim() || DEFAULT_TITLE,
      projectId: project?.id ?? UNBOUND_PROJECT_ID,
      projectRoot: root,
      workdir: worktree?.path ?? root,
      worktree,
      backend,
      modelId,
      modes,
      createdAt: now,
      updatedAt: now,
      preview: '',
      turns: 0,
      pinned: false
    }
    const saved = await bridge.putSession(session)
    if (!saved) return { ok: false, error: 'Could not save the new chat.' }
    this.set({
      sessions: sortSessions([session, ...this.state.sessions]),
      activeSessionId: id,
      activeProjectId: project?.id ?? UNBOUND_PROJECT_ID
    })
    return { ok: true, session, ...(notice ? { notice } : {}) }
  }

  private replaceSession(next: WorkspaceSession): void {
    this.set({ sessions: sortSessions(this.state.sessions.map((session) => (session.id === next.id ? next : session))) })
  }

  /** Give an untitled chat its first message as a title (and the recents preview). */
  async noteFirstMessage(sessionId: string, text: string): Promise<void> {
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!record || !isDefaultTitle(record.title)) return
    const clean = text.replace(/\s+/g, ' ').trim()
    if (!clean) return
    const next: WorkspaceSession = {
      ...record,
      title: sessionTitleFor(clean),
      preview: clean.slice(0, 140),
      updatedAt: this.now()
    }
    this.replaceSession(next)
    if (this.bridge) await this.bridge.putSession(next).catch(() => false)
  }

  async renameSession(sessionId: string, rawTitle: string): Promise<boolean> {
    const title = rawTitle.replace(/\s+/g, ' ').trim().slice(0, 120)
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!title || !record || record.title === title) return false
    const next: WorkspaceSession = { ...record, title, updatedAt: this.now() }
    this.replaceSession(next)
    if (this.bridge) await this.bridge.putSession(next).catch(() => false)
    return true
  }

  /** Pin/unpin a chat so it sorts above unpinned recents. */
  async setSessionPinned(sessionId: string, pinned: boolean): Promise<boolean> {
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!record) return false
    if (Boolean(record.pinned) === pinned) return true
    const next: WorkspaceSession = { ...record, pinned }
    this.replaceSession(next)
    if (this.bridge) await this.bridge.putSession(next).catch(() => false)
    return true
  }

  /** Pin/unpin several chats at once (sidebar multi-select). Returns true when any matched. */
  async setSessionsPinned(sessionIds: string[], pinned: boolean): Promise<boolean> {
    const wanted = new Set(sessionIds)
    const matched = this.state.sessions.filter((session) => wanted.has(session.id))
    if (matched.length === 0) return false
    const changed = matched.filter((session) => Boolean(session.pinned) !== pinned)
    if (changed.length === 0) return true
    const changedIds = new Set(changed.map((session) => session.id))
    const next = this.state.sessions.map((session) => (changedIds.has(session.id) ? { ...session, pinned } : session))
    this.set({ sessions: sortSessions(next) })
    if (this.bridge) {
      for (const session of next.filter((entry) => changedIds.has(entry.id))) {
        await this.bridge.putSession(session).catch(() => false)
      }
    }
    return true
  }

  /** Rebind an existing chat to another bound project or back to a private scratch folder. */
  async moveSession(sessionId: string, projectId: string): Promise<{ ok: boolean; session?: WorkspaceSession; error?: string }> {
    const bridge = this.bridge
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!bridge?.moveSession) return { ok: false, error: 'Moving chats is only available in the desktop app.' }
    if (!record) return { ok: false, error: 'No such chat.' }
    if (record.projectId === projectId) return { ok: true, session: record }
    await this.flush()
    const result = await bridge.moveSession(sessionId, projectId)
    if (!result.ok || !result.session) return { ok: false, error: result.error ?? 'Could not move the chat.' }
    this.replaceSession(result.session)
    const oldRoot = record.projectRoot
    const newRoot = result.session.projectRoot
    if (this.state.modes[oldRoot] !== undefined && this.state.modes[newRoot] === undefined && oldRoot !== newRoot) {
      this.set({ modes: { ...this.state.modes, [newRoot]: this.state.modes[oldRoot]! } })
    }
    if (this.state.activeSessionId === sessionId) {
      this.set({ activeProjectId: result.session.projectId })
    }
    return { ok: true, session: result.session }
  }

  /** Fork a full chat (whole stored transcript) into a new untitled fork chat. */
  async forkSession(sessionId: string): Promise<NewSessionResult> {
    const bridge = this.bridge
    const source = this.state.sessions.find((session) => session.id === sessionId)
    if (!bridge || !source) return { ok: false, error: 'No such chat.' }
    await this.flush()
    const newSessionId = this.makeSessionId()
    const now = this.now()
    const unbound = source.projectId === UNBOUND_PROJECT_ID
    const nextRoot = unbound && this.state.storePath
      ? `${this.state.storePath.replace(/\/+$/, '')}/scratch/${newSessionId}`
      : source.projectRoot
    const copy: WorkspaceSession = {
      ...source,
      id: newSessionId,
      title: `${source.title} (fork)`.slice(0, 200),
      projectRoot: nextRoot,
      worktree: null,
      workdir: unbound ? nextRoot : source.projectRoot,
      createdAt: now,
      updatedAt: now,
      pinned: false,
      queued: undefined
    }
    const saved = await bridge.putSession(copy)
    if (!saved) return { ok: false, error: 'Could not save the fork.' }
    const copied = await bridge.copyConversation(source.id, newSessionId).catch(() => false)
    if (!copied && (source.turns > 0 || this.engineHistory.has(source.id))) {
      await bridge.deleteSession(newSessionId).catch(() => false)
      return { ok: false, error: 'Could not copy the conversation.' }
    }
    this.set({
      sessions: sortSessions([copy, ...this.state.sessions]),
      activeSessionId: newSessionId,
      activeProjectId: copy.projectId
    })
    return { ok: true, session: copy }
  }

  async duplicateSession(sessionId: string): Promise<NewSessionResult> {
    const bridge = this.bridge
    const source = this.state.sessions.find((session) => session.id === sessionId)
    if (!bridge || !source) return { ok: false, error: 'No such chat.' }
    await this.flush()
    const newSessionId = this.makeSessionId()
    const now = this.now()
    const unbound = source.projectId === UNBOUND_PROJECT_ID
    const nextRoot = unbound && this.state.storePath
      ? `${this.state.storePath.replace(/\/+$/, '')}/scratch/${newSessionId}`
      : source.projectRoot
    const copy: WorkspaceSession = {
      ...source,
      id: newSessionId,
      title: `${source.title} copy`.slice(0, 200),
      projectRoot: nextRoot,
      worktree: null,
      workdir: unbound ? nextRoot : source.projectRoot,
      createdAt: now,
      updatedAt: now,
      pinned: false,
      queued: undefined
    }
    const saved = await bridge.putSession(copy)
    if (!saved) return { ok: false, error: 'Could not save the copy.' }
    await bridge.copyConversation(source.id, newSessionId).catch(() => false)
    this.set({
      sessions: sortSessions([copy, ...this.state.sessions]),
      activeSessionId: newSessionId,
      activeProjectId: copy.projectId
    })
    return { ok: true, session: copy }
  }

  /** Fork a new chat containing the transcript up to and including `turnId`. */
  async forkSessionAtTurn(sessionId: string, turnId: string): Promise<NewSessionResult> {
    const bridge = this.bridge
    const source = this.state.sessions.find((session) => session.id === sessionId)
    if (!bridge || !source) return { ok: false, error: 'No such chat.' }
    await this.flush()
    const conversation = await bridge.getConversation(sessionId).catch(() => null)
    if (!conversation) return { ok: false, error: 'No stored transcript to fork.' }
    const blocks = conversation.blocks as Array<{ id?: string; kind?: string; turnId?: string }>
    let end = -1
    for (let index = blocks.length - 1; index >= 0; index -= 1) {
      if (blocks[index]?.turnId === turnId) {
        end = index
        break
      }
    }
    if (end < 0) return { ok: false, error: 'That turn is no longer in the transcript.' }
    const prefix = blocks.slice(0, end + 1)
    const keepUsers = prefix.filter((block) => block.kind === 'user').length
    let engineMessages: string | undefined
    if (conversation.engineMessages) {
      try {
        const messages = JSON.parse(conversation.engineMessages) as Array<{ role?: string }>
        const sliced: unknown[] = []
        let users = 0
        for (const message of messages) {
          if (message.role === 'user') {
            if (users >= keepUsers) break
            users += 1
          }
          sliced.push(message)
        }
        engineMessages = JSON.stringify(sliced)
      } catch {
        engineMessages = undefined
      }
    }
    const newSessionId = this.makeSessionId()
    const now = this.now()
    const unbound = source.projectId === UNBOUND_PROJECT_ID
    const nextRoot = unbound && this.state.storePath
      ? `${this.state.storePath.replace(/\/+$/, '')}/scratch/${newSessionId}`
      : source.projectRoot
    const copy: WorkspaceSession = {
      ...source,
      id: newSessionId,
      title: `${source.title} (fork)`.slice(0, 200),
      projectRoot: nextRoot,
      worktree: null,
      workdir: unbound ? nextRoot : source.projectRoot,
      createdAt: now,
      updatedAt: now,
      pinned: false,
      queued: undefined
    }
    const saved = await bridge.putSession(copy, {
      version: 1,
      id: newSessionId,
      savedAt: now,
      blocks: prefix as never[],
      ...(engineMessages ? { engineMessages } : {})
    })
    if (!saved) return { ok: false, error: 'Could not save the fork.' }
    this.set({
      sessions: sortSessions([copy, ...this.state.sessions]),
      activeSessionId: newSessionId,
      activeProjectId: copy.projectId
    })
    return { ok: true, session: copy }
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    const bridge = this.bridge
    const record = this.state.sessions.find((session) => session.id === sessionId)
    // A chat's worktree is ours: remove it before forgetting the chat, and refuse to
    // leave an orphaned checkout behind if git will not let it go.
    if (record?.worktree && bridge) {
      const discarded = await bridge.discardWorktree(sessionId).catch(() => ({ ok: false }))
      if (!discarded.ok) return false
    }
    this.pending.delete(sessionId)
    this.running.delete(sessionId)
    this.engineHistory.delete(sessionId)
    this.lastBlocks.delete(sessionId)
    this.lastHistory.delete(sessionId)
    if (bridge) await bridge.deleteSession(sessionId).catch(() => false)
    const sessions = this.state.sessions.filter((session) => session.id !== sessionId)
    const wasActive = this.state.activeSessionId === sessionId
    this.set({
      sessions,
      ...(wasActive
        ? { activeSessionId: sessions[0]?.id ?? null, activeProjectId: sessions[0]?.projectId ?? this.state.activeProjectId }
        : {})
    })
    return true
  }

  /**
   * Delete several chats at once (sidebar multi-select). Worktree chats whose checkout cannot
   * be removed stay in the list and are reported as failed; the rest still go.
   */
  async deleteSessions(sessionIds: string[]): Promise<{ deleted: string[]; failed: string[] }> {
    const bridge = this.bridge
    const deleted: string[] = []
    const failed: string[] = []
    for (const sessionId of [...new Set(sessionIds)]) {
      const record = this.state.sessions.find((session) => session.id === sessionId)
      if (!record) continue
      if (record.worktree && bridge) {
        const discarded = await bridge.discardWorktree(sessionId).catch(() => ({ ok: false }))
        if (!discarded.ok) {
          failed.push(sessionId)
          continue
        }
      }
      this.pending.delete(sessionId)
      this.running.delete(sessionId)
      this.engineHistory.delete(sessionId)
      this.lastBlocks.delete(sessionId)
      this.lastHistory.delete(sessionId)
      if (bridge) await bridge.deleteSession(sessionId).catch(() => false)
      deleted.push(sessionId)
    }
    if (deleted.length > 0) {
      const gone = new Set(deleted)
      const sessions = this.state.sessions.filter((session) => !gone.has(session.id))
      const wasActive = this.state.activeSessionId !== null && gone.has(this.state.activeSessionId)
      this.set({
        sessions,
        ...(wasActive
          ? { activeSessionId: sessions[0]?.id ?? null, activeProjectId: sessions[0]?.projectId ?? this.state.activeProjectId }
          : {})
      })
    }
    return { deleted, failed }
  }

  /** Stored transcript blocks for a chat (relaunch restore). */
  async getConversation(sessionId: string): Promise<WorkspaceConversation | null> {
    const bridge = this.bridge
    if (!bridge || !this.state.sessions.some((session) => session.id === sessionId)) return null
    const conversation = await bridge.getConversation(sessionId).catch(() => null)
    if (conversation?.engineMessages) this.engineHistory.set(sessionId, conversation.engineMessages)
    return conversation
  }

  /** The engine's exact message history for a chat (relaunch resume), if it has one. */
  engineHistoryFor(sessionId: string): string | undefined {
    return this.engineHistory.get(sessionId)
  }

  async exportSession(sessionId: string, path?: string): Promise<WorkspaceExportResult> {
    const bridge = this.bridge
    if (!bridge) return { ok: false, error: 'The workspace store is unavailable.' }
    await this.flush()
    return bridge.exportSession(sessionId, path)
  }

  /* ── Worktrees ────────────────────────────────────────────────────────────── */

  async isolateSession(sessionId: string): Promise<NewSessionResult> {
    const bridge = this.bridge
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!bridge || !record) return { ok: false, error: 'No such chat.' }
    if (record.worktree) return { ok: true, session: record }
    const project = this.state.projects.find((entry) => entry.id === record.projectId)
    if (!project?.gitRoot) return { ok: false, error: 'This chat is not on a git project.' }
    await this.flush()
    const created = await bridge.createWorktree(project.id, record.id)
    if (!created.ok || !created.worktree) return { ok: false, error: created.error ?? 'Could not create the worktree.' }
    const next: WorkspaceSession = {
      ...record,
      worktree: created.worktree,
      workdir: created.worktree.path,
      updatedAt: this.now()
    }
    this.replaceSession(next)
    await bridge.putSession(next).catch(() => false)
    return { ok: true, session: next }
  }

  async reviewWorktree(sessionId: string): Promise<WorkspaceReview> {
    const bridge = this.bridge
    if (!bridge) return { ok: false, error: 'The workspace store is unavailable.', files: [], additions: 0, deletions: 0, diff: '' }
    await this.flush()
    return bridge.reviewWorktree(sessionId).catch((error) => ({
      ok: false,
      error: errorText(error, 'Could not read the worktree.'),
      files: [],
      additions: 0,
      deletions: 0,
      diff: ''
    }))
  }

  private async settleWorktree(sessionId: string): Promise<void> {
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!record || !record.worktree) return
    const next: WorkspaceSession = {
      ...record,
      worktree: null,
      workdir: record.projectRoot,
      updatedAt: this.now()
    }
    this.replaceSession(next)
    if (this.bridge) await this.bridge.putSession(next).catch(() => false)
  }

  async mergeWorktree(sessionId: string): Promise<WorkspaceActionResult> {
    const bridge = this.bridge
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!bridge || !record) return { ok: false, error: 'No such chat.' }
    await this.flush()
    const result = await bridge.mergeWorktree(sessionId, `Merge VibeCode2 session: ${record.title}`).catch((error) => ({
      ok: false,
      error: errorText(error, 'Could not merge the worktree.')
    }))
    if (result.ok) await this.settleWorktree(sessionId)
    return result
  }

  async revertWorktreeFile(sessionId: string, path: string): Promise<WorkspaceActionResult> {
    const bridge = this.bridge
    if (!bridge?.revertWorktreeFile) return { ok: false, error: 'The workspace store is unavailable.' }
    await this.flush()
    return bridge.revertWorktreeFile(sessionId, path).catch((error) => ({
      ok: false,
      error: errorText(error, 'Could not revert the file.')
    }))
  }

  async discardWorktree(sessionId: string): Promise<WorkspaceActionResult> {
    const bridge = this.bridge
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!bridge || !record) return { ok: false, error: 'No such chat.' }
    await this.flush()
    const result = await bridge.discardWorktree(sessionId).catch((error) => ({
      ok: false,
      error: errorText(error, 'Could not discard the worktree.')
    }))
    if (result.ok) await this.settleWorktree(sessionId)
    return result
  }

  /* ── Desk checkpoints (called by the live desk after state changes) ───────── */

  /**
   * Record the live desk's snapshot for a session. Writes go out immediately when a
   * turn finishes (running → stopped); mid-turn/mode changes debounce so a streaming
   * reply never hammers the store. Flushed by `flush()` (session switch, export, quit).
   */
  noteDeskState(sessionId: string, note: SendToDeskNote): void {
    if (!this.state.sessions.some((session) => session.id === sessionId)) return
    if (note.engineHistory) this.engineHistory.set(sessionId, note.engineHistory)
    const wasRunning = this.running.get(sessionId) ?? false
    const running = note.status === 'ready' && note.transcript.running
    this.running.set(sessionId, running)
    this.pending.set(sessionId, note)
    if (wasRunning && !running) {
      void this.queueFlush(sessionId)
      return
    }
    if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null
        void this.flush()
      }, this.flushDelayMs)
    }
  }

  /** Write every pending checkpoint now (serialized so an older flush never lands last). */
  async flush(): Promise<void> {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    for (const id of [...this.pending.keys()]) {
      await this.queueFlush(id)
    }
  }

  private queueFlush(sessionId: string): Promise<void> {
    const run = this.flushChain.then(
      () => this.flushSession(sessionId),
      () => this.flushSession(sessionId)
    )
    this.flushChain = run.catch(() => undefined)
    return run
  }

  /** Build the next stored record/conversation for a pending note, or null when nothing changed. */
  private prepareWrite(
    sessionId: string,
    note: SendToDeskNote
  ): { record: WorkspaceSession; conversation: WorkspaceConversation } | null {
    const record = this.state.sessions.find((session) => session.id === sessionId)
    if (!record) return null
    const blocks = note.transcript.blocks
    const preview = previewFromBlocks(blocks, record.preview)
    const turns = blocks.reduce((count, block) => count + (block.kind === 'footer' ? 1 : 0), 0)
    const backend = note.backend ?? record.backend
    const modelId = note.activeModelId ?? record.modelId
    const history = this.engineHistory.get(sessionId)
    const queue = note.queue ?? record.queued ?? []
    const queueChanged = JSON.stringify(queue) !== JSON.stringify(record.queued ?? [])
    const changed =
      !sameModes(record.modes, note.modes) ||
      preview !== record.preview ||
      turns !== record.turns ||
      modelId !== record.modelId ||
      !sameBackend(record.backend, backend) ||
      blocks !== this.lastBlocks.get(sessionId) ||
      history !== this.lastHistory.get(sessionId) ||
      queueChanged
    if (!changed) return null
    const next: WorkspaceSession = {
      ...record,
      modes: note.modes,
      backend,
      modelId,
      preview,
      turns,
      updatedAt: this.now(),
      ...(queue.length > 0 ? { queued: queue } : { queued: undefined })
    }
    this.lastBlocks.set(sessionId, blocks)
    this.lastHistory.set(sessionId, history)
    return {
      record: next,
      conversation: {
        version: 1,
        id: sessionId,
        savedAt: this.now(),
        blocks: blocks as TranscriptBlock[],
        ...(history ? { engineMessages: history } : {})
      }
    }
  }

  private async flushSession(sessionId: string): Promise<void> {
    const note = this.pending.get(sessionId)
    if (!note) return
    this.pending.delete(sessionId)
    const bridge = this.bridge
    if (!bridge) return
    const write = this.prepareWrite(sessionId, note)
    if (!write) return
    this.replaceSession(write.record)
    const ok = await bridge.putSession(write.record, write.conversation).catch(() => false)
    this.set({ saveError: ok ? null : 'Could not save this chat — recent turns may not be restored.' })
  }

  /**
   * Final synchronous checkpoint for `beforeunload`: main writes the pending record and
   * conversation before the window closes (no promise left unawaited on quit).
   */
  flushSync(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    const bridge = this.bridge
    for (const id of [...this.pending.keys()]) {
      const note = this.pending.get(id)
      if (!note) continue
      this.pending.delete(id)
      if (!bridge) continue
      const write = this.prepareWrite(id, note)
      if (!write) continue
      this.replaceSession(write.record)
      if (bridge.putSessionSync) {
        try {
          if (!bridge.putSessionSync(write.record, write.conversation)) {
            this.set({ saveError: 'Could not save this chat — recent turns may not be restored.' })
          }
        } catch {
          this.set({ saveError: 'Could not save this chat — recent turns may not be restored.' })
          void bridge.putSession(write.record, write.conversation).catch(() => false)
        }
      } else {
        void bridge
          .putSession(write.record, write.conversation)
          .catch(() => false)
          .then((ok) =>
            this.set({ saveError: ok ? null : 'Could not save this chat — recent turns may not be restored.' })
          )
      }
    }
  }
}
