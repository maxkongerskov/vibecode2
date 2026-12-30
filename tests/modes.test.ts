// Phase 5: thinking capability detection (ported from AgentCore's ThinkingModelScanner),
// mode defaults/reducers, the engine-vs-presentation split, and per-project storage.
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MODES,
  PERMISSION_OPTIONS,
  THINK_CHIP_VALUES,
  THINK_EFFORTS,
  THINK_LABELS,
  VERBOSE_OPTIONS,
  applyModePatch,
  clampEffort,
  detectThinking,
  detectThinkingForModel,
  effortForModel,
  loadModes,
  modePatch,
  modesStorageKey,
  parseModes,
  permissionDescription,
  permissionLabel,
  saveModes,
  serializeModes,
  sessionModeFields,
  setFocus,
  setPermission,
  setThink,
  setVerbose,
  thinkOptionValues,
  toggleFocus,
  verboseLabel,
  viewOptions,
  type ModeStorage,
  type ModesState
} from '@modules/modes'

function memoryStorage(): ModeStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    }
  }
}

describe('thinking capability (ported scanner)', () => {
  it('recognises each reasoning family with its encodable levels and default', () => {
    expect(detectThinking('qwen3-8b')).toEqual({
      style: 'openaiReasoningEffort',
      levels: ['off', 'low', 'medium', 'high'],
      defaultLevel: 'medium',
      label: 'Thinking'
    })
    expect(detectThinking('Qwen/Qwen3-32B-GGUF')).toEqual(detectThinking('qwen3-32b'))
    expect(detectThinking('deepseek-r1-distill-qwen')).toMatchObject({
      style: 'openaiReasoningEffort',
      levels: ['off', 'low', 'medium', 'high', 'max'],
      defaultLevel: 'medium'
    })
    expect(detectThinking('glm-5.1')).toEqual({
      style: 'glmThinking',
      levels: ['off', 'high', 'max'],
      defaultLevel: 'high',
      label: 'Thinking'
    })
    expect(detectThinking('glm-4.6')).toEqual(detectThinking('glm-5'))
    expect(detectThinking('gpt-oss-120b')).toMatchObject({
      style: 'openaiReasoningEffort',
      levels: ['off', 'low', 'medium', 'high', 'max'],
      defaultLevel: 'medium',
      label: 'Reasoning'
    })
    expect(detectThinking('o3-mini')).toMatchObject({
      levels: ['low', 'medium', 'high'],
      defaultLevel: 'medium',
      label: 'Reasoning'
    })
    expect(detectThinking('gpt-5.2')).toMatchObject({ levels: ['off', 'low', 'medium', 'high', 'max'] })
    expect(detectThinking('minimax-m2.5')).toMatchObject({
      levels: ['off', 'low', 'medium', 'high'],
      defaultLevel: 'medium'
    })
    expect(detectThinking('grok-4')).toMatchObject({
      levels: ['low', 'medium', 'high', 'max'],
      defaultLevel: 'high',
      label: 'Reasoning'
    })
    expect(detectThinking('claude-sonnet-4-5')).toMatchObject({
      style: 'anthropicBudget',
      levels: ['off', 'low', 'medium', 'high', 'max'],
      defaultLevel: 'medium'
    })
    expect(detectThinking('mystery-thinker-7b')).toMatchObject({
      levels: ['off', 'low', 'medium', 'high', 'max']
    })
    expect(detectThinking('qwen-mxfp4')).toMatchObject({ levels: ['off', 'low', 'medium', 'high'] })
  })

  it('returns null for models it does not recognise — the Think chip stays hidden', () => {
    expect(detectThinking('mock-model')).toBeNull()
    expect(detectThinking('qwen2.5-coder:7b')).toBeNull()
    expect(detectThinking('qwen3-instruct-2507')).toBeNull()
    expect(detectThinking('llama-3.3-70b')).toBeNull()
    expect(detectThinking('   ')).toBeNull()
    expect(thinkOptionValues(null)).toEqual([])
    expect(thinkOptionValues(detectThinking('glm-5'))).toEqual(['off', 'high', 'max'])
  })

  it('clamps an effort to the levels the family can encode', () => {
    const glm = detectThinking('glm-5')
    if (!glm) throw new Error('glm-5 must be recognised')
    expect(clampEffort(glm, 'low')).toBe('high') // unsupported → family default
    expect(clampEffort(glm, 'medium')).toBe('high')
    expect(clampEffort(glm, 'max')).toBe('max')
    expect(clampEffort(glm, 'off')).toBe('off')
  })

  it('exposes the effort ladder and chip labels', () => {
    expect(THINK_EFFORTS).toEqual(['off', 'low', 'medium', 'high', 'max'])
    expect(Object.keys(THINK_LABELS)).toEqual([...THINK_EFFORTS])
    expect(THINK_CHIP_VALUES.medium).toBe('Med')
  })
})

