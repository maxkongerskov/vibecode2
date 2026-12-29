// Model discovery for the local backends (Ollama, Unsloth Studio, LM Studio, EXO, oMLX,
// custom /v1). Lists the active backend's /v1/models and resolves context length from
// advertised metadata with AgentCore's ModelContextLengthResolver rules — never invents
// a window when the server and the catalog both say nothing.
import { CLOUD_PROVIDERS, validateBackendURL, type BackendKind } from '@modules/protocol'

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
  parameterCountB?: number
  supportsTools?: boolean
}

export interface ModelsProbe {
  ok: boolean
  /** Normalized base URL actually probed (or the raw input when it was invalid). */
  baseURL: string
  models: ProbedModel[]
  latencyMs: number
  probedAt: number
  error?: string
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

/** Known catalog windows for a few ids that omit /v1/models metadata (never invents others). */
export function knownContextLength(modelId: string): number | undefined {
  const id = modelId.toLowerCase()
  if (id.includes('glm-5.2') || id.includes('glm-5.1') || id.includes('glm-5')) return 256_000
  if (id.includes('qwen3-coder-next') || id.includes('qwen3.6')) return 262_144
  if (id.includes('gpt-oss-120b') || id.includes('gpt-oss')) return 131_072
  if (id.includes('minimax-m2') || id.includes('minimax-m3')) return 196_608
  return undefined
}

/** API-advertised value first; catalog known only when the server sent nothing. */
export function resolveContextLength(modelId: string, apiValue: number | undefined): number | undefined {
  if (apiValue !== undefined && apiValue > 0) return apiValue
  return knownContextLength(modelId)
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
    if (!id || seen.has(id)) continue
    seen.add(id)
    const name = item['name'] ?? item['display_name'] ?? item['displayName']
    const contextLength = resolveContextLength(id, advertisedContextLength(item))
    const params = intField(item, ['parameter_count_b', 'parameterCountB', 'params_b'])
    const tools = item['supports_tools'] ?? item['supportsTools']
    const model: ProbedModel = { id }
    if (typeof name === 'string' && name.trim() && name.trim() !== id) model.displayName = name.trim()
    if (contextLength !== undefined) model.contextLength = contextLength
    if (params !== undefined) model.parameterCountB = params
    if (typeof tools === 'boolean') model.supportsTools = tools
    models.push(model)
  }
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
    return { ok: true, baseURL, models: parseModelsResponse(json), latencyMs, probedAt }
  } catch (error) {
    return { ok: false, baseURL, models: [], latencyMs: Date.now() - started, probedAt, error: describeError(error) }
  }
}
