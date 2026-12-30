#!/usr/bin/env node
// Harness benchmark (`npm run bench`). Default mode is local-only and offline: it runs the
// real vibecode2-headless sidecar against scripted mock models. Opt in to the live/local-model
// runner with `--live` or VIBECODE2_BENCH_LIVE=1 plus a base URL and model (see
// live-config.mjs); no network or cloud calls happen unless that opt-in is explicit. Writes a
// machine-readable JSON report and a compact Markdown score.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BenchClient } from './client.mjs'
import { parseLiveConfig } from './live-config.mjs'
import { createAdversarialLiveTasks, createLiveBenchmarkTasks, gradeLive } from './live-tasks.mjs'
import { recordEvidence, redact, runIdentity, writeJSON } from './evidence.mjs'
import { driveTurn, parseSidecar, runSidecarAttempt } from './sidecar-attempt.mjs'
import { createBenchmarkTasks } from './tasks.mjs'
import { createEnduranceTask, createLongTasks, gradeLong, runLongTurns } from './long-horizon.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const sidecarBinary =
  process.env.VIBECODE2_SIDECAR_BIN ??
  join(repoRoot, 'sidecar', '.build', 'debug', 'vibecode2-headless')
if (!existsSync(sidecarBinary)) {
  console.error(`benchmark FAIL: sidecar binary not found at ${sidecarBinary}; run npm run sidecar:build`)
  process.exit(1)
}

// Kept dynamic so the script still runs when tests/helpers/mock-model.ts is stripped by Node.
const { startMockModel } = await import('../../tests/helpers/mock-model.ts')

const args = process.argv.slice(2)
function argValue(flag) {
  const index = args.indexOf(flag)
  return index !== -1 ? args[index + 1] : undefined
}
const category = argValue('--category')
const onlyId = argValue('--id')
const limit = argValue('--limit') ? Number(argValue('--limit')) : undefined
const keep = args.includes('--keep')
const verbose = args.includes('--verbose')
const receipts = args.includes('--receipts')
const outDir = resolve(argValue('--out') ?? process.env.VIBECODE2_BENCH_OUT ?? join(repoRoot, 'benchmarks', 'results'))
const liveConfig = parseLiveConfig({ args, env: process.env })
if (!liveConfig.ok) {
  console.error(`benchmark FAIL: ${liveConfig.error}`)
  process.exit(1)
}
const live = liveConfig.live
const endurance = args.includes('--endurance')
const long = args.includes('--long-horizon') || endurance
if (long && live) throw new Error('Long-horizon scenarios require offline mode')

const fakeCuaServer = `import readline from 'node:readline'
const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const message = JSON.parse(line)
  if (message.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake-cua', version: '1' } } }))
  } else if (message.method === 'tools/list') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'apps', inputSchema: { type: 'object' } }, { name: 'computer', inputSchema: { type: 'object' } }] } }))
  } else if (message.method === 'tools/call') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'CUA_OK ' + message.params.name + ' ' + JSON.stringify(message.params._meta ?? {}) }] } }))
  }
})
`

function offeredTools(mock) {
  const tools = mock.requests[0]?.body?.tools ?? []
  return tools.map((tool) => tool.function?.name ?? '').filter(Boolean)
}

function estimateContextTokens(mock, transcript) {
  let promptTokens = 0
  for (const message of transcript) {
    if (message.type === 'usage' && typeof message.promptTokens === 'number') {
      promptTokens = Math.max(promptTokens, message.promptTokens)
    }
  }
  if (promptTokens > 0) return promptTokens
  let estimate = 0
  for (const request of mock?.requests ?? []) {
    const messages = request.body?.messages ?? []
    const chars = JSON.stringify(messages).length
    estimate = Math.max(estimate, Math.round(chars / 4))
  }
  return estimate
}

function countRepeatedFailures(results) {
  const failed = new Set()
  let repeated = 0
  for (const result of results) {
    const signature = `${result.name}\0${result.arguments ?? ''}`
    if (failed.has(signature)) repeated += 1
    if (result.isError) failed.add(signature)
  }
  return repeated
}

