// Model discovery for the local backends (Ollama, Unsloth Studio, LM Studio, EXO, oMLX,
// custom /v1). Lists the active backend's /v1/models and resolves context length from
// advertised metadata with AgentCore's ModelContextLengthResolver rules — never invents
// a window when the server and the catalog both say nothing.
import { CLOUD_PROVIDERS, validateBackendURL, type BackendKind } from '@modules/protocol'
import {
  advertisedReasoningProfile,
  catalogContextLength,
  lookupModelCatalog,
  type ModelCatalogProfile,
  type ModelReasoningProfile
} from './model-catalog'

export interface BackendDefaults {
  kind: BackendKind
  label: string
  /** Default OpenAI-compatible base URL (includes /v1); custom has none. */
  baseURL?: string
}

/** Local servers mirror AgentCore's defaults; cloud providers are OpenAI-compatible APIs. */
export const BACKENDS: BackendDefaults[] = [
  { kind: 'ollama', label: 'Ollama', baseURL: 'http://127.0.0.1:11434/v1' },
  { kind: 'unslothStudio', label: 'Unsloth Studio', baseURL: 'http://127.0.0.1:8888/v1' },
  { kind: 'lmStudio', label: 'LM Studio', baseURL: 'http://127.0.0.1:1234/v1' },
  { kind: 'exo', label: 'EXO', baseURL: 'http://127.0.0.1:52415/v1' },
  { kind: 'omlx', label: 'oMLX', baseURL: 'http://127.0.0.1:8080/v1' },
  { kind: 'custom', label: 'Custom' },
  ...CLOUD_PROVIDERS.map((provider) => ({
    kind: provider.kind,
    label: provider.label,
    baseURL: provider.baseURL
  }))
]

export interface ProbedModel {
  id: string
  displayName?: string
  /** Resolved context window: API-advertised metadata first, then the catalog table, else absent. */
  contextLength?: number
  /** A bundled fallback can be overridden; a server-advertised limit takes precedence. */
  contextFromCatalog?: boolean
  parameterCountB?: number
  supportsTools?: boolean
  /** Model capabilities advertised by the native local runtime (Ollama / LM Studio). */
  supportsThinking?: boolean
  supportsVision?: boolean
  family?: string
  quantization?: string
  /** Runtime hint discovered from the server's model metadata (e.g. "vllm"). */
  runtime?: string
  /** Whether the provider advertises this model as currently loaded/resident. */
  loaded?: boolean
  /** Detailed models.dev-style capability profile (catalog + runtime). */
  profile?: ModelCatalogProfile
}

export interface ModelsProbe {
  ok: boolean
  /** Normalized base URL actually probed (or the raw input when it was invalid). */
  baseURL: string
  models: ProbedModel[]
  latencyMs: number
  probedAt: number
  error?: string
  /** True when an outage fell back to the last-good model inventory. */
  stale?: boolean
  /** Timestamp of the cached inventory when `stale` is true. */
  cachedAt?: number
}

export interface ProbeOptions {
  timeoutMs?: number
  fetchImpl?: typeof fetch
  /**
   * Sent as `Authorization: Bearer …`. Some local servers demand it even on loopback — Unsloth
   * Studio answers `/v1/models` with 401 `Not authenticated` without one — so a probe without a key
   * is not evidence the backend is down, only evidence it wants a key.
   */
  apiKey?: string
  /** Which provider kind the URL belongs to; cloud kinds may use their own public host. */
  kind?: BackendKind
}

/**
 * Normalize a user-entered base URL: allow http/https only, strip query/hash/trailing
 * slashes, append /v1 when missing for local servers (the protocol's BackendConfig.baseURL
 * includes /v1); cloud providers keep their own API path.
 */
export function normalizeBaseURL(raw: string, kind?: BackendKind): string | null {
  return validateBackendURL(raw, kind).baseURL ?? null
}

/** Why a base URL is refused (null when it is usable for the provider kind). */
export function backendURLProblem(raw: string, kind?: BackendKind): string | null {
  const verdict = validateBackendURL(raw, kind)
  return verdict.ok ? null : (verdict.reason ?? 'Not a usable backend URL.')
}

