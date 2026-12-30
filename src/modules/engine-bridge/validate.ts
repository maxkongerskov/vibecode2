// IPC input validation for the engine bridge. Everything that crosses from the
// renderer is narrowed to the protocol/v0 shapes here before it reaches the sidecar.
import {
  type ApprovalDecision,
  type BackendConfig,
  type BackendKind,
  type BrowserSettings,
  type EngineSettings,
  type ExecutionMode,
  type HookSpec,
  type MCPServerSpec,
  type ModelSpec,
  type PatchDecision,
  type PermissionRule,
  type ThinkingEffort,
  MAX_BROWSER_HOSTS,
  normalizedBrowserHost,
  sanitizeUserAttachments,
  validateBackendURL
} from '@modules/protocol'
import type { EngineCommand, EngineStartInput } from './host'
import { BACKENDS } from './models'

const KINDS: ReadonlySet<string> = new Set(BACKENDS.map((backend) => backend.kind))
const PERMISSIONS = new Set(['plan', 'build', 'edit', 'yolo', 'ask', 'approve', 'auto', 'full'])
const EFFORTS = new Set(['off', 'low', 'medium', 'high', 'max'])
const DECISIONS = new Set(['once', 'always', 'never', 'deny'])
const PATCH_DECISIONS = new Set(['acceptAll', 'rejectAll'])
const RULE_KINDS = new Set(['deny', 'ask', 'allow'])
const HOOK_EVENTS = new Set(['sessionStart', 'userPromptSubmit', 'preToolUse', 'postToolUse', 'stop'])
const MCP_TRANSPORTS = new Set(['stdio', 'http', 'sse'])
const SERVER_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,80}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown, max = 2000): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max) return null
  return trimmed
}

function permission(value: unknown): ExecutionMode | undefined {
  return typeof value === 'string' && PERMISSIONS.has(value) ? (value as ExecutionMode) : undefined
}

function effort(value: unknown): ThinkingEffort | undefined {
  return typeof value === 'string' && EFFORTS.has(value) ? (value as ThinkingEffort) : undefined
}

function backend(value: unknown): BackendConfig | null {
  if (!isRecord(value)) return null
  const kind = value.kind
  if (typeof kind !== 'string' || !KINDS.has(kind)) return null
  // A bearer key is main's to attach, after this sanitizer has run (it comes from the desk's own
  // key file). The renderer asking for one is refused here so a surface bug can never smuggle a
  // key into the sidecar.
  if (value.apiKey !== undefined) return null
  const baseURL = value.baseURL
  if (baseURL !== undefined) {
    const url = nonEmptyString(baseURL, 400)
    if (!url) return null
    if (!validateBackendURL(url, kind as BackendKind).ok) return null
    return { kind: kind as BackendConfig['kind'], baseURL: url }
  }
  if (kind === 'custom') return null
  return { kind: kind as BackendConfig['kind'] }
}

const MAX_TOKENS_FIELDS = new Set(['max_tokens', 'max_completion_tokens'])
const RESERVED_REASONING_FIELDS = new Set(['role', 'content', 'refusal', 'tool_calls'])
const REASONING_FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

function compatibility(value: unknown): ModelSpec['compatibility'] | null {
  if (value === undefined) return undefined
  if (!isRecord(value)) return null
  const out: NonNullable<ModelSpec['compatibility']> = {}
  if (value.maxTokensField !== undefined) {
    if (typeof value.maxTokensField !== 'string' || !MAX_TOKENS_FIELDS.has(value.maxTokensField)) return null
    out.maxTokensField = value.maxTokensField
  }
  if (value.reasoningField !== undefined) {
    if (
      typeof value.reasoningField !== 'string' ||
      !REASONING_FIELD.test(value.reasoningField) ||
      RESERVED_REASONING_FIELDS.has(value.reasoningField.toLowerCase())
    ) {
      return null
    }
    out.reasoningField = value.reasoningField
  }
  if (value.cacheFormat !== undefined) {
    if (typeof value.cacheFormat !== 'string' || !['anthropic', 'alibaba'].includes(value.cacheFormat)) return null
    out.cacheFormat = value.cacheFormat
  }
  if (value.mediaInput !== undefined) {
    if (typeof value.mediaInput !== 'string' || !['assets', 'state', 'root'].includes(value.mediaInput)) return null
    out.mediaInput = value.mediaInput
  }
  for (const flag of [
    'streamUsage',
    'requireReasoning',
    'requireAssistantAfterTool',
    'requireFinishReason',
    'supportsPromptCacheKey',
    'requireSignature',
    'supportsEffortUpdates',
    'supportsSystemUpdates'
  ] as const) {
    if (value[flag] !== undefined) {
      if (typeof value[flag] !== 'boolean') return null
      out[flag] = value[flag] as boolean
    }
  }
  return out
}

