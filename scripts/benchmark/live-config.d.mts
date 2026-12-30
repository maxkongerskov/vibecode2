export const LIVE_ENV: {
  enabled: string
  baseURL: string
  model: string
  backend: string
  apiKeyEnv: string
  timeoutMs: string
  contextLength: string
  parametersB: string
  modelDigest: string
  repeats: string
  quantization: string
}
export const DEFAULT_API_KEY_ENV: string
export const DEFAULT_LIVE_TIMEOUT_MS: number
export const LOCAL_BACKEND_KINDS: string[]
export const CLOUD_BACKEND_HOSTS: Record<string, string>
export const BACKEND_KINDS: string[]

export interface LiveTarget {
  backendKind: string
  baseURL: string
  model: string
  apiKeyConfigured: boolean
}

export interface ParsedLiveConfig {
  ok: boolean
  live: boolean
  error?: string
  baseURL: string | null
  model: string | null
  backendKind: string
  apiKeyEnv: string
  apiKey: string | null
  apiKeyPresent: boolean
  timeoutMs: number
  contextLength: number | null
  parameterCountB: number | null
  modelDigest: string | null
  repeats: number
  quantization: string | null
  target: LiveTarget | null
}

export function isLiveEnabled(args: string[], env: Record<string, string | undefined>): boolean
export function flagValue(args: string[], name: string): string | undefined
export function inferBackendKind(baseURL: string): string
export function publicBaseURL(baseURL: string): string
export function parseLiveConfig(input?: {
  args?: string[]
  env?: Record<string, string | undefined>
}): ParsedLiveConfig
