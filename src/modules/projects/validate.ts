// Defensive validation for everything that crosses the workspace IPC boundary (and for
// everything read back from disk). The renderer is trusted as a client but never as a
// validator: ids become file names, roots become git working directories, so each
// payload is checked here before it reaches the store or a git command.
import { isAbsolute, normalize } from 'node:path'
import type { BackendConfig, BackendKind } from '@modules/protocol'
import {
  PERMISSION_RULE_KINDS,
  WORKSPACE_MODES_PERMISSION,
  WORKSPACE_MODES_THINK,
  WORKSPACE_MODES_VERBOSE,
  type AppSettings,
  type BlockedEntry,
  type ConversationFile,
  type PermissionRule,
  type ProjectRecord,
  type SessionRecord,
  type WorktreeRef,
  type WorkspaceModes
} from './types'

const BACKEND_KINDS: readonly BackendKind[] = ['ollama', 'unslothStudio', 'lmStudio', 'exo', 'omlx', 'custom']
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/
const BRANCH_NAME = /^vibecode2\/[A-Za-z0-9._-]{1,80}$/
const BLOCK_KINDS = new Set([
  'user',
  'assistant',
  'thinking',
  'tool',
  'build-guard',
  'compaction',
  'question',
  'approval',
  'info',
  'footer',
  'error',
  'diff',
  'patch',
  'plan'
])
const MAX_BLOCKS = 20_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function trimmedString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null
}

/** An absolute, normalised filesystem path without NUL bytes (or null). */
export function sanitizeAbsolutePath(raw: unknown, max = 1000): string | null {
  const value = trimmedString(raw, max)
  if (!value || value.includes('\0')) return null
  if (!isAbsolute(value)) return null
  const normalized = normalize(value)
  // Drop a trailing slash ("/a/b/" → "/a/b") so the same folder is one key everywhere.
  return normalized.length > 1 ? normalized.replace(/\/+$/, '') || normalized : normalized
}

/** A project-binding payload: the folder to bind. */
export function sanitizeProjectRoot(raw: unknown): string | null {
  return sanitizeAbsolutePath(raw, 1000)
}

export function sanitizeProjectId(raw: unknown): string | null {
  return typeof raw === 'string' && SESSION_ID.test(raw) ? raw : null
}

export function sanitizeSessionId(raw: unknown): string | null {
  return typeof raw === 'string' && SESSION_ID.test(raw) ? raw : null
}

