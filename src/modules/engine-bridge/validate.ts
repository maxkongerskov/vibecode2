// IPC input validation for the engine bridge. Everything that crosses from the
// renderer is narrowed to the protocol/v0 shapes here before it reaches the sidecar.
import type {
  ApprovalDecision,
  BackendConfig,
  ExecutionMode,
  ModelSpec,
  PatchDecision,
  PermissionRule,
  ThinkingEffort
} from '@modules/protocol'
import type { EngineCommand, EngineStartInput } from './host'
import { BACKENDS } from './models'

const KINDS: ReadonlySet<string> = new Set(BACKENDS.map((backend) => backend.kind))
const PERMISSIONS = new Set(['plan', 'build', 'edit', 'yolo'])
const EFFORTS = new Set(['off', 'low', 'medium', 'high', 'max'])
const DECISIONS = new Set(['once', 'always', 'never', 'deny'])
const PATCH_DECISIONS = new Set(['acceptAll', 'rejectAll'])
const RULE_KINDS = new Set(['deny', 'ask', 'allow'])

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
  const baseURL = value.baseURL
  if (baseURL !== undefined) {
    const url = nonEmptyString(baseURL, 400)
    if (!url) return null
    return { kind: kind as BackendConfig['kind'], baseURL: url }
  }
  return { kind: kind as BackendConfig['kind'] }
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
  if (value.supportsTools !== undefined) {
    if (typeof value.supportsTools !== 'boolean') return null
    spec.supportsTools = value.supportsTools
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

export function sanitizeStartInput(value: unknown): EngineStartInput | null {
  if (!isRecord(value)) return null
  const sessionId = nonEmptyString(value.sessionId, 120)
  const projectRoot = nonEmptyString(value.projectRoot, 1000)
  const backendConfig = backend(value.backend)
  const model = modelSpec(value.model)
  const mode = permission(value.permission)
  if (!sessionId || !projectRoot || !projectRoot.startsWith('/') || !backendConfig || !model || !mode) return null
  const input: EngineStartInput = { sessionId, projectRoot, backend: backendConfig, model, permission: mode }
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
  return input
}

export function sanitizeCommand(value: unknown): EngineCommand | null {
  if (!isRecord(value)) return null
  switch (value.type) {
    case 'user.message': {
      const text = nonEmptyString(value.text, 200_000)
      return text ? { type: 'user.message', text } : null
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
    case 'cancel':
      return { type: 'cancel' }
    case 'close':
      return { type: 'close' }
    default:
      return null
  }
}