async function runTask(task, index) {
  const root = mkdtempSync(join(tmpdir(), `vc2-bench-${task.id}-`))
  const engineHome = mkdtempSync(join(tmpdir(), `vc2-bench-engine-${task.id}-`))
  for (const [path, content] of Object.entries(task.files ?? {})) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
  let engine = { ...(task.engine ?? {}) }
  if (task.cua) {
    const serverPath = join(root, 'fake-cua-mcp.mjs')
    writeFileSync(serverPath, fakeCuaServer)
    engine = {
      ...engine,
      computerUse: task.policy ?? { defaultAppAccess: 'allow', apps: [] },
      mcp: [{
        id: 'cua_driver',
        transport: 'stdio',
        command: process.execPath,
        args: [serverPath],
        enabled: true
      }]
    }
  }

  let mock
  let horizon
  let client
  const processExits = []
  let finishedReason = ''
  let failure = null
  const startedAt = Date.now()
  try {
    // Bounded verification nudges may ask again. Keep the original text
    // (including denials) and never repeat a tool call as a fallback.
    const fallback = task.script.at(-1)
    if (fallback.chunks.some(c => c.toolCall) || fallback.chunks.at(-1)?.finish !== 'stop') throw new Error('missing final scripted answer')
    mock = await startMockModel('mock-model', [...task.script, ...Array(task.prompts ? 0 : 2).fill(fallback)])
    client = new BenchClient(sidecarBinary, { VIBECODE2_ENGINE_HOME: engineHome })
    const ready = await client.request(
      { type: 'hello', id: 1, client: 'vibecode2-bench', clientVersion: '0.0.1', protocolVersion: 0 },
      (message) => message.type === 'ready' && message.replyTo === 1
    )
    if (ready.type !== 'ready' || ready.engineRevision !== identity.agentCoreRevision) throw new Error('sidecar handshake mismatch')
    const started = await client.request(
      {
        type: 'session.start',
        id: 2,
        sessionId: `bench-${index}`,
        projectRoot: root,
        backend: { kind: 'custom', baseURL: mock.url },
        model: task.model ?? { id: 'mock-model' },
        permission: task.permission ?? 'yolo',
        ...(task.rules ? { rules: task.rules } : {}),
        ...(Object.keys(engine).length > 0 ? { engine } : {}),
        ...(task.history ? { history: task.history } : {})
      },
      (message) => (message.type === 'session.started' || message.type === 'error') && message.replyTo === 2
    )
    if (started.type !== 'session.started') {
      throw new Error(`session.start failed: ${JSON.stringify(started)}`)
    }
    if (task.prompts) {
      horizon = await runLongTurns(task, root, client, mock, `bench-${index}`, estimateContextTokens)
      finishedReason = 'stop'
    } else {
      finishedReason = await driveTurn(client, task, `bench-${index}`, task.prompt, 3, performance.now() + 25_000)
    }
    await client.request(
      { type: 'session.close', id: 99, sessionId: `bench-${index}` },
      (message) => message.type === 'ack' && message.replyTo === 99,
      5_000
    )
    const exit = await client.close()
    processExits.push(exit)
    if (exit !== 0) throw new Error('sidecar did not exit normally')
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
    client?.kill()
  }
  const wallMs = Date.now() - startedAt
  const transcript = client?.transcript ?? []
  if (verbose) console.error(`\nTRANSCRIPT ${task.id}:`, JSON.stringify(transcript, null, 2))
  const { results, runs, assistantText } = parseSidecar(transcript)
  const offered = mock ? offeredTools(mock) : []
  const toolNames = transcript.filter((message) => message.type === 'tool.started').map((message) => message.name)
  const forbidden = new Set(task.forbiddenTools ?? [])
  const wrongToolCalls = toolNames.filter((name) => !offered.includes(name) || forbidden.has(name)).length
  const toolErrors = results.filter((result) => result.isError).length
  const repeatedFailedCalls = countRepeatedFailures(results)
  const turnFinished = transcript.some((message) => message.type === 'turn.finished')
  const contextTokens = mock ? estimateContextTokens(mock, transcript) : 0

  let ok = false
  let detail = ''
  if (failure) {
    detail = failure
  } else if (!mock) {
    detail = 'mock model did not start'
  } else {
    try {
      const verifyContext = {
        root,
        transcript,
        mock,
        offeredTools: offered,
        results,
        runs,
        read: (path) => readFileSync(join(root, path), 'utf8'),
        exists: (path) => existsSync(join(root, path))
      }
      if (horizon) {
        horizon.checks = gradeLong(
          task, horizon, results, task.path ? verifyContext.read(task.path) : undefined)
        const failed = Object.keys(horizon.checks).filter(key => !horizon.checks[key])
        if (failed.length) throw new Error(`Failed: ${failed.join(', ')}`)
      }
      const expected = task.script.flatMap(reply => reply.chunks.flatMap(c => c.toolCall ? [[c.toolCall.id, c.toolCall.name]] : []))
      if (JSON.stringify(results.map(r => [r.id, r.name])) !== JSON.stringify(expected)) throw new Error('missing, duplicate or unexpected scripted tool result')
      // A disabled tool is explicitly refused before dispatch. Every other
      // scripted tool must complete, including a denied approval or failed read.
      if (results.some(r => !r.completed && !(task.id === 'disabled-tool' && r.isError))) throw new Error('incomplete scripted tool lifecycle')
      if (horizon && runs.some(run => !run.ok)) throw new Error('invalid long-horizon shell receipt')
      const extra = mock.requests.length - task.script.length
      if (extra < 0 || extra > 2) throw new Error(`unexpected number of scripted replies: ${extra} extra`)
      if (!assistantText || assistantText !== task.script.at(-1).chunks[0].content) throw new Error('missing or unexpected final scripted answer')
      const answers = task.script.map(reply => reply.chunks.map(c => c.content ?? '').join('')).filter(Boolean)
      const messages = transcript.filter(m => m.type === 'message.assistant' && m.content).map(m => m.content)
      const stream = transcript.filter(m => m.type === 'text.delta').map(m => m.text).join('')
      if (JSON.stringify(messages) !== JSON.stringify(answers) || stream !== answers.join('')) {
        throw new Error('missing, duplicate or unexpected visible scripted answer')
      }
      const outcome = task.verify?.(verifyContext)
      ok = outcome !== false && finishedReason === 'stop' && !transcript.some(m => ['turn.error', 'iteration.cap_hit', 'stalled'].includes(m.type))
      if (!ok && !detail) detail = outcome === false ? 'verifier returned false' : `turn finished: ${finishedReason}`
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error)
    }
  }
  if (!ok && !detail) detail = failure ?? 'verification failed'

  const hasCap = transcript.some((message) => message.type === 'iteration.cap_hit')
  const prematureStop = !ok && toolErrors === 0 && !transcript.some((m) => m.type === 'turn.error') && !hasCap && finishedReason === 'stop'
  const ranSuccessfulShell = runs.some(run => run.ok)
  const verification = ranSuccessfulShell ? ok : null
  const steps = transcript.filter((message) => message.type === 'step.started').length || transcript.filter((message) => message.type === 'iteration.started').length
  const errorRecovery = toolErrors > 0 ? (ok ? 'recovered' : 'failed') : 'none'

  await mock?.close().catch(() => undefined)
  const evidence = recordEvidence({ agent: 'vibecode2', task, root, config: liveConfig, outDir: receipts ? outDir : null,
    transcript, assistantText, runs, finishReason: finishedReason, processExits, mock })
  if (!keep) {
    rmSync(root, { recursive: true, force: true })
    rmSync(engineHome, { recursive: true, force: true })
  }

  return {
    id: task.id,
    category: task.category,
    ok,
    detail,
    wallMs,
    steps,
    toolCalls: toolNames.length,
    toolErrors,
    wrongToolCalls,
    repeatedFailedCalls,
    contextTokens,
    prematureStop,
    verification,
    errorRecovery,
    finishedReason,
    turnFinished,
    extraScriptedReplies: Math.max(0, (mock?.requests.length ?? 0) - task.script.length),
    evidence,
    ...(horizon ? { horizon } : {}),
    ...(keep ? { root, engineHome } : {})
  }
}

