// The renderer's view of the workspace IPC surface (`window.vibe.workspace`): the
// VibeCode2 store (projects, chats, per-project modes, settings) and the git worktree
// operations. Structural contract only — main code is never imported here, so tests
// inject a fake bridge and the renderer degrades cleanly outside Electron.
import type {
  BackendConfig,
  HookSpec,
  MCPServerSpec,
  MemorySettings,
  PermissionRule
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
}

export type WorkspaceFontScale = 'small' | 'default' | 'large'

export interface WorkspaceSettings {
  backend: BackendConfig
  theme: 'system' | 'light' | 'dark'
  /** Transcript and UI text size; scales the three text tokens. */
  fontScale: WorkspaceFontScale
  /** Context window the user vouches for, per model id. Never guessed. */
  modelContext: Record<string, number>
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
}

export const DEFAULT_ENGINE_MEMORY: MemorySettings = {
  enabled: false,
  injectProjectMemory: true,
  consolidate: false
}

export function defaultEngineSettings(): WorkspaceEngineSettings {
  return { tools: {}, hooks: [], skills: {}, mcp: [], memory: { ...DEFAULT_ENGINE_MEMORY } }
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
  /** Engine settings per bound project root (tools, hooks, skills, MCP, memory). */
  engineSettings: Record<string, WorkspaceEngineSettings>
}

export interface WorkspaceConversation {
  version: 1
  id: string
  savedAt: number
  blocks: TranscriptBlock[]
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

export interface WorkspaceBridge {
  load(): Promise<WorkspaceSnapshot>
  pickFolder(): Promise<string | null>
  addProject(root: string): Promise<WorkspaceProjectResult>
  updateProject(id: string, patch: { isolateByDefault?: boolean }): Promise<WorkspaceProjectResult>
  removeProject(id: string): Promise<boolean>
  putSession(record: WorkspaceSession, conversation?: WorkspaceConversation): Promise<boolean>
  deleteSession(id: string): Promise<boolean>
  getConversation(id: string): Promise<WorkspaceConversation | null>
  copyConversation(fromId: string, toId: string): Promise<boolean>
  exportSession(id: string, path?: string): Promise<WorkspaceExportResult>
  setModes(projectRoot: string, serialized: string): Promise<boolean>
  putSettings(settings: WorkspaceSettings): Promise<boolean>
  createWorktree(projectId: string, sessionId: string): Promise<WorkspaceWorktreeResult>
  reviewWorktree(sessionId: string): Promise<WorkspaceReview>
  mergeWorktree(sessionId: string, message?: string): Promise<WorkspaceActionResult>
  discardWorktree(sessionId: string): Promise<WorkspaceActionResult>
  setPermissionRules(projectRoot: string, rules: PermissionRule[]): Promise<boolean>
  setEngineSettings(projectRoot: string, settings: WorkspaceEngineSettings): Promise<boolean>
  recordBlocked(entry: BlockedEntry): Promise<boolean>
  clearBlocked(): Promise<boolean>
}

/** The preload workspace bridge, or null outside Electron (tests, plain browser). */
export function windowWorkspace(): WorkspaceBridge | null {
  if (typeof window === 'undefined') return null
  const vibe = (window as Window & { vibe?: { workspace?: Partial<WorkspaceBridge> } }).vibe
  const workspace = vibe?.workspace
  if (!workspace || typeof workspace.load !== 'function') return null
  return workspace as WorkspaceBridge
}