function modelSpec(value: unknown): ModelSpec | null {
  if (!isRecord(value)) return null
  const id = nonEmptyString(value.id, 300)
  if (!id) return null
  const spec: ModelSpec = { id }
  if (value.displayName !== undefined) {
    const displayName = nonEmptyString(value.displayName, 300)
    if (!displayName) return null
    spec.displayName = displayName
  }
  if (value.contextLength !== undefined) {
    const n = value.contextLength
    if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return null
    spec.contextLength = n
  }
  if (value.parameterCountB !== undefined) {
    const n = value.parameterCountB
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > 100_000) return null
    spec.parameterCountB = n
  }
  for (const flag of ['supportsTools', 'supportsThinking', 'supportsVision'] as const) {
    if (value[flag] !== undefined) {
      if (typeof value[flag] !== 'boolean') return null
      spec[flag] = value[flag] as boolean
    }
  }
  if (value.family !== undefined) {
    const family = nonEmptyString(value.family, 80)
    if (!family) return null
    spec.family = family
  }
  if (value.quantization !== undefined) {
    const quantization = nonEmptyString(value.quantization, 64)
    if (!quantization) return null
    spec.quantization = quantization
  }
  if (value.compatibility !== undefined) {
    const parsed = compatibility(value.compatibility)
    if (!parsed) return null
    spec.compatibility = parsed
  }
  return spec
}

function optionalText(value: unknown, max = 400): string | undefined | null {
  if (value === undefined) return undefined
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max) return null
  return trimmed
}

/** Narrow one AgentCore permissions.json rule. Requires a kind and at least one criterion. */
export function sanitizeRule(value: unknown): PermissionRule | null {
  if (!isRecord(value)) return null
  if (typeof value.kind !== 'string' || !RULE_KINDS.has(value.kind)) return null
  const rule: PermissionRule = { kind: value.kind as PermissionRule['kind'] }
  const fields = ['tool', 'commandContains', 'ruleContent', 'commandPrefix', 'host', 'domain'] as const
  let criterion = false
  for (const field of fields) {
    const text = optionalText(value[field])
    if (text === null) return null
    if (text !== undefined) {
      ;(rule as unknown as Record<string, unknown>)[field] = text
      criterion = true
    }
  }
  if (!criterion) return null
  return rule
}

export function sanitizeRules(value: unknown): PermissionRule[] | null {
  if (!Array.isArray(value) || value.length > 200) return null
  const rules: PermissionRule[] = []
  for (const item of value) {
    const rule = sanitizeRule(item)
    if (!rule) return null
    rules.push(rule)
  }
  return rules
}

/* ── Engine settings (Phase 8) ─────────────────────────────────────────────────── */

