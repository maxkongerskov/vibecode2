// Phase 5: local-backend model discovery (main-side engine-bridge). Context length comes
// from the server's metadata first, then only the known catalog — never invented.
import { describe, expect, it } from 'vitest'
import {
  BACKENDS,
  advertisedContextLength,
  knownContextLength,
  lookupModelCatalog,
  MODEL_CATALOG,
  MODEL_CATALOG_FIXTURES,
  MODEL_CATALOG_SCHEMA_VERSION,
  MODEL_CATALOG_VERSION,
  normalizeCatalogModelId,
  probeModelsCached,
  reasoningProfileProblem,
  resetModelInventoryCache,
  resolveModelProfile,
  isEmbeddingModelId,
  modelsEndpoint,
  normalizeBaseURL,
  parseLmStudioV1Models,
  parseModelsResponse,
  parseParameterCountB,
  probeModels,
  resolveContextLength
} from '@modules/engine-bridge'
import { BACKEND_CHOICES } from '@modules/session'
import { CLOUD_PROVIDERS } from '@modules/protocol'
import { startMockModel } from './helpers/mock-model'

describe('backend catalog', () => {
  it('offers every local backend with its AgentCore default port plus cloud providers', () => {
    expect(BACKENDS.slice(0, 6).map((b) => [b.kind, b.baseURL])).toEqual([
      ['ollama', 'http://127.0.0.1:11434/v1'],
      ['unslothStudio', 'http://127.0.0.1:8888/v1'],
      ['lmStudio', 'http://127.0.0.1:1234/v1'],
      ['exo', 'http://127.0.0.1:52415/v1'],
      ['omlx', 'http://127.0.0.1:8080/v1'],
      ['custom', undefined]
    ])
    expect(BACKENDS).toHaveLength(6 + CLOUD_PROVIDERS.length)
    expect(BACKENDS.slice(6).map((b) => b.kind)).toEqual(CLOUD_PROVIDERS.map((provider) => provider.kind))
  })

  it('keeps the renderer copy in step with main’s BACKENDS table', () => {
    expect(BACKEND_CHOICES).toEqual(BACKENDS)
  })
})

