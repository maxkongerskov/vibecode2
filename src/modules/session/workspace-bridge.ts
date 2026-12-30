// The renderer's view of the workspace IPC surface (`window.vibe.workspace`): the
// VibeCode2 store (projects, chats, per-project modes, settings) and the git worktree
// operations. Structural contract only — main code is never imported here, so tests
// inject a fake bridge and the renderer degrades cleanly outside Electron.
import type {
  Automation,
  BackendConfig,
  BrowserSettings,
  ComputerUseSettings,
  HookSpec,
  MCPServerSpec,
  MemorySettings,
  PermissionRule,
  ProviderCompatibility,
  QueuedMessage
} from '@modules/protocol'
import type { ModesState } from '@modules/modes'
import type { TranscriptBlock } from '@modules/transcript'

/** One blocked-action log row (mirrors the store's BlockedEntry). */
export interface BlockedEntry {
  id: string
  timestamp: string
  tool: string
  subject: string
  outcome: 'denied' | 'ask_denied'
  reason: string
  projectRoot: string
  sessionId?: string
}

export interface WorkspaceProject {
  id: string
  name: string
  root: string
  gitRoot: string | null
  branch: string | null
  isolateByDefault: boolean
  createdAt: number
  lastOpenedAt: number
}

export interface WorkspaceWorktree {
  path: string
  branch: string
  base: string
  createdAt: number
}

export interface WorkspaceSession {
  id: string
  title: string
  projectId: string
  projectRoot: string
  workdir: string
  worktree: WorkspaceWorktree | null
  backend: BackendConfig
  modelId: string | null
  modes: ModesState
  createdAt: number
  updatedAt: number
  preview: string
  turns: number
  /** Pinned chats sort to the top of the sidebar. */
  pinned?: boolean
  /** Durable follow-up queue (newest last); survives reload/restart. */
  queued?: QueuedMessage[]
}

export type WorkspaceFontScale = 'small' | 'default' | 'large'

export interface WorkspaceSettings {
  backend: BackendConfig
  theme: 'system' | 'light' | 'dark'
  /** Transcript and UI text size; scales the three text tokens. */
  fontScale: WorkspaceFontScale
  /** Context window the user vouches for, per model id. Never guessed. */
  modelContext: Record<string, number>
  /** Compatibility overrides per model id; absent means auto defaults. */
  modelCompatibility?: Record<string, ProviderCompatibility>
  /** Seatbelt sandbox for the engine sidecar (default on). */
  sandbox: boolean
  /** Opt-in to remote/cloud model providers. */
  allowCloudProviders: boolean
  /** Assistant (default, non-technical surface) or developer (advanced controls visible). */
  experience?: 'assistant' | 'developer'
}

/**
 * One project's engine settings — the shape VibeCode2 stores and the settings surface edits.
 * Maps rather than wire arrays: the store keeps state, `EngineSettings` is the patch the
 * sidecar receives. Mirrors `ProjectEngineSettings` on the main side.
 */
export interface WorkspaceEngineSettings {
  tools: Record<string, boolean>
  hooks: HookSpec[]
  skills: Record<string, boolean>
  mcp: MCPServerSpec[]
  memory: MemorySettings
  browser: BrowserSettings
  computerUse: ComputerUseSettings
}

export const DEFAULT_ENGINE_MEMORY: MemorySettings = {
  enabled: false,
  injectProjectMemory: true,
  consolidate: false
}

export function defaultEngineSettings(): WorkspaceEngineSettings {
  return { tools: {}, hooks: [], skills: {}, mcp: [], memory: { ...DEFAULT_ENGINE_MEMORY }, browser: { enabled: false, allowedHosts: [] }, computerUse: { defaultAppAccess: 'allow', apps: [] } }
}