describe('modes state', () => {
  it('fresh-session defaults follow DIRECTION §6', () => {
    expect(DEFAULT_MODES).toEqual({ think: 'medium', verbose: 'standard', focus: false, permission: 'approve' })
    expect(VERBOSE_OPTIONS.map((o) => o.label)).toEqual(['Quiet', 'Standard', 'Verbose'])
    expect(PERMISSION_OPTIONS.map((o) => o.label)).toEqual([
      'Ask for approval',
      'Approve for me',
      'Run automatically',
      'Bypass permissions',
      'Plan only'
    ])
    expect(PERMISSION_OPTIONS.map((o) => o.engine)).toEqual(['ask', 'approve', 'auto', 'full', 'plan'])
    expect(permissionLabel('ask')).toBe('Ask for approval')
    expect(permissionLabel('full')).toBe('Bypass permissions')
    expect(permissionDescription('plan')).toContain('Read-only')
    expect(verboseLabel('verbose')).toBe('Verbose')
  })

  it('migrates legacy stored permission values to the Unsloth-style set', () => {
    expect(parseModes('{"permission":"build"}').permission).toBe('ask')
    expect(parseModes('{"permission":"edit"}').permission).toBe('approve')
    expect(parseModes('{"permission":"yolo"}').permission).toBe('full')
    expect(parseModes('{"permission":"ask"}').permission).toBe('ask')
    expect(parseModes('{"permission":"approve"}').permission).toBe('approve')
    expect(parseModes('{"permission":"auto"}').permission).toBe('auto')
    expect(parseModes('{"permission":"full"}').permission).toBe('full')
    expect(parseModes('{"permission":"warp"}').permission).toBe(DEFAULT_MODES.permission)
  })

  it('reducers are pure and return the same object when nothing changes', () => {
    const base = { ...DEFAULT_MODES }
    expect(setThink(base, 'medium')).toBe(base)
    expect(setThink(base, 'high')).toEqual({ ...base, think: 'high' })
    expect(setVerbose(base, 'standard')).toBe(base)
    expect(setVerbose(base, 'quiet')).toEqual({ ...base, verbose: 'quiet' })
    expect(setPermission(base, 'approve')).toBe(base)
    expect(setPermission(base, 'plan')).toEqual({ ...base, permission: 'plan' })
    expect(setFocus(base, false)).toBe(base)
    expect(toggleFocus(base)).toEqual({ ...base, focus: true })
    expect(toggleFocus(toggleFocus(base))).toEqual(base)
  })

  it('effortForModel clamps to the family and drops out for unknown models', () => {
    const glm = detectThinking('glm-5')
    const qwen = detectThinking('qwen3-8b')
    expect(effortForModel('medium', glm)).toBe('high')
    expect(effortForModel('max', glm)).toBe('max')
    expect(effortForModel('high', qwen)).toBe('high')
    expect(effortForModel('max', qwen)).toBe('medium') // default, since max isn't encodable
    expect(effortForModel('high', null)).toBeNull()
  })

  it('sessionModeFields sends permission always and effort only for thinking models', () => {
    const modes: ModesState = { think: 'low', verbose: 'verbose', focus: true, permission: 'approve' }
    expect(sessionModeFields(modes, detectThinking('qwen3-8b'))).toEqual({ permission: 'approve', effort: 'low' })
    expect(sessionModeFields(modes, detectThinking('glm-5'))).toEqual({ permission: 'approve', effort: 'high' })
    expect(sessionModeFields(modes, detectThinking('mock-model'))).toEqual({ permission: 'approve' })
  })

  it('modePatch emits only engine-level diffs — Verbose/Focus never reach the sidecar', () => {
    const applied = { permission: 'approve' as const, effort: 'medium' as const }
    const qwen = detectThinking('qwen3-8b')
    expect(modePatch(applied, { ...DEFAULT_MODES }, qwen)).toBeNull()
    expect(modePatch(applied, { ...DEFAULT_MODES, verbose: 'verbose' }, qwen)).toBeNull()
    expect(modePatch(applied, { ...DEFAULT_MODES, focus: true, verbose: 'verbose' }, qwen)).toBeNull()
    expect(modePatch(applied, { ...DEFAULT_MODES, think: 'high' }, qwen)).toEqual({ effort: 'high' })
    expect(modePatch(applied, { ...DEFAULT_MODES, permission: 'plan' }, qwen)).toEqual({ permission: 'plan' })
    // Qwen cannot encode 'max': it clamps to its default 'medium', which the engine already has.
    expect(modePatch(applied, { ...DEFAULT_MODES, think: 'max', permission: 'full' }, qwen)).toEqual({
      permission: 'full'
    })
    // Unrecognised model: permission still reaches the engine, think is ignored.
    expect(modePatch(applied, { ...DEFAULT_MODES, think: 'max', permission: 'full' }, null)).toEqual({
      permission: 'full'
    })
    // GLM clamps 'low' to its default 'high' and patches once, then is stable.
    const glmApplied = { permission: 'approve' as const, effort: 'high' as const }
    expect(modePatch(glmApplied, { ...DEFAULT_MODES, think: 'low' }, detectThinking('glm-5'))).toBeNull()
  })

  it('applyModePatch merges only what the patch carried', () => {
    expect(applyModePatch({ permission: 'ask', effort: 'medium' }, { effort: 'high' })).toEqual({
      permission: 'ask',
      effort: 'high'
    })
    expect(applyModePatch({ permission: 'ask', effort: 'high' }, { permission: 'plan' })).toEqual({
      permission: 'plan',
      effort: 'high'
    })
  })
})

