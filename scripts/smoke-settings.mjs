#!/usr/bin/env node
// Phase-8 gate driver (`npm run smoke:settings`). One throwaway folder project (with a skill of
// its own), one throwaway workspace store, one throwaway engine home, one scripted mock backend.
//
// Electron drives the Settings sheet (src/main/settings-smoke.ts). This half proves the part that
// only the wire can show: the tool the panel switched off is missing from the model request that
// follows it, and back in the request after it is switched on again — plus the desk's own files on
// disk (hooks file, engine.json) carrying exactly what the panels edited.
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'
import { startMockModel } from '../tests/helpers/mock-model.ts'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const keep = process.env.VIBECODE2_SMOKE_KEEP === '1'
// A synthetic bearer key for this run's own mock — shaped like Studio's, never a real credential.
const SMOKE_KEY = 'vk-smoke-0f3a9c7e2b-a5d1'

const base = mkdtempSync(join(tmpdir(), 'vibecode2-settings-smoke-'))
const storeDir = join(base, 'store')
const projectDir = join(base, 'gate-folder')
const engineHome = join(storeDir, 'engine')
const skillDir = join(projectDir, '.vibecoder', 'skills', 'smoke-skill')
mkdirSync(storeDir, { recursive: true })
mkdirSync(projectDir, { recursive: true })
mkdirSync(engineHome, { recursive: true })
mkdirSync(skillDir, { recursive: true })
writeFileSync(join(projectDir, 'README.md'), '# Gate folder\n\nA scratch folder for the Phase-8 settings smoke.\n')
// A project skill the desk can see and switch: the panel writes the frontmatter key in this file.
writeFileSync(
  join(skillDir, 'SKILL.md'),
  [
    '---',
    'name: smoke-skill',
    'description: A skill the Phase-8 settings smoke switches off and on again.',
    '---',
    '',
    '# Smoke skill',
    '',
    'Say the word "smoked" when invoked.',
    ''
  ].join('\n')
)

//   1 turn A → a plain answer (this request carries the full tool list)
//   2 turn B → a plain answer after `grep_code` was switched off
//   3 turn C → a read-only tool call, added after the tool came back and the hook was written
//   4 the reply after the tool result, so the turn ends cleanly
const script = [
  { chunks: [{ content: 'Hello.' }, { finish: 'stop' }] },
  { chunks: [{ content: 'Hello again.' }, { finish: 'stop' }] },
  {
    chunks: [
      { toolCall: { id: 'call_read', name: 'read_file', arguments: JSON.stringify({ path: 'README.md' }) } },
      { finish: 'tool_calls' }
    ]
  },
  { chunks: [{ content: 'Read the README.' }, { finish: 'stop' }] }
]

// The mock is a keyed backend: without `Authorization: Bearer <key>` every /v1/* request is a 401
// (`Not authenticated`), exactly what Studio answers.
const mock = await startMockModel('qwen3-8k', script, { apiKey: SMOKE_KEY })

// New chats start on the scripted backend (the same settings.json the Connection panel writes).
writeFileSync(
  join(storeDir, 'settings.json'),
  `${JSON.stringify({ version: 1, settings: { backend: { kind: 'custom', baseURL: mock.url }, theme: 'system', experience: 'developer' } }, null, 2)}\n`
)
// The desk's own key file, written the way the store writes it: user-only, keyed by backend kind.
// Main reads it to attach the header; the renderer only ever learns which kinds have one.
const apiKeysFile = join(storeDir, 'api-keys.json')
writeFileSync(apiKeysFile, `${JSON.stringify({ custom: SMOKE_KEY }, null, 2)}\n`)
chmodSync(apiKeysFile, 0o600)

const { code } = await new Promise((resolve) => {
  const child = spawn(electronPath, ['.'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      VIBECODE2_SMOKE: 'settings',
      VIBECODE2_SMOKE_URL: mock.url,
      VIBECODE2_SMOKE_PICK: projectDir,
      VIBECODE2_SMOKE_KEY: SMOKE_KEY,
      VIBECODE2_STORE_DIR: storeDir,
      // The desk keeps its own hooks file under here; the user's real engine home is untouched.
      VIBECODE2_ENGINE_HOME: engineHome
    }
  })
  child.on('exit', (exitCode, exitSignal) => {
    if (exitSignal) console.error(`VIBECODE2_SMOKE settings killed by ${exitSignal}`)
    resolve({ code: exitCode ?? 1 })
  })
  child.on('error', (error) => {
    console.error('VIBECODE2_SMOKE settings spawn failed', error)
    resolve({ code: 1 })
  })
})