export function modelsEndpoint(baseURL: string): string {
  return `${baseURL.replace(/\/+$/, '')}/models`
}

function advertisedMax(...candidates: Array<number | undefined>): number | undefined {
  let best: number | undefined
  for (const candidate of candidates) {
    if (candidate === undefined || !Number.isFinite(candidate) || candidate <= 0) continue
    const n = Math.trunc(candidate)
    if (n <= 0) continue
    best = best === undefined ? n : Math.max(best, n)
  }
  return best
}

function intField(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.trunc(value)
    if (typeof value === 'string' && /^\d+$/.test(value) && Number(value) > 0) return Number(value)
  }
  return undefined
}

/** Extract the advertised window from a /v1/models item (mirrors ModelContextLengthResolver.fromAPIItem). */
export function advertisedContextLength(item: Record<string, unknown>): number | undefined {
  const direct = advertisedMax(
    intField(item, ['native_context_length', 'nativeContextLength']),
    intField(item, ['max_context_length', 'maxContextLength']),
    intField(item, ['context_length', 'contextLength']),
    intField(item, ['max_model_len', 'maxModelLen']),
    intField(item, ['inputTokenLimit', 'input_token_limit'])
  )
  if (direct !== undefined) return direct
  const meta = item['metadata']
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    return advertisedContextLength(meta as Record<string, unknown>)
  }
  return undefined
}

/** Known catalog windows for ids that omit /v1/models metadata (never invents others). */
export function knownContextLength(modelId: string): number | undefined {
  return catalogContextLength(modelId)
}

/** Fill missing model metadata from the compatibility catalog; runtime values win. */
function applyCatalogDefaults(model: ProbedModel): void {
  const catalog = lookupModelCatalog(model.id)
  const advertised = model.profile
  if (!catalog && !advertised) return
  if (model.contextLength === undefined && catalog?.contextLength !== undefined) {
    model.contextLength = catalog.contextLength
    model.contextFromCatalog = true
  }
  if (model.parameterCountB === undefined && catalog?.parameterCountB !== undefined) {
    model.parameterCountB = catalog.parameterCountB
  }
  if (model.supportsThinking === undefined) {
    if (advertised?.reasoning) model.supportsThinking = advertised.supportsThinking ?? true
    else if (catalog?.supportsThinking !== undefined) model.supportsThinking = catalog.supportsThinking
  }
  if (model.supportsVision === undefined && catalog?.supportsVision !== undefined) {
    model.supportsVision = catalog.supportsVision
  }
  if (model.family === undefined && catalog?.family !== undefined) {
    model.family = catalog.family
  }
  // Merge runtime-known fields over the catalog profile so the UI can show detailed
  // limits/reasoning/sampling metadata. Never expose undefined catalog fields.
  model.profile = {
    ...catalog,
    ...(advertised ?? {}),
    ...(model.contextLength !== undefined ? { contextLength: model.contextLength } : {}),
    ...(model.parameterCountB !== undefined ? { parameterCountB: model.parameterCountB } : {}),
    ...(model.supportsTools !== undefined ? { supportsTools: model.supportsTools } : {}),
    ...(model.supportsThinking !== undefined ? { supportsThinking: model.supportsThinking } : {}),
    ...(model.supportsVision !== undefined ? { supportsVision: model.supportsVision } : {}),
    ...(model.family !== undefined ? { family: model.family } : {}),
    ...(model.quantization !== undefined ? { quantization: model.quantization } : {})
  }
}

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** Read native capability blocks (Unsloth Studio / LM Studio / generic OpenAI-compatible). */
function parseCapabilityMetadata(item: Record<string, unknown>): {
  tools?: boolean
  vision?: boolean
  thinking?: boolean
  reasoning?: ModelReasoningProfile
} {
  const caps = recordValue(item['capabilities']) ?? recordValue(item['capability'])
  const reasoningBlock = caps ? recordValue(caps['reasoning']) : undefined
  const tools =
    booleanValue(item['supports_tools']) ??
    booleanValue(item['supportsTools']) ??
    booleanValue(caps?.['tools']) ??
    booleanValue(caps?.['trained_for_tool_use'])
  const vision =
    booleanValue(item['supports_vision']) ??
    booleanValue(item['supportsVision']) ??
    booleanValue(caps?.['vision'])
  const thinking =
    booleanValue(item['supports_thinking']) ??
    booleanValue(item['supportsThinking']) ??
    booleanValue(caps?.['supports_thinking']) ??
    booleanValue(caps?.['supportsThinking']) ??
    booleanValue(caps?.['reasoning']) ??
    (reasoningBlock ? true : undefined) ??
    booleanValue(caps?.['supports_reasoning'])
  const levelSource =
    caps?.['reasoning_effort_levels'] ??
    reasoningBlock?.['levels'] ??
    reasoningBlock?.['effort_levels'] ??
    reasoningBlock?.['allowed_options']
  const defaultSource =
    caps?.['reasoning_effort_default'] ??
    reasoningBlock?.['default'] ??
    reasoningBlock?.['defaultLevel']
  const alwaysOnSource = caps?.['reasoning_always_on'] ?? reasoningBlock?.['always_on']
  const reasoning =
    thinking === false
      ? undefined
      : advertisedReasoningProfile({
          levels: levelSource,
          defaultLevel: defaultSource,
          alwaysOn: booleanValue(alwaysOnSource)
        })
  return { tools, vision, thinking, reasoning }
}

