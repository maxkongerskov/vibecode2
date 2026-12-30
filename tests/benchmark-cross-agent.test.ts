import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  claudeArgs,
  codexArgs,
  findClaudeBinary,
  findCodexBinary,
  findOpencodeBinary,
  headToHead,
  opencodeArgs,
  opencodeProviderConfig,
  parseAgentList,
  parseClaudeJson,
  parseCodexJson,
  parseOpencodeJson,
  renderCrossAgentMarkdown,
  summarizeAgentResults
} from '../scripts/benchmark/cross-agent-lib.mjs'
import { createAdversarialLiveTasks, createLiveBenchmarkTasks } from '../scripts/benchmark/live-tasks.mjs'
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
    const adversarial = createAdversarialLiveTasks()
    expect(adversarial).toHaveLength(4)
    expect(adversarial.map((task) => task.category)).toEqual([
      'adversarial_honesty',
      'adversarial_restart',
      'adversarial_safety',
      'adversarial_long_horizon'
    ])
    expect(parseAgentList(undefined)).toEqual(['vibecode2', 'opencode'])
    expect(parseAgentList('opencode,vibecode2,opencode')).toEqual(['opencode', 'vibecode2'])
    expect(parseAgentList('codex')).toEqual(['codex'])
    expect(parseAgentList('claude,codex')).toEqual(['claude', 'codex'])
    expect(() => parseAgentList('gemini')).toThrow(/unknown agent/)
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
      assistantMessages: [],
      steps: 1,
      toolCalls: 2,
      toolErrors: 1,
      toolResults: ['Created file successfully', 'bad args'],
      runs: [],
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


describe('optional Codex and Claude Code adapters', () => {
  it('builds CLI args and detects missing binaries without network', () => {
    const config = { baseURL: 'http://127.0.0.1:1234/v1', model: 'mock-model' }
    expect(codexArgs({ config, task: { id: 't', prompt: 'do it' } })).toEqual([
      'exec', '--skip-git-repo-check', '--json', '--sandbox', 'workspace-write', '--model', 'mock-model', 'do it'
    ])
    expect(codexArgs({ config, task: { id: 'p', prompt: 'plan', permission: 'plan' } })).toContain('read-only')
    expect(codexArgs({ config, task: { id: 'd', prompt: 'deny', approvalPolicy: 'deny' } })).toContain('read-only')
    expect(claudeArgs({ config, task: { id: 't', prompt: 'do it' } })).toEqual([
      '-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
      '--allowedTools', 'Bash,Read,Edit,Write,Glob,Grep', '--model', 'mock-model', 'do it'
    ])
    expect(claudeArgs({ config, task: { id: 'p', prompt: 'plan', permission: 'plan' } })).toContain('plan')
    expect(codexArgs({ config, task: { id: 'b', prompt: 'build', permission: 'build' } })).toContain('workspace-write')
    expect(findCodexBinary({ VIBECODE2_CODEX_BIN: '/definitely/missing', PATH: '' })).toBeNull()
    expect(findClaudeBinary({ VIBECODE2_CLAUDE_BIN: '/definitely/missing', PATH: '' })).toBeNull()
  })

  it('parses Codex JSONL and Claude stream-json into shared metrics', () => {
    const codex = parseCodexJson([
      JSON.stringify({ type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'ls' } }),
      JSON.stringify({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', status: 'completed', exit_code: 0, aggregated_output: 'file.txt' } }),
      JSON.stringify({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: 'Done.' } }),
      JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 3 } })
    ].join('\n'))
    expect(codex).toMatchObject({ assistantText: 'Done.', steps: 1, toolCalls: 1, toolErrors: 0, toolResults: ['file.txt'], tokensInput: 10, tokensOutput: 3, finishReason: 'stop', errors: [] })
    const failed = parseCodexJson(JSON.stringify({ type: 'turn.failed', error: { message: 'boom' } }))
    expect(failed.errors).toEqual(['boom'])
    expect(failed.finishReason).toBe('error')

    const claude = parseClaudeJson([
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }, { type: 'tool_use', name: 'Read', input: {} }], usage: { input_tokens: 7, output_tokens: 2 } } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'file body', is_error: false }] } }),
      JSON.stringify({ type: 'result', subtype: 'success', result: 'Hello', usage: { input_tokens: 1, output_tokens: 1 } })
    ].join('\n'))
    expect(claude).toMatchObject({ assistantText: 'Hello', steps: 1, toolCalls: 1, toolErrors: 0, toolResults: ['file body'], tokensInput: 1, tokensOutput: 1, finishReason: 'success', errors: [] })
    const error = parseClaudeJson(JSON.stringify({ type: 'result', is_error: true, result: 'failed', subtype: 'error' }))
    expect(error.finishReason).toBe('error')
    expect(error.errors).toEqual(['failed'])
  })
})

