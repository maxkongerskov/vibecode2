// engine-bridge — main-only. Owns the vibecode2-headless sidecar process and the
// local-backend model discovery the renderer asks for over IPC. The renderer never
// spawns processes; it reaches this module only through the preload bridge.

import { existsSync } from 'node:fs'
import { join } from 'node:path'

export {
  advertisedContextLength,
  BACKENDS,
  knownContextLength,
  backendURLProblem,
  modelsEndpoint,
  normalizeBaseURL,
  parseModelsResponse,
  parseParameterCountB,
  probeModels,
  probeModelsCached,
  resetModelInventoryCache,
  isEmbeddingModelId,
  parseLmStudioV0Models,
  parseLmStudioV1Models,
  parseOllamaPs,
  parseOllamaShow,
  parseOllamaTags,
  resolveContextLength,
  type ModelCachePolicy,
  type BackendDefaults,
  type ModelsProbe,
  type ProbeOptions,
  type ProbedModel
} from './models'
export {
  lookupModelCatalog,
  catalogContextLength,
  normalizeCatalogModelId,
  resolveModelProfile,
  reasoningProfileProblem,
  MODEL_CATALOG,
  MODEL_CATALOG_FIXTURES,
  MODEL_CATALOG_VERSION,
  MODEL_CATALOG_SOURCE,
  MODEL_CATALOG_SCHEMA_VERSION,
  type ModelCatalogEntry,
  type ModelCatalogProfile,
  type ModelCompatibilityDefaults,
  type ModelProfileResolution,
  type ModelReasoningProfile,
  type ModelRuntimeMetadata,
  type ProfileSource
} from './model-catalog'
export { SidecarChannel, type RequestResult, type SidecarChannelOptions } from './sidecar'
export {
  DirectSandboxRuntime,
  buildSandboxProfile,
  createSandboxRuntime,
  sidecarSpawnCommand,
  type SandboxRuntime,
  type SandboxRuntimeOptions
} from './sandbox'
export {
  DEFAULT_CHAT_KEY,
  EngineSessionPool,
  type EngineSessionPoolOptions,
  type EngineSessionPoolStats
} from './pool'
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
  // Packaged app: the release sidecar ships in Contents/Resources/sidecar/.
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    const packaged = join(resourcesPath, 'sidecar', 'vibecode2-headless')
    if (existsSync(packaged)) return packaged
  }
  const debug = join(appPath, 'sidecar', '.build', 'debug', 'vibecode2-headless')
  if (existsSync(debug)) return debug
  return join(appPath, 'sidecar', '.build', 'release', 'vibecode2-headless')
}
