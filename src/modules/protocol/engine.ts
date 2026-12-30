// Engine vocabulary on top of the generated wire types. `generated.ts` is codegen output, so
// the ordered lists and the words the settings surface shows live here, keyed by the generated
// enums: `satisfies Record<…>` makes a missing or renamed enum member a compile error rather
// than a silently missing row in Settings. Main and renderer both read this file.
import type { BackendKind, HookEventName, MCPServerTransport, SkillScope } from './generated'

export const HOOK_EVENT_LABELS = {
  sessionStart: 'Session start',
  userPromptSubmit: 'On your message',
  preToolUse: 'Before a tool',
  postToolUse: 'After a tool',
  stop: 'When the turn stops'
} as const satisfies Record<HookEventName, string>

export const HOOK_EVENTS = Object.keys(HOOK_EVENT_LABELS) as HookEventName[]

export const MCP_TRANSPORT_LABELS = {
  stdio: 'Command (stdio)',
  http: 'HTTP (streamable)',
  sse: 'SSE'
} as const satisfies Record<MCPServerTransport, string>

export const MCP_TRANSPORTS = Object.keys(
  MCP_TRANSPORT_LABELS
) as MCPServerTransport[]

export const SKILL_SCOPE_LABELS = {
  project: 'This project',
  user: 'This Mac',
  bundled: 'Engine built-in'
} as const satisfies Record<SkillScope, string>

export const SKILL_SCOPES = Object.keys(SKILL_SCOPE_LABELS) as SkillScope[]

/** `preToolUse` → `Before a tool`; unknown events fall through so a report never renders blank. */
export function hookEventLabel(event: string): string {
  return HOOK_EVENT_LABELS[event as HookEventName] ?? event
}

export function mcpTransportLabel(transport: string): string {
  return MCP_TRANSPORT_LABELS[transport as MCPServerTransport] ?? transport
}

export function skillScopeLabel(scope: string): string {
  return SKILL_SCOPE_LABELS[scope as SkillScope] ?? scope
}

/* ── Browser allow-list (Phase 9) ───────────────────────────────────────────── */

/** Labels of the sidecar's host rule (`EnginePreferences.isHostName`): [a-z0-9-], ≤63, no edge hyphen. */
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** A hostname as the allow-list stores it: trimmed, lowercased, valid labels only (or null). */
export function normalizedBrowserHost(raw: string): string | null {
  const host = raw.trim().toLowerCase()
  if (host.length === 0 || host.length > 253) return null
  return host.split('.').every((label) => HOST_LABEL.test(label)) ? host : null
}

/**
 * Mirrors `BrowserPolicy.blocksLocalAddress` (AgentCore's `FetchURLTool.isBlocked`): loopback,
 * private ranges and numeric IPv4 are refused even when listed — the list is for the wider web.
 */
export function isLocalBrowserHost(host: string): boolean {
  let h = host.toLowerCase()
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1)
  while (h.endsWith('.')) h = h.slice(0, -1)
  if (h === '' || h === 'localhost' || h === '0' || h === '::1') return true
  if (h.startsWith('::ffff:')) return isLocalBrowserHost(h.slice('::ffff:'.length))
  if (h.startsWith('0:0:0:0:0:ffff:')) return isLocalBrowserHost(h.slice('0:0:0:0:0:ffff:'.length))
  if (!h.includes('.') && !h.includes(':') && /^\d+$/.test(h)) {
    const n = Number(h) >>> 0
    return isLocalBrowserHost(`${(n >>> 24) & 0xff}.${(n >>> 16) & 0xff}.${(n >>> 8) & 0xff}.${n & 0xff}`)
  }
  for (const prefix of ['127.', '10.', '192.168.', '169.254.', '0.']) {
    if (h.startsWith(prefix)) return true
  }
  if (h.startsWith('172.')) {
    const second = Number(h.split('.')[1] ?? '')
    if (Number.isInteger(second) && second >= 16 && second <= 31) return true
  }
  return false
}

/** At most this many hosts per project (same cap as the sidecar). */
export const MAX_BROWSER_HOSTS = 60