/** Embedding-only models are never useful in the chat picker, regardless of runtime. */
export function isEmbeddingModelId(modelId: string): boolean {
  const id = modelId.trim().toLowerCase()
  if (!id) return false
  return /(^|[-_/.])(embed|embedding|embeddings|nomic-embed|text-embed|bge-|e5-|gte-|snowflake-arctic-embed)/.test(id)
}

/** API-advertised value first; catalog known only when the server sent nothing. */
export function resolveContextLength(modelId: string, apiValue: number | undefined): number | undefined {
  if (apiValue !== undefined && apiValue > 0) return apiValue
  return knownContextLength(modelId)
}

/** Read a provider's loaded/resident hint without inventing one when it is absent. */
function loadedFlagFromItem(item: Record<string, unknown>): boolean | undefined {
  if (typeof item['loaded'] === 'boolean') return item['loaded']
  const status = item['status']
  if (status && typeof status === 'object' && !Array.isArray(status)) {
    const value = (status as Record<string, unknown>)['value']
    if (typeof value === 'string') {
      const lower = value.trim().toLowerCase()
      if (lower === 'loaded') return true
      if (lower === 'unloaded' || lower === 'not-loaded' || lower === 'not loaded') return false
    }
  }
  if (typeof item['state'] === 'string') {
    const lower = item['state'].trim().toLowerCase()
    if (lower === 'loaded' || lower === 'ready') return true
    if (lower === 'unloaded' || lower === 'not-loaded' || lower === 'not loaded') return false
  }
  if (Array.isArray(item['loaded_instances'])) return item['loaded_instances'].length > 0
  return undefined
}