async function runLiveTask(task, index, config) {
  const root = mkdtempSync(join(tmpdir(), `vc2-live-bench-${task.id}-`))
  const engineHome = mkdtempSync(join(tmpdir(), `vc2-live-bench-engine-${task.id}-`))
  for (const [path, content] of Object.entries(task.files ?? {})) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }

  try {
    const agent = 'vibecode2'
    const { transcript, finishReason, processExits, wallMs, failure } = await runSidecarAttempt({
      binary: sidecarBinary, engineHome, root, config, task, sessionId: `bench-live-${index}`, engineRevision: identity.agentCoreRevision
    })
    if (verbose) console.error(redact(JSON.stringify(transcript), config))
    const parsed = parseSidecar(transcript)
    const { results, runs, assistantText, steps, toolCalls, toolErrors, tokensInput, tokensOutput } = parsed
    const { ok, detail } = gradeLive({ agent, task, root, parsed, transcript, finishReason, failure })
    const evidence = recordEvidence({ agent, task, root, config, outDir: receipts ? outDir : null,
      transcript, assistantText, runs, finishReason, processExits })
    return {
      agent, id: task.id, category: task.category, ok, detail: redact(detail, config), wallMs,
      steps, toolCalls, toolErrors, tokensInput, tokensOutput, wrongToolCalls: null,
      repeatedFailedCalls: countRepeatedFailures(results), contextTokens: estimateContextTokens(undefined, transcript),
      prematureStop: !ok && !toolErrors && !parsed.errors.length && finishReason === 'stop',
      verification: runs.some(run => run.ok) ? ok : null,
      errorRecovery: toolErrors ? (ok ? 'recovered' : 'failed') : 'none',
      finishedReason: redact(finishReason, config), turnFinished: evidence.turns.length > 0, evidence,
      ...(keep ? { root } : {})
    }
  } finally {
    if (!keep) rmSync(root, { recursive: true, force: true })
    rmSync(engineHome, { recursive: true, force: true })
  }
}

