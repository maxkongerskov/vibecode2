import { describe, expect, it } from 'vitest'
import { discoverLocalProviderModels, localProviderTargets, providerKey } from '@modules/session'
import type { DeskProbe } from '@modules/session'

const probe = (
  models: DeskProbe['models'],
  baseURL = 'http://127.0.0.1:1/v1'
): DeskProbe => ({ ok: true, baseURL, models, latencyMs: 1, probedAt: 1 })

describe('cross-provider local model discovery', () => {
  it('probes every default local provider and uses the active URL override', () => {
    const targets = localProviderTargets({ kind: 'unslothStudio', baseURL: 'http://127.0.0.1:9999/v1' })
    expect(targets.map((target) => target.kind)).toEqual(['ollama', 'unslothStudio', 'lmStudio', 'exo', 'omlx'])
    expect(targets.find((target) => target.kind === 'unslothStudio')?.baseURL).toBe('http://127.0.0.1:9999/v1')
    const withCustom = localProviderTargets({ kind: 'custom', baseURL: 'http://127.0.0.1:7777/v1' })
    expect(withCustom.find((target) => target.kind === 'custom')).toMatchObject({ label: 'Custom', baseURL: 'http://127.0.0.1:7777/v1' })
  })

  it('returns loaded models from every reachable provider and skips failures/unloaded models', async () => {
    const calls: string[] = []
    const fakeProbe = async (baseURL: string, kind?: string): Promise<DeskProbe> => {
      calls.push(`${kind}:${baseURL}`)
      if (kind === 'ollama') {
        return probe(
          [
            { id: 'qwen4:latest', loaded: true, contextLength: 32768 },
            { id: 'old-model:latest', loaded: false }
          ],
          'http://127.0.0.1:11434/v1'
        )
      }
      if (kind === 'unslothStudio') {
        return probe(
          [
            { id: 'unsloth/Qwen4-35B-A3B-GGUF', loaded: true, contextLength: 262144 },
            { id: 'unsloth/Unloaded-GGUF', loaded: false }
          ],
          'http://127.0.0.1:8888/v1'
        )
      }
      if (kind === 'lmStudio') {
        return probe(
          [
            { id: 'lm-loaded', loaded: true },
            { id: 'lm-unloaded', loaded: false }
          ],
          'http://127.0.0.1:1234/v1'
        )
      }
      if (kind === 'exo') return probe([{ id: 'exo-served' }], 'http://127.0.0.1:52415/v1')
      throw new Error('offline')
    }
    const models = await discoverLocalProviderModels(fakeProbe, { kind: 'unslothStudio' })
    expect(calls).toHaveLength(5)
    expect(models.map((model) => `${model.provider.kind}:${model.id}:${String(model.loaded)}`)).toEqual([
      'unslothStudio:unsloth/Qwen4-35B-A3B-GGUF:true',
      'exo:exo-served:true',
      'lmStudio:lm-loaded:true',
      'ollama:qwen4:latest:true'
    ])
    expect(models.every((model) => model.provider.baseURL === undefined || model.provider.baseURL.startsWith('http'))).toBe(true)
  })

  it('normalizes provider keys so active provider models are not duplicated', () => {
    expect(providerKey({ kind: 'lmStudio', baseURL: 'HTTP://127.0.0.1:1234/v1/' })).toBe(
      providerKey({ kind: 'lmStudio', baseURL: 'http://127.0.0.1:1234/v1' })
    )
  })
})