/** Parse a /v1/models JSON body into model records. Accepts `{ data: [...] }` or an array. */
export function parseModelsResponse(json: unknown): ProbedModel[] {
  const list = Array.isArray(json)
    ? json
    : json && typeof json === 'object' && Array.isArray((json as { data?: unknown }).data)
      ? ((json as { data: unknown[] }).data ?? [])
      : []
  const seen = new Set<string>()
  const models: ProbedModel[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const rawId = item['id']
    if (typeof rawId !== 'string') continue
    const id = rawId.trim()
    if (!id || seen.has(id) || isEmbeddingModelId(id)) continue
    seen.add(id)
    const name = item['name'] ?? item['display_name'] ?? item['displayName']
    const contextLength = advertisedContextLength(item)
    const params = intField(item, ['parameter_count_b', 'parameterCountB', 'params_b'])
    const capabilities = parseCapabilityMetadata(item)
    const tools = capabilities.tools
    const thinking = capabilities.thinking
    const vision = capabilities.vision
    const owner = typeof item['owned_by'] === 'string' ? item['owned_by'].trim() : ''
    const model: ProbedModel = { id }
    const loaded = loadedFlagFromItem(item)
    if (loaded !== undefined) model.loaded = loaded
    if (typeof name === 'string' && name.trim() && name.trim() !== id) model.displayName = name.trim()
    if (contextLength !== undefined) model.contextLength = contextLength
    if (params !== undefined) model.parameterCountB = params
    if (typeof tools === 'boolean') model.supportsTools = tools
    if (typeof thinking === 'boolean') model.supportsThinking = thinking
    if (typeof vision === 'boolean') model.supportsVision = vision
    if (capabilities.reasoning) {
      model.supportsThinking = true
      model.profile = {
        ...(model.profile ?? {}),
        supportsThinking: true,
        reasoning: capabilities.reasoning
      }
    }
    if (owner === 'vllm' || item['max_model_len'] !== undefined) {
      model.runtime = 'vllm'
    } else if (owner) {
      model.runtime = owner
    }
    applyCatalogDefaults(model)
    models.push(model)
  }
  return models.sort((a, b) => a.id.localeCompare(b.id))
}

/** Parse a human parameter label ("8.0B", "26B-A4B", "671B", "500M") into billions. */
export function parseParameterCountB(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value !== 'string') return undefined
  const match = value.match(/(\d+(?:\.\d+)?)\s*([BM])/i)
  if (!match) return undefined
  const n = Number(match[1])
  if (!Number.isFinite(n) || n <= 0) return undefined
  return match[2].toUpperCase() === 'M' ? Number((n / 1000).toFixed(3)) : n
}

function nativeRoot(baseURL: string): string {
  return baseURL.replace(/\/+$/, '').replace(/\/v1$/i, '')
}

function stringField(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function quantizationLabel(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return stringField(value as Record<string, unknown>, ['name'])
  }
  return undefined
}

function mergeModel(target: ProbedModel, patch: Partial<ProbedModel>): void {
  if (patch.contextLength !== undefined) delete target.contextFromCatalog
  for (const key of Object.keys(patch) as Array<keyof ProbedModel>) {
    const value = patch[key]
    if (value !== undefined) (target as unknown as Record<string, unknown>)[key] = value
  }
}

function upsertModel(
  models: ProbedModel[],
  byId: Map<string, ProbedModel>,
  id: string,
  patch: Partial<ProbedModel>
): ProbedModel {
  const key = id.toLowerCase()
  const existing = byId.get(key)
  if (existing) {
    mergeModel(existing, patch)
    return existing
  }
  const created: ProbedModel = { id }
  mergeModel(created, patch)
  models.push(created)
  byId.set(key, created)
  return created
}

async function fetchJson(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  init: RequestInit = {}
): Promise<unknown | null> {
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
      ...init
    })
    if (!response.ok) return null
    return (await response.json()) as unknown
  } catch {
    return null
  }
}

