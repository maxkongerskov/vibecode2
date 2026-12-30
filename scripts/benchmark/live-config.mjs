// Pure configuration helpers for the opt-in live/local-model benchmark mode. Keeping this
// separate from run.mjs lets tests cover parsing and validation without touching the network
// or spawning the sidecar. Live mode is never enabled implicitly: it requires `--live` or
// `VIBECODE2_BENCH_LIVE=1`. Existing `npm run bench` stays scripted and offline.

export const LIVE_ENV = {
  enabled: 'VIBECODE2_BENCH_LIVE',
  baseURL: 'VIBECODE2_BENCH_BASE_URL',
  model: 'VIBECODE2_BENCH_MODEL',
  backend: 'VIBECODE2_BENCH_BACKEND',
  apiKeyEnv: 'VIBECODE2_BENCH_API_KEY_ENV',
  timeoutMs: 'VIBECODE2_BENCH_TIMEOUT_MS',
  contextLength: 'VIBECODE2_BENCH_CONTEXT_LENGTH',
  parametersB: 'VIBECODE2_BENCH_PARAMETERS_B',
  repeats: 'VIBECODE2_BENCH_REPEATS',
  modelDigest: 'VIBECODE2_BENCH_MODEL_DIGEST',
  quantization: 'VIBECODE2_BENCH_QUANTIZATION'
}

export const DEFAULT_API_KEY_ENV = 'VIBECODE2_BENCH_API_KEY'
export const DEFAULT_LIVE_TIMEOUT_MS = 180_000

export const LOCAL_BACKEND_KINDS = ['ollama', 'unslothStudio', 'lmStudio', 'exo', 'omlx', 'custom']

// Mirrors the provider kinds in protocol/v0 (Sidecar.swift LocalBackendPolicy). Cloud hosts
// must match their named provider kind; local/LAN endpoints use `custom` or a local kind.
export const CLOUD_BACKEND_HOSTS = {
  'api.openai.com': 'openai',
  'api.anthropic.com': 'anthropic',
  'openrouter.ai': 'openrouter',
  'api.groq.com': 'groq',
  'api.deepseek.com': 'deepseek',
  'api.x.ai': 'xai',
  'api.mistral.ai': 'mistral',
  'api.together.xyz': 'together',
  'api.fireworks.ai': 'fireworks',
  'generativelanguage.googleapis.com': 'google'
}

export const BACKEND_KINDS = [...LOCAL_BACKEND_KINDS, ...new Set(Object.values(CLOUD_BACKEND_HOSTS))]

export function isLiveEnabled(args, env) {
  if (args.includes('--live')) return true
  const raw = (env[LIVE_ENV.enabled] ?? '').trim().toLowerCase()
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on'
}

export function flagValue(args, name) {
  const direct = `--${name}=`
  const inline = args.find((arg) => arg.startsWith(direct))
  if (inline !== undefined) return inline.slice(direct.length)
  const index = args.indexOf(`--${name}`)
  if (index === -1) return undefined
  const value = args[index + 1]
  return value !== undefined && !value.startsWith('--') ? value : undefined
}

/** Infer the protocol backend kind from a base URL's host; local/unknown hosts use `custom`. */
export function inferBackendKind(baseURL) {
  let url
  try {
    url = new URL(baseURL)
  } catch {
    return 'custom'
  }
  const host = url.hostname.toLowerCase()
  if (!host) return 'custom'
  for (const [allowedHost, kind] of Object.entries(CLOUD_BACKEND_HOSTS)) {
    if (host === allowedHost || host.endsWith(`.${allowedHost}`)) return kind
  }
  return 'custom'
}

/** Remove credentials, query and fragment before a URL can appear in a report or log. */
export function publicBaseURL(baseURL) {
  try {
    const url = new URL(baseURL)
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.toString().replace(/\/$/, '')
  } catch {
    return ''
  }
}

function parsePositiveNumber(raw, label) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null }
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) {
    return { ok: false, error: `${label} must be a positive number (got ${JSON.stringify(raw)})` }
  }
  return { ok: true, value }
}

/**
 * Parse CLI flags + environment into a live config. Returns
 * `{ ok: true, live: false, ... }` for the default offline scripted benchmark, or a validated
 * live target when opted in. API keys are read only from a named environment variable and are
 * never echoed back in `error`, `target` or reports.
 */
