#!/usr/bin/env node
// Opt-in synthetic fixtures. All adapters use the same task grader and one
// elapsed-time budget. Only the sidecar implements interactive deny/restart.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { flagValue, parseLiveConfig } from './live-config.mjs'
import { createAdversarialLiveTasks, createLiveBenchmarkTasks, gradeLive, normalFinish } from './live-tasks.mjs'
import { isolatedEnvironment, progressDigest, recordEvidence, redact, runIdentity, validateReceipt, writeJSON } from './evidence.mjs'
import { parseSidecar, remaining, runSidecarAttempt } from './sidecar-attempt.mjs'
import {
  claudeArgs, codexArgs, findClaudeBinary, findCodexBinary, findOpencodeBinary, headToHead,
  opencodeArgs, opencodeProviderConfig, parseAgentList, parseClaudeJson, parseCodexJson,
  parseOpencodeJson, renderCrossAgentMarkdown, summarizeAgentResults
} from './cross-agent-lib.mjs'

function fail(message) {
  console.error(`cross-agent FAIL: ${message}`)
  process.exit(1)
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const verbose = args.includes('--verbose')
const keep = args.includes('--keep')
const receipts = args.includes('--receipts')
const outDir = resolve(flagValue(args, 'out') ?? process.env.VIBECODE2_BENCH_OUT ?? join(repoRoot, 'benchmarks', 'results'))
const config = parseLiveConfig({ args, env: process.env })
if (!config.ok) fail(config.error)
if (!config.live) fail('cross-agent benchmark requires live mode: pass --live --base-url <url> --model <id>')
const concurrency = Number(flagValue(args, 'concurrency') ?? process.env.VIBECODE2_BENCH_CONCURRENCY ?? '1')
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) fail('--concurrency must be an integer between 1 and 64')

let agents
try {
  agents = parseAgentList(flagValue(args, 'agents') ?? process.env.VIBECODE2_CROSS_AGENTS)
} catch (error) {
  fail(error.message)
}
const adapters = {
  vibecode2: { find: () => process.env.VIBECODE2_SIDECAR_BIN ?? join(repoRoot, 'sidecar/.build/debug/vibecode2-headless') },
  opencode: { find: findOpencodeBinary, args: opencodeArgs, parse: parseOpencodeJson },
  codex: { find: findCodexBinary, args: codexArgs, parse: parseCodexJson },
  claude: { find: findClaudeBinary, args: claudeArgs, parse: parseClaudeJson }
}
const binaries = {}
for (const agent of agents) {
  const bin = adapters[agent].find(process.env)
  if (!bin || !existsSync(bin)) fail(`${agent} binary not found`)
  binaries[agent] = resolve(bin)
}

const onlyId = flagValue(args, 'id')
const category = flagValue(args, 'category')
const limit = flagValue(args, 'limit')
const tasks = createLiveBenchmarkTasks()
if (args.includes('--adversarial')) tasks.push(...createAdversarialLiveTasks())
let selected = tasks.filter(task => (!category || task.category === category) && (!onlyId || task.id === onlyId))
  .flatMap(task => Array.from({ length: config.repeats }, (_, i) => ({ ...task, attempt: i + 1 })))
if (limit !== undefined) {
  if (!Number.isInteger(Number(limit)) || Number(limit) < 1) fail('--limit must be a positive integer')
  selected = selected.slice(0, Number(limit))
}
if (!selected.length) fail('no tasks matched the filter')
if (agents.some(agent => agent !== 'vibecode2') && selected.some(task => task.restartAfterFirstTurn || task.approvalPolicy === 'deny')) {
  fail('the deny and restart fixtures require --agents vibecode2; other adapters lack equivalent receipts')
}

