// Defensive validation for everything that crosses the workspace IPC boundary (and for
// everything read back from disk). The renderer is trusted as a client but never as a
// validator: ids become file names, roots become git working directories, so each
// payload is checked here before it reaches the store or a git command.
import { isAbsolute, normalize } from 'node:path'
import {
  type BackendConfig,
  type BackendKind,
  type BrowserSettings,
  type ComputerUseSettings,
  MAX_BROWSER_HOSTS,
  normalizedBrowserHost,
  type ProviderCompatibility,
  redactSecrets,
  sanitizeUserAttachments,
  validateBackendURL
} from '@modules/protocol'
import {
  ENGINE_HOOK_EVENTS,
  FONT_SCALES,
  type FontScale,
  MCP_TRANSPORTS,
  PERMISSION_RULE_KINDS,
  WORKSPACE_MODES_PERMISSION,
  WORKSPACE_MODES_THINK,
  WORKSPACE_MODES_VERBOSE,
  type AppSettings,
  type BlockedEntry,
  type BrowserVisitEntry,
  type ConversationFile,
  type EngineHookSpec,
  type EngineMcpServer,
  type EngineMemorySettings,
  type PermissionRule,
  type ProjectEngineSettings,
  type ProjectRecord,
  type SessionRecord,
  type WorktreeRef,
  type WorkspaceModes
} from './types'

const BACKEND_KINDS: readonly BackendKind[] = [
  'ollama',
  'unslothStudio',
  'lmStudio',
  'exo',
  'omlx',
  'custom',
  'openrouter',
  'openai',
  'anthropic',
  'groq',
  'deepseek',
  'xai',
  'mistral',
  'together',
  'fireworks',
  'google'
]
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
  // A key may ride the protocol record, but this desk keeps its keys in their own file and injects
  // them in main, so one appearing here means a hand-edited settings file: keep it out of the store.
  if (raw.apiKey !== undefined) return null
  if (raw.baseURL === undefined) return { kind }
  const url = trimmedString(raw.baseURL, 400)
  if (!url || !validateBackendURL(url, kind).ok) return null
  return { kind, baseURL: url }
}

/** A backend we know how to talk to. Anything else has nowhere to send a key. */
export function isBackendKind(raw: unknown): raw is BackendKind {
  return typeof raw === 'string' && (BACKEND_KINDS as readonly string[]).includes(raw)
}

/** How long a stored bearer key may be before we call it a mistake rather than a key. */
export const API_KEY_MAX = 4096

/**
 * `api-keys.json` — backend kind → bearer key. A row that is not a known kind or not a usable
 * string is skipped rather than dropping the file: losing one key on a hand-edit is recoverable,
 * losing every key is not, and nothing here is a security decision (the file is 0600 and never
 * leaves this Mac).
 */