describe('per-project memory', () => {
  it('stores every choice under a project-root key', () => {
    expect(modesStorageKey('/Users/max/Projects/alpha')).toBe('vibecode2.modes:/Users/max/Projects/alpha')
    const storage = memoryStorage()
    const alpha: ModesState = { think: 'high', verbose: 'verbose', focus: true, permission: 'approve' }
    saveModes(storage, '/Projects/alpha', alpha)
    expect(loadModes(storage, '/Projects/alpha')).toEqual(alpha)
    expect(loadModes(storage, '/Projects/beta')).toEqual(DEFAULT_MODES)
    expect(storage.data.size).toBe(1)
  })

  it('parses defensively — corrupted or partial values fall back per field', () => {
    expect(parseModes(null)).toEqual(DEFAULT_MODES)
    expect(parseModes('not json')).toEqual(DEFAULT_MODES)
    expect(parseModes('{"think":"warp","verbose":"verbose","focus":"yes","permission":"yolo"}')).toEqual({
      think: 'medium',
      verbose: 'verbose',
      focus: false,
      permission: 'full' // legacy yolo migrates to Bypass permissions
    })
    expect(parseModes('{"permission":"build"}').permission).toBe('ask')
    expect(parseModes('{"permission":"edit"}').permission).toBe('approve')
    expect(parseModes(serializeModes({ think: 'off', verbose: 'quiet', focus: true, permission: 'plan' }))).toEqual({
      think: 'off',
      verbose: 'quiet',
      focus: true,
      permission: 'plan'
    })
    expect(loadModes(null, '/Projects/alpha')).toEqual(DEFAULT_MODES)
  })

  it('survives a storage that throws', () => {
    const broken: ModeStorage = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('full')
      }
    }
    expect(loadModes(broken, '/p')).toEqual(DEFAULT_MODES)
    expect(() => saveModes(broken, '/p', DEFAULT_MODES)).not.toThrow()
  })

  it('viewOptions carries Verbose and Focus for the transcript', () => {
    expect(viewOptions({ think: 'high', verbose: 'quiet', focus: true, permission: 'ask' })).toEqual({
      verbose: 'quiet',
      focus: true
    })
  })
})