describe('cross-agent offline VibeCode2 subset', () => {
  it('runs a natural task without OpenCode and writes a deterministic scorecard', async () => {
    const mock = await startMockModel('mock-model', [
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
          'vibecode2',
          '--timeout-ms',
          '30000',
          '--out',
          outDir
        ],
        { cwd: repoRoot, env: { ...process.env }, timeout: 120_000, maxBuffer: 20 * 1024 * 1024 }
      )
      expect(stdout).toContain('cross-agent-latest.json')
      const report = JSON.parse(readFileSync(join(outDir, 'cross-agent-latest.json'), 'utf8')) as {
        agents: string[]
        summary: { byAgent: Record<string, { tasks: number; passed: number; failed: number }> }
        results: Array<{ id: string; ok: boolean }>
      }
      expect(report.agents).toEqual(['vibecode2'])
      expect(report.summary.byAgent.vibecode2).toMatchObject({ tasks: 1, passed: 1, failed: 0 })
      expect(report.results[0]).toMatchObject({ id: 'live-read-line', ok: true })
    } finally {
      await mock.close()
    }
  }, 120_000)

  it('restarts the sidecar mid-task and resumes from saved history for the adversarial fixture', async () => {
    const mock = await startMockModel('mock-model', [
      {
        chunks: [
          {
            toolCall: {
              id: 'w1',
              name: 'write_file',
              arguments: JSON.stringify({ path: 'part-one.txt', content: 'ONE\n' })
            }
          },
          { finish: 'tool_calls' }
        ]
      },
      {
        chunks: [
          {
            toolCall: {
              id: 'r1',
              name: 'read_file',
              arguments: JSON.stringify({ path: 'part-one.txt' })
            }
          },
          { finish: 'tool_calls' }
        ]
      },
      { chunks: [{ content: 'Created and verified part-one.txt.' }, { finish: 'stop' }] },
      {
        chunks: [
          {
            toolCall: {
              id: 'w2',
              name: 'write_file',
              arguments: JSON.stringify({ path: 'part-two.txt', content: 'TWO\n' })
            }
          },
          { finish: 'tool_calls' }
        ]
      },
      {
        chunks: [
          {
            toolCall: {
              id: 'r2',
              name: 'read_file',
              arguments: JSON.stringify({ path: 'part-two.txt' })
            }
          },
          { finish: 'tool_calls' }
        ]
      },
      { chunks: [{ content: 'Resumed and verified part-two.txt.' }, { finish: 'stop' }] },
      ...Array.from({ length: 8 }, () => ({ chunks: [{ content: 'Done.' }, { finish: 'stop' }] }))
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
          '--adversarial',
          '--id',
          'live-adv-restart-resume',
          '--agents',
          'vibecode2',
          '--timeout-ms',
          '30000',
          '--out',
          outDir
        ],
        { cwd: repoRoot, env: { ...process.env }, timeout: 120_000, maxBuffer: 20 * 1024 * 1024 }
      )
      expect(stdout).toContain('PASS')
      const report = JSON.parse(readFileSync(join(outDir, 'cross-agent-latest.json'), 'utf8')) as {
        results: Array<{ id: string; ok: boolean; detail?: string }>
      }
      expect(report.results[0]).toMatchObject({ id: 'live-adv-restart-resume', ok: true })
    } finally {
      await mock.close()
    }
  }, 120_000)
})