export function sanitizeApiKeysFile(raw: unknown): Partial<Record<BackendKind, string>> {
  const record = isRecord(raw) ? raw : {}
  const out: Partial<Record<BackendKind, string>> = {}
  for (const [kind, value] of Object.entries(record)) {
    if (!(BACKEND_KINDS as readonly string[]).includes(kind)) continue
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (!trimmed || trimmed.length > API_KEY_MAX) continue
    out[kind as BackendKind] = trimmed
  }
  return out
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
  if (raw.pinned !== undefined && typeof raw.pinned !== 'boolean') return null
  let queued: SessionRecord['queued']
  if (raw.queued !== undefined) {
    if (!Array.isArray(raw.queued) || raw.queued.length > 50) return null
    const items: NonNullable<SessionRecord['queued']> = []
    for (const entry of raw.queued) {
      if (!isRecord(entry)) return null
      const qid = trimmedString(entry.id, 120)
      const text = trimmedString(entry.text, 64_000)
      if (!qid || !text || !isFiniteNumber(entry.createdAt)) return null
      const displayText = entry.displayText === undefined ? undefined : trimmedString(entry.displayText, 64_000)
      if (entry.displayText !== undefined && !displayText) return null
      let images: string[] | undefined
      if (entry.images !== undefined) {
        if (!Array.isArray(entry.images) || entry.images.length > 8) return null
        images = []
        for (const image of entry.images) {
          const safe = trimmedString(image, 2000)
          if (!safe) return null
          images.push(safe)
        }
      }
      let attachments: NonNullable<SessionRecord['queued']>[number]['attachments']
      if (entry.attachments !== undefined) {
        const parsed = sanitizeUserAttachments(entry.attachments)
        if (!parsed) return null
        if (parsed.length > 0) attachments = parsed
      }
      items.push({
        id: qid,
        text,
        createdAt: entry.createdAt,
        ...(displayText ? { displayText } : {}),
        ...(images && images.length > 0 ? { images } : {}),
        ...(attachments ? { attachments } : {})
      })
    }
    if (items.length > 0) queued = items
  }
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
    turns: raw.turns,
    pinned: raw.pinned === true,
    ...(queued ? { queued } : {})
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
  if (raw.engineMessages !== undefined) {
    if (typeof raw.engineMessages !== 'string' || raw.engineMessages.length > 25_000_000) return null
    return { version: 1, id, savedAt, blocks, engineMessages: raw.engineMessages }
  }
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
  if (raw.fontScale !== undefined && !FONT_SCALES.includes(raw.fontScale as FontScale)) return null
  const modelContext = sanitizeModelContext(raw.modelContext)
  if (modelContext === null) return null
  const modelCompatibility = sanitizeModelCompatibility(raw.modelCompatibility)
  if (modelCompatibility === null) return null
  if (raw.sandbox !== undefined && typeof raw.sandbox !== 'boolean') return null
  if (raw.allowCloudProviders !== undefined && typeof raw.allowCloudProviders !== 'boolean') return null
  if (raw.experience !== undefined && raw.experience !== 'assistant' && raw.experience !== 'developer') return null
  const settings: AppSettings = {
    backend,
    theme: raw.theme as AppSettings['theme'],
    fontScale: (raw.fontScale as FontScale | undefined) ?? 'default',
    modelContext,
    sandbox: raw.sandbox === undefined ? true : raw.sandbox,
    allowCloudProviders: raw.allowCloudProviders === true
  }
  if (modelCompatibility && Object.keys(modelCompatibility).length > 0) {
    settings.modelCompatibility = modelCompatibility
  }
  if (raw.experience === 'developer') settings.experience = 'developer'
  return settings
}

/** Model id → a context window the user stated. Absent means "the desk does not know". */
export function sanitizeModelContext(raw: unknown): Record<string, number> | null {
  if (raw === undefined) return {}
  if (!isRecord(raw) || Object.keys(raw).length > 200) return null
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!key || key.length > 300) return null
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1024 || value > 100_000_000) return null
    out[key] = value
  }
  return out
}

const COMPAT_FLAGS = [
  'streamUsage',
  'requireReasoning',
  'requireAssistantAfterTool',
  'requireFinishReason',
  'supportsPromptCacheKey',
  'requireSignature',
  'supportsEffortUpdates',
  'supportsSystemUpdates'
] as const