/** LM Studio `/api/v1/models` — rich capability/context/parameter metadata. */
export function parseLmStudioV1Models(json: unknown): Array<{ id: string; patch: Partial<ProbedModel>; chat: boolean }> {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return []
  const list = (json as { models?: unknown }).models
  if (!Array.isArray(list)) return []
  const out: Array<{ id: string; patch: Partial<ProbedModel>; chat: boolean }> = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const id = stringField(item, ['key', 'id'])
    if (!id) continue
    const type = typeof item['type'] === 'string' ? item['type'].toLowerCase() : ''
    const chat = type === '' || type === 'llm' || type === 'vlm'
    if (!chat) continue
    const patch: Partial<ProbedModel> = {}
    const displayName = stringField(item, ['display_name', 'displayName', 'name'])
    if (displayName && displayName !== id) patch.displayName = displayName
    const params = parseParameterCountB(item['params_string'] ?? item['paramsString'])
    const maxContext = intField(item, ['max_context_length', 'maxContextLength'])
    const loadedInstances = Array.isArray(item['loaded_instances']) ? item['loaded_instances'] : undefined
    if (loadedInstances !== undefined) patch.loaded = loadedInstances.length > 0
    const loaded = loadedInstances?.[0]
    const loadedConfig =
      loaded && typeof loaded === 'object' && !Array.isArray(loaded)
        ? (loaded as Record<string, unknown>)['config']
        : undefined
    const loadedContext =
      loadedConfig && typeof loadedConfig === 'object' && !Array.isArray(loadedConfig)
        ? intField(loadedConfig as Record<string, unknown>, ['context_length', 'contextLength'])
        : undefined
    const context = loadedContext ?? maxContext
    if (context !== undefined) patch.contextLength = context
    if (params !== undefined) patch.parameterCountB = params
    const capabilities = item['capabilities']
    if (capabilities && typeof capabilities === 'object' && !Array.isArray(capabilities)) {
      const caps = capabilities as Record<string, unknown>
      if (typeof caps['trained_for_tool_use'] === 'boolean') patch.supportsTools = caps['trained_for_tool_use']
      else if (typeof caps['tools'] === 'boolean') patch.supportsTools = caps['tools']
      if (typeof caps['vision'] === 'boolean') patch.supportsVision = caps['vision']
      if (typeof caps['reasoning'] === 'boolean') patch.supportsThinking = caps['reasoning']
      else if (caps['reasoning'] && typeof caps['reasoning'] === 'object') patch.supportsThinking = true
      if (patch.supportsThinking !== false) {
        const reasoning = advertisedReasoningProfile({
          levels: caps['reasoning_effort_levels'],
          defaultLevel: caps['reasoning_effort_default'],
          alwaysOn:
            typeof caps['reasoning_always_on'] === 'boolean' ? (caps['reasoning_always_on'] as boolean) : undefined
        })
        if (reasoning) {
          patch.supportsThinking = true
          patch.profile = { ...(patch.profile ?? {}), supportsThinking: true, reasoning }
        }
      }
    }
    const quantization = quantizationLabel(item['quantization'])
    if (quantization) patch.quantization = quantization
    const family = stringField(item, ['architecture', 'arch'])
    if (family) patch.family = family
    out.push({ id, patch, chat })
  }
  return out
}

/** LM Studio old `/api/v0/models` — context/quantization/architecture metadata. */
export function parseLmStudioV0Models(json: unknown): Array<{ id: string; patch: Partial<ProbedModel> }> {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return []
  const list = (json as { data?: unknown }).data
  if (!Array.isArray(list)) return []
  const out: Array<{ id: string; patch: Partial<ProbedModel> }> = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const id = stringField(item, ['id', 'key'])
    if (!id) continue
    const type = typeof item['type'] === 'string' ? item['type'].toLowerCase() : ''
    if (type && type !== 'llm' && type !== 'vlm') continue
    const patch: Partial<ProbedModel> = {}
    if (typeof item['state'] === 'string') {
      const state = item['state'].trim().toLowerCase()
      if (state === 'loaded' || state === 'ready') patch.loaded = true
      else if (state === 'not-loaded' || state === 'unloaded' || state === 'not loaded') patch.loaded = false
    }
    const context = intField(item, ['max_context_length', 'maxContextLength'])
    if (context !== undefined) patch.contextLength = context
    const quantization = quantizationLabel(item['quantization'])
    if (quantization) patch.quantization = quantization
    const family = stringField(item, ['arch', 'architecture'])
    if (family) patch.family = family
    out.push({ id, patch })
  }
  return out
}

/** Ollama `/api/tags` — installed models and their details. */
export function parseOllamaTags(json: unknown): Array<{ id: string; patch: Partial<ProbedModel> }> {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return []
  const list = (json as { models?: unknown }).models
  if (!Array.isArray(list)) return []
  const out: Array<{ id: string; patch: Partial<ProbedModel> }> = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const id = stringField(item, ['name', 'model'])
    if (!id) continue
    const patch: Partial<ProbedModel> = {}
    const details =
      item['details'] && typeof item['details'] === 'object' && !Array.isArray(item['details'])
        ? (item['details'] as Record<string, unknown>)
        : undefined
    if (details) {
      const params = parseParameterCountB(details['parameter_size'])
      if (params !== undefined) patch.parameterCountB = params
      const quantization = stringField(details, ['quantization_level'])
      if (quantization) patch.quantization = quantization
      const family = stringField(details, ['family'])
      if (family) patch.family = family
    }
    out.push({ id, patch })
  }
  return out
}