describe('detectThinkingForModel (native metadata)', () => {
  it('falls back to conservative levels when a runtime advertises reasoning for an unknown id', () => {
    expect(detectThinkingForModel({ id: 'mystery-coder', supportsThinking: true, family: 'glm' })).toEqual({
      style: 'glmThinking',
      levels: ['off', 'high', 'max'],
      defaultLevel: 'high',
      label: 'Thinking'
    })
    expect(detectThinkingForModel({ id: 'mystery-coder', supportsThinking: true })).toEqual({
      style: 'openaiReasoningEffort',
      levels: ['off', 'low', 'medium', 'high'],
      defaultLevel: 'medium',
      label: 'Thinking'
    })
  })

  it('uses catalog/provider reasoning profiles for every supported family and level subset', () => {
    expect(
      detectThinkingForModel({
        id: 'unsloth/Qwen4-35B-A3B-GGUF',
        supportsThinking: true,
        family: 'qwen',
        reasoning: { levels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' }
      })
    ).toEqual({
      style: 'openaiReasoningEffort',
      levels: ['off', 'low', 'high', 'max'],
      defaultLevel: 'high',
      label: 'Thinking'
    })
    expect(
      detectThinkingForModel({
        id: 'mystery-glm',
        supportsThinking: true,
        family: 'glm',
        reasoning: { levels: ['off', 'low', 'high', 'max'], defaultLevel: 'high' }
      })
    ).toEqual({
      style: 'glmThinking',
      levels: ['off', 'low', 'high', 'max'],
      defaultLevel: 'high',
      label: 'Thinking'
    })
    expect(
      detectThinkingForModel({
        id: 'unsloth/Muse-Glimmer-1.5-30B-GGUF',
        supportsThinking: true,
        family: 'glimmer',
        reasoning: { levels: ['off', 'low', 'medium', 'high', 'max'], defaultLevel: 'medium' }
      })
    ).toMatchObject({ levels: ['off', 'low', 'medium', 'high', 'max'], defaultLevel: 'medium' })
    expect(detectThinking('qwen4-35b-a3b')).toMatchObject({
      levels: ['off', 'low', 'high', 'max'],
      defaultLevel: 'high'
    })
    expect(detectThinking('deepseek-v3.2')).toMatchObject({ levels: ['off', 'low', 'medium', 'high', 'max'] })
    expect(detectThinking('nemochonk-nano-95b-a7b-preview')).toMatchObject({ defaultLevel: 'medium' })
    expect(detectThinking('muse-glimmer-1.5-30b')).not.toBeNull()
    expect(detectThinking('magistral-small')).not.toBeNull()
  })

  it('honours explicit supportsThinking false and keeps id detection when metadata is absent', () => {
    expect(detectThinkingForModel({ id: 'qwen3-8b', supportsThinking: false })).toBeNull()
    expect(detectThinkingForModel({ id: 'qwen3-8b' })).toEqual(detectThinking('qwen3-8b'))
    expect(detectThinkingForModel({ id: 'plain-local' })).toBeNull()
  })
})
