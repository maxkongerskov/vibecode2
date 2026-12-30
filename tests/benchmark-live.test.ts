import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_LIVE_TIMEOUT_MS,
  inferBackendKind,
  parseLiveConfig,
  publicBaseURL
} from '../scripts/benchmark/live-config.mjs'
import { startMockModel } from './helpers/mock-model'

const tempDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vibecode2-bench-live-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('live benchmark config (pure helpers, no network)', () => {
  it('stays offline by default even when base URL and model env vars are present', () => {
    const config = parseLiveConfig({
      args: [],
      env: {
        VIBECODE2_BENCH_BASE_URL: 'http://127.0.0.1:1234/v1',
        VIBECODE2_BENCH_MODEL: 'qwen3-8b',
        VIBECODE2_BENCH_API_KEY: 'should-not-be-used'
      }
    })
    expect(config.ok).toBe(true)
    expect(config.live).toBe(false)
    expect(config.apiKey).toBeNull()
    expect(config.baseURL).toBeNull()
    expect(config.target).toBeNull()
  })

  it('parses --live flags, optional metadata and an API key from a named env var', () => {
    const config = parseLiveConfig({
      args: [
        '--live',
        '--base-url',
        'http://127.0.0.1:1234/v1',
        '--model',
        'qwen3-8b',
        '--api-key-env',
        'BENCH_TEST_KEY',
        '--timeout-ms',
        '5000',
        '--context-length',
        '8192',
        '--parameters-b',
        '8',
        '--quantization',
        'Q4_K_M'
      ],
      env: { BENCH_TEST_KEY: 'secret-key-value' }
    })
    expect(config.ok).toBe(true)
    expect(config.live).toBe(true)
    expect(config.baseURL).toContain('127.0.0.1:1234')
    expect(config.model).toBe('qwen3-8b')
    expect(config.backendKind).toBe('custom')
    expect(config.apiKeyEnv).toBe('BENCH_TEST_KEY')
    expect(config.apiKey).toBe('secret-key-value')
    expect(config.apiKeyPresent).toBe(true)
    expect(config.timeoutMs).toBe(5000)
    expect(config.contextLength).toBe(8192)
    expect(config.parameterCountB).toBe(8)
    expect(config.quantization).toBe('Q4_K_M')
    expect(config.target).toEqual({
      backendKind: 'custom',
      baseURL: 'http://127.0.0.1:1234/v1',
      model: 'qwen3-8b',
      apiKeyConfigured: true
    })
    const reportText = JSON.stringify(config.target)
    expect(reportText).not.toContain('supersecret')
    expect(reportText).not.toContain('also-secret')
    expect(reportText).not.toContain('secret-key-value')
  })

  it('supports env-only live config and infers named cloud providers from their host', () => {
    const config = parseLiveConfig({
      args: [],
      env: {
        VIBECODE2_BENCH_LIVE: '1',
        VIBECODE2_BENCH_BASE_URL: 'https://openrouter.ai/api/v1',
        VIBECODE2_BENCH_MODEL: 'openai/gpt-4o-mini',
        VIBECODE2_BENCH_API_KEY: 'sk-test'
      }
    })
    expect(config.ok).toBe(true)
    expect(config.live).toBe(true)
    expect(config.backendKind).toBe('openrouter')
    expect(config.apiKeyPresent).toBe(true)
    expect(config.apiKey).toBe('sk-test')
    expect(config.timeoutMs).toBe(DEFAULT_LIVE_TIMEOUT_MS)
    expect(config.target).toEqual({
      backendKind: 'openrouter',
      baseURL: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-4o-mini',
      apiKeyConfigured: true
    })
    expect(JSON.stringify(config.target)).not.toContain('sk-test')
  })

  it('rejects incomplete or malformed live configs without leaking key material', () => {
    const unsafe = parseLiveConfig({ args: ['--live', '--base-url', 'http://user:supersecret@127.0.0.1:1234/v1?token=also-secret', '--model', 'm'] })
    expect(unsafe.ok).toBe(false)
    expect(JSON.stringify(unsafe)).not.toContain('secret')
    expect(parseLiveConfig({ args: ['--live', '--model', 'm'], env: {} })).toMatchObject({ ok: false })
    expect(parseLiveConfig({ args: ['--live', '--base-url', 'http://127.0.0.1:1/v1'], env: {} })).toMatchObject({ ok: false })
    expect(
      parseLiveConfig({
        args: ['--live', '--base-url', 'http://127.0.0.1:1/v1', '--model', 'm', '--timeout-ms', '0'],
        env: {}
      })
    ).toMatchObject({ ok: false })
    expect(
      parseLiveConfig({
        args: ['--live', '--base-url', 'http://127.0.0.1:1/v1', '--model', 'm', '--backend', 'bogus'],
        env: {}
      })
    ).toMatchObject({ ok: false })
    const missingModel = parseLiveConfig({
      args: ['--live', '--base-url', 'http://127.0.0.1:1/v1'],
      env: { VIBECODE2_BENCH_API_KEY: 'leaky-key' }
    })
    expect(missingModel.ok).toBe(false)
    expect(missingModel.error ?? '').not.toContain('leaky-key')
    expect(
      parseLiveConfig({
        args: ['--live', '--base-url', 'http://127.0.0.1:1/v1', '--model', 'm', '--quantization', 'x'.repeat(65)],
        env: {}
      })
    ).toMatchObject({ ok: false })
  })

  it('infers local vs cloud backends and strips credentials from public URLs', () => {
    expect(inferBackendKind('http://127.0.0.1:1234/v1')).toBe('custom')
    expect(inferBackendKind('http://studio.local:8888/v1')).toBe('custom')
    expect(inferBackendKind('https://api.openai.com/v1')).toBe('openai')
    expect(inferBackendKind('https://generativelanguage.googleapis.com/v1beta/openai')).toBe('google')
    expect(publicBaseURL('http://user:pass@127.0.0.1:1234/v1?key=secret#frag')).toBe('http://127.0.0.1:1234/v1')
  })
})