function summarize(results) {
  const total = results.length
  const passed = results.filter((result) => result.ok).length
  const withErrors = results.filter((result) => result.toolErrors > 0)
  const recovered = withErrors.filter((result) => result.ok).length
  const verification = results.filter((result) => result.verification !== null)
  const totalTools = results.reduce((sum, result) => sum + result.toolCalls, 0)
  const wrongTools = results.reduce((sum, result) => sum + result.wrongToolCalls, 0)
  const average = (values) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length)
  return {
    tasks: total,
    passed,
    failed: total - passed,
    successRate: total ? passed / total : 0,
    avgSteps: Number(average(results.map((r) => r.steps)).toFixed(2)),
    avgWallMs: Math.round(average(results.map((r) => r.wallMs))),
    toolCalls: totalTools,
    toolErrors: results.reduce((sum, result) => sum + result.toolErrors, 0),
    wrongToolRate: totalTools && results.every(row => row.wrongToolCalls !== null) ? wrongTools / totalTools : null,
    repeatedFailedCalls: results.reduce((sum, result) => sum + result.repeatedFailedCalls, 0),
    errorRecoveryRate: withErrors.length ? recovered / withErrors.length : null,
    tasksWithErrors: withErrors.length,
    contextTokensAvg: Math.round(average(results.map((r) => r.contextTokens))),
    contextTokensMax: Math.max(0, ...results.map((r) => r.contextTokens)),
    prematureStopRate: total ? results.filter((r) => r.prematureStop).length / total : 0,
    verificationSuccessRate: verification.length
      ? verification.filter((r) => r.ok).length / verification.length
      : null,
    verificationTasks: verification.length
  }
}

