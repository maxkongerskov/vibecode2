// Thinking capability — a TypeScript port of AgentCore's ThinkingModelScanner
// (Sources/AgentCore/Catalog/ThinkingCapability.swift, pinned 16d8a8c). Most local
// OpenAI-compatible servers do not advertise thinking support in /v1/models, so the
// model id is scanned against the known reasoning families. Unknown models return
// null and the Think chip stays hidden.
//
// The sidecar makes the authoritative decision (session.started.thinkingSupported and
// its own clamp in the request body); this port exists so the picker and the Think
// chip show only the levels the model family can actually encode.

export type ThinkEffort = 'off' | 'low' | 'medium' | 'high' | 'max'

export type ThinkingStyle = 'openaiReasoningEffort' | 'openaiReasoningObject' | 'glmThinking' | 'anthropicBudget'

export interface ThinkingCapability {
  style: ThinkingStyle
  /** Levels this family supports, in ascending order. Never show a level it can't encode. */
  levels: ThinkEffort[]
  defaultLevel: ThinkEffort
  /** Human label: "Thinking" or "Reasoning". */
  label: string
}

export const THINK_EFFORTS: ThinkEffort[] = ['off', 'low', 'medium', 'high', 'max']

export const THINK_LABELS: Record<ThinkEffort, string> = {
  off: 'Off',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  max: 'Max'
}

/** Short labels for the Think chip (mirrors ThinkingEffort.shortTitle). */
export const THINK_CHIP_VALUES: Record<ThinkEffort, string> = {
  off: 'Off',
  low: 'Low',
  medium: 'Med',
  high: 'High',
  max: 'Max'
}

const OPENAI_FULL: ThinkEffort[] = ['off', 'low', 'medium', 'high', 'max']
const QWEN_LEVELS: ThinkEffort[] = ['off', 'low', 'medium', 'high']
const GLM_LEVELS: ThinkEffort[] = ['off', 'high', 'max']
const O_SERIES_LEVELS: ThinkEffort[] = ['low', 'medium', 'high']
const GROK_LEVELS: ThinkEffort[] = ['low', 'medium', 'high', 'max']

function matches(id: string, anyOf: string[]): boolean {
  return anyOf.some((needle) => id.includes(needle))
}

function normalizeModelId(modelId: string): string {
  let id = modelId.trim().toLowerCase()
  if (id.includes('/')) id = id.split('/').pop() ?? id
  for (const ext of ['.gguf', '.safetensors', '.bin', '.mlx']) {
    if (id.endsWith(ext)) id = id.slice(0, -ext.length)
  }
  return id
}

function cap(style: ThinkingStyle, levels: ThinkEffort[], defaultLevel: ThinkEffort, label: string): ThinkingCapability {
  return { style, levels, defaultLevel, label }
}

