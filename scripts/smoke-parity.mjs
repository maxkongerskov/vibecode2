#!/usr/bin/env node
// Phase-14 packaged parity gate (`npm run smoke:parity`): copy the packaged VibeCode2.app
// into a clean temp install, verify its signature, launch that copy against a scripted
// local backend, and prove checkpoint history/diff/restore, execute_code RPC and the ACP
// JSON-RPC bridge through the real packaged app.
import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startMockModel } from '../tests/helpers/mock-model.ts'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const keep = process.env.VIBECODE2_SMOKE_KEEP === '1'
const appSource = process.env.VIBECODE2_PACKAGED_APP ?? join(repoRoot, 'dist', 'VibeCode2.app')
if (!existsSync(appSource)) {
  console.error(`VIBECODE2_SMOKE parity FAIL — packaged app not found at ${appSource}; run npm run package first`)
  process.exit(1)
}

function freePort() {
  return new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

const base = mkdtempSync(join(tmpdir(), 'vibecode2-parity-smoke-'))
const appPath = join(base, 'install', 'VibeCode2.app')
mkdirSync(dirname(appPath), { recursive: true })
cpSync(appSource, appPath, { recursive: true, verbatimSymlinks: true })
try {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'pipe' })
  console.log('VIBECODE2_SMOKE parity install: clean copy copied and codesign --verify passed')
} catch (error) {
  console.error('VIBECODE2_SMOKE parity FAIL — signature verification failed:', String(error.stderr ?? error))
  process.exit(1)
}
const executable = join(appPath, 'Contents', 'MacOS', 'Electron')
const sidecar = join(appPath, 'Contents', 'Resources', 'sidecar', 'vibecode2-headless')
if (!existsSync(executable) || !existsSync(sidecar)) {
  console.error('VIBECODE2_SMOKE parity FAIL — packaged executable or bundled sidecar missing')
  process.exit(1)
}

const script = [
  {
    chunks: [
      {
        toolCall: {
          id: 'call_exec',
          name: 'execute_code',
          arguments: JSON.stringify({
            language: 'javascript',
            code: [
              "const read = call_tool('read_file', { path: 'README.md' });",
              "call_tool('write_file', { path: 'NOTE.md', content: 'after\\n' });",
              "console.log('SMOKE_EXEC_OK:' + read.replace(/\\n/g, ' ').trim());"
            ].join('\n')
          })
        }
      },
      { finish: 'tool_calls' }
    ]
  },
  {
    chunks: [
      {
        toolCall: {
          id: 'call_verify',
          name: 'read_file',
          arguments: JSON.stringify({ path: 'NOTE.md' })
        }
      },
      { finish: 'tool_calls' }
    ]
  },
  { chunks: [{ content: 'VIBECODE2 PARITY OK' }, { finish: 'stop' }] }
]

const mock = await startMockModel('qwen3-8k', script)
const storeDir = join(base, 'store')
const projectDir = join(base, 'parity-project')
const apiKeysFile = join(storeDir, 'api-keys.json')
const acpToken = 'parity-acp-token-0123456789abcdef'
const acpPort = await freePort()
mkdirSync(join(storeDir, 'conversations'), { recursive: true })
mkdirSync(projectDir, { recursive: true })
writeFileSync(join(projectDir, 'README.md'), '# Parity project\n\nparity readme\n')
const now = Date.now()
writeFileSync(
  join(storeDir, 'projects.json'),
  `${JSON.stringify({ version: 1, projects: [{ id: 'p-parity', name: 'parity-project', root: projectDir, gitRoot: null, branch: null, isolateByDefault: false, createdAt: now, lastOpenedAt: now }] }, null, 2)}\n`
)
writeFileSync(
  join(storeDir, 'settings.json'),
  `${JSON.stringify({ version: 1, settings: { backend: { kind: 'custom', baseURL: mock.url }, theme: 'dark', fontScale: 'default', modelContext: {} } }, null, 2)}\n`
)
writeFileSync(apiKeysFile, `${JSON.stringify({ custom: 'parity-smoke-key' }, null, 2)}\n`)
chmodSync(apiKeysFile, 0o600)
writeFileSync(
  join(storeDir, 'sessions.json'),
  `${JSON.stringify({
    version: 1,
    sessions: [{
      id: 's-parity1',
      title: 'Parity gate',
      projectId: 'p-parity',
      projectRoot: projectDir,
      workdir: projectDir,
      worktree: null,
      backend: { kind: 'custom', baseURL: mock.url },
      modelId: 'qwen3-8k',
      modes: { think: 'off', verbose: 'standard', focus: false, permission: 'yolo' },
      createdAt: now,
      updatedAt: now,
      preview: '',
      turns: 0
    }]
  }, null, 2)}\n`
)
writeFileSync(join(storeDir, 'conversations', 's-parity1.json'), `${JSON.stringify({ version: 1, id: 's-parity1', savedAt: now, blocks: [] }, null, 2)}\n`)

const { code } = await new Promise((resolve) => {
  const child = spawn(executable, [], {
    cwd: dirname(appPath),
    stdio: 'inherit',
    env: {
      ...process.env,
      VIBECODE2_SMOKE: 'parity',
      VIBECODE2_SMOKE_PICK: projectDir,
      VIBECODE2_STORE_DIR: storeDir,
      VIBECODE2_SMOKE_ACP_PORT: String(acpPort),
      VIBECODE2_SMOKE_ACP_TOKEN: acpToken,
      VIBECODE2_SMOKE_OUT: process.env.VIBECODE2_SMOKE_OUT ?? join(repoRoot, 'docs', 'evidence')
    }
  })
  child.on('exit', (exitCode, signal) => {
    if (signal) console.error(`VIBECODE2_SMOKE parity killed by ${signal}`)
    resolve({ code: exitCode ?? 1 })
  })
  child.on('error', (error) => {
    console.error('VIBECODE2_SMOKE parity spawn failed', error)
    resolve({ code: 1 })
  })
})

const evidence = join(repoRoot, 'docs', 'evidence', 'phase-14-parity.png')
const offered = new Set(
  mock.requests.flatMap((request) => {
    const body = typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? '')
    return [...body.matchAll(/"name"\s*:\s*"([A-Za-z0-9_]+)"/g)].map((match) => match[1])
  })
)
const noteGone = !existsSync(join(projectDir, 'NOTE.md'))
const requestText = mock.requests
  .map((request) => (typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? '')))
  .join('\n')
const execOutputSeen = requestText.includes('SMOKE_EXEC_OK') && requestText.includes('parity readme')
const ok = code === 0 && existsSync(evidence) && mock.requests.length >= 2 && offered.has('execute_code') && execOutputSeen && noteGone
await mock.close().catch(() => undefined)
if (!keep) rmSync(base, { recursive: true, force: true })
else console.log(`VIBECODE2_SMOKE parity kept ${base}`)
console.log(
  `VIBECODE2_SMOKE parity wire ${JSON.stringify({
    requests: mock.requests.length,
    offeredExecuteCode: offered.has('execute_code'),
    execOutputSeen,
    restoredNoteGone: noteGone,
    evidence: existsSync(evidence)
  })}`
)
if (code !== 0) console.error(`VIBECODE2_SMOKE parity electron exit ${code}`)
console.log(`VIBECODE2_SMOKE parity ${ok ? 'PASS' : 'FAIL'} clean-install copy · checkpoint · execute_code · ACP · ${evidence}`)
process.exit(ok ? 0 : 1)
