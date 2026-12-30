// Local-model compatibility catalog (schema v2, version 2026-12-30).
// Source of truth: model-catalog.json. Runtime native metadata always wins, then an
// explicit user override, then this catalog, then conservative heuristics. Values are
// conservative and never invent a context window for an unknown model id.
// A maintenance script validates the JSON and regenerates the Swift loader.
import catalogData from './model-catalog.json'

export type CatalogReasoningEffort = 'off' | 'low' | 'medium' | 'high' | 'max'

export interface ModelReasoningProfile {
  toggle: boolean
  levels: CatalogReasoningEffort[]
  defaultLevel: CatalogReasoningEffort
  minBudgetTokens?: number
  maxBudgetTokens?: number
  field?: string
}

export interface ModelSamplingProfile {
  temperature?: number
  topP?: number
}

export interface ModelCompatibilityDefaults {
  maxTokensField?: 'max_tokens' | 'max_completion_tokens'
  streamUsage?: boolean
  reasoningField?: string
  requireReasoning?: boolean
  requireAssistantAfterTool?: boolean
  requireFinishReason?: boolean
  supportsPromptCacheKey?: boolean
  cacheFormat?: 'anthropic' | 'alibaba'
  requireSignature?: boolean
  supportsEffortUpdates?: boolean
  supportsSystemUpdates?: boolean
  mediaInput?: 'assets' | 'state' | 'root'
}

export interface ModelCatalogProfile {
  family?: string
  contextLength?: number
  quantization?: string
  runtime?: string
  maxInputTokens?: number
  maxOutputTokens?: number
  parameterCountB?: number
  supportsTools?: boolean
  supportsThinking?: boolean
  supportsVision?: boolean
  reasoning?: ModelReasoningProfile
  sampling?: ModelSamplingProfile
  promptStrategy?: string
  quantizationNotes?: string
  compatibility?: ModelCompatibilityDefaults
  source?: string
  catalogVersion?: string
}

export interface ModelCatalogEntry extends ModelCatalogProfile {
  id: string
  aliases?: string[]
}

interface CatalogFile {
  version: string
  source: string
  schemaVersion: number
  models: ModelCatalogEntry[]
}

const CATALOG = catalogData as unknown as CatalogFile

export const MODEL_CATALOG_VERSION = CATALOG.version
export const MODEL_CATALOG_SOURCE = CATALOG.source
export const MODEL_CATALOG_SCHEMA_VERSION = CATALOG.schemaVersion
export const MODEL_CATALOG: readonly ModelCatalogEntry[] = CATALOG.models

/** Model ids used by the drift/fixture tests (all 53 curated entries). */
export const MODEL_CATALOG_FIXTURES: readonly string[] = CATALOG.models.map((entry) => entry.id)

const EFFORT_LEVELS: readonly CatalogReasoningEffort[] = ['off', 'low', 'medium', 'high', 'max']

/** Normalize provider prefix, GGUF/Ollama suffixes, quant tags and instruction suffixes. */
export function normalizeCatalogModelId(raw: string): string {
  let id = raw.trim().toLowerCase()
  if (id.includes('/')) id = id.slice(id.lastIndexOf('/') + 1)
  id = id.replace(/\.(gguf|safetensors|bin|mlx)$/i, '')
  id = id.replace(/:(latest)$/i, '')
  id = id.replace(/:/g, '-')
  // Strip trailing format, quantization and instruction tokens in any order. Studio ids
  // look like `...-GGUF:UD-Q2_K_XL` or `...-GGUF:BF16`, so one pass is not enough.
  let previous = ''
  while (previous !== id) {
    previous = id
    id = id.replace(/[-_](?:(?:ud|imatrix)[-_])?(?:iq\d(?:_[a-z0-9]+)*|q\d(?:_[a-z0-9]+)*|f16|bf16|fp16|4bit|8bit)$/i, '')
    id = id.replace(/-(gguf|mlx|safetensors|instruct|it)$/i, '')
    id = id.replace(/-20\d{2}[-_]?\d{2}[-_]?\d{2}$/i, '')
  }
  id = id.replace(/^gemma(\d)/i, 'gemma-$1')
  id = id.replace(/^llama(\d)/i, 'llama-$1')
  return id
}

/**
 * Map provider-advertised reasoning levels onto VibeCode2's five-step effort ladder.
 * Studio reports names like `minimal` and `xhigh`; we fold those to the nearest
 * supported protocol step while preserving the model's advertised subset.
 */