/** Detect thinking support for a model id. Returns null for non-reasoning models. */
export function detectThinking(modelId: string): ThinkingCapability | null {
  const id = normalizeModelId(modelId)
  if (!id) return null

  // GLM / z.ai (GLM-5.x, GLM-4.5+ MoE): thinking { type } + reasoning_effort high|max only.
  if (matches(id, ['glm-5', 'glm5', 'glm_5', 'glm-4.5', 'glm-4.6', 'glm-4.7', 'glm-moe', 'glm_moe', 'glm-4-moe'])) {
    return cap('glmThinking', GLM_LEVELS, 'high', 'Thinking')
  }

  // MiniMax reasoners (M1/M2/M3).
  if (matches(id, ['minimax-m1', 'minimax-m2', 'minimax-m3', 'mini-max-m'])) {
    return cap('openaiReasoningEffort', QWEN_LEVELS, 'medium', 'Thinking')
  }

  // OpenAI o-series / GPT-5 / gpt-oss / codex.
  if (matches(id, ['o1', 'o3', 'o4', 'gpt-5', 'gpt5', 'gpt-oss', 'codex'])) {
    const full = matches(id, ['gpt-5.1', 'gpt-5.2', 'gpt-5.5', 'gpt-5.4', 'xhigh', 'oss'])
    return cap('openaiReasoningEffort', full ? OPENAI_FULL : O_SERIES_LEVELS, 'medium', 'Reasoning')
  }

  // DeepSeek reasoners.
  if (matches(id, ['deepseek-r1', 'deepseek-reasoner', 'deepseek-v4', 'r1-'])) {
    return cap('openaiReasoningEffort', OPENAI_FULL, 'medium', 'Thinking')
  }

  // Qwen / QwQ thinking variants (not plain qwen2.5 instruct, not Qwen3 Instruct 2507).
  const isQwen3Instruct2507 = id.includes('qwen3') && id.includes('instruct') && id.includes('2507')
  if (!isQwen3Instruct2507 && (matches(id, ['qwq', 'qwen3']) || (id.includes('qwen') && id.includes('think')))) {
    return cap('openaiReasoningEffort', QWEN_LEVELS, 'medium', 'Thinking')
  }

  // Grok reasoning ids.
  if (matches(id, ['grok-3', 'grok-4', 'grok-4.5', 'grok-4-1', 'grok-reason'])) {
    return cap('openaiReasoningEffort', GROK_LEVELS, 'high', 'Reasoning')
  }

  // Claude extended thinking (3.7 / 4+ only).
  if (
    matches(id, ['claude-sonnet-4', 'claude-opus-4', 'claude-haiku-4', 'claude-3-7', 'claude-3.7', 'claude-4-', 'claude-4.']) ||
    id.endsWith('claude-4') ||
    id.includes('claude4')
  ) {
    return cap('anthropicBudget', OPENAI_FULL, 'medium', 'Thinking')
  }

  // oMLX quant dumps inherit the family table.
  if (matches(id, ['mxfp4', 'mxfp8'])) {
    if (matches(id, ['glm'])) return cap('glmThinking', GLM_LEVELS, 'high', 'Thinking')
    if (matches(id, ['qwen', 'qwq'])) return cap('openaiReasoningEffort', QWEN_LEVELS, 'medium', 'Thinking')
    if (matches(id, ['deepseek', 'r1'])) return cap('openaiReasoningEffort', OPENAI_FULL, 'medium', 'Thinking')
  }

  // Generic: the id literally says reason/think.
  if (id.includes('reason') || id.includes('think')) {
    return cap('openaiReasoningEffort', OPENAI_FULL, 'medium', 'Thinking')
  }

  return null
}

export interface ThinkingModelHint {
  id: string
  supportsThinking?: boolean
  family?: string
}

/**
 * Resolve thinking capability from the model id plus native runtime metadata.
 * Explicit `supportsThinking: false` wins; native `true` enables a conservative fallback
 * for model families the id scanner does not know yet (mirrors ModelCapabilities.swift).
 */
export function detectThinkingForModel(model: ThinkingModelHint): ThinkingCapability | null {
  if (model.supportsThinking === false) return null
  const direct = detectThinking(model.id)
  if (direct) return direct
  if (model.supportsThinking !== true) return null
  const family = (model.family ?? '').toLowerCase()
  if (family.includes('glm')) return cap('glmThinking', GLM_LEVELS, 'high', 'Thinking')
  if (family.includes('grok')) return cap('openaiReasoningEffort', GROK_LEVELS, 'high', 'Reasoning')
  return cap('openaiReasoningEffort', QWEN_LEVELS, 'medium', 'Thinking')
}

/** Clamp a chosen effort to the levels the capability supports (mirrors ThinkingCapability.clamp). */
export function clampEffort(capability: ThinkingCapability, effort: ThinkEffort): ThinkEffort {
  if (capability.levels.includes(effort)) return effort
  if (capability.levels.includes(capability.defaultLevel)) return capability.defaultLevel
  return capability.levels[0] ?? 'off'
}
