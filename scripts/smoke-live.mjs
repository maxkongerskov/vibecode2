#!/usr/bin/env node
// Phase-11 live gate (`npm run smoke:live`): copy the packaged VibeCode2.app into a clean
// temporary directory (simulating a fresh install), verify its signature, then launch ONLY
// that copy (or the packaged app with --in-place) against one live local model — default is
// the user's running Unsloth Studio with its currently loaded model (e.g. Qwen4), whose local
// bearer key is handed to the app's 0600 temp api-keys.json without ever being printed.
import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const keep = process.env.VIBECODE2_SMOKE_KEEP === '1'
const inPlace = process.env.VIBECODE2_LIVE_IN_PLACE === '1'
const appSource = process.env.VIBECODE2_PACKAGED_APP ?? join(repoRoot, 'dist', 'VibeCode2.app')
if (!existsSync(appSource)) {
  console.error(`VIBECODE2_SMOKE live FAIL — packaged app not found at ${appSource}; run npm run package first`)
  process.exit(1)
}

const base = mkdtempSync(join(tmpdir(), 'vibecode2-live-smoke-'))
let appPath = appSource
if (!inPlace) {
  appPath = join(base, 'install', 'VibeCode2.app')
  mkdirSync(dirname(appPath), { recursive: true })
  cpSync(appSource, appPath, { recursive: true, verbatimSymlinks: true })
}

// Verify the copied app's signature.
try {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'pipe' })
  console.log('VIBECODE2_SMOKE live install: clean copy copied and codesign --verify passed')
} catch (error) {
  console.error('VIBECODE2_SMOKE live FAIL — signature verification failed:', String(error.stderr ?? error))
  process.exit(1)
}
const executable = join(appPath, 'Contents', 'MacOS', 'Electron')
if (!existsSync(executable)) {
  console.error(`VIBECODE2_SMOKE live FAIL — executable missing: ${executable}`)
  process.exit(1)
}
const sidecar = join(appPath, 'Contents', 'Resources', 'sidecar', 'vibecode2-headless')
if (!existsSync(sidecar)) {
  console.error(`VIBECODE2_SMOKE live FAIL — bundled sidecar missing: ${sidecar}`)
  process.exit(1)
}

// Resolve the live local backend. Studio is the default because the user's Qwen4 is loaded there.
const studioBase = process.env.VIBECODE2_LIVE_BASEURL ?? 'http://127.0.0.1:8888/v1'
const studioOrigin = new URL(studioBase).origin
let studioKey = process.env.VIBECODE2_STUDIO_KEY ?? ''
if (!studioKey) {
  try {
    const authFile = join(homedir(), '.unsloth', 'studio', 'auth', 'agent_api_key.json')
    if (existsSync(authFile)) {
      const parsed = JSON.parse(readFileSync(authFile, 'utf8'))
      studioKey = parsed?.servers?.[studioOrigin]?.minted?.[0] ?? ''
    }
  } catch {
    studioKey = ''
  }
}
if (!studioKey) {
  console.error('VIBECODE2_SMOKE live FAIL — no local Studio key available; set VIBECODE2_STUDIO_KEY or pass VIBECODE2_LIVE_BASEURL')
  process.exit(1)
}

let modelId = process.env.VIBECODE2_LIVE_MODEL ?? ''
try {
  const headers = { Authorization: `Bearer ${studioKey}` }
  if (!modelId) {
    const statusResponse = await fetch(`${studioOrigin}/api/inference/status`, { headers, signal: AbortSignal.timeout(10_000) })
    const status = await statusResponse.json()
    modelId = status?.active_model ?? status?.loaded?.[0] ?? ''
  }
  if (!modelId) throw new Error('no active model reported by Studio')
  const modelsResponse = await fetch(`${studioBase}/models`, { headers, signal: AbortSignal.timeout(20_000) })
  if (!modelsResponse.ok) throw new Error(`Studio /v1/models answered HTTP ${modelsResponse.status}`)
  const models = await modelsResponse.json()
  const ids = (models?.data ?? []).map((entry) => entry.id)
  if (!ids.includes(modelId)) throw new Error(`Studio /v1/models did not list ${modelId}`)
  console.log(`VIBECODE2_SMOKE live backend: Studio ${studioBase} · model ${modelId}`)
} catch (error) {
  console.error('VIBECODE2_SMOKE live FAIL — local model not reachable:', error instanceof Error ? error.message : String(error))
  process.exit(1)
}

