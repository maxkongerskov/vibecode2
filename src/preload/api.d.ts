// The bridge contract between preload and renderer (`window.vibe`). Types only, so a
// `.d.ts` is visible to the renderer's tsconfig and the preload build erases it.
// Kept independent of the main-only engine-bridge module: preload never imports main
// code, only the shared protocol types.
import type {
  ApprovalDecision,
  AttachmentResult,
  Automation,
  BackendConfig,
  BackendKind,
  BrowserSettings,
  EngineReport,
  EngineSettings,
  ExecutionMode,
  ModelSpec,
  PatchDecision,
  PermissionRule,
  ProviderCompatibility,
  QueuedMessage,
  ServerMessage,
  ThinkingEffort,
  UserAttachment
} from '@modules/protocol'

export interface EngineStartInputView {
  sessionId: string
  projectRoot: string
  backend: BackendConfig
  model: ModelSpec
  permission: ExecutionMode
  sandbox?: boolean
  effort?: ThinkingEffort
  rules?: PermissionRule[]
  engine?: EngineSettings
  history?: string
  mainCheckout?: string | null
  chatKey?: string
}

export interface EngineStartResultView {
  ok: boolean
  sessionId?: string
  thinkingSupported?: boolean
  resumableTurnId?: string
  code?: string
  message?: string
}

export type EngineCommandView = (
  | { type: 'user.message'; text: string; displayText?: string; images?: string[]; attachments?: UserAttachment[] }
  | { type: 'user.steer'; text: string }
  | { type: 'turn.resume'; turnId: string }
  | { type: 'mode.set'; permission?: ExecutionMode; effort?: ThinkingEffort }
  | { type: 'model.set'; model?: ModelSpec; backend?: BackendConfig }
  | { type: 'approval.decision'; requestId: string; decision: ApprovalDecision }
  | { type: 'question.answer'; requestId: string; answer: string }
  | { type: 'patch.decision'; requestId: string; decision: PatchDecision }
  | { type: 'permissions.set'; rules: PermissionRule[] }
  | { type: 'capabilities.inspect' }
  | { type: 'settings.update'; settings: EngineSettings }
  | { type: 'context.compact'; focus?: string }
  | { type: 'checkpoint.restore'; turnId?: string; rewind?: boolean }
  | { type: 'jobs.list' }
  | { type: 'jobs.kill'; taskId: string }
  | { type: 'cancel' }
  | { type: 'close' }
) & { chatKey?: string }

export interface EngineCommandResultView {
  ok: boolean
  code?: string
  message?: string
  turnId?: string
  report?: EngineReport
  jobs?: Array<{ id: string; kind: string; status: string; command: string; outputPreview: string; exitCode?: number; startedAt: string; finishedAt?: string; output?: string }>
}

export interface ProbedModelView {
  id: string
  displayName?: string
  contextLength?: number
  contextFromCatalog?: boolean
  parameterCountB?: number
  supportsTools?: boolean
  supportsThinking?: boolean
  supportsVision?: boolean
  family?: string
  quantization?: string
  runtime?: string
  profile?: Record<string, unknown>
}

export interface ModelsProbeView {
  ok: boolean
  baseURL: string
  models: ProbedModelView[]
  latencyMs: number
  probedAt: number
  error?: string
  stale?: boolean
  cachedAt?: number
}

export interface EngineExitInfo {
  code: number | null
  signal: string | null
  reason?: string
}

/** The main-process engine, reached only through IPC channels registered in main. */
export interface EngineBridge {
  /** True when main routes starts/commands/events per chatKey (the packaged preload). */
  readonly chatKeyRouting?: boolean
  /**
   * `kind` only tells main which stored API key to attach, if any. Keys travel one way:
   * renderer → main, never the other way back.
   */
  probe(baseURL: string, kind?: BackendKind): Promise<ModelsProbeView>
  /** Store (with null, forget) the key main should send to a backend. Never echoes it back. */
  setKey(kind: BackendKind, key: string | null): Promise<boolean>
  /** Which backends currently have a key stored — presence only, never the value. */
  keyKinds(): Promise<BackendKind[]>
  start(input: EngineStartInputView): Promise<EngineStartResultView>
  command(command: EngineCommandView): Promise<EngineCommandResultView>
  /** Subscribe to protocol events in arrival order; returns an unsubscribe function. */
  onEvent(listener: (message: ServerMessage, chatKey?: string) => void): () => void
  /** Subscribe to unexpected sidecar exits; returns an unsubscribe function. */
  onExit(listener: (info: EngineExitInfo, chatKey?: string) => void): () => void
}

