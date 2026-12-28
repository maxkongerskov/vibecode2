// The renderer's view of the workspace IPC surface (`window.vibe.workspace`): the
// VibeCode2 store (projects, chats, per-project modes, settings) and the git worktree
// operations. Structural contract only — main code is never imported here, so tests
// inject a fake bridge and the renderer degrades cleanly outside Electron.
import type { BackendConfig } from '@modules/protocol'
import type { ModesState } from '@modules/modes'
import type { TranscriptBlock } from '@modules/transcript'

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

export interface WorkspaceSettings {
  backend: BackendConfig
  theme: 'system' | 'light' | 'dark'
}

export interface WorkspaceSnapshot {
  ok: boolean
  storePath: string
  projects: WorkspaceProject[]
  sessions: WorkspaceSession[]
  modes: Record<string, string>
  settings: WorkspaceSettings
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
}

/** The preload workspace bridge, or null outside Electron (tests, plain browser). */
export function windowWorkspace(): WorkspaceBridge | null {
  if (typeof window === 'undefined') return null
  const vibe = (window as Window & { vibe?: { workspace?: Partial<WorkspaceBridge> } }).vibe
  const workspace = vibe?.workspace
  if (!workspace || typeof workspace.load !== 'function') return null
  return workspace as WorkspaceBridge
}