function flag(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function sanitizeToolToggles(value: unknown): EngineSettings['tools'] | null {
  if (!Array.isArray(value) || value.length > 200) return null
  const out: NonNullable<EngineSettings['tools']> = []
  for (const item of value) {
    if (!isRecord(item)) return null
    const name = nonEmptyString(item.name, 80)
    const enabled = flag(item.enabled)
    if (!name || !TOOL_NAME.test(name) || enabled === null) return null
    out.push({ name, enabled })
  }
  return out
}

function sanitizeSkillToggles(value: unknown): EngineSettings['skills'] | null {
  if (!Array.isArray(value) || value.length > 200) return null
  const out: NonNullable<EngineSettings['skills']> = []
  for (const item of value) {
    if (!isRecord(item)) return null
    const id = nonEmptyString(item.id, 120)
    const enabled = flag(item.enabled)
    if (!id || enabled === null) return null
    out.push({ id, enabled })
  }
  return out
}

/** One hook the desk runs. The sidecar writes these into its own hooks file. */
export function sanitizeHook(value: unknown): HookSpec | null {
  if (!isRecord(value)) return null
  const id = nonEmptyString(value.id, 120)
  const name = nonEmptyString(value.name, 120)
  const command = nonEmptyString(value.command, 4000)
  if (!id || !name || !command || id.includes(':')) return null
  if (typeof value.event !== 'string' || !HOOK_EVENTS.has(value.event)) return null
  const enabled = flag(value.enabled)
  if (enabled === null) return null
  const hook: HookSpec = {
    id,
    name,
    event: value.event as HookSpec['event'],
    command,
    enabled
  }
  if (value.matcher !== undefined) {
    const matcher = optionalText(value.matcher, 200)
    if (matcher === null) return null
    if (matcher !== undefined) hook.matcher = matcher
  }
  if (value.timeoutSeconds !== undefined) {
    const seconds = value.timeoutSeconds
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 1 || seconds > 300) return null
    hook.timeoutSeconds = seconds
  }
  return hook
}

function sanitizeMcpServers(value: unknown): EngineSettings['mcp'] | null {
  if (!Array.isArray(value) || value.length > 50) return null
  const out: NonNullable<EngineSettings['mcp']> = []
  for (const item of value) {
    if (!isRecord(item)) return null
    const id = nonEmptyString(item.id, 64)
    if (!id || !SERVER_NAME.test(id)) return null
    if (typeof item.transport !== 'string' || !MCP_TRANSPORTS.has(item.transport)) return null
    const enabled = flag(item.enabled)
    if (enabled === null) return null
    const command = optionalText(item.command, 1000)
    const url = optionalText(item.url, 1000)
    if (command === null || url === null) return null
    if (item.transport === 'stdio' && !command) return null
    if (item.transport !== 'stdio' && !(url ?? '').startsWith('http')) return null
    const server: MCPServerSpec = {
      id,
      transport: item.transport as MCPServerSpec['transport'],
      enabled
    }
    if (command) server.command = command
    if (url) server.url = url
    if (item.args !== undefined) {
      if (!Array.isArray(item.args) || item.args.length > 64) return null
      const args: string[] = []
      for (const arg of item.args) {
        const text = typeof arg === 'string' ? arg.trim() : ''
        if (!text || text.length > 500) return null
        args.push(text)
      }
      server.args = args
    }
    if (item.env !== undefined) {
      if (!Array.isArray(item.env) || item.env.length > 40) return null
      const pairs: { name: string; value: string }[] = []
      for (const entry of item.env) {
        if (!isRecord(entry)) return null
        const name = nonEmptyString(entry.name, 200)
        if (!name || typeof entry.value !== 'string' || entry.value.length > 2000) return null
        pairs.push({ name, value: entry.value })
      }
      server.env = pairs
    }
    out.push(server)
  }
  return out
}

/**
 * One engine-settings patch from the renderer. Tools and skill switches are patches;
 * hooks, MCP servers and memory replace what the desk holds.
 */
export function sanitizeEngineSettings(value: unknown): EngineSettings | null {
  if (!isRecord(value)) return null
  const settings: EngineSettings = {}
  if (value.tools !== undefined) {
    const tools = sanitizeToolToggles(value.tools)
    if (!tools) return null
    settings.tools = tools
  }
  if (value.skills !== undefined) {
    const skills = sanitizeSkillToggles(value.skills)
    if (!skills) return null
    settings.skills = skills
  }
  if (value.hooks !== undefined) {
    if (!Array.isArray(value.hooks) || value.hooks.length > 40) return null
    const hooks: HookSpec[] = []
    for (const item of value.hooks) {
      const hook = sanitizeHook(item)
      if (!hook) return null
      hooks.push(hook)
    }
    settings.hooks = hooks
  }
  if (value.mcp !== undefined) {
    const mcp = sanitizeMcpServers(value.mcp)
    if (!mcp) return null
    settings.mcp = mcp
  }
  if (value.memory !== undefined) {
    if (!isRecord(value.memory)) return null
    const enabled = flag(value.memory.enabled)
    const inject = flag(value.memory.injectProjectMemory)
    const consolidate = flag(value.memory.consolidate)
    if (enabled === null || inject === null || consolidate === null) return null
    settings.memory = { enabled, injectProjectMemory: inject, consolidate }
  }
  if (value.browser !== undefined) {
    if (!isRecord(value.browser)) return null
    const enabled = flag(value.browser.enabled)
    if (enabled === null) return null
    const allowedHosts: string[] = []
    if (value.browser.allowedHosts !== undefined) {
      if (!Array.isArray(value.browser.allowedHosts) || value.browser.allowedHosts.length > MAX_BROWSER_HOSTS) {
        return null
      }
      for (const raw of value.browser.allowedHosts) {
        if (typeof raw !== 'string') return null
        const host = normalizedBrowserHost(raw)
        if (!host) return null
        if (!allowedHosts.includes(host)) allowedHosts.push(host)
      }
      allowedHosts.sort()
    }
    const browser: BrowserSettings = { enabled, allowedHosts }
    settings.browser = browser
  }
  if (
    settings.tools === undefined &&
    settings.skills === undefined &&
    settings.hooks === undefined &&
    settings.mcp === undefined &&
    settings.memory === undefined &&
    settings.browser === undefined
  ) {
    return null
  }
  return settings
}