// ── The wire proof ───────────────────────────────────────────────────────────────────────────
const chatRequests = mock.requests.filter((request) => request.path.includes('chat/completions'))
const toolNamesIn = (request) => {
  const body = typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? '')
  return new Set([...body.matchAll(/"name"\s*:\s*"([A-Za-z0-9_]+)"/g)].map((match) => match[1]))
}
const sets = chatRequests.map(toolNamesIn)
const before = sets[0] ?? new Set()
const during = sets[1] ?? new Set()
const after = sets[2] ?? new Set()
const hidden = [...before].filter((name) => !during.has(name))
const restored = hidden.filter((name) => after.has(name))

let engineFile = null
try {
  engineFile = JSON.parse(readFileSync(join(storeDir, 'engine.json'), 'utf8'))
} catch {
  engineFile = null
}
const projectSettings = engineFile?.projects?.[projectDir] ?? null
const hooksFileText = (() => {
  try {
    return readFileSync(join(engineHome, '.vibecoder', 'hooks', 'hooks.json'), 'utf8')
  } catch {
    return ''
  }
})()
const skillText = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
const hookMarker = join(projectDir, 'SMOKE_HOOK_RAN')
const storedKeys = (() => {
  try {
    return JSON.parse(readFileSync(apiKeysFile, 'utf8'))
  } catch {
    return null
  }
})()
const keyFileMode = (() => {
  try {
    return statSync(apiKeysFile).mode & 0o777
  } catch {
    return null
  }
})()

const wireChecks = [
  ['three or more chat requests reached the backend', chatRequests.length >= 3],
  ['every chat request carried the stored key', chatRequests.length > 0 && chatRequests.every((request) => request.authorized)],
  ['the keyed mock refused a request without the key', mock.refused >= 1],
  ['the first request offered grep_code', before.has('grep_code')],
  ['the request after the toggle did not', !during.has('grep_code')],
  ['exactly one tool disappeared', hidden.length === 1],
  ['the tool came back once the edit was cleared', restored.length === hidden.length && restored.length === 1],
  ['the store kept the hook the panel wrote', (projectSettings?.hooks ?? []).some((hook) => hook.event === 'postToolUse' && hook.enabled)],
  ['the store kept the MCP server the panel wrote', (projectSettings?.mcp ?? []).some((server) => server.id === 'smoke-fs')],
  ['the desk hooks file names the hook handler', hooksFileText.includes('vibecode2:smoke-marker')],
  ['the engine ran the hook', existsSync(hookMarker)],
  ['the skill file was left as it was found', !skillText.includes('disable-model-invocation')],
  ['the key file is user-only (0600)', keyFileMode === 0o600],
  [
    "the key was saved back for this backend alone",
    storedKeys !== null && Object.keys(storedKeys).join(',') === 'custom' && storedKeys.custom === SMOKE_KEY
  ]
]
const wireFailures = wireChecks.filter(([, passed]) => !passed).map(([label]) => label)
const wireOk = wireFailures.length === 0
const ok = code === 0 && wireOk

await mock.close().catch(() => undefined)
if (!keep) rmSync(base, { recursive: true, force: true })
else console.log(`VIBECODE2_SMOKE settings kept ${base}`)

console.log(
  `VIBECODE2_SMOKE settings wire ${JSON.stringify({
    mock: { requests: mock.requests.length, chat: chatRequests.length, probes: mock.modelProbes },
    tools: { before: before.size, during: during.size, after: after.size, hidden, restored },
    key: {
      refused: mock.refused,
      fileMode: keyFileMode === null ? null : keyFileMode.toString(8),
      kinds: storedKeys ? Object.keys(storedKeys) : null,
      restored: storedKeys?.custom === SMOKE_KEY
    },
    engineFile: projectSettings,
    hooksFile: hooksFileText.slice(0, 300),
    wireFailures
  })}`
)
if (code !== 0) console.error(`VIBECODE2_SMOKE settings electron exit ${code}`)
if (!wireOk) console.error(`VIBECODE2_SMOKE settings wire failures: ${wireFailures.join('; ')}`)
console.log(`VIBECODE2_SMOKE settings ${ok ? 'PASS' : 'FAIL'} docs/evidence/phase-8-*.png`)
process.exit(ok ? 0 : 1)