export function parseLiveConfig({ args = [], env = {} } = {}) {
  const live = isLiveEnabled(args, env)
  const rawBaseURL = (flagValue(args, 'base-url') ?? env[LIVE_ENV.baseURL] ?? '').trim()
  const rawModel = (flagValue(args, 'model') ?? env[LIVE_ENV.model] ?? '').trim()
  const rawBackend = (flagValue(args, 'backend') ?? env[LIVE_ENV.backend] ?? '').trim()
  const apiKeyEnv =
    (flagValue(args, 'api-key-env') ?? env[LIVE_ENV.apiKeyEnv] ?? DEFAULT_API_KEY_ENV).trim() || DEFAULT_API_KEY_ENV
  const rawTimeout = flagValue(args, 'timeout-ms') ?? env[LIVE_ENV.timeoutMs]
  const rawContext = flagValue(args, 'context-length') ?? env[LIVE_ENV.contextLength]
  const rawParameters = flagValue(args, 'parameters-b') ?? env[LIVE_ENV.parametersB]
  const rawRepeats = flagValue(args, 'repeats') ?? env[LIVE_ENV.repeats]
  const modelDigest = (flagValue(args, 'model-digest') ?? env[LIVE_ENV.modelDigest] ?? '').trim() || null
  const rawQuantization = (flagValue(args, 'quantization') ?? env[LIVE_ENV.quantization] ?? '').trim()

  if (!live) {
    return {
      ok: true,
      live: false,
      baseURL: null,
      model: null,
      backendKind: 'custom',
      apiKeyEnv,
      apiKey: null,
      apiKeyPresent: false,
      timeoutMs: DEFAULT_LIVE_TIMEOUT_MS,
      contextLength: null,
      parameterCountB: null,
      repeats: 1,
      modelDigest: null,
      quantization: null,
      target: null
    }
  }

  if (!rawBaseURL) {
    return { ok: false, live: true, error: `live mode needs --base-url or ${LIVE_ENV.baseURL}` }
  }
  let parsedURL
  try {
    parsedURL = new URL(rawBaseURL)
  } catch {
    return { ok: false, live: true, error: `live base URL is not a valid URL: ${publicBaseURL(rawBaseURL) || '(unparseable)'}` }
  }
  if (parsedURL.protocol !== 'http:' && parsedURL.protocol !== 'https:') {
    return { ok: false, live: true, error: 'live base URL must use http or https' }
  }
  if (parsedURL.username || parsedURL.password || parsedURL.search || parsedURL.hash) {
    return { ok: false, live: true, error: 'use a base URL without credentials, query or fragment and supply credentials via --api-key-env' }
  }
  if (!rawModel) {
    return { ok: false, live: true, error: `live mode needs --model or ${LIVE_ENV.model}` }
  }

  const backendKind = rawBackend || inferBackendKind(rawBaseURL)
  if (!BACKEND_KINDS.includes(backendKind)) {
    return {
      ok: false,
      live: true,
      error: `unknown backend kind ${JSON.stringify(backendKind)}; expected one of ${BACKEND_KINDS.join(', ')}`
    }
  }

  const timeout = parsePositiveNumber(rawTimeout, 'timeout-ms')
  if (!timeout.ok) return { ok: false, live: true, error: timeout.error }
  if (timeout.value !== null && (!Number.isInteger(timeout.value) || timeout.value > 2_147_483_647)) {
    return { ok: false, live: true, error: 'timeout-ms must be an integer between 1 and 2147483647' }
  }
  const context = parsePositiveNumber(rawContext, 'context-length')
  if (!context.ok) return { ok: false, live: true, error: context.error }
  if (context.value !== null && !Number.isInteger(context.value)) {
    return { ok: false, live: true, error: 'context-length must be an integer' }
  }
  const parameters = parsePositiveNumber(rawParameters, 'parameters-b')
  if (!parameters.ok) return { ok: false, live: true, error: parameters.error }
  const repeats = parsePositiveNumber(rawRepeats, 'repeats')
  if (!repeats.ok) return { ok: false, live: true, error: repeats.error }
  const repeatCount = repeats.value === null ? 1 : repeats.value
  if (!Number.isInteger(repeatCount) || repeatCount < 1 || repeatCount > 50) {
    return { ok: false, live: true, error: 'repeats must be an integer between 1 and 50' }
  }

  if (rawQuantization.length > 64) {
    return { ok: false, live: true, error: 'quantization must be under 64 characters' }
  }
  const quantization = rawQuantization || null

  const rawKey = env[apiKeyEnv]
  const apiKey = typeof rawKey === 'string' && rawKey.trim() !== '' ? rawKey.trim() : null

  return {
    ok: true,
    live: true,
    baseURL: publicBaseURL(rawBaseURL),
    model: rawModel,
    backendKind,
    apiKeyEnv,
    apiKey,
    apiKeyPresent: apiKey !== null,
    timeoutMs: timeout.value ?? DEFAULT_LIVE_TIMEOUT_MS,
    contextLength: context.value,
    parameterCountB: parameters.value,
    repeats: repeatCount,
    modelDigest,
    quantization,
    target: {
      backendKind,
      baseURL: publicBaseURL(rawBaseURL),
      model: rawModel,
      apiKeyConfigured: apiKey !== null
    }
  }
}