export function sanitizeStartInput(value: unknown): EngineStartInput | null {
  if (!isRecord(value)) return null
  const sessionId = nonEmptyString(value.sessionId, 120)
  const projectRoot = nonEmptyString(value.projectRoot, 1000)
  const backendConfig = backend(value.backend)
  const model = modelSpec(value.model)
  const mode = permission(value.permission)
  if (!sessionId || !projectRoot || !projectRoot.startsWith('/') || !backendConfig || !model || !mode) return null
  const input: EngineStartInput = { sessionId, projectRoot, backend: backendConfig, model, permission: mode }
  if (value.sandbox !== undefined) {
    if (typeof value.sandbox !== 'boolean') return null
    input.sandbox = value.sandbox
  }
  if (value.effort !== undefined) {
    const effortValue = effort(value.effort)
    if (effortValue === undefined) return null
    input.effort = effortValue
  }
  if (value.rules !== undefined) {
    const rules = sanitizeRules(value.rules)
    if (!rules) return null
    input.rules = rules
  }
  if (value.engine !== undefined) {
    const engine = sanitizeEngineSettings(value.engine)
    if (!engine) return null
    input.engine = engine
  }
  if (value.chatKey !== undefined) {
    const chatKey = nonEmptyString(value.chatKey, 120)
    if (!chatKey) return null
    input.chatKey = chatKey
  }
  if (value.history !== undefined) {
    if (typeof value.history !== 'string' || value.history.length > 25_000_000) return null
    input.history = value.history
  }
  if (value.mainCheckout !== undefined) {
    if (value.mainCheckout === null) {
      input.mainCheckout = null
    } else {
      const checkout = nonEmptyString(value.mainCheckout, 1000)
      if (!checkout || !checkout.startsWith('/')) return null
      input.mainCheckout = checkout
    }
  }
  return input
}

export function sanitizeCommand(value: unknown): EngineCommand | null {
  if (!isRecord(value)) return null
  let chatKey: string | undefined
  if (value.chatKey !== undefined) {
    if (typeof value.chatKey !== 'string') return null
    const key = nonEmptyString(value.chatKey, 120)
    if (!key) return null
    chatKey = key
  }
  const parsed = parseCommand(value)
  if (!parsed) return null
  if (parsed.type === 'turn.resume' && !chatKey) return null
  return chatKey ? ({ ...parsed, chatKey } as EngineCommand) : parsed
}