describe('normalizeBaseURL', () => {
  it('accepts http(s), adds /v1 once, strips trailing slashes and query noise', () => {
    expect(normalizeBaseURL('http://127.0.0.1:11434')).toBe('http://127.0.0.1:11434/v1')
    expect(normalizeBaseURL('http://127.0.0.1:11434/')).toBe('http://127.0.0.1:11434/v1')
    expect(normalizeBaseURL('http://127.0.0.1:11434/v1/')).toBe('http://127.0.0.1:11434/v1')
    expect(normalizeBaseURL('http://127.0.0.1:11434/V1')).toBe('http://127.0.0.1:11434/V1')
    expect(normalizeBaseURL('https://box.local:8888/api')).toBe('https://box.local:8888/api/v1')
    expect(normalizeBaseURL('127.0.0.1:1234')).toBe('http://127.0.0.1:1234/v1')
    expect(normalizeBaseURL('https://openrouter.ai/api/v1', 'openrouter')).toBe('https://openrouter.ai/api/v1')
    expect(normalizeBaseURL('https://api.openai.com', 'openai')).toBe('https://api.openai.com/v1')
    expect(normalizeBaseURL('https://api.anthropic.com', 'anthropic')).toBe('https://api.anthropic.com/v1')
    expect(normalizeBaseURL('https://generativelanguage.googleapis.com', 'google')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai'
    )
    expect(normalizeBaseURL('https://openrouter.ai/api/v1')).toBeNull()
    expect(modelsEndpoint('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/v1/models')
  })

  it('rejects anything that is not an http(s) URL', () => {
    expect(normalizeBaseURL('')).toBeNull()
    expect(normalizeBaseURL('   ')).toBeNull()
    expect(normalizeBaseURL('ftp://127.0.0.1:11434/v1')).toBeNull()
    expect(normalizeBaseURL('file:///etc/passwd')).toBeNull()
    expect(normalizeBaseURL('http://')).toBeNull()
  })
})

describe('context length resolution', () => {
  it('reads the advertised metadata keys, including a nested metadata object', () => {
    expect(advertisedContextLength({ context_length: 8192 })).toBe(8192)
    expect(advertisedContextLength({ max_model_len: '32768' })).toBe(32_768)
    expect(advertisedContextLength({ native_context_length: 4096, max_context_length: 16_384 })).toBe(16_384)
    expect(advertisedContextLength({ metadata: { context_length: 65_536 } })).toBe(65_536)
    expect(advertisedContextLength({ maxContextLength: 12_000 })).toBe(12_000)
    expect(advertisedContextLength({ context_length: 0, max_model_len: -5 })).toBeUndefined()
    expect(advertisedContextLength({})).toBeUndefined()
  })

  it('knows a few catalog windows and never invents others', () => {
    expect(knownContextLength('glm-5.2')).toBe(256_000)
    expect(knownContextLength('Qwen3-Coder-Next')).toBe(262_144)
    expect(knownContextLength('gpt-oss-120b')).toBe(131_072)
    expect(knownContextLength('MiniMax-M2')).toBe(196_608)
    expect(knownContextLength('mock-model')).toBeUndefined()
    expect(knownContextLength('llama-1m')).toBeUndefined() // no 1M invented
  })

  it('prefers the server value over the catalog', () => {
    expect(resolveContextLength('glm-5.2', 32_768)).toBe(32_768)
    expect(resolveContextLength('glm-5.2', undefined)).toBe(256_000)
    expect(resolveContextLength('mock-model', 8192)).toBe(8192)
    expect(resolveContextLength('mock-model', undefined)).toBeUndefined()
  })
})

describe('parseModelsResponse', () => {
  it('parses nested Studio capabilities and advertised reasoning ladders', () => {
    const models = parseModelsResponse({
      object: 'list',
      data: [
        {
          id: 'unsloth/Qwen4-35B-A3B-GGUF',
          capabilities: {
            vision: true,
            tools: true,
            reasoning: true,
            reasoning_style: 'enable_thinking_effort',
            reasoning_always_on: false,
            reasoning_effort_levels: ['low', 'high', 'xhigh'],
            reasoning_effort_default: 'high'
          }
        },
        {
          id: 'unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF',
          capabilities: {
            vision: true,
            tools: true,
            reasoning: true,
            reasoning_style: 'reasoning_effort',
            reasoning_always_on: false,
            reasoning_effort_levels: ['low', 'high', 'max']
          }
        },
        {
          id: 'unsloth/Muse-Glimmer-1.5-30B-GGUF',
          capabilities: {
            reasoning: true,
            reasoning_always_on: false,
            reasoning_effort_levels: ['low', 'medium', 'high', 'xhigh']
          }
        },
        {
          id: 'unsloth/DeepSeek-V4.1-Flash-1214-GGUF:UD-Q2_K_XL',
          capabilities: {
            reasoning: true,
            reasoning_always_on: false,
            reasoning_effort_levels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
          }
        },
        {
          id: 'unsloth/Qwen3.5-4B-MTP-GGUF',
          capabilities: { tools: true, reasoning: true, reasoning_style: 'enable_thinking', reasoning_always_on: false }
        },
        {
          id: 'always-on-model',
          capabilities: { reasoning: true, reasoning_always_on: true, reasoning_effort_levels: ['high', 'max'] }
        },
        { id: 'plain-chat', capabilities: { reasoning: false, tools: false } }
      ]
    })
    const qwen4 = models.find((model) => model.id === 'unsloth/Qwen4-35B-A3B-GGUF')
    expect(qwen4).toMatchObject({
      supportsTools: true,
      supportsVision: true,
      supportsThinking: true,
      profile: { reasoning: { toggle: true, levels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' } }
    })
    const nemo = models.find((model) => model.id === 'unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF')
    expect(nemo?.profile?.reasoning).toMatchObject({ levels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' })
    const glimmer = models.find((model) => model.id === 'unsloth/Muse-Glimmer-1.5-30B-GGUF')
    expect(glimmer?.profile?.reasoning).toMatchObject({
      levels: ['off', 'low', 'medium', 'high', 'max'],
      defaultLevel: 'medium'
    })
    const deepseek = models.find((model) => model.id === 'unsloth/DeepSeek-V4.1-Flash-1214-GGUF:UD-Q2_K_XL')
    expect(deepseek?.profile?.reasoning).toMatchObject({
      levels: ['off', 'low', 'medium', 'high', 'max'],
      defaultLevel: 'medium'
    })
    const qwen35 = models.find((model) => model.id === 'unsloth/Qwen3.5-4B-MTP-GGUF')
    expect(qwen35?.supportsThinking).toBe(true)
    expect(qwen35?.profile?.reasoning).toBeUndefined()
    const alwaysOn = models.find((model) => model.id === 'always-on-model')
    expect(alwaysOn?.profile?.reasoning).toMatchObject({ toggle: false, levels: ['high', 'max'], defaultLevel: 'high' })
    const plain = models.find((model) => model.id === 'plain-chat')
    expect(plain).toMatchObject({ supportsTools: false, supportsThinking: false })
  })

  it('accepts { data } and bare arrays, dedupes, sorts, and resolves context', () => {
    const models = parseModelsResponse({
      object: 'list',
      data: [
        { id: 'zeta', context_length: 8192 },
        { id: 'alpha', metadata: { max_context_length: 32_768 } },
        { id: ' alpha ' },
        { id: 'name-differs', name: 'Friendly Name' },
        { id: '', object: 'model' },
        { notAnId: true },
        'garbage'
      ]
    })
    expect(models).toEqual([
      { id: 'alpha', contextLength: 32_768 },
      { id: 'name-differs', displayName: 'Friendly Name' },
      { id: 'zeta', contextLength: 8192 }
    ])
    expect(parseModelsResponse([{ id: 'b' }, { id: 'a' }])).toEqual([{ id: 'a' }, { id: 'b' }])
    expect(parseModelsResponse({ object: 'list' })).toEqual([])
    expect(parseModelsResponse(null)).toEqual([])
  })
})

describe('probeModels (connection test)', () => {
  it('lists a real local /v1/models endpoint', async () => {
    const mock = await startMockModel('qwen3-8b', [])
    try {
      const probe = await probeModels(mock.url)
      expect(probe.ok).toBe(true)
      expect(probe.baseURL).toBe(mock.url)
      expect(probe.models.map((m) => m.id)).toEqual(['qwen3-8b'])
      expect(probe.latencyMs).toBeGreaterThanOrEqual(0)
      expect(probe.error).toBeUndefined()
    } finally {
      await mock.close()
    }
  })

  it('normalizes a bare host:port before probing', async () => {
    const mock = await startMockModel('qwen3-8b', [])
    try {
      const withoutV1 = mock.url.replace(/\/v1$/, '')
      const probe = await probeModels(withoutV1)
      expect(probe.ok).toBe(true)
      expect(probe.baseURL).toBe(mock.url)
    } finally {
      await mock.close()
    }
  })

  it('reports unreachable servers and HTTP errors without throwing', async () => {
    const badURL = await probeModels('ftp://nope/v1')
    expect(badURL).toMatchObject({ ok: false, error: 'Base URL must be an http(s) URL' })

    const refused = await probeModels('http://127.0.0.1:1/v1', { timeoutMs: 150 })
    expect(refused.ok).toBe(false)
    expect(refused.models).toEqual([])
    expect(typeof refused.error).toBe('string')

    const httpError = await probeModels('http://127.0.0.1:9/v1', {
      timeoutMs: 200,
      fetchImpl: (async () => new Response('nope', { status: 503 })) as typeof fetch
    })
    expect(httpError).toMatchObject({ ok: false, error: 'HTTP 503' })

    const timeout = await probeModels('http://127.0.0.1:9/v1', {
      timeoutMs: 50,
      fetchImpl: (async () => {
        throw Object.assign(new Error('aborted'), { name: 'TimeoutError' })
      }) as typeof fetch
    })
    expect(timeout).toMatchObject({ ok: false, error: 'timed out' })
  })

  it('answers a keyed backend only when the key rides along as a Bearer header', async () => {
    const mock = await startMockModel('qwen3-8b', [], { apiKey: 'studio-key' })
    try {
      // Without a key: the 401 is reported with the server's own words, not just a number.
      const bare = await probeModels(mock.url)
      expect(bare.ok).toBe(false)
      expect(bare.error).toBe('HTTP 401 — Not authenticated')
      expect(mock.refused).toBe(1)

      const wrong = await probeModels(mock.url, { apiKey: 'not-the-key' })
      expect(wrong.ok).toBe(false)
      expect(mock.refused).toBe(2)

      const withKey = await probeModels(mock.url, { apiKey: 'studio-key' })
      expect(withKey.ok).toBe(true)
      expect(withKey.models.map((m) => m.id)).toEqual(['qwen3-8b'])
    } finally {
      await mock.close()
    }
  })

  it('probes a cloud provider with its kind and key, and refuses a redirected host', async () => {
    const seen: string[] = []
    const fetchImpl = (async (url: URL, init?: RequestInit) => {
      seen.push(`${typeof url === 'string' ? url : url.href} ${new Headers(init?.headers).get('authorization')}`)
      return new Response(
        JSON.stringify({ data: [{ id: 'openai/gpt-4o-mini', context_length: 128_000 }] }),
        { status: 200 }
      )
    }) as typeof fetch
    const probe = await probeModels('https://openrouter.ai/api/v1', {
      kind: 'openrouter',
      apiKey: 'sk-or-test',
      fetchImpl
    })
    expect(probe.ok).toBe(true)
    expect(probe.baseURL).toBe('https://openrouter.ai/api/v1')
    expect(probe.models).toEqual([{ id: 'openai/gpt-4o-mini', contextLength: 128_000 }])
    expect(seen).toEqual(['https://openrouter.ai/api/v1/models Bearer sk-or-test'])

    const redirected = await probeModels('https://evil.example/v1', { kind: 'openrouter', apiKey: 'sk-or-test', fetchImpl })
    expect(redirected.ok).toBe(false)
    expect(redirected.error).toContain('is not OpenRouter')
  })

  it('sends no Authorization header when there is no key', async () => {
    const seen: (string | null)[] = []
    await probeModels('http://127.0.0.1:9/v1', {
      timeoutMs: 200,
      fetchImpl: (async (_url: URL, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get('authorization'))
        return new Response(JSON.stringify({ object: 'list', data: [] }), { status: 200 })
      }) as typeof fetch
    })
    expect(seen).toEqual([null])
  })
})


const withoutProfile = (models: Array<{ profile?: unknown }>): Array<Record<string, unknown>> =>
  models.map((model) => {
    const copy = { ...(model as Record<string, unknown>) }
    delete copy.profile
    return copy
  })

describe('runtime-aware native discovery (OpenCode parity slice)', () => {
  it('parses human parameter labels into billions', () => {
    expect(parseParameterCountB('8.0B')).toBe(8)
    expect(parseParameterCountB('26B-A4B')).toBe(26)
    expect(parseParameterCountB('671B')).toBe(671)
    expect(parseParameterCountB('500M')).toBe(0.5)
    expect(parseParameterCountB('unknown')).toBeUndefined()
    expect(parseParameterCountB(0)).toBeUndefined()
  })

  it('enriches LM Studio models from native /api/v1/models (capabilities, context, params, quant)', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push(`${url} ${new Headers(init?.headers).get('authorization') ?? ''}`)
      if (url.endsWith('/api/v1/models')) {
        return new Response(
          JSON.stringify({
            models: [
              {
                type: 'llm',
                key: 'google/gemma-4-26b-a4b',
                display_name: 'Gemma 4 26B A4B',
                architecture: 'gemma4',
                quantization: { name: 'Q4_K_M' },
                params_string: '26B-A4B',
                max_context_length: 262_144,
                loaded_instances: [],
                capabilities: {
                  vision: true,
                  trained_for_tool_use: true,
                  reasoning: { allowed_options: ['off', 'on'], default: 'on' }
                }
              },
              { type: 'embedding', key: 'text-embedding-nomic', display_name: 'Nomic Embed' }
            ]
          }),
          { status: 200 }
        )
      }
      if (url.endsWith('/v1/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'google/gemma-4-26b-a4b' }, { id: 'qwen3-8b', context_length: 8192 }] }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    const probe = await probeModels('http://127.0.0.1:1234/v1', {
      kind: 'lmStudio',
      apiKey: 'lm-key',
      fetchImpl
    })
    expect(probe.ok).toBe(true)
    expect(withoutProfile(probe.models)).toEqual([
      {
        id: 'google/gemma-4-26b-a4b',
        displayName: 'Gemma 4 26B A4B',
        contextLength: 262_144,
        parameterCountB: 26,
        supportsTools: true,
        supportsVision: true,
        supportsThinking: true,
        family: 'gemma4',
        quantization: 'Q4_K_M',
        loaded: false
      },
      {
        id: 'qwen3-8b',
        contextLength: 8192,
        parameterCountB: 8,
        supportsThinking: true,
        family: 'qwen'
      }
    ])
    expect(probe.models[0].profile).toMatchObject({ maxOutputTokens: 16_384, promptStrategy: 'short-explicit-verify' })
    expect(calls).toContain('http://127.0.0.1:1234/api/v1/models Bearer lm-key')
  })

  it('falls back to LM Studio /api/v0/models when v1 is unavailable', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/v1/models')) return new Response('not found', { status: 404 })
      if (url.endsWith('/v1/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'qwen2-vl-7b-instruct' }] }), { status: 200 })
      }
      if (url.endsWith('/api/v0/models')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'qwen2-vl-7b-instruct',
                type: 'vlm',
                arch: 'qwen2_vl',
                quantization: '4bit',
                max_context_length: 32_768
              },
              { id: 'embed', type: 'embeddings', max_context_length: 2048 }
            ]
          }),
          { status: 200 }
        )
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    const probe = await probeModels('http://127.0.0.1:1234/v1', { kind: 'lmStudio', fetchImpl })
    expect(withoutProfile(probe.models)).toEqual([
      {
        id: 'qwen2-vl-7b-instruct',
        contextLength: 32_768,
        parameterCountB: 7,
        supportsVision: true,
        family: 'qwen2_vl',
        quantization: '4bit'
      }
    ])
  })

  it('enriches Ollama models from /api/tags and /api/show and keeps metadata when show fails', async () => {
    const showBodies: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/v1/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'qwen3:8b' }] }), { status: 200 })
      }
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: 'qwen3:8b',
                model: 'qwen3:8b',
                details: { family: 'qwen3', parameter_size: '8.0B', quantization_level: 'Q4_K_M' }
              },
              {
                name: 'llama3.2:3b',
                details: { family: 'llama', parameter_size: '3.2B', quantization_level: 'Q4_0' }
              },
              {
                name: 'nomic-embed-text',
                details: { family: 'nomic-bert', parameter_size: '137M', quantization_level: 'F16' }
              }
            ]
          }),
          { status: 200 }
        )
      }
      if (url.endsWith('/api/show')) {
        showBodies.push(String(init?.body ?? ''))
        if (String(init?.body).includes('qwen3:8b')) {
          return new Response(
            JSON.stringify({
              capabilities: ['completion', 'tools', 'thinking'],
              model_info: { 'qwen3.context_length': 40_960, 'general.architecture': 'qwen3' }
            }),
            { status: 200 }
          )
        }
        if (String(init?.body).includes('nomic-embed-text')) {
          return new Response(JSON.stringify({ capabilities: ['embedding'] }), { status: 200 })
        }
        return new Response('boom', { status: 500 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    const probe = await probeModels('http://127.0.0.1:11434/v1', { kind: 'ollama', fetchImpl })
    expect(probe.ok).toBe(true)
    expect(withoutProfile(probe.models)).toEqual([
      {
        id: 'llama3.2:3b',
        contextLength: 131_072,
        contextFromCatalog: true,
        parameterCountB: 3.2,
        family: 'llama',
        quantization: 'Q4_0'
      },
      {
        id: 'qwen3:8b',
        contextLength: 40_960,
        parameterCountB: 8,
        supportsTools: true,
        supportsVision: false,
        supportsThinking: true,
        family: 'qwen3',
        quantization: 'Q4_K_M'
      }
    ])
    expect(showBodies).toHaveLength(3)
    expect(showBodies.some((body) => body.includes('qwen3:8b'))).toBe(true)
    expect(probe.models.some((model) => model.id === 'nomic-embed-text')).toBe(false)
  })

  it('does not call native endpoints for other provider kinds', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response(JSON.stringify({ data: [{ id: 'm' }] }), { status: 200 })
    }) as typeof fetch
    const probe = await probeModels('http://127.0.0.1:8888/v1', { kind: 'unslothStudio', fetchImpl })
    expect(probe.ok).toBe(true)
    expect(calls).toEqual(['http://127.0.0.1:8888/v1/models'])
  })
})