export function sanitizeBackend(raw: unknown): BackendConfig | null {
  if (!isRecord(raw)) return null
  if (typeof raw.kind !== 'string' || !(BACKEND_KINDS as readonly string[]).includes(raw.kind)) return null
  const kind = raw.kind as BackendKind
  if (raw.baseURL === undefined) return { kind }
  const url = trimmedString(raw.baseURL, 400)
  if (!url || !/^https?:\/\//i.test(url)) return null
  return { kind, baseURL: url }
}

export function sanitizeModes(raw: unknown): WorkspaceModes | null {
  if (!isRecord(raw)) return null
  const { think, verbose, permission, focus } = raw
  if (typeof think !== 'string' || !(WORKSPACE_MODES_THINK as readonly string[]).includes(think)) return null
  if (typeof verbose !== 'string' || !(WORKSPACE_MODES_VERBOSE as readonly string[]).includes(verbose)) return null
  if (typeof permission !== 'string' || !(WORKSPACE_MODES_PERMISSION as readonly string[]).includes(permission)) return null
  if (typeof focus !== 'boolean') return null
  return {
    think: think as WorkspaceModes['think'],
    verbose: verbose as WorkspaceModes['verbose'],
    permission: permission as WorkspaceModes['permission'],
    focus
  }
}

export function sanitizeWorktreeRef(raw: unknown): WorktreeRef | null {
  if (!isRecord(raw)) return null
  const path = sanitizeAbsolutePath(raw.path, 1000)
  if (!path) return null
  if (typeof raw.branch !== 'string' || !BRANCH_NAME.test(raw.branch)) return null
  const base = trimmedString(raw.base, 200)
  if (!base) return null
  if (!isFiniteNumber(raw.createdAt)) return null
  return { path, branch: raw.branch, base, createdAt: raw.createdAt }
}

export function sanitizeProjectRecord(raw: unknown): ProjectRecord | null {
  if (!isRecord(raw)) return null
  const id = sanitizeProjectId(raw.id)
  const name = trimmedString(raw.name, 200)
  const root = sanitizeAbsolutePath(raw.root, 1000)
  if (!id || !name || !root) return null
  const gitRoot = raw.gitRoot === null ? null : sanitizeAbsolutePath(raw.gitRoot, 1000)
  if (raw.gitRoot !== null && !gitRoot) return null
  const branch = raw.branch === null ? null : trimmedString(raw.branch, 200)
  if (raw.branch !== null && !branch) return null
  if (typeof raw.isolateByDefault !== 'boolean') return null
  if (!isFiniteNumber(raw.createdAt) || !isFiniteNumber(raw.lastOpenedAt)) return null
  return {
    id,
    name,
    root,
    gitRoot,
    branch,
    isolateByDefault: raw.isolateByDefault,
    createdAt: raw.createdAt,
    lastOpenedAt: raw.lastOpenedAt
  }
}

export function sanitizeSessionRecord(raw: unknown): SessionRecord | null {
  if (!isRecord(raw)) return null
  const id = sanitizeSessionId(raw.id)
  const title = trimmedString(raw.title, 200)
  const projectId = sanitizeProjectId(raw.projectId)
  const projectRoot = sanitizeAbsolutePath(raw.projectRoot, 1000)
  const workdir = sanitizeAbsolutePath(raw.workdir, 1000)
  if (!id || !title || !projectId || !projectRoot || !workdir) return null
  const worktree = raw.worktree === null ? null : sanitizeWorktreeRef(raw.worktree)
  if (raw.worktree !== null && !worktree) return null
  const backend = sanitizeBackend(raw.backend)
  if (!backend) return null
  const modelId = raw.modelId === null ? null : trimmedString(raw.modelId, 300)
  if (raw.modelId !== null && !modelId) return null
  const modes = sanitizeModes(raw.modes)
  if (!modes) return null
  if (!isFiniteNumber(raw.createdAt) || !isFiniteNumber(raw.updatedAt)) return null
  if (typeof raw.preview !== 'string' || raw.preview.length > 400) return null
  if (!isFiniteNumber(raw.turns) || raw.turns < 0 || raw.turns > 1_000_000 || !Number.isInteger(raw.turns)) return null
  return {
    id,
    title,
    projectId,
    projectRoot,
    workdir,
    worktree,
    backend,
    modelId,
    modes,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    preview: raw.preview,
    turns: raw.turns
  }
}

/** Transcript blocks survive a restart only if each one is a known, addressable block. */
export function sanitizeConversation(raw: unknown, expectedId?: string): ConversationFile | null {
  if (!isRecord(raw)) return null
  const id = sanitizeSessionId(raw.id)
  if (!id || (expectedId !== undefined && id !== expectedId)) return null
  if (!Array.isArray(raw.blocks) || raw.blocks.length > MAX_BLOCKS) return null
  const blocks: unknown[] = []
  for (const block of raw.blocks) {
    if (!isRecord(block)) return null
    if (typeof block.id !== 'string' || block.id.length === 0 || block.id.length > 200) return null
    if (typeof block.kind !== 'string' || !BLOCK_KINDS.has(block.kind)) return null
    if (typeof block.turnId !== 'string' || block.turnId.length > 200) return null
    blocks.push(block)
  }
  const savedAt = isFiniteNumber(raw.savedAt) ? raw.savedAt : Date.now()
  return { version: 1, id, savedAt, blocks }
}

export function sanitizeModesMap(raw: unknown): Record<string, string> | null {
  if (!isRecord(raw)) return null
  const entries = Object.entries(raw)
  if (entries.length > 2000) return null
  const out: Record<string, string> = {}
  for (const [key, value] of entries) {
    const root = sanitizeAbsolutePath(key, 1000)
    if (!root || typeof value !== 'string' || value.length > 2000) return null
    out[root] = value
  }
  return out
}

export function sanitizeSettings(raw: unknown): AppSettings | null {
  if (!isRecord(raw)) return null
  const backend = sanitizeBackend(raw.backend)
  if (!backend) return null
  if (raw.theme !== 'system' && raw.theme !== 'light' && raw.theme !== 'dark') return null
  return { backend, theme: raw.theme }
}

/** Validate a raw modes string (JSON object with the four fields). */
export function sanitizeModesRaw(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2000) return null
  try {
    return sanitizeModes(JSON.parse(raw)) ? raw : null
  } catch {
    return null
  }
}

export function sanitizeExportPath(raw: unknown): string | undefined | null {
  if (raw === undefined) return undefined
  return sanitizeAbsolutePath(raw, 1000)
}

