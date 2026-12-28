// The bridge contract between preload and renderer (`window.vibe`). Types only, so a
// `.d.ts` is visible to the renderer's tsconfig and the preload build erases it.
// Kept independent of the main-only engine-bridge module: preload never imports main
// code, only the shared protocol types.
import type {
  ApprovalDecision,
  BackendConfig,
  ExecutionMode,
  ModelSpec,
  PatchDecision,
  PermissionRule,
  ServerMessage,
  ThinkingEffort
} from '@modules/protocol'

export interface EngineStartInputView {
  sessionId: string
  projectRoot: string
  backend: BackendConfig
  model: ModelSpec
  permission: ExecutionMode
  effort?: ThinkingEffort
  rules?: PermissionRule[]
}

export interface EngineStartResultView {
  ok: boolean
  sessionId?: string
  thinkingSupported?: boolean
  code?: string
  message?: string
}

export type EngineCommandView =
  | { type: 'user.message'; text: string }
  | { type: 'mode.set'; permission?: ExecutionMode; effort?: ThinkingEffort }
  | { type: 'model.set'; model?: ModelSpec; backend?: BackendConfig }
  | { type: 'approval.decision'; requestId: string; decision: ApprovalDecision }
  | { type: 'question.answer'; requestId: string; answer: string }
  | { type: 'patch.decision'; requestId: string; decision: PatchDecision }
  | { type: 'permissions.set'; rules: PermissionRule[] }
  | { type: 'cancel' }
  | { type: 'close' }

export interface EngineCommandResultView {
  ok: boolean
  code?: string
  message?: string
  turnId?: string
}

export interface ProbedModelView {
  id: string
  displayName?: string
  contextLength?: number
  parameterCountB?: number
  supportsTools?: boolean
}

export interface ModelsProbeView {
  ok: boolean
  baseURL: string
  models: ProbedModelView[]
  latencyMs: number
  probedAt: number
  error?: string
}

export interface EngineExitInfo {
  code: number | null
  signal: string | null
  reason?: string
}

/** The main-process engine, reached only through IPC channels registered in main. */
export interface EngineBridge {
  probe(baseURL: string): Promise<ModelsProbeView>
  start(input: EngineStartInputView): Promise<EngineStartResultView>
  command(command: EngineCommandView): Promise<EngineCommandResultView>
  /** Subscribe to protocol events in arrival order; returns an unsubscribe function. */
  onEvent(listener: (message: ServerMessage) => void): () => void
  /** Subscribe to unexpected sidecar exits; returns an unsubscribe function. */
  onExit(listener: (info: EngineExitInfo) => void): () => void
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
}

export interface AppSettingsView {
  backend: BackendConfig
  theme: 'system' | 'light' | 'dark'
}

export interface ConversationView {
  version: 1
  id: string
  savedAt: number
  blocks: unknown[]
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

export interface WorkspaceSnapshotView {
  ok: boolean
  storePath: string
  projects: ProjectRecordView[]
  sessions: SessionRecordView[]
  modes: Record<string, string>
  settings: AppSettingsView
  permissionRules?: Record<string, PermissionRule[]>
  blocked?: BlockedEntryView[]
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
export interface WorkspaceBridge {
  load(): Promise<WorkspaceSnapshotView>
  pickFolder(): Promise<string | null>
  addProject(root: string): Promise<WorkspaceProjectResultView>
  updateProject(id: string, patch: { isolateByDefault?: boolean }): Promise<WorkspaceProjectResultView>
  removeProject(id: string): Promise<boolean>
  putSession(record: SessionRecordView, conversation?: ConversationView): Promise<boolean>
  deleteSession(id: string): Promise<boolean>
  getConversation(id: string): Promise<ConversationView | null>
  copyConversation(fromId: string, toId: string): Promise<boolean>
  exportSession(id: string, path?: string): Promise<WorkspaceExportResultView>
  setModes(projectRoot: string, serialized: string): Promise<boolean>
  putSettings(settings: AppSettingsView): Promise<boolean>
  createWorktree(projectId: string, sessionId: string): Promise<WorktreeCreateResultView>
  reviewWorktree(sessionId: string): Promise<WorktreeReviewView>
  mergeWorktree(sessionId: string, message?: string): Promise<WorktreeActionResultView>
  discardWorktree(sessionId: string): Promise<WorktreeActionResultView>
  setPermissionRules(projectRoot: string, rules: PermissionRule[]): Promise<boolean>
  recordBlocked(entry: BlockedEntryView): Promise<boolean>
  clearBlocked(): Promise<boolean>
}

export interface VibeBridge {
  readonly platform: string
  readonly engine: EngineBridge
  readonly workspace: WorkspaceBridge
}