const identity = await runIdentity({ mode: 'cross-agent', config, binaries, tasks: selected, concurrency, receipts })
const startedAt = Date.now()
const progressPath = join(outDir, 'cross-agent-progress.json')
const resultKey = (agent, task) => JSON.stringify([agent, task.id, task.attempt])
const jobs = selected.flatMap((task, index) => agents.map(agent => ({ task, index, agent, key: resultKey(agent, task) })))
const jobResults = new Map()
if (args.includes('--resume')) {
  try {
    const { results, resultsSHA256, ...previous } = JSON.parse(readFileSync(progressPath, 'utf8'))
    if (!isDeepStrictEqual(previous, identity)) throw new Error('run identity changed')
    const expected = new Map(jobs.map(job => [job.key, job]))
    for (const row of results) {
      const key = resultKey(row.agent, row)
      const job = expected.get(key)
      if (!job || row.category !== job.task.category || typeof row.ok !== 'boolean' || !row.evidence ||
          ![row.wallMs, row.steps, row.toolCalls, row.toolErrors].every(value => Number.isFinite(value) && value >= 0) ||
          (row.ok && (!normalFinish(row.agent, row.finishReason) || row.wallMs > config.timeoutMs ||
            !isDeepStrictEqual(row.evidence.processExits, job.task.restartAfterFirstTurn ? [0, 0] : [0])))) {
        throw new Error('duplicate, invalid or unexpected progress row')
      }
      if (receipts) await validateReceipt(outDir, row.agent, job.task, row.evidence.receipt)
      expected.delete(key)
      jobResults.set(key, row)
    }
    if (resultsSHA256 !== progressDigest(results)) throw new Error('progress results changed')
  } catch (error) {
    // A stale progress file must never trigger a new paid run as a fallback.
    fail(`cannot resume (${redact(error.message, config)}); use a fresh output directory for a new run`)
  }
  console.error(`cross-agent: resuming with ${jobResults.size} completed attempt(s)`)
}

function externalEnvironment(agent, home) {
  const env = isolatedEnvironment(home)
  if (agent === 'opencode') {
    env.OPENCODE_DISABLE_AUTOUPDATE = '1'
    env.OPENCODE_CONFIG = join(home, 'opencode.json')
    writeFileSync(env.OPENCODE_CONFIG, JSON.stringify(opencodeProviderConfig(config)), { mode: 0o600 })
  } else if (agent === 'codex') {
    env.OPENAI_BASE_URL = config.baseURL
    env.OPENAI_API_KEY = config.apiKey || 'local-benchmark-key'
    env.VIBECODE2_BENCH_CODEX_KEY = env.OPENAI_API_KEY
    env.CODEX_HOME = join(home, '.codex')
    mkdirSync(env.CODEX_HOME, { recursive: true })
    writeFileSync(join(env.CODEX_HOME, 'config.toml'), [
      `model = ${JSON.stringify(config.model)}`,
      'model_provider = "vibecode2bench"', 'approval_policy = "never"', '',
      '[model_providers.vibecode2bench]', 'name = "VibeCode2 Benchmark"',
      `base_url = ${JSON.stringify(config.baseURL)}`, 'env_key = "VIBECODE2_BENCH_CODEX_KEY"', 'wire_api = "responses"', ''
    ].join('\n'))
  } else {
    // The Anthropic SDK appends /v1/messages.
    env.ANTHROPIC_BASE_URL = config.baseURL.replace(/\/v1\/?$/, '')
    env.ANTHROPIC_AUTH_TOKEN = config.apiKey || 'local-benchmark-key'
  }
  return env
}