/* ── Provider catalog + backend endpoint policy ─────────────────────────────── */

/**
 * OpenAI-compatible cloud providers the desk can talk to with a user-supplied API key.
 * Named providers may only point at their own host; the key main injects for a kind can
 * therefore never be redirected to another server.
 */
export interface CloudProvider {
  kind: BackendKind
  label: string
  /** Default OpenAI-compatible base URL (includes the provider's API path). */
  baseURL: string
  /** Host the provider's API (and any user override) must stay on. */
  host: string
  /** Copy shown beside the API-key field. */
  keyHint: string
}

export const CLOUD_PROVIDERS: readonly CloudProvider[] = [
  {
    kind: 'openrouter',
    label: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    host: 'openrouter.ai',
    keyHint: 'OpenRouter API key (starts with sk-or-). One key reaches models from many labs.'
  },
  {
    kind: 'openai',
    label: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    host: 'api.openai.com',
    keyHint: 'OpenAI API key (starts with sk-).'
  },
  {
    kind: 'anthropic',
    label: 'Anthropic',
    baseURL: 'https://api.anthropic.com/v1',
    host: 'api.anthropic.com',
    keyHint: 'Anthropic API key (starts with sk-ant-).'
  },
  {
    kind: 'groq',
    label: 'Groq',
    baseURL: 'https://api.groq.com/openai/v1',
    host: 'api.groq.com',
    keyHint: 'Groq API key (starts with gsk_).'
  },
  {
    kind: 'deepseek',
    label: 'DeepSeek',
    baseURL: 'https://api.deepseek.com/v1',
    host: 'api.deepseek.com',
    keyHint: 'DeepSeek API key.'
  },
  {
    kind: 'xai',
    label: 'xAI',
    baseURL: 'https://api.x.ai/v1',
    host: 'api.x.ai',
    keyHint: 'xAI API key (Grok models).'
  },
  {
    kind: 'mistral',
    label: 'Mistral',
    baseURL: 'https://api.mistral.ai/v1',
    host: 'api.mistral.ai',
    keyHint: 'Mistral API key.'
  },
  {
    kind: 'together',
    label: 'Together',
    baseURL: 'https://api.together.xyz/v1',
    host: 'api.together.xyz',
    keyHint: 'Together AI API key.'
  },
  {
    kind: 'fireworks',
    label: 'Fireworks',
    baseURL: 'https://api.fireworks.ai/inference/v1',
    host: 'api.fireworks.ai',
    keyHint: 'Fireworks AI API key.'
  },
  {
    kind: 'google',
    label: 'Google Gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    host: 'generativelanguage.googleapis.com',
    keyHint: 'Google AI Studio API key (starts with AIza).'
  }
]

const CLOUD_PROVIDER_BY_KIND = new Map<BackendKind, CloudProvider>(
  CLOUD_PROVIDERS.map((provider) => [provider.kind, provider])
)

export function cloudProvider(kind: BackendKind): CloudProvider | undefined {
  return CLOUD_PROVIDER_BY_KIND.get(kind)
}

export function isCloudBackendKind(kind: BackendKind): boolean {
  return CLOUD_PROVIDER_BY_KIND.has(kind)
}

/**
 * VibeCode2's local endpoints run on loopback or the user's own LAN (EXO can be multi-node).
 * The custom endpoint is for a local OpenAI-compatible server; named cloud providers go
 * through `CLOUD_PROVIDERS` above. This is a default-deny list of known model clouds plus
 * a network-shape rule, not an allow-list of the local servers.
 */
const CLOUD_MODEL_HOST_SUFFIXES: readonly string[] = [
  'api.openai.com',
  'api.anthropic.com',
  'api.x.ai',
  'openrouter.ai',
  'generativelanguage.googleapis.com',
  'api.groq.com',
  'api.deepseek.com',
  'api.moonshot.ai',
  'api.moonshot.cn',
  'api.mistral.ai',
  'api.cohere.ai',
  'api.together.xyz',
  'api.fireworks.ai',
  'api.perplexity.ai',
  'api.nvidia.com',
  'openai.azure.com',
  'cognitiveservices.azure.com'
]