describe('local model compatibility catalog', () => {
  it('fills known family metadata for local model ids without inventing unknown ones', () => {
    expect(lookupModelCatalog('unsloth/Qwen3-8B-GGUF')).toMatchObject({
      family: 'qwen',
      contextLength: 40_960,
      parameterCountB: 8,
      supportsThinking: true
    })
    expect(lookupModelCatalog('gemma-4-26b-a4b')).toMatchObject({
      family: 'gemma',
      contextLength: 262_144,
      parameterCountB: 26,
      supportsVision: true
    })
    expect(lookupModelCatalog('Qwen2.5-Coder-7B')).toMatchObject({
      family: 'qwen',
      contextLength: 32_768,
      parameterCountB: 7
    })
    expect(lookupModelCatalog('gpt-oss-120b')).toMatchObject({
      family: 'gpt-oss',
      contextLength: 131_072,
      parameterCountB: 120,
      supportsThinking: true
    })
    expect(lookupModelCatalog('totally-unknown-custom-model')).toBeNull()
  })

  it('normalizes Studio GGUF:quant ids and knows the newer local reasoning models', () => {
    expect(normalizeCatalogModelId('unsloth/DeepSeek-V4.1-Flash-1214-GGUF:UD-Q2_K_XL')).toBe('deepseek-v4.1-flash-1214')
    expect(normalizeCatalogModelId('unsloth/Qwen4-35B-A3B-GGUF:BF16')).toBe('qwen4-35b-a3b')
    expect(normalizeCatalogModelId('unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF:UD-Q8_K_XL')).toBe(
      'nemochonk-nano-95b-a7b-preview'
    )
    expect(normalizeCatalogModelId('unsloth/Muse-Glimmer-1.5-30B-GGUF:BF16')).toBe('muse-glimmer-1.5-30b')
    expect(lookupModelCatalog('unsloth/Qwen4-35B-A3B-GGUF:BF16')).toMatchObject({
      family: 'qwen',
      supportsThinking: true,
      reasoning: { levels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' }
    })
    expect(lookupModelCatalog('unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF:UD-Q8_K_XL')).toMatchObject({
      family: 'mistral',
      supportsThinking: true,
      reasoning: { levels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' }
    })
    expect(lookupModelCatalog('unsloth/DeepSeek-V4.1-Flash-1214-GGUF:UD-Q2_K_XL')).toMatchObject({
      family: 'deepseek',
      supportsThinking: true
    })
    expect(lookupModelCatalog('unsloth/Muse-Glimmer-1.5-30B-GGUF:BF16')).toMatchObject({ supportsThinking: true })
    expect(lookupModelCatalog('qwen4-custom')?.supportsThinking).toBe(true)
    expect(lookupModelCatalog('magistral-medium')?.supportsThinking).toBe(true)
  })

  it('lets runtime metadata override catalog defaults', () => {
    const [fallback] = parseModelsResponse([{ id: 'qwen4-custom' }])
    expect(fallback.contextFromCatalog).toBe(true)
    const [advertised] = parseModelsResponse([{ id: 'qwen4-custom', context_length: fallback.contextLength }])
    expect(advertised.contextLength).toBe(fallback.contextLength)
    expect(advertised.contextFromCatalog).toBeUndefined()
    const models = parseModelsResponse([
      {
        id: 'qwen3-8b',
        context_length: 8192,
        supports_thinking: false,
        supports_vision: true,
        parameter_count_b: 9
      }
    ])
    expect(models[0]).toMatchObject({
      id: 'qwen3-8b',
      contextLength: 8192,
      parameterCountB: 9,
      supportsThinking: false,
      supportsVision: true,
      family: 'qwen'
    })
  })
})


describe('vLLM runtime discovery', () => {
  it('recognizes vLLM model cards and reads max_model_len context metadata', () => {
    const models = parseModelsResponse({
      object: 'list',
      data: [
        {
          id: 'Qwen/Qwen3-Coder-30B-A3B-Instruct',
          object: 'model',
          owned_by: 'vllm',
          max_model_len: 262_144
        }
      ]
    })
    expect(models[0]).toMatchObject({
      id: 'Qwen/Qwen3-Coder-30B-A3B-Instruct',
      contextLength: 262_144,
      runtime: 'vllm',
      family: 'qwen'
    })
    expect(MODEL_CATALOG_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})


describe('phase 3 catalog schema v2 and resolution precedence', () => {
  it('ships 30+ validated model fixtures with detailed limits, reasoning controls and sources', () => {
    expect(MODEL_CATALOG_SCHEMA_VERSION).toBe(2)
    expect(MODEL_CATALOG_FIXTURES.length).toBeGreaterThanOrEqual(30)
    expect(MODEL_CATALOG.length).toBe(MODEL_CATALOG_FIXTURES.length)
    for (const id of MODEL_CATALOG_FIXTURES) {
      const profile = lookupModelCatalog(id)
      expect(profile, id).not.toBeNull()
      expect(profile?.contextLength, id).toBeGreaterThan(0)
      expect(profile?.source, id).toBeTruthy()
      expect(reasoningProfileProblem(profile?.reasoning), id).toBeNull()
    }
    expect(lookupModelCatalog('gpt-5')).toMatchObject({
      family: 'gpt',
      contextLength: 400_000,
      maxInputTokens: 400_000,
      maxOutputTokens: 128_000,
      supportsVision: true,
      supportsThinking: true,
      promptStrategy: 'batch-independent-reads-carry-edits-verify'
    })
    expect(lookupModelCatalog('claude-sonnet-4-5')?.reasoning).toMatchObject({
      toggle: true,
      levels: ['off', 'low', 'medium', 'high', 'max'],
      defaultLevel: 'high'
    })
    expect(lookupModelCatalog('deepseek-v3.2')?.compatibility).toMatchObject({
      maxTokensField: 'max_tokens',
      reasoningField: 'reasoning_content',
      requireReasoning: true
    })
    expect(lookupModelCatalog('claude-sonnet-4-5-20250929')).toMatchObject({ family: 'claude', contextLength: 200_000 })
    expect(normalizeCatalogModelId('unsloth/Qwen3-8B-GGUF')).toBe('qwen3-8b')
    expect(normalizeCatalogModelId('Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf')).toBe('qwen3-coder-30b-a3b')
  })

  it('resolves runtime > user override > catalog > heuristic and never invents context', () => {
    const runtimeWins = resolveModelProfile({
      id: 'qwen3-8b',
      runtime: { contextLength: 8192, supportsVision: false },
      userOverride: { contextLength: 32_000, maxOutputTokens: 1234 }
    })
    expect(runtimeWins.profile.contextLength).toBe(8192)
    expect(runtimeWins.contextSource).toBe('runtime')
    expect(runtimeWins.profile.supportsVision).toBe(false)
    expect(runtimeWins.profile.maxOutputTokens).toBe(1234) // user fills catalog gap
    expect(runtimeWins.profile.maxInputTokens).toBe(40_960) // catalog fills remaining gap

    const userWins = resolveModelProfile({
      id: 'qwen3-8b',
      userOverride: { contextLength: 32_000 }
    })
    expect(userWins.profile.contextLength).toBe(32_000)
    expect(userWins.contextSource).toBe('user')

    const catalogWins = resolveModelProfile({ id: 'qwen3-8b' })
    expect(catalogWins.profile.contextLength).toBe(40_960)
    expect(catalogWins.contextSource).toBe('catalog')
    expect(catalogWins.reasoningSource).toBe('catalog')

    const unknown = resolveModelProfile({ id: 'qwen-custom-7b' })
    expect(unknown.profile.contextLength).toBeUndefined()
    expect(unknown.contextSource).toBe('none')
    expect(unknown.profile.family).toBe('qwen')
    expect(unknown.profile.parameterCountB).toBe(7)
  })
})

describe('phase 3 discovery cache, embedding exclusion and vLLM runtime', () => {
  it('excludes embedding models consistently from /v1/models', () => {
    expect(isEmbeddingModelId('text-embedding-3-small')).toBe(true)
    expect(isEmbeddingModelId('nomic-embed-text')).toBe(true)
    expect(isEmbeddingModelId('qwen3-8b')).toBe(false)
    const models = parseModelsResponse({
      data: [
        { id: 'text-embedding-3-small' },
        { id: 'Qwen/Qwen3-Embedding-8B' },
        { id: 'qwen3-8b' }
      ]
    })
    expect(models.map((model) => model.id)).toEqual(['qwen3-8b'])
  })

  it('discovers vLLM through /health + /version and reads max_model_len', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'Qwen/Qwen3-Coder-30B-A3B-Instruct', owned_by: 'vllm', max_model_len: 262_144 },
              { id: 'BAAI/bge-embedding-large' }
            ]
          }),
          { status: 200 }
        )
      }
      if (url.endsWith('/health')) return new Response('', { status: 200 })
      if (url.endsWith('/version')) return new Response(JSON.stringify({ version: '0.9.1' }), { status: 200 })
      return new Response('nope', { status: 404 })
    }) as typeof fetch
    const probe = await probeModels('http://127.0.0.1:8000/v1', { kind: 'custom', fetchImpl })
    expect(probe.ok).toBe(true)
    expect(probe.models.map((model) => model.id)).toEqual(['Qwen/Qwen3-Coder-30B-A3B-Instruct'])
    expect(probe.models[0]).toMatchObject({
      contextLength: 262_144,
      runtime: 'vllm',
      family: 'qwen',
      profile: { maxOutputTokens: 32_768, runtime: 'vllm' }
    })
    expect(calls).toContain('http://127.0.0.1:8000/health')
    expect(calls).toContain('http://127.0.0.1:8000/version')
  })

  it('serves fresh cache and falls back to last-good inventory during outages', async () => {
    resetModelInventoryCache()
    let calls = 0
    let modelCalls = 0
    let online = true
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls += 1
      if (String(input).endsWith('/models')) modelCalls += 1
      if (!online) throw new Error('connection refused')
      return new Response(JSON.stringify({ data: [{ id: 'qwen3-8b' }] }), { status: 200 })
    }) as typeof fetch
    const url = 'http://127.0.0.1:17321/v1'
    const first = await probeModelsCached(url, { fetchImpl, kind: 'custom' }, { now: 1_000 })
    expect(first.ok).toBe(true)
    expect(first.models[0]).toMatchObject({ id: 'qwen3-8b', contextLength: 40_960 })
    const fresh = await probeModelsCached(url, { fetchImpl, kind: 'custom' }, { now: 5_000 })
    expect(fresh.ok).toBe(true)
    expect(modelCalls).toBe(1)
    expect(calls).toBe(3)
    online = false
    const stale = await probeModelsCached(
      url,
      { fetchImpl, kind: 'custom' },
      { refresh: true, now: 60_000 }
    )
    expect(stale).toMatchObject({ ok: false, stale: true, cachedAt: 1_000 })
    expect(stale.models.map((model) => model.id)).toEqual(['qwen3-8b'])
    expect(stale.error).toContain('connection refused')
  })
})

