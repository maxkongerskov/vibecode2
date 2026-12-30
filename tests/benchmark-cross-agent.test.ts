import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  findOpencodeBinary,
  headToHead,
  opencodeArgs,
  opencodeProviderConfig,
  parseAgentList,
  parseOpencodeJson,
  renderCrossAgentMarkdown,
  summarizeAgentResults
} from '../scripts/benchmark/cross-agent-lib.mjs'
import { createLiveBenchmarkTasks } from '../scripts/benchmark/live-tasks.mjs'
import { startMockModel } from './helpers/mock-model'

const execFileAsync = promisify(execFile)
const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vibecode2-cross-agent-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('cross-agent benchmark helpers', () => {
  it('offers 20 natural-prompt live tasks and an agent list parser', () => {
    expect(createLiveBenchmarkTasks()).toHaveLength(20)
    expect(parseAgentList(undefined)).toEqual(['vibecode2', 'opencode'])
    expect(parseAgentList('opencode,vibecode2,opencode')).toEqual(['opencode', 'vibecode2'])
    expect(() => parseAgentList('codex')).toThrow(/unknown agent/)
  })

  it('builds isolated OpenCode provider config and args without leaking into reports', () => {
    const config = {
      baseURL: 'http://127.0.0.1:1234/v1',
      model: 'qwen3-8b',
      apiKey: 'secret-value',
      contextLength: 32_768
    }
    const provider = opencodeProviderConfig(config)
    expect(provider.providers.vibecode2bench.settings).toEqual({
      baseURL: 'http://127.0.0.1:1234/v1',
      apiKey: 'secret-value'
    })
    expect(provider.providers.vibecode2bench.models['qwen3-8b'].limit).toEqual({ context: 32_768 })
    expect(opencodeArgs({ config, task: { id: 'live-x', prompt: 'do it' } })).toEqual([
      'run',
      '--standalone',
      '--format',
      'json',
      '--auto',
      '--title',
      'cross-agent-live-x',
      '--model',
      'vibecode2bench/qwen3-8b',
      'do it'
    ])
    expect(opencodeArgs({ config, task: { id: 'p', prompt: 'plan', permission: 'plan' } })).toContain('plan')
  })

  it('parses OpenCode JSON event lines into text, steps, tool output and errors', () => {
    const stdout = [
      JSON.stringify({ type: 'step_start', part: { type: 'step-start' } }),
      JSON.stringify({ type: 'tool_use', part: { type: 'tool', state: { status: 'completed', output: 'Created file successfully' } } }),
      JSON.stringify({ type: 'tool_use', part: { type: 'tool', state: { status: 'error', error: 'bad args' } } }),
      JSON.stringify({ type: 'text', part: { type: 'text', text: 'line 20' } }),
      JSON.stringify({ type: 'step_finish', part: { type: 'step-finish', reason: 'stop', tokens: { input: 10, output: 2 } } })
    ].join('\n')
    expect(parseOpencodeJson(stdout)).toEqual({
      assistantText: 'line 20',
      steps: 1,
      toolCalls: 2,
      toolErrors: 1,
      toolResults: ['Created file successfully', 'bad args'],
      finishReason: 'stop',
      tokensInput: 10,
      tokensOutput: 2,
      errors: []
    })
    expect(parseOpencodeJson('not json\n{"bad":').assistantText).toBe('')
  })

  it('summarizes per-agent results and head-to-head outcomes', () => {
    const results = [
      { agent: 'vibecode2', id: 'a', attempt: 1, ok: true, wallMs: 100, steps: 2, toolCalls: 1, toolErrors: 0 },
      { agent: 'opencode', id: 'a', attempt: 1, ok: false, wallMs: 200, steps: 3, toolCalls: 2, toolErrors: 1 },
      { agent: 'vibecode2', id: 'b', attempt: 1, ok: true, wallMs: 300, steps: 2, toolCalls: 1, toolErrors: 0 },
      { agent: 'opencode', id: 'b', attempt: 1, ok: true, wallMs: 400, steps: 4, toolCalls: 3, toolErrors: 0 }
    ]
    expect(summarizeAgentResults(results.filter((result) => result.agent === 'opencode'))).toMatchObject({
      tasks: 2,
      passed: 1,
      failed: 1,
      avgSteps: 3.5,
      avgWallMs: 300,
      toolCalls: 5,
      toolErrors: 1
    })
    expect(headToHead(results, ['vibecode2', 'opencode'])).toEqual({
      tasksCompared: 2,
      bothPassed: 1,
      onlyFirst: 1,
      onlySecond: 0,
      bothFailed: 0,
      first: 'vibecode2',
      second: 'opencode'
    })
    const markdown = renderCrossAgentMarkdown({
      mode: 'cross-agent',
      target: { backendKind: 'custom', baseURL: 'http://127.0.0.1:1234/v1', model: 'mock-model' },
      agents: ['vibecode2', 'opencode'],
      configuration: { timeoutMs: 1000, contextLength: null, parameterCountB: null, repeats: 1, modelDigest: null, apiKeyConfigured: false },
      environment: { platform: 'darwin', release: 'x', arch: 'arm64', cpu: 'Apple', memoryBytes: 1 },
      summary: {
        byAgent: {
          vibecode2: summarizeAgentResults(results.filter((result) => result.agent === 'vibecode2')),
          opencode: summarizeAgentResults(results.filter((result) => result.agent === 'opencode'))
        },
        headToHead: headToHead(results, ['vibecode2', 'opencode'])
      },
      results
    })
    expect(markdown).toContain('Agents: vibecode2 vs opencode')
    expect(markdown).toContain('both passed 1')
    expect(markdown).not.toContain('secret')
  })
})