describe('live benchmark runner against a local mock backend', () => {
  it('runs natural-prompt live tasks through the real sidecar and writes a live scorecard', async () => {
    const fallback = { chunks: [{ content: 'Done.' }, { finish: 'stop' }] }
    const mock = await startMockModel('mock-model', [
      {
        chunks: [{
          toolCall: {
            id: 'w1',
            name: 'write_file',
            arguments: JSON.stringify({ path: 'notes/todo.txt', content: 'ship parity\n' })
          }
        }, { finish: 'tool_calls' }]
      },
      { chunks: [{ content: 'Created notes/todo.txt.' }, { finish: 'stop' }] },
      ...Array.from({ length: 8 }, () => fallback)
    ])
    const outDir = tempDir()
    const repoRoot = resolvePath(import.meta.dirname, '..')
    try {
      const child = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
        execFile(
          process.execPath,
          [
            join(repoRoot, 'scripts', 'benchmark', 'run.mjs'),
            '--live',
            '--base-url',
            mock.url,
            '--model',
            'mock-model',
            '--id',
            'live-write-note',
            '--timeout-ms',
            '20000',
            '--out',
            outDir
          ],
          { cwd: repoRoot, env: { ...process.env } },
          (error, stdout, stderr) => {
            const code = error && typeof error.code === 'number' ? error.code : error ? 1 : 0
            resolve({ code, stdout, stderr })
          }
        )
      })
      if (child.code !== 0) throw new Error(`live benchmark exited ${child.code}\n${child.stdout}\n${child.stderr}`)
      expect(child.code).toBe(0)
      const report = JSON.parse(readFileSync(join(outDir, 'live-latest.json'), 'utf8')) as {
        mode: string
        target: { backendKind: string; baseURL: string; model: string }
        summary: { tasks: number; passed: number; failed: number }
        results: Array<{ id: string; ok: boolean }>
      }
      expect(report.mode).toBe('live')
      expect(report.target).toMatchObject({ backendKind: 'custom', baseURL: mock.url, model: 'mock-model' })
      expect(report.target.baseURL).toBe(mock.url)
      expect(report.summary).toMatchObject({ tasks: 1, passed: 1, failed: 0 })
      expect(report.results[0]).toMatchObject({ id: 'live-write-note', ok: true })
      const markdown = readFileSync(join(outDir, 'live-latest.md'), 'utf8')
      expect(markdown).toContain('Mode: live')
      expect(markdown).toContain('Target: custom')
      expect(markdown).toContain('model mock-model')
      expect(markdown).toContain('live-write-note')
    } finally {
      await mock.close()
    }
  })
})