/** Ollama `/api/ps` — models currently resident in memory. */
export function parseOllamaPs(json: unknown): string[] {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return []
  const list = (json as { models?: unknown }).models
  if (!Array.isArray(list)) return []
  const out: string[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const id = stringField(item, ['name', 'model'])
    if (id) out.push(id)
  }
  return out
}

/** Ollama `/api/show` — context window and native capabilities (tools, vision, thinking). */
export function parseOllamaShow(json: unknown): Partial<ProbedModel> {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {}
  const item = json as Record<string, unknown>
  const patch: Partial<ProbedModel> = {}
  const capabilities = item['capabilities']
  if (Array.isArray(capabilities)) {
    const caps = new Set(
      capabilities.filter((value): value is string => typeof value === 'string').map((value) => value.toLowerCase())
    )
    if (caps.size > 0) {
      patch.supportsTools = caps.has('tools')
      patch.supportsVision = caps.has('vision')
      patch.supportsThinking = caps.has('thinking')
    }
  }
  const info = item['model_info']
  if (info && typeof info === 'object' && !Array.isArray(info)) {
    let context: number | undefined
    for (const [key, value] of Object.entries(info as Record<string, unknown>)) {
      if (!/(^|\.)context_length$/i.test(key)) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue
      const n = Math.trunc(value)
      context = context === undefined ? n : Math.max(context, n)
    }
    if (context !== undefined) patch.contextLength = context
  }
  const details =
    item['details'] && typeof item['details'] === 'object' && !Array.isArray(item['details'])
      ? (item['details'] as Record<string, unknown>)
      : undefined
  if (details) {
    const params = parseParameterCountB(details['parameter_size'])
    if (params !== undefined) patch.parameterCountB = params
    const quantization = stringField(details, ['quantization_level'])
    if (quantization) patch.quantization = quantization
    const family = stringField(details, ['family'])
    if (family) patch.family = family
  }
  return patch
}

/** Ollama marks chat models with the `completion` capability; embedding-only models lack it. */
function ollamaEmbeddingOnly(json: unknown): boolean {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return false
  const caps = (json as Record<string, unknown>)['capabilities']
  if (!Array.isArray(caps) || caps.length === 0) return false
  const names = caps.filter((value): value is string => typeof value === 'string').map((value) => value.toLowerCase())
  return !names.includes('completion')
}