const opencodeBin = findOpencodeBinary(process.env)
describe.skipIf(!opencodeBin)('cross-agent benchmark against OpenCode and VibeCode2', () => {
  it('runs the same live task through both agents and writes a comparison scorecard', async () => {
    const mock = await startMockModel('mock-model', [
      { chunks: [{ content: 'line 20' }, { finish: 'stop' }] },
      { chunks: [{ content: 'line 20' }, { finish: 'stop' }] }
    ])
    const outDir = tempDir()
    const repoRoot = resolvePath(import.meta.dirname, '..')
    try {
      const { stdout } = await execFileAsync(
        process.execPath,
        [
          join(repoRoot, 'scripts', 'benchmark', 'cross-agent.mjs'),
          '--live',
          '--base-url',
          mock.url,
          '--model',
          'mock-model',
          '--id',
          'live-read-line',
          '--agents',
          'vibecode2,opencode',
          '--timeout-ms',
          '30000',
          '--out',
          outDir
        ],
        {
          cwd: repoRoot,
          env: { ...process.env, VIBECODE2_OPENCODE_BIN: opencodeBin ?? '' },
          timeout: 120_000,
          maxBuffer: 20 * 1024 * 1024
        }
      )
      expect(stdout).toContain('cross-agent-latest.json')
      const report = JSON.parse(readFileSync(join(outDir, 'cross-agent-latest.json'), 'utf8')) as {
        mode: string
        agents: string[]
        target: { baseURL: string; model: string }
        summary: {
          byAgent: Record<string, { tasks: number; passed: number; failed: number }>
          headToHead: { tasksCompared: number; bothPassed: number }
        }
        results: Array<{ agent: string; id: string; ok: boolean }>
      }
      expect(report.mode).toBe('cross-agent')
      expect(report.agents).toEqual(['vibecode2', 'opencode'])
      expect(report.target).toMatchObject({ baseURL: mock.url, model: 'mock-model' })
      expect(report.summary.byAgent.vibecode2).toMatchObject({ tasks: 1, passed: 1, failed: 0 })
      expect(report.summary.byAgent.opencode).toMatchObject({ tasks: 1, passed: 1, failed: 0 })
      expect(report.summary.headToHead).toMatchObject({ tasksCompared: 1, bothPassed: 1 })
      expect(report.results.map((result) => [result.agent, result.id, result.ok])).toEqual([
        ['vibecode2', 'live-read-line', true],
        ['opencode', 'live-read-line', true]
      ])
      const markdown = readFileSync(join(outDir, 'cross-agent-latest.md'), 'utf8')
      expect(markdown).toContain('Agents: vibecode2 vs opencode')
      expect(markdown).toContain('live-read-line')
    } finally {
      await mock.close()
    }
  }, 120_000)
})