export function advertisedReasoningProfile(input: {
  levels?: unknown
  defaultLevel?: unknown
  alwaysOn?: unknown
}): ModelReasoningProfile | undefined {
  const aliases: Record<string, CatalogReasoningEffort> = {
    none: 'off',
    off: 'off',
    disabled: 'off',
    minimal: 'low',
    lowest: 'low',
    low: 'low',
    medium: 'medium',
    med: 'medium',
    high: 'high',
    highest: 'high',
    xhigh: 'max',
    max: 'max'
  }
  const rawLevels = Array.isArray(input.levels)
    ? input.levels.filter((value): value is string => typeof value === 'string')
    : []
  const mapped = new Set<CatalogReasoningEffort>()
  for (const raw of rawLevels) {
    const level = aliases[raw.trim().toLowerCase()]
    if (level) mapped.add(level)
  }
  // Some servers (LM Studio) use `reasoning.allowed_options: ["off","on"]`; that is a
  // presence flag, not an effort ladder, so let the family fallback provide levels.
  if (![...mapped].some((level) => level !== 'off')) return undefined
  if (input.alwaysOn === false) mapped.add('off')
  const levels = EFFORT_LEVELS.filter((level) => mapped.has(level))
  if (levels.length === 0) return undefined
  const rawDefault = typeof input.defaultLevel === 'string' ? aliases[input.defaultLevel.trim().toLowerCase()] : undefined
  const defaultLevel =
    rawDefault && levels.includes(rawDefault)
      ? rawDefault
      : levels.includes('medium')
        ? 'medium'
        : levels.includes('high')
          ? 'high'
          : (levels.find((level) => level !== 'off') ?? levels[0]!)
  return { toggle: levels.includes('off'), levels, defaultLevel }
}

function familyOf(id: string): string | undefined {
  const text = id.toLowerCase()
  if (/gpt[-_]?oss/.test(text)) return 'gpt-oss'
  if (/qwen|qwq/.test(text)) return 'qwen'
  if (/glm|chatglm/.test(text)) return 'glm'
  if (/deepseek/.test(text)) return 'deepseek'
  if (/llama|code.?llama/.test(text)) return 'llama'
  if (/gemma/.test(text)) return 'gemma'
  if (/mistral|mixtral|magistral|devstral|nemochonk/.test(text)) return 'mistral'
  if (/muse-glimmer|glimmer/.test(text)) return 'glimmer'
  if (/(?:^|[/\s_-])phi[-_0-9]/.test(text)) return 'phi'
  if (/minimax|mini-max/.test(text)) return 'minimax'
  if (/claude|sonnet|opus|haiku/.test(text)) return 'claude'
  if (/gpt[-5]?|gpt5|codex|(?:^|[/\s_-])o[134](?:[-_.]|$)/.test(text)) return 'gpt'
  if (/grok/.test(text)) return 'grok'
  if (/kimi|moonshot/.test(text)) return 'kimi'
  if (/command-r|command-a/.test(text)) return 'command'
  return undefined
}

function parameterCountOf(id: string): number | undefined {
  const match = id.toLowerCase().match(/(?:^|[-_/ ])(\d+(?:\.\d+)?)b(?![a-z0-9])/)
  if (!match) return undefined
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 ? value : undefined
}

const EXACT_INDEX = new Map<string, ModelCatalogEntry>()
for (const entry of CATALOG.models) {
  EXACT_INDEX.set(normalizeCatalogModelId(entry.id), entry)
  for (const alias of entry.aliases ?? []) {
    EXACT_INDEX.set(normalizeCatalogModelId(alias), entry)
  }
}