/** One model's compatibility override (strict, mirrors engine-bridge validation). */
export function sanitizeCompatibilityOverride(raw: unknown): ProviderCompatibility | null {
  if (!isRecord(raw)) return null
  const out: ProviderCompatibility = {}
  if (raw.maxTokensField !== undefined) {
    if (raw.maxTokensField !== 'max_tokens' && raw.maxTokensField !== 'max_completion_tokens') return null
    out.maxTokensField = raw.maxTokensField
  }
  if (raw.reasoningField !== undefined) {
    if (
      typeof raw.reasoningField !== 'string' ||
      !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(raw.reasoningField) ||
      ['role', 'content', 'refusal', 'tool_calls'].includes(raw.reasoningField.toLowerCase())
    ) {
      return null
    }
    out.reasoningField = raw.reasoningField
  }
  if (raw.cacheFormat !== undefined) {
    if (raw.cacheFormat !== 'anthropic' && raw.cacheFormat !== 'alibaba') return null
    out.cacheFormat = raw.cacheFormat
  }
  if (raw.mediaInput !== undefined) {
    if (raw.mediaInput !== 'assets' && raw.mediaInput !== 'state' && raw.mediaInput !== 'root') return null
    out.mediaInput = raw.mediaInput
  }
  for (const flag of COMPAT_FLAGS) {
    if (raw[flag] !== undefined) {
      if (typeof raw[flag] !== 'boolean') return null
      out[flag] = raw[flag] as boolean
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

/** Model id → compatibility override; absent/empty means no overrides. */
export function sanitizeModelCompatibility(raw: unknown): Record<string, ProviderCompatibility> | undefined | null {
  if (raw === undefined) return undefined
  if (!isRecord(raw) || Object.keys(raw).length > 200) return null
  const out: Record<string, ProviderCompatibility> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!key || key.length > 300) return null
    const parsed = sanitizeCompatibilityOverride(value)
    if (!parsed) return null
    out[key] = parsed
  }
  return out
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

/* ── Engine settings (Phase 8) ─────────────────────────────────────────────────── */

const SERVER_NAME = /^[A-Za-z_][a-zA-Z0-9_-]{0,63}$/
const MAX_ENGINE_HOOKS = 40
const MAX_ENGINE_SERVERS = 50

function booleanMap(value: unknown, maxKeys: number): Record<string, boolean> | null {
  if (!isRecord(value) || Object.keys(value).length > maxKeys) return null
  const out: Record<string, boolean> = {}
  for (const [key, raw] of Object.entries(value)) {
    if (!/^[A-Za-z0-9_.-]{1,120}$/.test(key)) return null
    if (typeof raw !== 'boolean') return null
    out[key] = raw
  }
  return out
}

/** One hook the desk wrote: an id, an event, a command to run, and whether it is on. */
export function sanitizeEngineHook(raw: unknown): EngineHookSpec | null {
  if (!isRecord(raw)) return null
  const id = trimmedString(raw.id, 120)
  const name = trimmedString(raw.name, 120)
  const command = trimmedString(raw.command, 4000)
  if (!id || !name || !command || id.includes(':')) return null
  if (typeof raw.event !== 'string' || !(ENGINE_HOOK_EVENTS as readonly string[]).includes(raw.event)) return null
  if (typeof raw.enabled !== 'boolean') return null
  const hook = {
    id,
    name,
    event: raw.event as EngineHookSpec['event'],
    command,
    enabled: raw.enabled
  } as EngineHookSpec
  if (raw.matcher !== undefined) {
    const matcher = trimmedString(raw.matcher, 200)
    if (!matcher) return null
    hook.matcher = matcher
  }
  if (raw.timeoutSeconds !== undefined) {
    const seconds = raw.timeoutSeconds
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 1 || seconds > 300) return null
    hook.timeoutSeconds = seconds
  }
  return hook
}

export function sanitizeMcpServer(raw: unknown): EngineMcpServer | null {
  if (!isRecord(raw)) return null
  const id = trimmedString(raw.id, 64)
  if (!id || !SERVER_NAME.test(id)) return null
  if (typeof raw.transport !== 'string' || !(MCP_TRANSPORTS as readonly string[]).includes(raw.transport)) return null
  if (typeof raw.enabled !== 'boolean') return null
  const command = raw.command === undefined ? null : trimmedString(raw.command, 1000)
  const url = raw.url === undefined ? null : trimmedString(raw.url, 1000)
  if (command === null && url === null) return null
  const transport = raw.transport as EngineMcpServer['transport']
  if (transport === 'stdio' && !command) return null
  if (transport !== 'stdio' && !(url ?? '').startsWith('http')) return null
  const server = { id, transport, enabled: raw.enabled } as EngineMcpServer
  if (command) server.command = command
  if (url) server.url = url
  if (raw.args !== undefined) {
    if (!Array.isArray(raw.args) || raw.args.length > 64) return null
    const args: string[] = []
    for (const arg of raw.args) {
      const text = typeof arg === 'string' ? arg.trim() : ''
      if (!text || text.length > 500) return null
      args.push(text)
    }
    server.args = args
  }
  if (raw.env !== undefined) {
    if (!Array.isArray(raw.env) || raw.env.length > 40) return null
    const pairs: { name: string; value: string }[] = []
    for (const entry of raw.env) {
      if (!isRecord(entry)) return null
      const name = trimmedString(entry.name, 200)
      if (!name || typeof entry.value !== 'string' || entry.value.length > 2000) return null
      pairs.push({ name, value: entry.value })
    }
    server.env = pairs
  }
  return server
}

export function sanitizeEngineMemory(raw: unknown): EngineMemorySettings | null {
  if (!isRecord(raw)) return null
  const { enabled, injectProjectMemory, consolidate } = raw
  if (typeof enabled !== 'boolean' || typeof injectProjectMemory !== 'boolean' || typeof consolidate !== 'boolean') {
    return null
  }
  return { enabled, injectProjectMemory, consolidate }
}

/**
 * Phase 9 browsing policy, mirroring `EnginePreferences.validatedBrowser`: a boolean and at most
 * 60 hostnames, each normalised (trimmed, lowercased) and deduped. One bad host refuses the whole
 * value — a half-saved allow-list is worse than none.
 */
export function sanitizeBrowserSettings(raw: unknown): BrowserSettings | null {
  if (!isRecord(raw)) return null
  if (typeof raw.enabled !== 'boolean') return null
  if (!Array.isArray(raw.allowedHosts) || raw.allowedHosts.length > MAX_BROWSER_HOSTS) return null
  const seen = new Set<string>()
  for (const entry of raw.allowedHosts) {
    const host = typeof entry === 'string' ? normalizedBrowserHost(entry) : null
    if (!host) return null
    seen.add(host)
  }
  return { enabled: raw.enabled, allowedHosts: [...seen].sort() }
}

/** Max per-app computer-use rules; keeps a hand-edited file bounded. */
export const MAX_COMPUTER_USE_APPS = 60

/** Validate a computer-use app policy: one allow/deny default and a bounded, deduped list. */
export function sanitizeComputerUseSettings(raw: unknown): ComputerUseSettings | null {
  if (!isRecord(raw)) return null
  if (raw.defaultAppAccess !== 'allow' && raw.defaultAppAccess !== 'deny') return null
  if (!Array.isArray(raw.apps) || raw.apps.length > MAX_COMPUTER_USE_APPS) return null
  const seen = new Set<string>()
  const apps: ComputerUseSettings['apps'] = []
  for (const entry of raw.apps) {
    if (!isRecord(entry)) return null
    const app = trimmedString(entry.app, 200)
    if (!app || (entry.access !== 'allow' && entry.access !== 'deny')) return null
    const key = app.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    apps.push({ app, access: entry.access })
  }
  return { defaultAppAccess: raw.defaultAppAccess, apps }
}

/** One project's engine settings; anything malformed drops the whole entry. */
export function sanitizeEngineSettings(raw: unknown): ProjectEngineSettings | null {
  if (!isRecord(raw)) return null
  const tools = raw.tools === undefined ? {} : booleanMap(raw.tools, 200)
  const skills = raw.skills === undefined ? {} : booleanMap(raw.skills, 400)
  if (!tools || !skills) return null
  const memory = raw.memory === undefined ? null : sanitizeEngineMemory(raw.memory)
  if (raw.memory !== undefined && !memory) return null
  const browser = raw.browser === undefined ? null : sanitizeBrowserSettings(raw.browser)
  if (raw.browser !== undefined && !browser) return null
  const computerUse = raw.computerUse === undefined ? null : sanitizeComputerUseSettings(raw.computerUse)
  if (raw.computerUse !== undefined && !computerUse) return null
  if (raw.hooks !== undefined && (!Array.isArray(raw.hooks) || raw.hooks.length > MAX_ENGINE_HOOKS)) return null
  if (raw.mcp !== undefined && (!Array.isArray(raw.mcp) || raw.mcp.length > MAX_ENGINE_SERVERS)) return null
  const hooks: EngineHookSpec[] = []
  for (const entry of raw.hooks ?? []) {
    const hook = sanitizeEngineHook(entry)
    if (!hook) return null
    hooks.push(hook)
  }
  const mcp: EngineMcpServer[] = []
  for (const entry of raw.mcp ?? []) {
    const server = sanitizeMcpServer(entry)
    if (!server) return null
    mcp.push(server)
  }
  return {
    tools,
    skills,
    hooks,
    mcp,
    memory: memory ?? { enabled: false, injectProjectMemory: true, consolidate: false },
    browser: browser ?? { enabled: false, allowedHosts: [] },
    computerUse: computerUse ?? { defaultAppAccess: 'allow', apps: [] }
  }
}

export function sanitizeEngineSettingsMap(raw: unknown): Record<string, ProjectEngineSettings> {
  const out: Record<string, ProjectEngineSettings> = {}
  if (!isRecord(raw)) return out
  for (const [key, value] of Object.entries(raw)) {
    const root = sanitizeAbsolutePath(key, 1000)
    if (!root) continue
    const settings = sanitizeEngineSettings(value)
    if (settings) out[root] = settings
  }
  return out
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
  const redactedSubject = subject ? redactSecrets(subject) : null
  const redactedReason = reason ? redactSecrets(reason) : null
  const projectRoot = sanitizeAbsolutePath(raw.projectRoot, 1000)
  if (!id || !timestamp || !tool || !redactedSubject || !redactedReason || !projectRoot) return null
  if (!Number.isFinite(Date.parse(timestamp))) return null
  if (raw.outcome !== 'denied' && raw.outcome !== 'ask_denied') return null
  const entry: BlockedEntry = {
    id,
    timestamp,
    tool,
    subject: redactedSubject,
    outcome: raw.outcome,
    reason: redactedReason,
    projectRoot
  }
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

/* ── Browse log (Phase 9) ─────────────────────────────────────────────────────── */

const MAX_BROWSE = 500

/** One `browser.visit` as the desk logs it: the event plus the project folder and chat it ran in. */
export function sanitizeBrowserVisitEntry(raw: unknown): BrowserVisitEntry | null {
  if (!isRecord(raw)) return null
  const id = trimmedString(raw.id, 120)
  const timestamp = trimmedString(raw.timestamp, 60)
  const projectRoot = sanitizeAbsolutePath(raw.projectRoot, 1000)
  const host = trimmedString(raw.host, 253)
  if (!id || !timestamp || !projectRoot || !host) return null
  if (!Number.isFinite(Date.parse(timestamp))) return null
  if (typeof raw.url !== 'string' || raw.url.length > 2000) return null
  const url = raw.url.trim()
  if (!/^https?:\/\//i.test(url)) return null
  if (typeof raw.title !== 'string' || raw.title.length > 300) return null
  if (typeof raw.ok !== 'boolean') return null
  const entry: BrowserVisitEntry = {
    id,
    timestamp,
    projectRoot,
    url,
    host: host.toLowerCase(),
    title: raw.title.trim(),
    ok: raw.ok
  }
  if (raw.sessionId !== undefined) {
    const sessionId = sanitizeSessionId(raw.sessionId)
    if (!sessionId) return null
    entry.sessionId = sessionId
  }
  if (raw.detail !== undefined) {
    const detail = trimmedString(raw.detail, 500)
    if (!detail) return null
    entry.detail = detail
  }
  return entry
}

/** A project's browse log, newest first — a bad row is dropped, not the whole file. */
export function sanitizeBrowserLog(raw: unknown): BrowserVisitEntry[] {
  if (!Array.isArray(raw)) return []
  const out: BrowserVisitEntry[] = []
  for (const item of raw.slice(0, MAX_BROWSE)) {
    const entry = sanitizeBrowserVisitEntry(item)
    if (entry) out.push(entry)
  }
  return out
}