/* ── Workspace store + worktrees (Phase 6) ─────────────────────────────────── */

export interface WorkspaceModesView {
  think: 'off' | 'low' | 'medium' | 'high' | 'max'
  verbose: 'quiet' | 'standard' | 'verbose'
  focus: boolean
  permission: ExecutionMode
}

export interface ProjectRecordView {
  id: string
  name: string
  root: string
  gitRoot: string | null
  branch: string | null
  isolateByDefault: boolean
  createdAt: number
  lastOpenedAt: number
}

export interface WorktreeRefView {
  path: string
  branch: string
  base: string
  createdAt: number
}

export interface SessionRecordView {
  id: string
  title: string
  projectId: string
  projectRoot: string
  workdir: string
  worktree: WorktreeRefView | null
  backend: BackendConfig
  modelId: string | null
  modes: WorkspaceModesView
  createdAt: number
  updatedAt: number
  preview: string
  turns: number
  pinned?: boolean
  queued?: QueuedMessage[]
}

export interface AppSettingsView {
  backend: BackendConfig
  theme: 'system' | 'light' | 'dark'
  fontScale?: 'small' | 'default' | 'large'
  modelContext?: Record<string, number>
  modelCompatibility?: Record<string, ProviderCompatibility>
  sandbox?: boolean
  allowCloudProviders?: boolean
  experience?: 'assistant' | 'developer'
}

export interface ConversationView {
  version: 1
  id: string
  savedAt: number
  blocks: unknown[]
  engineMessages?: string
}

