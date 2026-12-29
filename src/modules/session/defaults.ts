// Backend/provider catalog for the renderer. Mirrors the main-side BACKENDS table
// (`src/modules/engine-bridge/models.ts`): the renderer never imports main code, so the
// small table is repeated here; a test asserts the two stay in step.
import { CLOUD_PROVIDERS, type BackendConfig, type BackendKind } from '@modules/protocol'
import { windowBridge, type DeskProbe } from './bridge'

export interface BackendChoice {
  kind: BackendKind
  label: string
  /** Default OpenAI-compatible base URL (includes /v1); custom has none. */
  baseURL?: string
}

export const BACKEND_CHOICES: BackendChoice[] = [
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

export const CUSTOM_BASE_URL_DEFAULT = 'http://127.0.0.1:1234/v1'

export function backendChoice(kind: BackendKind): BackendChoice | undefined {
  return BACKEND_CHOICES.find((choice) => choice.kind === kind)
}

export function defaultBaseURL(kind: BackendKind): string | undefined {
  return backendChoice(kind)?.baseURL
}

export function backendLabel(kind: BackendKind): string {
  return backendChoice(kind)?.label ?? kind
}

/** The URL to probe / start a session against: explicit, then the kind's default. */
export function backendBaseURL(config: BackendConfig): string {
  return config.baseURL ?? defaultBaseURL(config.kind) ?? CUSTOM_BASE_URL_DEFAULT
}

export interface DeskRouteConfig {
  backend: BackendConfig
  projectRoot: string
  modelId?: string
  resetModes: boolean
}

function isBackendKind(value: string | null): value is BackendKind {
  return value !== null && BACKEND_CHOICES.some((choice) => choice.kind === value)
}

/**
 * Parse the `#/desk?...` gate route:
 *   backend=<kind>&url=<base url>&project=<absolute folder>&model=<id>&reset=1
 * Returns null when no project folder is bound (the desk needs one to start a session).
 */
export function parseDeskQuery(params: URLSearchParams): DeskRouteConfig | null {
  const projectRoot = params.get('project')?.trim()
  if (!projectRoot || !projectRoot.startsWith('/')) return null
  const kindParam = params.get('backend')
  const kind: BackendKind = isBackendKind(kindParam) ? kindParam : 'custom'
  const url = params.get('url')?.trim()
  const fallback = defaultBaseURL(kind)
  const backend: BackendConfig =
    url && url.length > 0
      ? { kind, baseURL: url }
      : fallback
        ? { kind, baseURL: fallback }
        : kind === 'custom'
          ? { kind, baseURL: CUSTOM_BASE_URL_DEFAULT }
          : { kind }
  const modelId = params.get('model')?.trim() || undefined
  return {
    backend,
    projectRoot,
    ...(modelId ? { modelId } : {}),
    resetModes: params.get('reset') === '1'
  }
}

/**
 * What to tell the user about a backend and its key. Copy only — nothing here decides
 * whether a request is sent; the endpoint itself does that by answering 401 or not.
 */
export const BACKEND_KEY_HINT: Record<BackendKind, string> = {
  ollama: 'Ollama answers without a key.',
  unslothStudio: 'Studio asks every /v1 request for a Bearer key.',
  lmStudio: 'Only needed if you turned on an API key in LM Studio.',
  exo: 'EXO answers without a key.',
  omlx: 'Only needed if oMLX is set to require one.',
  custom: 'Only needed if your server asks for one.',
  ...Object.fromEntries(CLOUD_PROVIDERS.map((provider) => [provider.kind, provider.keyHint]))
} as Record<BackendKind, string>

/** Which backends have a key stored (presence, never the value). Null with no main process. */
export async function apiKeyKinds(): Promise<BackendKind[] | null> {
  const bridge = windowBridge()
  if (!bridge?.keyKinds) return null
  try {
    return await bridge.keyKinds()
  } catch {
    return null
  }
}

/** Store a backend's key with main, or forget it with null. The key does not come back. */
export async function saveApiKey(kind: BackendKind, key: string | null): Promise<boolean> {
  const bridge = windowBridge()
  if (!bridge?.setKey) return false
  try {
    return await bridge.setKey(kind, key)
  } catch {
    return false
  }
}

/**
 * Probe a backend/provider from anywhere in the renderer (Settings → Connection and Models).
 * The engine bridge owns the probe; this only reaches for the preload bridge and reports
 * null when there is none (plain browser, tests).
 */
export async function probeBackend(baseURL: string, kind?: BackendKind): Promise<DeskProbe | null> {
  const bridge = windowBridge()
  if (!bridge) return null
  try {
    return await bridge.probe(baseURL, kind)
  } catch {
    return null
  }
}