export interface WorkspaceSnapshot {
  ok: boolean
  storePath: string
  projects: WorkspaceProject[]
  sessions: WorkspaceSession[]
  modes: Record<string, string>
  settings: WorkspaceSettings
  /** Permission rules per bound project root (AgentCore permissions.json grammar). */
  permissionRules: Record<string, PermissionRule[]>
  /** Recently blocked actions, newest first (capped at 200). */
  blocked: BlockedEntry[]
  /** Engine settings per bound project root (tools, hooks, skills, MCP, memory, browser). */
  engineSettings: Record<string, WorkspaceEngineSettings>
  /** Per-project browse log, newest first, keyed by bound project root (Phase 9). */
  browse?: Record<string, WorkspaceBrowserVisit[]>
  /** Where each bound project's browse log lives, keyed by bound project root. */
  browseLogPath?: Record<string, string>
}

export interface WorkspaceConversation {
  version: 1
  id: string
  savedAt: number
  blocks: TranscriptBlock[]
  /** Exact AgentCore ChatMessage JSON after the last turn (Phase 6 resume). */
  engineMessages?: string
}

/** One page visit the sidecar browser made (or refused), as the desk logs it per project. */
export interface WorkspaceBrowserVisit {
  id: string
  timestamp: string
  projectRoot: string
  sessionId?: string
  url: string
  host: string
  title: string
  ok: boolean
  detail?: string
}

export interface WorkspaceProjectResult {
  ok: boolean
  project?: WorkspaceProject
  error?: string
}

export interface WorkspaceExportResult {
  ok: boolean
  path?: string
  error?: string
}

export interface WorkspaceWorktreeResult {
  ok: boolean
  worktree?: WorkspaceWorktree
  error?: string
}

export interface WorkspaceFileChange {
  path: string
  status: string
  additions: number
  deletions: number
}

export interface WorkspaceReview {
  ok: boolean
  error?: string
  branch?: string
  base?: string
  head?: string
  files: WorkspaceFileChange[]
  additions: number
  deletions: number
  diff: string
  truncated?: boolean
}

export interface WorkspaceActionResult {
  ok: boolean
  error?: string
  detail?: string
}

export interface WorkspaceCommand {
  name: string
  description: string
  args?: string
  source: 'builtin' | 'project' | 'user' | 'plugin'
  plugin?: string
  template?: string
}

export type ProjectDocKind = 'instructions' | 'agents' | 'claude' | 'memory' | 'decisions'

export interface ProjectDoc {
  ok: boolean
  kind?: ProjectDocKind
  path?: string
  exists?: boolean
  content?: string
  error?: string
}

export interface ProjectPlugin {
  id: string
  name: string
  description: string
  path: string
  commands: number
  agents: number
  skills: number
  hooks: number
  mcp: number
}

export interface RemoteStatus {
  enabled: boolean
  running: boolean
  url: string | null
  tokenPreview: string | null
  hasTelegramToken: boolean
  telegramChatId: string | null
  hasDiscordToken: boolean
  discordChannelId: string | null
  hasSlackToken: boolean
  slackChannelId: string | null
  lastError: string | null
}

export interface RemoteEvent {
  sessionUpdate: string
  [key: string]: unknown
}

export interface RemoteMessage {
  id: string
  chatId: string | null
  text: string
  sessionId: string | null
  /** True when the HTTP caller (ACP streaming) wants live updates. */
  stream?: boolean
}

/** Main → renderer request/response control protocol for the local API / ACP lifecycle. */
export interface RemoteSelectRequest {
  requestId: string
  sessionId: string
}

export interface RemoteNewRequest {
  requestId: string
  forkFrom?: string
}

export interface RemoteCloseRequest {
  requestId: string
  sessionId?: string | null
}

export interface RemoteControlResult {
  ok: boolean
  sessionId?: string
  title?: string
  projectRoot?: string
  closed?: number
  error?: string
}

export type McpTaskStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface McpTask {
  id: string
  serverId: string
  tool: string
  status: McpTaskStatus
  taskId?: string
  progress?: number
  statusMessage?: string
  result?: string
  error?: string
  startedAt: number
  updatedAt: number
}