export interface BrowserVisitEntryView {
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

export interface BlockedEntryView {
  id: string
  timestamp: string
  tool: string
  subject: string
  outcome: 'denied' | 'ask_denied'
  reason: string
  projectRoot: string
  sessionId?: string
}

/** One project's engine settings (mirrors the session module's structural type). */
export interface EngineSettingsView {
  tools: Record<string, boolean>
  hooks: HookSpecView[]
  skills: Record<string, boolean>
  mcp: MCPServerSpecView[]
  memory: MemorySettingsView
  browser: BrowserSettings
  computerUse: ComputerUseSettings
}

export interface ComputerUseAppRuleView {
  app: string
  access: 'allow' | 'deny'
}

export interface ComputerUseSettings {
  defaultAppAccess: 'allow' | 'deny'
  apps: ComputerUseAppRuleView[]
}

export interface HookSpecView {
  id: string
  name: string
  event: 'sessionStart' | 'userPromptSubmit' | 'preToolUse' | 'postToolUse' | 'stop'
  command: string
  matcher?: string
  timeoutSeconds?: number
  enabled: boolean
}

export interface MCPServerSpecView {
  id: string
  transport: 'stdio' | 'http' | 'sse'
  command?: string
  args?: string[]
  url?: string
  env?: { name: string; value: string }[]
  enabled: boolean
}

export interface MemorySettingsView {
  enabled: boolean
  injectProjectMemory: boolean
  consolidate: boolean
}

export interface WorkspaceSnapshotView {
  ok: boolean
  storePath: string
  projects: ProjectRecordView[]
  sessions: SessionRecordView[]
  modes: Record<string, string>
  settings: AppSettingsView
  permissionRules?: Record<string, PermissionRule[]>
  blocked?: BlockedEntryView[]
  engineSettings?: Record<string, EngineSettingsView>
  browse?: Record<string, BrowserVisitEntryView[]>
  browseLogPath?: Record<string, string>
}

export interface WorkspaceProjectResultView {
  ok: boolean
  project?: ProjectRecordView
  error?: string
}

export interface WorkspaceExportResultView {
  ok: boolean
  path?: string
  error?: string
}

export interface WorktreeCreateResultView {
  ok: boolean
  worktree?: WorktreeRefView
  error?: string
}

export interface WorktreeFileChangeView {
  path: string
  status: string
  additions: number
  deletions: number
}

export interface WorktreeReviewView {
  ok: boolean
  error?: string
  branch?: string
  base?: string
  head?: string
  files: WorktreeFileChangeView[]
  additions: number
  deletions: number
  diff: string
  truncated?: boolean
}

export interface WorktreeActionResultView {
  ok: boolean
  error?: string
  detail?: string
}

/** VibeCode2's own store (projects, chats, modes, settings) and git worktrees. */
export interface FullDiskAccessStatusView {
  platform: string
  supported: boolean
  granted: boolean
  checkedAt: number
  reason?: 'denied' | 'unverified'
}

export interface WorkspaceBridge {
  load(): Promise<WorkspaceSnapshotView>
  pickFolder(): Promise<string | null>
  addProject(root: string): Promise<WorkspaceProjectResultView>
  updateProject(id: string, patch: { isolateByDefault?: boolean }): Promise<WorkspaceProjectResultView>
  removeProject(id: string): Promise<boolean>
  moveSession?(sessionId: string, projectId: string): Promise<{ ok: boolean; session?: SessionRecordView; error?: string }>
  putSession(record: SessionRecordView, conversation?: ConversationView): Promise<boolean>
  /** Synchronous final checkpoint for beforeunload (main writes it before the window closes). */
  putSessionSync?(record: SessionRecordView, conversation?: ConversationView): boolean
  deleteSession(id: string): Promise<boolean>
  getConversation(id: string): Promise<ConversationView | null>
  copyConversation(fromId: string, toId: string): Promise<boolean>
  exportSession(id: string, path?: string): Promise<WorkspaceExportResultView>
  copySessionText?(id: string): Promise<{ ok: boolean; chars?: number; error?: string }>
  setModes(projectRoot: string, serialized: string): Promise<boolean>
  putSettings(settings: AppSettingsView): Promise<boolean>
  createWorktree(projectId: string, sessionId: string): Promise<WorktreeCreateResultView>
  reviewWorktree(sessionId: string): Promise<WorktreeReviewView>
  mergeWorktree(sessionId: string, message?: string): Promise<WorktreeActionResultView>
  discardWorktree(sessionId: string): Promise<WorktreeActionResultView>
  revertWorktreeFile(sessionId: string, path: string): Promise<WorktreeActionResultView>
  setPermissionRules(projectRoot: string, rules: PermissionRule[]): Promise<boolean>
  recordBlocked(entry: BlockedEntryView): Promise<boolean>
  clearBlocked(): Promise<boolean>
  setEngineSettings(projectRoot: string, settings: EngineSettingsView): Promise<boolean>
  recordBrowse(entry: BrowserVisitEntryView): Promise<boolean>
  clearBrowse(projectRoot: string): Promise<boolean>
  listCommands(root: string): Promise<SlashCommandView[]>
  listFiles(root: string): Promise<string[]>
  expandContext(root: string, ref: string): Promise<ContextExpansionView>
  expandDroppedFolder(path: string): Promise<ContextExpansionView>
  pickAttachments(root: string): Promise<AttachmentResult[]>
  attachFile(root: string, file: File): Promise<AttachmentResult>
  readDoc(root: string, kind: ProjectDocKindView): Promise<ProjectDocView>
  writeDoc(root: string, kind: ProjectDocKindView, content: string): Promise<ProjectDocView>
  search(query: string): Promise<WorkspaceSearchResultView[]>
  listAutomations?(): Promise<Automation[]>
  saveAutomations?(automations: Automation[]): Promise<boolean>
  runAutomationNow?(id: string): Promise<{ ok: boolean; runId?: string; error?: string }>
  completeAutomation?(payload: { id: string; runId?: string; ok: boolean; error?: string }): Promise<boolean>
  onAutomationDue?(listener: (payload: { automation: Automation; runId: string; sessionId: string }) => void): () => void
  listAgents(root: string): Promise<ProjectAgentView[]>
  writeAgent(root: string, name: string, content: string): Promise<{ ok: boolean; agent?: ProjectAgentView; error?: string }>
  saveAttachment(root: string, dataUrl: string, name?: string): Promise<{ ok: boolean; path?: string; name?: string; error?: string }>
  createSkill(root: string, name: string, description?: string): Promise<{ ok: boolean; path?: string; name?: string; error?: string }>
  computerUseProbe(): Promise<{ installed: boolean; path: string | null; version: string | null; permissions: string | null }>
  computerUseOpen(): Promise<{ ok: boolean; error?: string }>
  fullDiskAccessStatus(): Promise<FullDiskAccessStatusView>
  fullDiskAccessOpen(): Promise<{ ok: boolean; error?: string }>
  relaunchApp(): Promise<{ ok: boolean }>
  runDiagnostics(root: string): Promise<DiagnosticsReportView>
  probeMcp(server: MCPServerSpecView): Promise<McpProbeResultView>
  mcpOAuthStatus(id: string, url?: string): Promise<{ signedIn: boolean; expiresAt: number | null }>
  mcpOAuthBegin(id: string, url?: string): Promise<{ ok: boolean; error?: string }>
  startMcpTask(server: MCPServerSpecView, tool: string, args: Record<string, unknown>): Promise<McpTaskStartView>
  cancelMcpTask(id: string): Promise<boolean>
  listMcpTasks(): Promise<McpTaskView[]>
  clearMcpTasks(): Promise<boolean>
  onMcpTaskUpdate?(listener: (task: McpTaskView) => void): () => void
  remoteStatus(): Promise<RemoteStatusView>
  remoteConfigure(patch: Record<string, unknown>): Promise<RemoteStatusView>
  remoteReply(id: string, text: string, stopReason?: string): Promise<boolean>
  remoteEvent?(id: string, event: Record<string, unknown>): Promise<boolean>
  remoteControlReply?(requestId: string, result: RemoteControlResultView): Promise<boolean>
  onRemoteMessage?(listener: (message: RemoteMessageView) => void): () => void
  onRemoteCancel?(listener: (id: string) => void): () => void
  onRemoteSelect?(listener: (request: RemoteSelectRequestView) => void): () => void
  onRemoteNew?(listener: (request: RemoteNewRequestView) => void): () => void
  onRemoteClose?(listener: (request: RemoteCloseRequestView) => void): () => void
  onRemoteDecision?(listener: (payload: { requestId: string; approvalRequestId?: string; decision: string }) => void): () => void
  listPlugins(root: string): Promise<ProjectPluginView[]>
}

export type ProjectDocKindView = 'instructions' | 'agents' | 'claude' | 'memory' | 'decisions'

export interface ProjectDocView {
  ok: boolean
  kind?: ProjectDocKindView
  path?: string
  exists?: boolean
  content?: string
  error?: string
}

export interface ProjectPluginView {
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

export interface RemoteStatusView {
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

export interface RemoteMessageView {
  id: string
  chatId: string | null
  text: string
  sessionId: string | null
  stream?: boolean
}

export interface RemoteSelectRequestView {
  requestId: string
  sessionId: string
}

export interface RemoteNewRequestView {
  requestId: string
}

export interface RemoteCloseRequestView {
  requestId: string
  sessionId?: string | null
}

export interface RemoteControlResultView {
  ok: boolean
  sessionId?: string
  title?: string
  projectRoot?: string
  closed?: number
  error?: string
}

export type McpTaskStatusView = 'running' | 'completed' | 'failed' | 'cancelled'

export interface McpTaskView {
  id: string
  serverId: string
  tool: string
  status: McpTaskStatusView
  taskId?: string
  progress?: number
  statusMessage?: string
  result?: string
  error?: string
  startedAt: number
  updatedAt: number
}

export interface McpTaskStartView {
  ok: boolean
  task?: McpTaskView
  error?: string
}

export interface McpProbeResultView {
  ok: boolean
  serverId: string
  tools: string[]
  taskTools?: string[]
  error?: string
  durationMs: number
}

export interface ProjectDiagnosticView {
  file: string
  line: number
  column?: number
  severity: 'error' | 'warning' | 'info'
  message: string
  source: string
}

export interface DiagnosticsReportView {
  ok: boolean
  command: string | null
  diagnostics: ProjectDiagnosticView[]
  error?: string
  durationMs: number
}

export interface ProjectAgentView {
  name: string
  description: string
  source: 'project' | 'claude' | 'user' | 'plugin'
  plugin?: string
  path: string
  content: string
}

export interface WorkspaceSearchResultView {
  sessionId: string
  title: string
  updatedAt: number
  snippet: string
  blockId?: string
  turnId?: string
}

export interface ContextExpansionView {
  ok: boolean
  label: string
  content?: string
  error?: string
}

export interface SlashCommandView {
  name: string
  description: string
  args?: string
  source: 'builtin' | 'project' | 'user' | 'plugin'
  plugin?: string
  template?: string
}

export interface VibeBridge {
  readonly platform: string
  readonly engine: EngineBridge
  readonly workspace: WorkspaceBridge
  /** Resolve the real filesystem path of a dropped/pasted File (Electron webUtils). */
  pathForFile?(file: File): string
}