async function enrichLmStudio(
  baseURL: string,
  models: ProbedModel[],
  fetchImpl: typeof fetch,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<ProbedModel[]> {
  const root = nativeRoot(baseURL)
  const nativeTimeout = Math.min(timeoutMs, 4000)
  const byId = new Map(models.map((model) => [model.id.toLowerCase(), model]))
  let entries: Array<{ id: string; patch: Partial<ProbedModel> }> = []
  const v1 = await fetchJson(fetchImpl, `${root}/api/v1/models`, headers, nativeTimeout)
  if (v1 !== null) {
    entries = parseLmStudioV1Models(v1)
  } else {
    const v0 = await fetchJson(fetchImpl, `${root}/api/v0/models`, headers, nativeTimeout)
    if (v0 !== null) entries = parseLmStudioV0Models(v0)
  }
  for (const entry of entries) upsertModel(models, byId, entry.id, entry.patch)
  for (const model of models) applyCatalogDefaults(model)
  return models.sort((a, b) => a.id.localeCompare(b.id))
}

async function enrichOllama(
  baseURL: string,
  models: ProbedModel[],
  fetchImpl: typeof fetch,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<ProbedModel[]> {
  const root = nativeRoot(baseURL)
  const nativeTimeout = Math.min(timeoutMs, 4000)
  const tags = await fetchJson(fetchImpl, `${root}/api/tags`, headers, nativeTimeout)
  if (tags === null) return models
  const byId = new Map(models.map((model) => [model.id.toLowerCase(), model]))
  const tagged = parseOllamaTags(tags)
  for (const entry of tagged) upsertModel(models, byId, entry.id, entry.patch)
  const ps = await fetchJson(fetchImpl, `${root}/api/ps`, headers, nativeTimeout)
  if (ps !== null) {
    const running = new Set(parseOllamaPs(ps).map((id) => id.toLowerCase()))
    for (const model of models) model.loaded = running.has(model.id.toLowerCase())
  }

  // Fetch `/api/show` for each installed model (bounded, small concurrency) to get
  // context length + tools/vision/thinking. A failed show never fails the probe.
  const showTargets = tagged.slice(0, 32)
  const embeddingOnly = new Set<string>()
  const worker = async (): Promise<void> => {
    for (;;) {
      const next = showTargets.shift()
      if (!next) return
      const json = await fetchJson(fetchImpl, `${root}/api/show`, headers, nativeTimeout, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: next.id, name: next.id })
      })
      if (json === null) continue
      if (ollamaEmbeddingOnly(json)) {
        embeddingOnly.add(next.id.toLowerCase())
        continue
      }
      const target = byId.get(next.id.toLowerCase())
      if (target) mergeModel(target, parseOllamaShow(json))
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  if (embeddingOnly.size > 0) {
    const kept = models.filter((model) => !embeddingOnly.has(model.id.toLowerCase()))
    models.length = 0
    models.push(...kept)
  }
  for (const model of models) applyCatalogDefaults(model)
  return models.sort((a, b) => a.id.localeCompare(b.id))
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timed out'
    const cause = (error as Error & { cause?: { code?: string } }).cause
    if (cause?.code) return cause.code
    return error.message
  }
  return String(error)
}

/**
 * A refused `/v1/models` often carries the reason in the body (`{"error":{"message":…}}`, the
 * OpenAI shape nearly every local server copies). Never throws and never returns a wall of text:
 * the line goes straight into the connection readout.
 */
async function refusalMessage(response: Response): Promise<string> {
  try {
    const text = (await response.text()).slice(0, 400)
    if (!text) return ''
    const parsed = JSON.parse(text) as { error?: { message?: unknown }; message?: unknown }
    const message = parsed.error?.message ?? parsed.message
    if (typeof message === 'string' && message.trim()) return message.trim().slice(0, 160)
  } catch {
    // Not JSON, or the body was already consumed — the status code stands on its own.
  }
  return ''
}

/** Check a small health endpoint without requiring a JSON body (vLLM returns 200/empty). */
async function fetchOk(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<boolean> {
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error'
    })
    return response.ok
  } catch {
    return false
  }
}