export interface McpTaskStartResult {
  ok: boolean
  task?: McpTask
  error?: string
}

export interface McpProbeResult {
  ok: boolean
  serverId: string
  tools: string[]
  taskTools?: string[]
  error?: string
  durationMs: number
}

export interface ProjectDiagnostic {
  file: string
  line: number
  column?: number
  severity: 'error' | 'warning' | 'info'
  message: string
  source: string
}

export interface DiagnosticsReport {
  ok: boolean
  command: string | null
  diagnostics: ProjectDiagnostic[]
  error?: string
  durationMs: number
}

export interface ProjectAgent {
  name: string
  description: string
  source: 'project' | 'claude' | 'user' | 'plugin'
  plugin?: string
  path: string
  content: string
}

export interface WorkspaceSearchResult {
  sessionId: string
  title: string
  updatedAt: number
  snippet: string
  blockId?: string
  turnId?: string
}

export interface WorkspaceAttachment {
  path: string
  name: string
  kind?: 'image' | 'folder'
}

export interface WorkspaceContextExpansion {
  ok: boolean
  label: string
  content?: string
  error?: string
}

export interface FullDiskAccessStatus {
  platform: string
  supported: boolean
  granted: boolean
  checkedAt: number
  reason?: 'denied' | 'unverified'
}

