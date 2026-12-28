// engine-bridge — main-only. Owns the vibecode2-headless sidecar process and the
// local-backend model discovery the renderer asks for over IPC. The renderer never
// spawns processes; it reaches this module only through the preload bridge.

import { existsSync } from 'node:fs'
import { join } from 'node:path'

export {
  advertisedContextLength,
  BACKENDS,
  knownContextLength,
  modelsEndpoint,
  normalizeBaseURL,
  parseModelsResponse,
  probeModels,
  resolveContextLength,
  type BackendDefaults,
  type ModelsProbe,
  type ProbeOptions,
  type ProbedModel
} from './models'
export { SidecarChannel, type RequestResult, type SidecarChannelOptions } from './sidecar'
export {
  EngineHost,
  type EngineCommand,
  type EngineCommandResult,
  type EngineHostOptions,
  type EngineStartInput,
  type EngineStartResult
} from './host'
export { sanitizeCommand, sanitizeStartInput } from './validate'

/**
 * Locate the sidecar binary: explicit override first, then the debug build in the repo
 * (dev/smoke). Packaging (Phase 10) ships the binary as an app resource.
 */
export function resolveSidecarBinary(appPath: string): string {
  const override = process.env.VIBECODE2_SIDECAR_BIN
  if (override) return override
  const debug = join(appPath, 'sidecar', '.build', 'debug', 'vibecode2-headless')
  if (existsSync(debug)) return debug
  return join(appPath, 'sidecar', '.build', 'release', 'vibecode2-headless')
}