// Generic family fallbacks for ids older/newer than the curated table.
const RULES: Array<{ pattern: RegExp; profile: ModelCatalogProfile }> = [
  { pattern: /glm-?4\.[567]|glm-moe|glm_moe/, profile: { family: 'glm', contextLength: 131_072, supportsThinking: true } },
  { pattern: /glm-?5/, profile: { family: 'glm', contextLength: 131_072, supportsThinking: true, reasoning: { toggle: true, levels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' } } },
  { pattern: /qwen3-vl/, profile: { family: 'qwen', contextLength: 131_072, supportsThinking: true, supportsVision: true } },
  { pattern: /qwen2(?:\.5)?-vl/, profile: { family: 'qwen', contextLength: 32_768, supportsVision: true } },
  { pattern: /qwen3-instruct-2507/, profile: { family: 'qwen', contextLength: 40_960 } },
  { pattern: /qwen3/, profile: { family: 'qwen', contextLength: 40_960, supportsThinking: true } },
  { pattern: /qwen4/, profile: { family: 'qwen', contextLength: 131_072, supportsThinking: true, supportsVision: true } },
  { pattern: /muse-glimmer|glimmer-1\.5/, profile: { family: 'glimmer', contextLength: 131_072, supportsThinking: true } },
  { pattern: /nemochonk/, profile: { family: 'mistral', contextLength: 131_072, supportsThinking: true, supportsVision: true } },
  { pattern: /magistral/, profile: { family: 'mistral', contextLength: 131_072, supportsThinking: true } },
  { pattern: /qwq/, profile: { family: 'qwen', contextLength: 131_072, supportsThinking: true } },
  { pattern: /qwen2\.5/, profile: { family: 'qwen', contextLength: 32_768 } },
  { pattern: /deepseek-r1|deepseek-reasoner|deepseek-v[34]/, profile: { family: 'deepseek', contextLength: 131_072, supportsThinking: true } },
  { pattern: /deepseek-v[23]/, profile: { family: 'deepseek', contextLength: 131_072 } },
  { pattern: /gpt[-_]?oss/, profile: { family: 'gpt-oss', contextLength: 131_072, supportsThinking: true } },
  { pattern: /minimax-m[123]/, profile: { family: 'minimax', contextLength: 196_608, supportsThinking: true } },
  { pattern: /kimi-k2|moonshot/, profile: { family: 'kimi', contextLength: 131_072, supportsThinking: true } },
  { pattern: /gemma-?4/, profile: { family: 'gemma', contextLength: 262_144, supportsVision: true } },
  { pattern: /gemma-?3/, profile: { family: 'gemma', contextLength: 131_072, supportsVision: true } },
  { pattern: /llama-?3\.[123]/, profile: { family: 'llama', contextLength: 131_072 } },
  { pattern: /mistral|mixtral|magistral|devstral/, profile: { family: 'mistral', contextLength: 131_072 } },
  { pattern: /phi-?4/, profile: { family: 'phi', contextLength: 16_384 } },
  { pattern: /pixtral|llava|minicpm-v|vision/, profile: { supportsVision: true } },
  { pattern: /grok/, profile: { family: 'grok', supportsThinking: true } },
  { pattern: /command-[ra]/, profile: { family: 'command', contextLength: 131_072 } }
]

/** Look up known model metadata for an id. Unknown ids return null. */
export function lookupModelCatalog(modelId: string): ModelCatalogProfile | null {
  const raw = modelId.trim()
  if (!raw) return null
  const id = normalizeCatalogModelId(raw)
  if (!id) return null
  const matched: ModelCatalogProfile = {}
  const seen = new Set<string>()
  const explicit = EXACT_INDEX.get(id)
  const apply = (source: ModelCatalogProfile | undefined): void => {
    if (!source) return
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined || seen.has(key) || key === 'id' || key === 'aliases') continue
      ;(matched as Record<string, unknown>)[key] = value
      seen.add(key)
    }
  }
  apply(explicit)
  for (const rule of RULES) {
    if (!rule.pattern.test(id)) continue
    apply(rule.profile)
  }
  if (Object.keys(matched).length === 0) return null
  const family = matched.family ?? familyOf(id)
  const params = parameterCountOf(id)
  if (family !== undefined) matched.family = family
  if (params !== undefined && matched.parameterCountB === undefined) matched.parameterCountB = params
  matched.catalogVersion = MODEL_CATALOG_VERSION
  return matched
}

/** Conservative catalog context length for an id that omitted server metadata. */
export function catalogContextLength(modelId: string): number | undefined {
  return lookupModelCatalog(modelId)?.contextLength
}

export type ProfileSource = 'runtime' | 'user' | 'catalog' | 'heuristic' | 'none'

export interface ModelRuntimeMetadata {
  contextLength?: number
  maxInputTokens?: number
  maxOutputTokens?: number
  parameterCountB?: number
  supportsTools?: boolean
  supportsThinking?: boolean
  supportsVision?: boolean
  family?: string
  quantization?: string
}

export interface ModelProfileResolution {
  id: string
  profile: ModelCatalogProfile
  contextSource: ProfileSource
  compatibilitySource: ProfileSource
  reasoningSource: ProfileSource
}

/**
 * Resolve the effective model profile with the blueprint precedence:
 * runtime native metadata > explicit user override > catalog > conservative heuristics.
 * Context length is never invented: unknown ids keep `contextLength` undefined.
 */
export function resolveModelProfile(input: {
  id: string
  runtime?: ModelRuntimeMetadata
  userOverride?: ModelCatalogProfile
}): ModelProfileResolution {
  const catalog = lookupModelCatalog(input.id)
  const runtime = input.runtime ?? {}
  const user = input.userOverride ?? {}
  const profile: ModelCatalogProfile = {}
  const sources: Record<'contextLength' | 'compatibility' | 'reasoning', ProfileSource> = {
    contextLength: 'none',
    compatibility: 'none',
    reasoning: 'none'
  }
  const pick = <K extends keyof ModelCatalogProfile>(
    key: K,
    source: ProfileSource
  ): void => {
    if (profile[key] !== undefined) return
    const runtimeValue = (runtime as Record<string, unknown>)[key]
    if (runtimeValue !== undefined) {
      profile[key] = runtimeValue as ModelCatalogProfile[K]
      if (key === 'contextLength' || key === 'reasoning' || key === 'compatibility') {
        ;(sources as Record<string, ProfileSource>)[key] = 'runtime'
      }
      return
    }
    if (user[key] !== undefined) {
      profile[key] = user[key]
      if (key === 'contextLength' || key === 'reasoning' || key === 'compatibility') {
        ;(sources as Record<string, ProfileSource>)[key] = 'user'
      }
      return
    }
    if (catalog?.[key] !== undefined) {
      profile[key] = catalog[key]
      if (key === 'contextLength' || key === 'reasoning' || key === 'compatibility') {
        ;(sources as Record<string, ProfileSource>)[key] = 'catalog'
      }
      return
    }
    void source
  }
  pick('contextLength', 'runtime')
  pick('maxInputTokens', 'runtime')
  pick('maxOutputTokens', 'runtime')
  pick('parameterCountB', 'runtime')
  pick('supportsTools', 'runtime')
  pick('supportsThinking', 'runtime')
  pick('supportsVision', 'runtime')
  pick('family', 'runtime')
  pick('quantization', 'runtime')
  pick('reasoning', 'runtime')
  pick('sampling', 'runtime')
  pick('promptStrategy', 'runtime')
  pick('quantizationNotes', 'runtime')
  pick('compatibility', 'runtime')
  // Conservative heuristics fill only descriptive fields, never a context window.
  if (profile.family === undefined) {
    profile.family = familyOf(normalizeCatalogModelId(input.id))
  }
  if (profile.parameterCountB === undefined) {
    profile.parameterCountB = parameterCountOf(normalizeCatalogModelId(input.id))
  }
  if (profile.promptStrategy === undefined && profile.family !== undefined) {
    profile.promptStrategy = `${profile.family}-conservative`
  }
  return {
    id: input.id,
    profile,
    contextSource: sources.contextLength,
    compatibilitySource: sources.compatibility,
    reasoningSource: sources.reasoning
  }
}

/** Validate a reasoning profile (used by the catalog maintenance script and tests). */
export function reasoningProfileProblem(profile: ModelReasoningProfile | undefined): string | null {
  if (!profile) return null
  if (!Array.isArray(profile.levels) || profile.levels.length === 0) return 'reasoning.levels must be non-empty'
  if (profile.levels.some((level) => !EFFORT_LEVELS.includes(level))) return 'reasoning.levels contains unknown level'
  if (!profile.levels.includes(profile.defaultLevel)) return 'reasoning.defaultLevel must be in levels'
  if (profile.toggle && !profile.levels.includes('off')) return 'toggle=true requires off in levels'
  if (profile.minBudgetTokens !== undefined && profile.minBudgetTokens <= 0) return 'minBudgetTokens must be positive'
  if (
    profile.minBudgetTokens !== undefined &&
    profile.maxBudgetTokens !== undefined &&
    profile.maxBudgetTokens < profile.minBudgetTokens
  ) {
    return 'maxBudgetTokens must be >= minBudgetTokens'
  }
  return null
}