export interface WorkspaceBridge {
  load(): Promise<WorkspaceSnapshot>
  pickFolder(): Promise<string | null>
  addProject(root: string): Promise<WorkspaceProjectResult>
  updateProject(id: string, patch: { isolateByDefault?: boolean }): Promise<WorkspaceProjectResult>
  removeProject(id: string): Promise<boolean>
  moveSession?(sessionId: string, projectId: string): Promise<{ ok: boolean; session?: WorkspaceSession; error?: string }>
  putSession(record: WorkspaceSession, conversation?: WorkspaceConversation): Promise<boolean>
  putSessionSync?(record: WorkspaceSession, conversation?: WorkspaceConversation): boolean
  deleteSession(id: string): Promise<boolean>
  getConversation(id: string): Promise<WorkspaceConversation | null>
  copyConversation(fromId: string, toId: string): Promise<boolean>
  exportSession(id: string, path?: string): Promise<WorkspaceExportResult>
  copySessionText?(id: string): Promise<{ ok: boolean; chars?: number; error?: string }>
  setModes(projectRoot: string, serialized: string): Promise<boolean>
  putSettings(settings: WorkspaceSettings): Promise<boolean>
  createWorktree(projectId: string, sessionId: string): Promise<WorkspaceWorktreeResult>
  reviewWorktree(sessionId: string): Promise<WorkspaceReview>
  mergeWorktree(sessionId: string, message?: string): Promise<WorkspaceActionResult>
  discardWorktree(sessionId: string): Promise<WorkspaceActionResult>
  revertWorktreeFile?(sessionId: string, path: string): Promise<WorkspaceActionResult>
  setPermissionRules(projectRoot: string, rules: PermissionRule[]): Promise<boolean>
  setEngineSettings(projectRoot: string, settings: WorkspaceEngineSettings): Promise<boolean>
  recordBlocked(entry: BlockedEntry): Promise<boolean>
  clearBlocked(): Promise<boolean>
  recordBrowse?(entry: WorkspaceBrowserVisit): Promise<boolean>
  clearBrowse?(projectRoot: string): Promise<boolean>
  listCommands?(root: string): Promise<WorkspaceCommand[]>
  listFiles?(root: string): Promise<string[]>
  expandContext?(root: string, ref: string): Promise<WorkspaceContextExpansion>
  expandDroppedFolder?(path: string): Promise<WorkspaceContextExpansion>
  pickAttachments?(root: string): Promise<WorkspaceAttachment[]>
  readDoc?(root: string, kind: ProjectDocKind): Promise<ProjectDoc>
  writeDoc?(root: string, kind: ProjectDocKind, content: string): Promise<ProjectDoc>
  search?(query: string): Promise<WorkspaceSearchResult[]>
  listAutomations?(): Promise<Automation[]>
  saveAutomations?(automations: Automation[]): Promise<boolean>
  runAutomationNow?(id: string): Promise<{ ok: boolean; runId?: string; error?: string }>
  completeAutomation?(payload: { id: string; runId?: string; ok: boolean; error?: string }): Promise<boolean>
  onAutomationDue?(listener: (payload: { automation: Automation; runId: string; sessionId: string }) => void): () => void
  listAgents?(root: string): Promise<ProjectAgent[]>
  writeAgent?(root: string, name: string, content: string): Promise<{ ok: boolean; agent?: ProjectAgent; error?: string }>
  saveAttachment?(root: string, dataUrl: string, name?: string): Promise<{ ok: boolean; path?: string; name?: string; error?: string }>
  createSkill?(root: string, name: string, description?: string): Promise<{ ok: boolean; path?: string; name?: string; error?: string }>
  computerUseProbe?(): Promise<{ installed: boolean; path: string | null; version: string | null; permissions: string | null }>
  computerUseOpen?(): Promise<{ ok: boolean; error?: string }>
  fullDiskAccessStatus?(): Promise<FullDiskAccessStatus>
  fullDiskAccessOpen?(): Promise<{ ok: boolean; error?: string }>
  relaunchApp?(): Promise<{ ok: boolean }>
  runDiagnostics?(root: string): Promise<DiagnosticsReport>
  probeMcp?(server: { id: string; transport: 'stdio' | 'http' | 'sse'; command?: string; args?: string[]; url?: string; env?: { name: string; value: string }[]; enabled: boolean }): Promise<McpProbeResult>
  mcpOAuthStatus?(id: string, url?: string): Promise<{ signedIn: boolean; expiresAt: number | null }>
  mcpOAuthBegin?(id: string, url?: string): Promise<{ ok: boolean; error?: string }>
  startMcpTask?(server: { id: string; transport: 'stdio' | 'http' | 'sse'; command?: string; args?: string[]; url?: string; env?: { name: string; value: string }[]; enabled: boolean }, tool: string, args: Record<string, unknown>): Promise<McpTaskStartResult>
  cancelMcpTask?(id: string): Promise<boolean>
  listMcpTasks?(): Promise<McpTask[]>
  clearMcpTasks?(): Promise<boolean>
  onMcpTaskUpdate?(listener: (task: McpTask) => void): () => void
  remoteStatus?(): Promise<RemoteStatus>
  remoteConfigure?(patch: Record<string, unknown>): Promise<RemoteStatus>
  remoteReply?(id: string, text: string, stopReason?: string): Promise<boolean>
  remoteEvent?(id: string, event: RemoteEvent): Promise<boolean>
  remoteControlReply?(requestId: string, result: RemoteControlResult): Promise<boolean>
  onRemoteMessage?(listener: (message: RemoteMessage) => void): () => void
  onRemoteCancel?(listener: (id: string) => void): () => void
  onRemoteSelect?(listener: (request: RemoteSelectRequest) => void): () => void
  onRemoteNew?(listener: (request: RemoteNewRequest) => void): () => void
  onRemoteClose?(listener: (request: RemoteCloseRequest) => void): () => void
  onRemoteDecision?(listener: (payload: { requestId: string; approvalRequestId?: string; decision: string }) => void): () => void
  listPlugins?(root: string): Promise<ProjectPlugin[]>
}

/** The preload workspace bridge, or null outside Electron (tests, plain browser). */
export function windowWorkspace(): WorkspaceBridge | null {
  if (typeof window === 'undefined') return null
  const vibe = (window as Window & { vibe?: { workspace?: Partial<WorkspaceBridge> } }).vibe
  const workspace = vibe?.workspace
  if (!workspace || typeof workspace.load !== 'function') return null
  return workspace as WorkspaceBridge
}
