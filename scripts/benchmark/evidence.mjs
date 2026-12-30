// Shared run identity and optional, private receipts for the synthetic fixtures.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { arch, cpus, platform, release, totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const repo = resolve(dir, '../..')
const sha = (data) => createHash('sha256').update(data).digest('hex')

// Detect partial copies and hand-edited outcome rows. This is a consistency
// check for local checkpoints, not an authenticated signature.
export function progressDigest(results) {
  return sha(JSON.stringify(results))
}

async function fileHash(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function git(...args) {
  try {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

export async function runIdentity({ mode, config, binaries, tasks, concurrency = 1, receipts = false }) {
  const agents = Object.keys(binaries)
  const programs = await Promise.all(agents.map(async agent => [agent, await fileHash(binaries[agent])]))
  const files = readdirSync(dir).filter(name => name.endsWith('.mjs')).sort()
  const harness = files.map(name => [name, sha(readFileSync(join(dir, name)))])
  if (!config.live) harness.push(['mock-model.ts', sha(readFileSync(join(repo, 'tests/helpers/mock-model.ts')))])
  const swift = readFileSync(join(repo, 'sidecar/Sources/vibecode2-headless/Sidecar.swift'), 'utf8')
  const status = git('status', '--porcelain', '--untracked-files=no')
  return {
    version: 2,
    mode,
    agents,
    codeRevision: git('rev-parse', 'HEAD'),
    // A source declaration alone cannot identify a locally linked binary.
    agentCoreRevision: agents.includes('vibecode2') ? swift.match(/engineRevision\s*=\s*"([0-9a-f]+)"/)?.[1] ?? null : null,
    ...(config.live ? { target: config.target } : {}),
    configuration: {
      ...config.live && {
        timeoutMs: config.timeoutMs, contextLength: config.contextLength, parameterCountB: config.parameterCountB,
        modelDigest: config.modelDigest, quantization: config.quantization, apiKeyConfigured: config.apiKeyPresent
      },
      repeats: config.repeats,
      concurrency,
      familyGuidanceEnabled: process.env.VIBECODE2_DISABLE_FAMILY_GUIDANCE !== '1',
      receipts
    },
    environment: {
      platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model?.trim() ?? 'unknown',
      memoryBytes: totalmem(), node: process.version
    },
    provenance: {
      trackedChanges: status === null ? null : status.length > 0,
      harnessSHA256: sha(JSON.stringify(harness)),
      tasksSHA256: sha(JSON.stringify(tasks)),
      executableSHA256: Object.fromEntries(programs),
      contextRequestedFrom: config.contextLength ? agents.filter(a => a === 'opencode' || a === 'vibecode2') : []
    }
  }
}

// Deliberately omit unrelated credentials, runtime overrides and real user homes.
export function isolatedEnvironment(home) {
  const env = {
    HOME: home, CFFIXED_USER_HOME: home, VIBECODE2_ENGINE_HOME: home, VIBECODE2_REAL_HOME: home,
    XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'),
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'
  }
  for (const key of ['PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'SHELL', 'SystemRoot', 'VIBECODE2_DISABLE_FAMILY_GUIDANCE']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}

export function redact(value, config) {
  const text = String(value ?? '')
  return config.apiKey ? text.replaceAll(config.apiKey, '[redacted]') : text
}

export function writeJSON(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.tmp`
  const data = `${JSON.stringify(value, null, 2)}\n`
  writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' })
  renameSync(tmp, path)
  return sha(data)
}

// Only a fixture's own known paths may be copied into a receipt. Never follow
// links or include .vibecoder, configuration directories or the CLI home.
export function fixtureFile(root, path) {
  let current = root
  for (const part of path.split('/')) {
    if (!part || part === '..' || part === '.') throw new Error('invalid fixture path')
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat) return null
    if (stat.isSymbolicLink()) throw new Error(`unexpected link in ${path}`)
  }
  const stat = lstatSync(current)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 256 * 1024) throw new Error(`invalid fixture file: ${path}`)
  return readFileSync(current, 'utf8')
}

export function receiptPath(agent, task) {
  return `receipts/${agent}-${task.id}-${task.attempt ?? 1}.json`
}

export function recordEvidence({ agent, task, root, config, outDir, transcript, assistantText, runs, finishReason, processExits, mock }) {
  const gates = agent === 'vibecode2' ? transcript
    .filter(m => ['approval.requested', 'approval.settled', 'patch.requested', 'patch.settled', 'question.answer'].includes(m.type))
    .map(({ type, id, decision, toolName, answer }) => ({ type, id, decision, toolName,
      ...(answer !== undefined ? { answer: redact(answer, config) } : {}) })) : []
  const evidence = {
    finalAnswerSHA256: sha(assistantText),
    processExits,
    gates,
    commands: runs.map(({ command, ok, exitCode, output, superseded }) => ({ commandSHA256: sha(command), ok, exitCode, superseded, outputSHA256: sha(output) }))
  }
  if (agent === 'vibecode2') {
    evidence.engineRevision = transcript.find(m => m.type === 'ready')?.engineRevision ?? null
    evidence.turns = transcript.filter(m => m.type === 'turn.finished').map(m => m.reason)
  }
  if (outDir) {
    const workspace = {}
    for (const path of new Set([...Object.keys(task.files ?? {}), ...task.outputs ?? []])) {
      try { workspace[path] = fixtureFile(root, path) } catch { workspace[path] = { unreadable: true } }
    }
    const path = receiptPath(agent, task)
    const raw = { agent, task: task.id, attempt: task.attempt ?? 1, finishReason, processExits, transcript, assistantText, runs, workspace,
      ...(!config.live && mock ? {
        mockInputs: mock.requests.map(request => request.body.messages),
        offeredTools: mock.requests[0]?.body.tools?.map(tool => tool.function?.name).filter(Boolean) ?? [],
        summaryInputs: mock.summaryRequests.map(request => request.body.messages)
      } : {}) }
    const safe = JSON.parse(JSON.stringify(raw, (_, value) => typeof value === 'string' ? redact(value, config) : value))
    evidence.receipt = { path, sha256: writeJSON(join(outDir, path), safe) }
  }
  return evidence
}

export async function validateReceipt(outDir, agent, task, receipt) {
  const path = receiptPath(agent, task)
  if (receipt?.path !== path || receipt.sha256 !== await fileHash(join(outDir, path))) {
    throw new Error(`receipt missing or changed for ${agent}/${task.id}`)
  }
}
