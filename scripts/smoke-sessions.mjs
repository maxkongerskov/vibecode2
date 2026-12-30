#!/usr/bin/env node
// Phase-6 gate driver (`npm run smoke:sessions`): one throwaway git project, one
// throwaway VibeCode2 store, one mock OpenAI-compatible backend that outlives both
// Electron launches. Phase "create" binds + chats + quits; phase "relaunch" reopens the
// same store in a fresh process and proves transcript, modes, worktree and review sheet
// came back. Exits 0 only if both phases pass.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'
import { startMockModel } from '../tests/helpers/mock-model.ts'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const keep = process.env.VIBECODE2_SMOKE_KEEP === '1'
const bundle = process.env.VIBECODE2_PACKAGED_APP

const base = mkdtempSync(join(tmpdir(), 'vibecode2-sessions-smoke-'))
const storeDir = join(base, 'store')
const projectDir = join(base, 'gate-project')
mkdirSync(storeDir, { recursive: true })
mkdirSync(projectDir, { recursive: true })
writeFileSync(join(projectDir, 'README.md'), '# Gate project\n\nA scratch git project for the Phase-6 sessions smoke.\n')

const git = (args) => execFileSync('git', args, { cwd: projectDir, stdio: ['ignore', 'ignore', 'pipe'] })
git(['init', '-q', '-b', 'main'])
git(['config', 'user.name', 'VibeCode2 Smoke'])
git(['config', 'user.email', 'smoke@localhost'])
git(['add', 'README.md'])
git(['commit', '-q', '-m', 'Initial commit'])

// Two chat turns: a plain reply, then a write_file tool call the sidecar runs inside the
// chat's worktree under Auto-edit. AgentCore's EditVerifyPolicy refuses to finish after an
// edit until something verifies it, so the model re-reads the file (a verification tool)
// before the closing reply — the same sequence a real local model follows.
const script = [
  {
    chunks: [
      { content: 'Noted — I will write the note in the worktree.' },
      { finish: 'stop' },
      { usage: { prompt: 40, completion: 11 } }
    ]
  },
  {
    chunks: [
      {
        toolCall: {
          id: 'call_write_note',
          name: 'write_file',
          arguments: JSON.stringify({
            path: 'notes/hello.md',
            content: '# Notes\n\n- Phase 6 gate\n- Created inside the worktree\n'
          })
        }
      },
      { finish: 'tool_calls' }
    ]
  },
  // Post-edit verification pass required by EditVerifyPolicy.
  {
    chunks: [
      {
        toolCall: {
          id: 'call_read_note',
          name: 'read_file',
          arguments: JSON.stringify({ path: 'notes/hello.md' })
        }
      },
      { finish: 'tool_calls' }
    ]
  },
  {
    chunks: [{ content: 'Added notes/hello.md to the worktree.' }, { finish: 'stop' }, { usage: { prompt: 70, completion: 9 } }]
  }
]

const mock = await startMockModel('qwen3-8k', script)

// Seed the store's default backend to the mock's address — the same settings.json the
// Settings sheet writes. New chats then talk to the scripted local backend instead of a
// real one on the default port.
writeFileSync(
  join(storeDir, 'settings.json'),
  `${JSON.stringify({ version: 1, settings: { backend: { kind: 'custom', baseURL: mock.url }, theme: 'system' } }, null, 2)}\n`
)

function runPhase(phase) {
  return new Promise((resolve) => {
    const child = spawn(bundle ? join(bundle, 'Contents', 'MacOS', 'Electron') : electronPath, [
      ...bundle ? [] : ['.'], `--user-data-dir=${join(base, 'chromium')}`, '--disable-background-networking'
    ], {
      cwd: repoRoot,
      stdio: 'inherit',
      env: {
        ...process.env,
        ...(bundle ? { VIBECODE2_SIDECAR_BIN: '' } : {}),
        VIBECODE2_SMOKE: 'sessions',
        VIBECODE2_SMOKE_PHASE: phase,
        VIBECODE2_SMOKE_URL: mock.url,
        VIBECODE2_SMOKE_PICK: projectDir,
        VIBECODE2_STORE_DIR: storeDir
      }
    })
    child.on('exit', (code, signal) => resolve({ code, signal }))
    child.on('error', (error) => {
      console.error(`VIBECODE2_SMOKE sessions-${phase} spawn failed`, error)
      resolve({ code: 1, signal: null })
    })
  })
}

let ok = false
try {
  console.log(`VIBECODE2_SMOKE sessions store=${storeDir} project=${projectDir} mock=${mock.url}`)
  const first = await runPhase('create')
  if (first.code === 0) {
    const second = await runPhase('relaunch')
    ok = second.code === 0
    if (!ok) console.error(`VIBECODE2_SMOKE sessions-relaunch failed (code ${second.code}, signal ${second.signal})`)
  } else {
    console.error(`VIBECODE2_SMOKE sessions-create failed (code ${first.code}, signal ${first.signal})`)
  }
} catch (error) {
  console.error('VIBECODE2_SMOKE sessions driver error', error)
} finally {
  console.log(
    `VIBECODE2_SMOKE sessions mock: ${mock.requests.length} chat request(s), ${mock.modelProbes} probe(s)`
  )
  await mock.close().catch(() => undefined)
  if (!keep) rmSync(base, { recursive: true, force: true })
  else console.log(`VIBECODE2_SMOKE sessions kept ${base}`)
}

console.log(`VIBECODE2_SMOKE sessions ${ok ? 'PASS' : 'FAIL'} ${process.env.VIBECODE2_SMOKE_OUT ?? 'docs/evidence'}/phase-6-*.png`)
process.exit(ok ? 0 : 1)