const storeDir = join(base, 'store')
const projectDir = join(base, 'live-project')
mkdirSync(join(storeDir, 'conversations'), { recursive: true })
mkdirSync(projectDir, { recursive: true })
writeFileSync(join(projectDir, 'README.md'), '# Live gate project\n')
const now = Date.now()
writeFileSync(
  join(storeDir, 'projects.json'),
  `${JSON.stringify({ version: 1, projects: [{ id: 'p-live', name: 'live-project', root: projectDir, gitRoot: null, branch: null, isolateByDefault: false, createdAt: now, lastOpenedAt: now }] }, null, 2)}\n`
)
writeFileSync(
  join(storeDir, 'settings.json'),
  `${JSON.stringify({ version: 1, settings: { backend: { kind: 'unslothStudio', baseURL: studioBase }, theme: 'dark', fontScale: 'default', modelContext: {} } }, null, 2)}\n`
)
const keysFile = join(storeDir, 'api-keys.json')
writeFileSync(keysFile, `${JSON.stringify({ unslothStudio: studioKey }, null, 2)}\n`)
chmodSync(keysFile, 0o600)
writeFileSync(
  join(storeDir, 'sessions.json'),
  `${JSON.stringify({
    version: 1,
    sessions: [{
      id: 's-live1',
      title: 'Live Studio gate',
      projectId: 'p-live',
      projectRoot: projectDir,
      workdir: projectDir,
      worktree: null,
      backend: { kind: 'unslothStudio', baseURL: studioBase },
      modelId,
      modes: { think: 'off', verbose: 'standard', focus: false, permission: 'build' },
      createdAt: now,
      updatedAt: now,
      preview: '',
      turns: 0
    }]
  }, null, 2)}\n`
)
writeFileSync(join(storeDir, 'conversations', 's-live1.json'), `${JSON.stringify({ version: 1, id: 's-live1', savedAt: now, blocks: [] }, null, 2)}\n`)

const prompt = process.env.VIBECODE2_LIVE_PROMPT ?? 'Reply with exactly: VIBECODE2 LIVE OK'
const { code } = await new Promise((resolve) => {
  const child = spawn(executable, [], {
    cwd: dirname(appPath),
    stdio: 'inherit',
    env: {
      ...process.env,
      VIBECODE2_SMOKE: 'live',
      VIBECODE2_SMOKE_PROMPT: prompt,
      VIBECODE2_SMOKE_PICK: projectDir,
      VIBECODE2_STORE_DIR: storeDir,
      VIBECODE2_SMOKE_OUT: process.env.VIBECODE2_SMOKE_OUT ?? join(repoRoot, 'docs', 'evidence')
    }
  })
  child.on('exit', (exitCode, signal) => {
    if (signal) console.error(`VIBECODE2_SMOKE live killed by ${signal}`)
    resolve({ code: exitCode ?? 1 })
  })
  child.on('error', (error) => {
    console.error('VIBECODE2_SMOKE live spawn failed', error)
    resolve({ code: 1 })
  })
})

const evidence = join(repoRoot, 'docs', 'evidence', 'phase-11-live-dark.png')
const ok = code === 0 && existsSync(evidence)
console.log(`VIBECODE2_SMOKE live ${ok ? 'PASS' : 'FAIL'} ${ok ? 'clean-install copy + live local turn' : `exit ${code}`} · ${evidence}`)
if (keep) console.log(`VIBECODE2_SMOKE live kept ${base}`)
else rmSync(base, { recursive: true, force: true })
process.exit(ok ? 0 : 1)