/** vLLM discovery: `/health` + `/version` confirms the runtime; `/v1/models` supplies limits. */
async function enrichVllm(
  baseURL: string,
  models: ProbedModel[],
  fetchImpl: typeof fetch,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<ProbedModel[]> {
  const root = nativeRoot(baseURL)
  const nativeTimeout = Math.min(timeoutMs, 4000)
  if (!(await fetchOk(fetchImpl, `${root}/health`, headers, nativeTimeout))) return models
  const versionJson = await fetchJson(fetchImpl, `${root}/version`, headers, nativeTimeout)
  const version = versionJson && typeof versionJson === 'object' && !Array.isArray(versionJson)
    ? (versionJson as Record<string, unknown>)['version']
    : undefined
  if (typeof version !== 'string' || !/^\d+\.\d+/.test(version.trim())) return models
  for (const model of models) {
    if (model.runtime === undefined) model.runtime = 'vllm'
    if (model.profile && model.profile.runtime === undefined) model.profile.runtime = 'vllm'
  }
  return models
}

interface CachedInventory {
  probe: ModelsProbe
  at: number
}

const inventoryCache = new Map<string, CachedInventory>()
export interface ModelCachePolicy {
  /** How long a successful probe is served without re-fetching. */
  freshTtlMs?: number
  /** How long a last-good inventory may be shown during an outage. */
  staleTtlMs?: number
  /** Skip the fresh cache entry (explicit Refresh). */
  refresh?: boolean
  now?: number
}

export function resetModelInventoryCache(): void {
  inventoryCache.clear()
}

/**
 * Probe models with a last-good inventory cache. A fresh success is reused for
 * `freshTtlMs`; on an outage the last good model list is preserved with
 * `{ ok: false, stale: true, cachedAt, error }` so the picker does not go blank.
 */
export async function probeModelsCached(
  rawBaseURL: string,
  options: ProbeOptions = {},
  policy: ModelCachePolicy = {}
): Promise<ModelsProbe> {
  const now = policy.now ?? Date.now()
  const freshTtlMs = policy.freshTtlMs ?? 30_000
  const staleTtlMs = policy.staleTtlMs ?? 24 * 60 * 60 * 1000
  const verdict = validateBackendURL(rawBaseURL, options.kind)
  const baseURL = verdict.baseURL ?? rawBaseURL
  const key = `${options.kind ?? ''}\0${baseURL}\0${options.apiKey?.trim() ? 'keyed' : 'bare'}`
  const cached = inventoryCache.get(key)
  if (!policy.refresh && cached && now - cached.at <= freshTtlMs) {
    return { ...cached.probe, probedAt: now }
  }
  const fresh = await probeModels(rawBaseURL, options)
  if (fresh.ok) {
    inventoryCache.set(key, { probe: fresh, at: now })
    return fresh
  }
  if (cached && now - cached.at <= staleTtlMs) {
    return {
      ...cached.probe,
      ok: false,
      models: cached.probe.models,
      latencyMs: fresh.latencyMs,
      probedAt: fresh.probedAt,
      error: fresh.error,
      stale: true,
      cachedAt: cached.at
    }
  }
  return fresh
}

/** Connection test: GET {baseURL}/models with a short timeout; never throws. */
export async function probeModels(rawBaseURL: string, options: ProbeOptions = {}): Promise<ModelsProbe> {
  const probedAt = Date.now()
  const verdict = validateBackendURL(rawBaseURL, options.kind)
  const baseURL = verdict.baseURL ?? null
  if (!baseURL) {
    return {
      ok: false,
      baseURL: rawBaseURL,
      models: [],
      latencyMs: 0,
      probedAt,
      error: verdict.reason ?? 'Base URL must be an http(s) URL'
    }
  }
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 12_000
  const started = Date.now()
  try {
    const headers: Record<string, string> = { Accept: 'application/json' }
    const apiKey = options.apiKey?.trim() ?? ''
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    const response = await fetchImpl(modelsEndpoint(baseURL), {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      // A local URL must never bounce us to a cloud API (or leak a bearer key across a redirect).
      redirect: 'error'
    })
    const latencyMs = Date.now() - started
    if (!response.ok) {
      // "HTTP 401" alone sends people off to check the server. Say what the server said, because
      // the difference between "Not authenticated" and "Invalid or expired API key" is the whole
      // next step.
      const refusal = await refusalMessage(response)
      return {
        ok: false,
        baseURL,
        models: [],
        latencyMs,
        probedAt,
        error: refusal ? `HTTP ${response.status} — ${refusal}` : `HTTP ${response.status}`
      }
    }
    const json = (await response.json()) as unknown
    let models = parseModelsResponse(json)
    if (options.kind === 'lmStudio') {
      models = await enrichLmStudio(baseURL, models, fetchImpl, headers, timeoutMs)
    } else if (options.kind === 'ollama') {
      models = await enrichOllama(baseURL, models, fetchImpl, headers, timeoutMs)
    } else if (options.kind === 'custom' && models.length > 0) {
      models = await enrichVllm(baseURL, models, fetchImpl, headers, timeoutMs)
    }
    return { ok: true, baseURL, models, latencyMs, probedAt }
  } catch (error) {
    return { ok: false, baseURL, models: [], latencyMs: Date.now() - started, probedAt, error: describeError(error) }
  }
}
