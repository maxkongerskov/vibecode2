// Workspace record shapes shared by the main-side store, the git worktree operations
// and the IPC surface. Plain data only — the renderer mirrors these structurally in the
// preload contract (`src/preload/api.d.ts`) so preload never imports main code.
import type { BackendConfig, PermissionRule as ProtocolPermissionRule, RuleKind } from '@modules/protocol'

export const WORKSPACE_MODES_THINK = ['off', 'low', 'medium', 'high', 'max'] as const
export const WORKSPACE_MODES_VERBOSE = ['quiet', 'standard', 'verbose'] as const
export const WORKSPACE_MODES_PERMISSION = ['plan', 'build', 'edit', 'yolo'] as const

/** The composer's four modes as the store keeps them (structural copy of ModesState). */
export interface WorkspaceModes {
  think: (typeof WORKSPACE_MODES_THINK)[number]
  verbose: (typeof WORKSPACE_MODES_VERBOSE)[number]
  focus: boolean
  permission: (typeof WORKSPACE_MODES_PERMISSION)[number]
}

/** A folder the user bound to the workspace (PLAN Phase 6 — Projects). */
export interface ProjectRecord {
  id: string
  name: string
  /** The bound folder, absolute. */
  root: string
  /** Git top-level for `root`, when the folder is inside a work tree. */
  gitRoot: string | null
  /** Branch checked out at bind time (refreshed by the renderer on demand). */
  branch: string | null
  /** New chats in this project start in their own worktree (default for git projects). */
  isolateByDefault: boolean
  createdAt: number
  lastOpenedAt: number
}

export interface WorktreeRef {
  /** Checkout folder under the store's worktrees directory. */
  path: string
  /** Branch created for this session (`vibecode2/…`). */
  branch: string
  /** Branch/commit the worktree branched from. */
  base: string
  createdAt: number
}

export interface SessionRecord {
  id: string
  title: string
  projectId: string
  /** Bound project folder — the per-project mode memory key. */
  projectRoot: string
  /** Where the sidecar runs: the worktree path when isolated, else projectRoot. */
  workdir: string
  worktree: WorktreeRef | null
  backend: BackendConfig
  modelId: string | null
  modes: WorkspaceModes
  createdAt: number
  updatedAt: number
  /** Last message snippet for the sidebar recents row. */
  preview: string
  turns: number
}

export interface AppSettings {
  /** Default local backend for new chats (the Sidebar → Models choice). */
  backend: BackendConfig
  theme: 'system' | 'light' | 'dark'
}

export interface ConversationFile {
  version: 1
  id: string
  savedAt: number
  /** Transcript blocks exactly as the renderer folded them (validated structurally). */
  blocks: unknown[]
}

/** AgentCore permissions.json v1 rule kind (Phase 7 — rule editor). */
export const PERMISSION_RULE_KINDS = ['deny', 'ask', 'allow'] as const
export type PermissionRuleKind = RuleKind

/**
 * One AgentCore permission rule, stored per bound project root and sent to the sidecar,
 * which materialises it into `<workdir>/.vibecoder/permissions.json` for the engine's
 * `PermissionRules.load` (the engine's own grammar: tool, ruleContent prefix/host glob,
 * commandContains substring; `commandPrefix`/`host`/`domain` accepted as aliases).
 */
export type PermissionRule = ProtocolPermissionRule

/** Recently-blocked log entry: mirrors AgentCore's BlockedActionLog vocabulary. */
export interface BlockedEntry {
  id: string
  timestamp: string
  tool: string
  subject: string
  /** `denied` — refused at dispatch (rule/plan/ask gate); `ask_denied` — the user said no. */
  outcome: 'denied' | 'ask_denied'
  reason: string
  projectRoot: string
  sessionId?: string
}

export interface WorkspaceSnapshot {
  ok: boolean
  storePath: string
  projects: ProjectRecord[]
  sessions: SessionRecord[]
  /** Per-project modes, raw serialized strings keyed by project root. */
  modes: Record<string, string>
  settings: AppSettings
  /** Per-project permission rules keyed by bound project root (Phase 7). */
  permissionRules: Record<string, PermissionRule[]>
  /** Newest-first recently-blocked log, capped in the store (Phase 7). */
  blocked: BlockedEntry[]
}

export interface WorktreeFileChange {
  path: string
  status: string
  additions: number
  deletions: number
}

export interface WorktreeReview {
  ok: boolean
  error?: string
  branch?: string
  base?: string
  head?: string
  files: WorktreeFileChange[]
  additions: number
  deletions: number
  diff: string
  truncated?: boolean
}

export interface WorktreeActionResult {
  ok: boolean
  error?: string
  detail?: string
}

export const DEFAULT_SETTINGS: AppSettings = {
  backend: { kind: 'ollama' },
  theme: 'system'
}
