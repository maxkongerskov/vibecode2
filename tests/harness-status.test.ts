import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectStatus,
  formatStatus,
  parseStatusArgs,
  summarizeStoreDir
} from '../scripts/harness-status.mjs'
import type { RunResult } from '../scripts/verify-package.mjs'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

describe('harness status report', () => {
  it('summarizes the store without exposing secrets or content', () => {
    const base = tempDir('vibecode2-status-')
    const store = join(base, 'store')
    expect(summarizeStoreDir(store)).toEqual({ path: store, exists: false })
    mkdirSync(join(store, 'conversations'), { recursive: true })
    mkdirSync(join(store, 'engine'), { recursive: true })
    writeFileSync(join(store, 'sessions.json'), JSON.stringify({ version: 1, sessions: [{ id: 's1' }, { id: 's2' }] }))
    writeFileSync(join(store, 'projects.json'), JSON.stringify({ version: 1, projects: [{ id: 'p1' }] }))
    writeFileSync(join(store, 'conversations', 's1.json'), JSON.stringify({ secret: 'chat text' }))
    writeFileSync(join(store, 'conversations', 's2.json'), JSON.stringify({ secret: 'more chat text' }))
    writeFileSync(join(store, 'api-keys.json'), JSON.stringify({ custom: 'super-secret-key' }))
    writeFileSync(join(store, 'remote.json'), JSON.stringify({ token: 'super-secret-remote-token' }))
    const summary = summarizeStoreDir(store)
    expect(summary).toEqual({
      path: store,
      exists: true,
      sessions: 2,
      projects: 1,
      conversations: 2,
      hasApiKeys: true,
      hasRemoteConfig: true,
      hasEngineHome: true
    })
    const serialized = JSON.stringify(summary)
    expect(serialized).not.toContain('super-secret')
    expect(serialized).not.toContain('chat text')
  })

  it('collects local artifacts and skips verification when dist is absent', async () => {
    const repo = tempDir('vibecode2-status-repo-')
    const store = tempDir('vibecode2-status-store-')
    mkdirSync(join(repo, 'out', 'main'), { recursive: true })
    writeFileSync(join(repo, 'out', 'main', 'index.js'), '// built\n')
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ version: '1.2.3' }))
    mkdirSync(join(repo, 'sidecar', '.build', 'debug'), { recursive: true })
    writeFileSync(join(repo, 'sidecar', '.build', 'debug', 'vibecode2-headless'), 'sidecar')
    const run = (command: string, args: string[]): RunResult => {
      if (command !== 'git') return { ok: false, stdout: '', stderr: 'unexpected', error: null }
      if (args[0] === 'rev-parse' && args[1] === '--abbrev-ref') return { ok: true, stdout: 'main\n', stderr: '', error: null }
      if (args[0] === 'rev-parse' && args[1] === '--short') return { ok: true, stdout: 'abc123\n', stderr: '', error: null }
      if (args[0] === 'status') return { ok: true, stdout: '', stderr: '', error: null }
      return { ok: false, stdout: '', stderr: 'unexpected', error: null }
    }
    const status = await collectStatus({
      repoRoot: repo,
      distDir: join(repo, 'dist'),
      storeDir: store,
      run
    })
    expect(status.version).toBe('1.2.3')
    expect(status.repo.git).toEqual({ branch: 'main', commit: 'abc123', dirty: false })
    expect(status.artifacts.outMain).toBe(true)
    expect(status.artifacts.sidecarDebug).toEqual({ exists: true, bytes: 7 })
    expect(status.artifacts.sidecarRelease).toEqual({ exists: false })
    expect(status.artifacts.distApp).toBe(false)
    expect(status.dist.packageVerify).toEqual({ skipped: true, reason: 'dist directory missing' })
    expect(status.store.exists).toBe(true)
    expect(status.localOnly).toBe(true)
    const text = formatStatus(status)
    expect(text).toContain('VIBECODE2_STATUS VibeCode2 1.2.3')
    expect(text).toContain('dist verify: skipped')
  })

  it('parses arguments', () => {
    expect(parseStatusArgs(['--dist', '/tmp/d', '--store=/tmp/s', '--json', '--no-verify'])).toEqual({
      dist: '/tmp/d',
      store: '/tmp/s',
      json: true,
      verify: false,
      help: false
    })
    expect(() => parseStatusArgs(['--dist'])).toThrow(/requires/)
    expect(() => parseStatusArgs(['--nope'])).toThrow(/Unknown option/)
  })
})