export function sanitizeMergeMessage(raw: unknown): string | undefined | null {
  if (raw === undefined) return undefined
  return trimmedString(raw, 200) ?? null
}

export function sanitizeIsolatePatch(raw: unknown): { isolateByDefault?: boolean } | null {
  if (!isRecord(raw)) return null
  if (raw.isolateByDefault === undefined) return null
  if (typeof raw.isolateByDefault !== 'boolean') return null
  return { isolateByDefault: raw.isolateByDefault }
}

export function sanitizeSessionPut(raw: unknown): { record: SessionRecord; conversation?: ConversationFile } | null {
  if (!isRecord(raw)) return null
  const record = sanitizeSessionRecord(raw.record)
  if (!record) return null
  if (raw.conversation === undefined) return { record }
  const conversation = sanitizeConversation(raw.conversation, record.id)
  if (!conversation) return null
  return { record, conversation }
}

export function sanitizeIdPair(raw: unknown): { projectId: string; sessionId: string } | null {
  if (!isRecord(raw)) return null
  const projectId = sanitizeProjectId(raw.projectId)
  const sessionId = sanitizeSessionId(raw.sessionId)
  return projectId && sessionId ? { projectId, sessionId } : null
}

export function sanitizeTheme(raw: unknown): AppSettings['theme'] | null {
  return raw === 'system' || raw === 'light' || raw === 'dark' ? raw : null
}

const RULE_CRITERIA = ['tool', 'commandContains', 'ruleContent', 'commandPrefix', 'host', 'domain'] as const
const MAX_RULES = 200
const MAX_BLOCKED = 200

/** One AgentCore permissions.json rule: a kind plus at least one non-empty criterion. */
export function sanitizePermissionRule(raw: unknown): PermissionRule | null {
  if (!isRecord(raw)) return null
  if (typeof raw.kind !== 'string' || !(PERMISSION_RULE_KINDS as readonly string[]).includes(raw.kind)) return null
  const rule: PermissionRule = { kind: raw.kind as PermissionRule['kind'] }
  let criterion = false
  for (const field of RULE_CRITERIA) {
    const value = raw[field]
    if (value === undefined) continue
    const text = trimmedString(value, 400)
    if (!text) return null
    rule[field] = text
    criterion = true
  }
  return criterion ? rule : null
}

export function sanitizePermissionRules(raw: unknown): PermissionRule[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_RULES) return null
  const rules: PermissionRule[] = []
  for (const entry of raw) {
    const rule = sanitizePermissionRule(entry)
    if (!rule) return null
    rules.push(rule)
  }
  return rules
}

export function sanitizePermissionRulesMap(raw: unknown): Record<string, PermissionRule[]> {
  if (!isRecord(raw)) return {}
  const out: Record<string, PermissionRule[]> = {}
  for (const [key, value] of Object.entries(raw)) {
    const root = sanitizeAbsolutePath(key, 1000)
    if (!root) continue
    const rules = sanitizePermissionRules(value)
    if (!rules || rules.length === 0) continue
    out[root] = rules
  }
  return out
}

/** Newest-first blocked log entry as the renderer records it. */
export function sanitizeBlockedEntry(raw: unknown): BlockedEntry | null {
  if (!isRecord(raw)) return null
  const id = trimmedString(raw.id, 120)
  const timestamp = trimmedString(raw.timestamp, 60)
  const tool = trimmedString(raw.tool, 120)
  const subject = typeof raw.subject === 'string' && raw.subject.length <= 2000 ? raw.subject.trim() : null
  const reason = trimmedString(raw.reason, 2000)
  const projectRoot = sanitizeAbsolutePath(raw.projectRoot, 1000)
  if (!id || !timestamp || !tool || !subject || !reason || !projectRoot) return null
  if (!Number.isFinite(Date.parse(timestamp))) return null
  if (raw.outcome !== 'denied' && raw.outcome !== 'ask_denied') return null
  const entry: BlockedEntry = { id, timestamp, tool, subject, outcome: raw.outcome, reason, projectRoot }
  if (raw.sessionId !== undefined) {
    const sessionId = sanitizeSessionId(raw.sessionId)
    if (!sessionId) return null
    entry.sessionId = sessionId
  }
  return entry
}

export function sanitizeBlockedLog(raw: unknown): BlockedEntry[] {
  if (!Array.isArray(raw)) return []
  const out: BlockedEntry[] = []
  for (const item of raw.slice(0, MAX_BLOCKED)) {
    const entry = sanitizeBlockedEntry(item)
    if (entry) out.push(entry)
  }
  return out
}