function parseCommand(value: Record<string, unknown>): EngineCommand | null {
  switch (value.type) {
    case 'turn.resume': {
      const turnId = value.turnId
      return typeof turnId === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(turnId)
        ? { type: 'turn.resume', turnId } : null
    }
    case 'user.message': {
      const text = nonEmptyString(value.text, 200_000)
      if (!text) return null
      let displayText: string | undefined
      if (value.displayText !== undefined) {
        if (typeof value.displayText !== 'string' || value.displayText.length > 20_000) return null
        if (value.displayText.trim()) displayText = value.displayText
      }
      let images: string[] | undefined
      if (value.images !== undefined) {
        if (!Array.isArray(value.images) || value.images.length > 4) return null
        const cleaned = value.images.map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
        if (cleaned.some((entry) => !entry || entry.length > 4000)) return null
        images = cleaned
      }
      let attachments: ReturnType<typeof sanitizeUserAttachments> = null
      if (value.attachments !== undefined) {
        attachments = sanitizeUserAttachments(value.attachments)
        if (attachments === null) return null
      }
      return {
        type: 'user.message',
        text,
        ...(displayText !== undefined ? { displayText } : {}),
        ...(images !== undefined ? { images } : {}),
        ...(attachments && attachments.length > 0 ? { attachments } : {})
      }
    }
    case 'user.steer': {
      const text = nonEmptyString(value.text, 200_000)
      return text ? { type: 'user.steer', text } : null
    }
    case 'mode.set': {
      const permissionValue = value.permission === undefined ? undefined : permission(value.permission)
      const effortValue = value.effort === undefined ? undefined : effort(value.effort)
      if (value.permission !== undefined && permissionValue === undefined) return null
      if (value.effort !== undefined && effortValue === undefined) return null
      if (permissionValue === undefined && effortValue === undefined) return null
      return {
        type: 'mode.set',
        ...(permissionValue !== undefined ? { permission: permissionValue } : {}),
        ...(effortValue !== undefined ? { effort: effortValue } : {})
      }
    }
    case 'model.set': {
      const model = value.model === undefined ? undefined : modelSpec(value.model)
      const backendValue = value.backend === undefined ? undefined : backend(value.backend)
      if (value.model !== undefined && model === null) return null
      if (value.backend !== undefined && backendValue === null) return null
      if (model === undefined && backendValue === undefined) return null
      return {
        type: 'model.set',
        ...(model !== undefined && model !== null ? { model } : {}),
        ...(backendValue !== undefined && backendValue !== null ? { backend: backendValue } : {})
      }
    }
    case 'approval.decision': {
      const requestId = nonEmptyString(value.requestId, 80)
      const decision = value.decision
      if (!requestId || typeof decision !== 'string' || !DECISIONS.has(decision)) return null
      return { type: 'approval.decision', requestId, decision: decision as ApprovalDecision }
    }
    case 'question.answer': {
      const requestId = nonEmptyString(value.requestId, 80)
      const answer = nonEmptyString(value.answer, 20_000)
      return requestId && answer ? { type: 'question.answer', requestId, answer } : null
    }
    case 'patch.decision': {
      const requestId = nonEmptyString(value.requestId, 80)
      const decision = value.decision
      if (!requestId || typeof decision !== 'string' || !PATCH_DECISIONS.has(decision)) return null
      return { type: 'patch.decision', requestId, decision: decision as PatchDecision }
    }
    case 'permissions.set': {
      const rules = sanitizeRules(value.rules)
      return rules ? { type: 'permissions.set', rules } : null
    }
    case 'capabilities.inspect':
      return { type: 'capabilities.inspect' }
    case 'settings.update': {
      const settings = sanitizeEngineSettings(value.settings)
      return settings ? { type: 'settings.update', settings } : null
    }
    case 'context.compact': {
      if (value.focus === undefined) return { type: 'context.compact' }
      const focus = nonEmptyString(value.focus, 4000)
      return focus ? { type: 'context.compact', focus } : null
    }
    case 'checkpoint.list':
      return { type: 'checkpoint.list' }
    case 'checkpoint.restore': {
      let turnId: string | undefined
      if (value.turnId !== undefined) {
        const parsed = nonEmptyString(value.turnId, 120)
        if (!parsed) return null
        turnId = parsed
      }
      let rewind: boolean | undefined
      if (value.rewind !== undefined) {
        if (typeof value.rewind !== 'boolean') return null
        if (value.rewind) rewind = true
      }
      return {
        type: 'checkpoint.restore',
        ...(turnId ? { turnId } : {}),
        ...(rewind ? { rewind: true } : {})
      }
    }
    case 'jobs.list':
      return { type: 'jobs.list' }
    case 'jobs.kill': {
      const taskId = nonEmptyString(value.taskId, 200)
      return taskId ? { type: 'jobs.kill', taskId } : null
    }
    case 'cancel':
      return { type: 'cancel' }
    case 'close':
      return { type: 'close' }
    default:
      return null
  }
}
