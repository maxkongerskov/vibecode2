// Local-model compatibility catalog. Runtime discovery (native Ollama / LM Studio metadata)
// always wins; these known family entries fill gaps when a server omits context, parameter,
// family or reasoning/vision metadata. Values are conservative — never invent a window for an
// unknown model id.

export interface ModelCatalogProfile {
  family?: string
  contextLength?: number
  parameterCountB?: number
  supportsThinking?: boolean
  supportsVision?: boolean
}

interface CatalogRule {
  pattern: RegExp
  profile: ModelCatalogProfile
}

function familyOf(id: string): string | undefined {
  const text = id.toLowerCase()
  if (/gpt[-_]?oss/.test(text)) return 'gpt-oss'
  if (/qwen|qwq/.test(text)) return 'qwen'
  if (/glm|chatglm/.test(text)) return 'glm'
  if (/deepseek/.test(text)) return 'deepseek'
  if (/llama|code.?llama/.test(text)) return 'llama'
  if (/gemma/.test(text)) return 'gemma'
  if (/mistral|mixtral|magistral|devstral/.test(text)) return 'mistral'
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

const RULES: CatalogRule[] = [
  // Specific ids first so the generic family fallbacks never shadow them.
  { pattern: /glm-?5(?:[.-]|$)|glm5/, profile: { family: 'glm', contextLength: 256_000, supportsThinking: true } },
  { pattern: /qwen3-coder-next|qwen3\.6/, profile: { family: 'qwen', contextLength: 262_144, supportsThinking: true } },
  { pattern: /qwen3-coder/, profile: { family: 'qwen', contextLength: 262_144, supportsThinking: true } },
  { pattern: /qwen3-vl/, profile: { family: 'qwen', contextLength: 131_072, supportsThinking: true, supportsVision: true } },
  { pattern: /qwen2(?:\.5)?-vl/, profile: { family: 'qwen', contextLength: 32_768, supportsVision: true } },
  { pattern: /qwen3-instruct-2507/, profile: { family: 'qwen', contextLength: 40_960 } },
  { pattern: /qwen3/, profile: { family: 'qwen', contextLength: 40_960, supportsThinking: true } },
  { pattern: /qwq/, profile: { family: 'qwen', contextLength: 131_072, supportsThinking: true } },
  { pattern: /qwen2\.5/, profile: { family: 'qwen', contextLength: 32_768 } },
  { pattern: /glm-4\.[567]|glm-moe|glm_moe/, profile: { family: 'glm', contextLength: 131_072, supportsThinking: true } },
  { pattern: /deepseek-r1|deepseek-reasoner|deepseek-v4/, profile: { family: 'deepseek', contextLength: 131_072, supportsThinking: true } },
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
  { pattern: /claude/, profile: { family: 'claude' } },
  { pattern: /grok/, profile: { family: 'grok', supportsThinking: true } },
  { pattern: /command-[ra]/, profile: { family: 'command', contextLength: 131_072 } }
]

/** Look up known family metadata for a model id. Unknown ids return null. */
export function lookupModelCatalog(modelId: string): ModelCatalogProfile | null {
  const id = modelId.trim().toLowerCase()
  if (!id) return null
  const matched: ModelCatalogProfile = {}
  const seen = new Set<string>()
  for (const rule of RULES) {
    if (!rule.pattern.test(id)) continue
    for (const [key, value] of Object.entries(rule.profile)) {
      if (value === undefined || seen.has(key)) continue
      ;(matched as Record<string, unknown>)[key] = value
      seen.add(key)
    }
  }
  if (Object.keys(matched).length === 0) return null
  const family = matched.family ?? familyOf(id)
  const params = parameterCountOf(id)
  if (family !== undefined) matched.family = family
  if (params !== undefined) matched.parameterCountB = params
  return matched
}

/** Conservative catalog context length for an id that omitted server metadata. */
export function catalogContextLength(modelId: string): number | undefined {
  return lookupModelCatalog(modelId)?.contextLength
}