describe('loaded/resident model metadata', () => {
  it('parses loaded booleans and status objects from /v1/models', () => {
    const models = parseModelsResponse({
      data: [
        { id: 'a', loaded: true },
        { id: 'b', loaded: false },
        { id: 'c', status: { value: 'loaded' } },
        { id: 'd', status: { value: 'unloaded' } },
        { id: 'e' }
      ]
    })
    expect(models.find((model) => model.id === 'a')?.loaded).toBe(true)
    expect(models.find((model) => model.id === 'b')?.loaded).toBe(false)
    expect(models.find((model) => model.id === 'c')?.loaded).toBe(true)
    expect(models.find((model) => model.id === 'd')?.loaded).toBe(false)
    expect(models.find((model) => model.id === 'e')?.loaded).toBeUndefined()
  })

  it('marks LM Studio loaded_instances and Ollama /api/ps resident models', async () => {
    const v1 = parseLmStudioV1Models({
      models: [
        { type: 'llm', key: 'loaded-model', loaded_instances: [{ config: { context_length: 32768 } }] },
        { type: 'llm', key: 'cold-model', loaded_instances: [] }
      ]
    })
    expect(v1.find((entry) => entry.id === 'loaded-model')?.patch).toMatchObject({ loaded: true, contextLength: 32768 })
    expect(v1.find((entry) => entry.id === 'cold-model')?.patch).toMatchObject({ loaded: false })

    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/v1/models')) return new Response(JSON.stringify({ data: [{ id: 'qwen3:8b' }, { id: 'llama3.2:3b' }] }), { status: 200 })
      if (url.endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'llama3.2:3b' }] }), { status: 200 })
      }
      if (url.endsWith('/api/ps')) return new Response(JSON.stringify({ models: [{ name: 'qwen3:8b' }] }), { status: 200 })
      if (url.endsWith('/api/show')) return new Response(JSON.stringify({ capabilities: ['completion'] }), { status: 200 })
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    const probe = await probeModels('http://127.0.0.1:11434/v1', { kind: 'ollama', fetchImpl })
    expect(probe.models.find((model) => model.id === 'qwen3:8b')?.loaded).toBe(true)
    expect(probe.models.find((model) => model.id === 'llama3.2:3b')?.loaded).toBe(false)
  })
})
