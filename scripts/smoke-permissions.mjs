#!/usr/bin/env node
// Phase-7 gate driver (`npm run smoke:permissions`): one throwaway folder project, one
// throwaway store, one scripted mock backend. Electron drives the real desk over the real
// sidecar and proves the approval gate: an ask-first shell call blocks the turn until the
// row is decided, the row's rule suggestion is written where AgentCore reads it, a denial
// produces the engine's refusal (no file), plan mode refuses a mutation at dispatch, and
// the permissions sheet shows the rule and the recently-blocked log.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'
import { startMockModel } from '../tests/helpers/mock-model.ts'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const keep = process.env.VIBECODE2_SMOKE_KEEP === '1'
const bundle = process.env.VIBECODE2_PACKAGED_APP

const base = mkdtempSync(join(tmpdir(), 'vibecode2-permissions-smoke-'))
const storeDir = join(base, 'store')
const projectDir = join(base, 'gate-folder')
mkdirSync(storeDir, { recursive: true })
mkdirSync(projectDir, { recursive: true })
writeFileSync(join(projectDir, 'README.md'), '# Gate folder\n\nA scratch folder for the Phase-7 permissions smoke.\n')

// Replies are consumed one model request at a time. After every mutating shell call the
// model gets its answer, so each turn ends cleanly:
//   1 ask-first shell call → the desk blocks on approval
//   2 the reply after allowing it
//   3 a second shell call → denied at the row
//   4 the reply after denying it
//   5 create_plan → the plan card
//   6 the reply after the plan
//   7 a mutating shell call in plan mode → refused at dispatch
//   8 the closing reply
const script = [
  {
    chunks: [
      { toolCall: { id: 'call_ask_first', name: 'run_shell', arguments: JSON.stringify({ command: 'touch ASK_FIRST_MARKER' }) } },
      { finish: 'tool_calls' }
    ]
  },
  { chunks: [{ content: 'Created the marker.' }, { finish: 'stop' }] },
  {
    chunks: [
      { toolCall: { id: 'call_deny', name: 'run_shell', arguments: JSON.stringify({ command: 'mkdir -p DENIED_FOLDER' }) } },
      { finish: 'tool_calls' }
    ]
  },
  { chunks: [{ content: 'Left that alone.' }, { finish: 'stop' }] },
  {
    chunks: [
      {
        toolCall: {
          id: 'call_plan',
          name: 'create_plan',
          arguments: JSON.stringify({
            goal: 'Prove the Phase 7 gate',
            todos: ['Ask before shell', 'Write the rule where AgentCore reads it', 'Refuse in plan mode']
          })
        }
      },
      { finish: 'tool_calls' }
    ]
  },
  { chunks: [{ content: 'Plan recorded.' }, { finish: 'stop' }] },
  {
    chunks: [
      {
        toolCall: {
          id: 'call_plan_refused',
          name: 'run_shell',
          arguments: JSON.stringify({ command: 'touch PLAN_SHOULD_NOT_RUN' })
        }
      },
      { finish: 'tool_calls' }
    ]
  },
  { chunks: [{ content: 'Plan mode is read-only here.' }, { finish: 'stop' }] }
]

const mock = await startMockModel('qwen3-8k', script)

// Point new chats at the scripted backend (the same settings.json the Settings sheet writes).
writeFileSync(
  join(storeDir, 'settings.json'),
  `${JSON.stringify({ version: 1, settings: { backend: { kind: 'custom', baseURL: mock.url }, theme: 'system' } }, null, 2)}\n`
)

const { code, signal } = await new Promise((resolve) => {
  const child = spawn(bundle ? join(bundle, 'Contents', 'MacOS', 'Electron') : electronPath, [
    ...bundle ? [] : ['.'], `--user-data-dir=${join(base, 'chromium')}`, '--disable-background-networking'
  ], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...(bundle ? { VIBECODE2_SIDECAR_BIN: '' } : {}),
      VIBECODE2_SMOKE: 'permissions',
      VIBECODE2_SMOKE_URL: mock.url,
      VIBECODE2_SMOKE_PICK: projectDir,
      VIBECODE2_STORE_DIR: storeDir
    }
  })
  child.on('exit', (exitCode, exitSignal) => resolve({ code: exitCode, signal: exitSignal }))
  child.on('error', (error) => {
    console.error('VIBECODE2_SMOKE permissions spawn failed', error)
    resolve({ code: 1, signal: null })
  })
})

const ok = code === 0
console.log(`VIBECODE2_SMOKE permissions mock: ${mock.requests.length} chat request(s), ${mock.modelProbes} probe(s)`)
await mock.close().catch(() => undefined)
if (!keep) rmSync(base, { recursive: true, force: true })
else console.log(`VIBECODE2_SMOKE permissions kept ${base}`)
if (!ok) console.error(`VIBECODE2_SMOKE permissions failed (code ${code}, signal ${signal})`)
console.log(`VIBECODE2_SMOKE permissions ${ok ? 'PASS' : 'FAIL'} ${process.env.VIBECODE2_SMOKE_OUT ?? 'docs/evidence'}/phase-7-*.png`)
process.exit(ok ? 0 : 1)