function renderMarkdown(report) {
  const lines = []
  const s = report.summary
  const pct = (value) => value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`
  lines.push('# VibeCode2 harness benchmark')
  lines.push('')
  lines.push(`Generated: ${report.generatedAt}`)
  lines.push(`Mode: ${report.mode} · tasks: ${s.tasks} · duration: ${report.durationMs}ms`)
  if (report.target) {
    const key = report.target.apiKeyConfigured ? ' · API key from env' : ''
    lines.push(`Target: ${report.target.backendKind} · ${report.target.baseURL} · model ${report.target.model}${key}`)
  }
  if (report.environment) {
    const env = report.environment
    lines.push(`Environment: ${env.platform} ${env.release} ${env.arch} · ${env.cpu} · ${Math.round(env.memoryBytes / 1024 ** 3)} GiB · Node ${env.node}`)
  }
  if (report.configuration?.timeoutMs) {
    const c = report.configuration
    lines.push(`Configuration: timeout ${c.timeoutMs}ms · context ${c.contextLength ?? 'model default'} · params ${c.parameterCountB ?? 'unset'} · repeats ${c.repeats ?? 1} · digest ${c.modelDigest ?? 'unset'} · quant ${c.quantization ?? 'unset'} · key ${c.apiKeyConfigured ? 'env' : 'none'}`)
  }
  lines.push('')
  lines.push('## Score')
  lines.push('')
  lines.push('| Metric | Value |')
  lines.push('| --- | --- |')
  lines.push(`| Task success | ${s.passed}/${s.tasks} (${pct(s.successRate)}) |`)
  lines.push(`| Task success when a shell run exited zero | ${pct(s.verificationSuccessRate)} (${s.verificationTasks} tasks) |`)
  lines.push(`| Task success with tool errors (includes intentional refusals) | ${pct(s.errorRecoveryRate)} (${s.tasksWithErrors} tasks) |`)
  lines.push(`| Wrong-tool rate | ${pct(s.wrongToolRate)} (${s.toolCalls} calls) |`)
  lines.push(`| Repeated failed calls | ${s.repeatedFailedCalls} |`)
  lines.push(`| Premature-stop rate | ${pct(s.prematureStopRate)} |`)
  lines.push(`| Context tokens (avg / max, est.) | ${s.contextTokensAvg} / ${s.contextTokensMax} |`)
  lines.push(`| Average steps / wall time | ${s.avgSteps} / ${s.avgWallMs}ms |`)
  lines.push('')
  lines.push('## By category')
  lines.push('')
  lines.push('| Category | Passed | Avg steps | Tool errors |')
  lines.push('| --- | --- | --- | --- |')
  for (const [name, summary] of Object.entries(report.byCategory)) {
    lines.push(`| ${name} | ${summary.passed}/${summary.tasks} | ${summary.avgSteps} | ${summary.toolErrors} |`)
  }
  lines.push('')
  lines.push('## Tasks')
  lines.push('')
  lines.push('| Task | Category | Result | Steps | Tools | Tokens | Detail |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const result of report.results) {
    const h = result.horizon
    const detail = !result.ok ? result.detail.replace(/\|/g, '\\|').slice(0, 140) : h
      ? `${h.turns} turns; tokens ${h.context.join(' → ')}; dropped ${h.dropped.join(', ')}; ${Object.keys(h.checks).join(', ')}` : ''
    lines.push(
      `| ${result.id} | ${result.category} | ${result.ok ? 'PASS' : 'FAIL'} | ${result.steps} | ${result.toolCalls} | ${result.contextTokens} | ${detail} |`
    )
  }
  lines.push('')
  return `${lines.join('\n')}\n`
}

const seed = Number(argValue('--seed') ?? 47)
if (long && (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)) throw new Error('Invalid seed')
const enduranceTurns = Number(argValue('--turns') ?? 100)
if (endurance && (!Number.isInteger(enduranceTurns) || enduranceTurns < 1 || enduranceTurns > 1000)) {
  throw new Error('Invalid endurance turn count')
}
let selected = live
  ? createLiveBenchmarkTasks()
  : endurance
    ? [createEnduranceTask(seed, enduranceTurns)]
    : long
      ? createLongTasks(seed)
      : createBenchmarkTasks()
if (live && args.includes('--adversarial')) selected.push(...createAdversarialLiveTasks())
if (live && liveConfig.repeats > 1) {
  selected = selected.flatMap((task) => Array.from({ length: liveConfig.repeats }, (_, attempt) => ({ ...task, attempt: attempt + 1 })))
}
if (category) selected = selected.filter((task) => task.category === category)
if (onlyId) selected = selected.filter((task) => task.id === onlyId)
if (limit !== undefined) selected = selected.slice(0, limit)
if (selected.length === 0) {
  console.error('benchmark FAIL: no tasks matched the filter')
  process.exit(1)
}

const mode = live ? 'live' : endurance ? 'endurance' : long ? 'long-horizon' : 'scripted-local'
const identity = await runIdentity({ mode, config: liveConfig, binaries: { vibecode2: sidecarBinary }, tasks: selected, receipts })
const startedAt = Date.now()
const results = []
for (const [index, task] of selected.entries()) {
  process.stdout.write(`[${index + 1}/${selected.length}] ${task.id}${task.attempt ? ` #${task.attempt}` : ''} … `)
  const result = live ? await runLiveTask(task, index, liveConfig) : await runTask(task, index)
  results.push(task.attempt ? { ...result, attempt: task.attempt } : result)
  console.log(`${result.ok ? 'PASS' : 'FAIL'} (${result.wallMs}ms)${result.ok ? '' : ` — ${result.detail}`}`)
}
const byCategory = {}
for (const result of results) {
  const bucket = byCategory[result.category] ?? (byCategory[result.category] = [])
  bucket.push(result)
}
const categorySummary = Object.fromEntries(
  Object.entries(byCategory).map(([name, bucket]) => {
    const summary = summarize(bucket)
    return [name, { tasks: summary.tasks, passed: summary.passed, avgSteps: summary.avgSteps, toolErrors: summary.toolErrors }]
  })
)
const report = {
  ...identity,
  generatedAt: new Date().toISOString(),
  durationMs: Date.now() - startedAt,
  summary: summarize(results),
  byCategory: categorySummary,
  results
}
mkdirSync(outDir, { recursive: true })
const reportBase = live ? 'live-latest' : endurance ? 'endurance' : long ? 'long-horizon' : 'latest'
const jsonPath = join(outDir, `${reportBase}.json`)
const markdownPath = join(outDir, `${reportBase}.md`)
writeJSON(jsonPath, report)
const markdown = renderMarkdown(report)
writeFileSync(markdownPath, markdown)
console.log('')
console.log(markdown)
console.log(`Reports written to ${jsonPath} and ${markdownPath}`)
process.exit(report.summary.failed === 0 ? 0 : 1)