async function externalAttempt(agent, task, root, home) {
  const env = externalEnvironment(agent, home)
  const commandArgs = adapters[agent].args({ config, task })
  const start = performance.now()
  const deadline = start + config.timeoutMs
  const detached = process.platform !== 'win32'
  const child = spawn(binaries[agent], commandArgs, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], detached })
  let stdout = ''
  let stderr = ''
  let failure = null
  const timeout = setTimeout(() => {
    failure = `timed out after ${config.timeoutMs}ms`
    try {
      if (detached && child.pid) process.kill(-child.pid, 'SIGKILL')
      else child.kill('SIGKILL')
    } catch {
      child.kill('SIGKILL')
    }
  }, Math.max(1, Math.ceil(deadline - performance.now())))
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
  child.on('error', error => { failure = error.message })
  const code = await new Promise(done => child.on('close', done))
  clearTimeout(timeout)
  const wallMs = Math.round(performance.now() - start)
  try { remaining(deadline) } catch { failure ??= 'attempt deadline exceeded' }
  if (code !== 0) failure ??= `${agent} exited ${code}`
  const parsed = adapters[agent].parse(stdout)
  return { transcript: { stdout, stderr }, parsed, wallMs, processExits: [code], finishReason: parsed.finishReason, failure }
}

async function runAttempt({ agent, task, index }) {
  const root = mkdtempSync(join(tmpdir(), `vc2-cross-${task.id}-`))
  const home = mkdtempSync(join(tmpdir(), `vc2-cross-${agent}-home-`))
  try {
    for (const [path, content] of Object.entries(task.files)) {
      const full = join(root, path)
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, content)
    }
    const attempt = agent === 'vibecode2'
      ? await runSidecarAttempt({ binary: binaries[agent], engineHome: home, root, config, task,
        sessionId: `cross-vibecode2-${index}`, engineRevision: identity.agentCoreRevision })
      : await externalAttempt(agent, task, root, home)
    const { transcript, finishReason, wallMs, failure } = attempt
    const parsed = attempt.parsed ?? parseSidecar(transcript)
    const { assistantText, runs, steps, toolCalls, toolErrors, tokensInput, tokensOutput } = parsed
    if (verbose) console.error(redact(JSON.stringify(transcript), config))
    const { ok, detail } = gradeLive({ agent, task, root, parsed, transcript, finishReason, failure })
    const evidence = recordEvidence({ agent, task, root, config, outDir: receipts ? outDir : null,
      transcript, assistantText, runs, finishReason, processExits: attempt.processExits })
    return {
      agent, id: task.id, category: task.category, attempt: task.attempt, ok, detail: redact(detail, config),
      wallMs, steps, toolCalls, toolErrors, tokensInput, tokensOutput, finishReason: redact(finishReason, config),
      evidence, ...(keep ? { root } : {})
    }
  } finally {
    // Disposable provider data is removed even when the synthetic fixture is kept.
    rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
    if (!keep) rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  }
}

const pending = jobs.filter(job => !jobResults.has(job.key))
let nextJob = 0
async function runWorker() {
  for (;;) {
    const job = pending[nextJob++]
    if (!job) return
    const label = `${job.task.id} #${job.task.attempt} · ${job.agent}`
    console.log(`[start] ${label} …`)
    const row = await runAttempt(job)
    jobResults.set(job.key, row)
    const completed = [...jobResults.values()]
    writeJSON(progressPath, { ...identity, results: completed, resultsSHA256: progressDigest(completed) })
    console.log(`[${jobResults.size}/${jobs.length}] ${label} ${row.ok ? 'PASS' : 'FAIL'} (${row.wallMs}ms)${row.ok ? '' : ` — ${row.detail}`}`)
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, runWorker))
const results = jobs.map(job => jobResults.get(job.key))
const report = {
  ...identity,
  generatedAt: new Date().toISOString(),
  durationMs: Date.now() - startedAt,
  summary: {
    byAgent: Object.fromEntries(agents.map(agent => [agent, summarizeAgentResults(results.filter(row => row.agent === agent))])),
    headToHead: headToHead(results, agents)
  },
  results
}
const jsonPath = join(outDir, 'cross-agent-latest.json')
const markdownPath = join(outDir, 'cross-agent-latest.md')
writeJSON(jsonPath, report)
const markdown = renderCrossAgentMarkdown(report)
writeFileSync(markdownPath, markdown)
console.log(markdown)
console.log(`Reports written to ${jsonPath} and ${markdownPath}`)
process.exitCode = args.includes('--strict') && results.some(row => !row.ok) ? 1 : 0