export function isCloudModelHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, '')
  return CLOUD_MODEL_HOST_SUFFIXES.some((suffix) => h === suffix || h.endsWith(`.${suffix}`))
}

function isIPv4PrivateOrLocal(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4) return false
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : -1))
  if (octets.some((n) => n < 0 || n > 255)) return false
  const [a, b] = octets
  if (a === 127 || a === 10 || a === 0 || a === 169 && b === 254) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true
  return false
}

/** True for loopback, RFC1918/ULA/link-local and mDNS names a user can run a model on. */
export function isLocalBackendHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!h) return false
  if (isCloudModelHost(h)) return false
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h === '::') return true
  if (h.endsWith('.local') || h === 'local') return true
  if (h.endsWith('.internal') || h.endsWith('.lan')) return true
  if (h.endsWith('.localhost')) return true
  if (isIPv4PrivateOrLocal(h)) return true
  if (h.includes(':')) {
    // IPv6: loopback, link-local fe80::/10, unique-local fc00::/7 (fd00::/8 too).
    if (h === '::1' || h === '::') return true
    if (/^fe[89ab][0-9a-f]:/.test(h)) return true
    if (/^f[cd][0-9a-f]{2}:/.test(h)) return true
    // IPv4-mapped IPv6 loopback / private.
    if (h.startsWith('::ffff:')) return isLocalBackendHost(h.slice('::ffff:'.length))
    return false
  }
  // A numeric dotted IPv4 that is not private is a public endpoint.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return false
  return false
}

export interface BackendEndpointVerdict {
  ok: boolean
  reason?: string
  /** Normalised URL, including /v1 when the caller left it off. */
  baseURL?: string
}

function hostMatches(host: string, allowed: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, '')
  const a = allowed.trim().toLowerCase()
  return h === a || h.endsWith(`.${a}`)
}

/**
 * Check a backend base URL the way the desk and sidecar must both accept it.
 * Local/custom kinds: http(s), loopback/LAN only, `/v1` appended when missing.
 * Named cloud providers: http(s) on that provider's own host, default path when omitted.
 */
export function validateBackendURL(raw: string, kind?: BackendKind | null): BackendEndpointVerdict {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, reason: 'Base URL must be an http(s) URL' }
  let parsed: URL
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`)
  } catch {
    return { ok: false, reason: 'Base URL must be an http(s) URL' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Base URL must be an http(s) URL' }
  }
  const host = parsed.hostname.toLowerCase()
  if (!host) return { ok: false, reason: 'Base URL must be an http(s) URL' }

  const provider = kind ? cloudProvider(kind) : undefined
  if (provider) {
    if (!hostMatches(host, provider.host)) {
      return {
        ok: false,
        reason: `${host} is not ${provider.label}. Use ${provider.baseURL} (or a ${provider.host} host).`
      }
    }
    let path = parsed.pathname.replace(/\/+$/, '')
    if (!path) {
      path = new URL(provider.baseURL).pathname.replace(/\/+$/, '')
    }
    return { ok: true, baseURL: `${parsed.protocol}//${parsed.host}${path}` }
  }

  if (isCloudModelHost(host)) {
    return { ok: false, reason: `${host} is a cloud model API. Choose its provider, or use a local model server.` }
  }
  if (!isLocalBackendHost(host)) {
    return {
      ok: false,
      reason: `${host} is not a local or LAN backend. Use a loopback address (127.0.0.1, localhost), a .local/.lan/.internal name, or a private LAN address for your own server.`
    }
  }
  let path = parsed.pathname.replace(/\/+$/, '')
  if (!/\/v1$/i.test(path)) path = `${path}/v1`
  return { ok: true, baseURL: `${parsed.protocol}//${parsed.host}${path}` }
}

/** Local-only check used for the custom endpoint and existing local kinds. */
export function validateLocalBackendURL(raw: string): BackendEndpointVerdict {
  return validateBackendURL(raw, null)
}
