#!/usr/bin/env node
// Cross-agent benchmark: run the SAME natural-prompt live tasks against VibeCode2 and OpenCode
// with the same endpoint/model, task fixture, prompt, verifier, timeout and repeat count.
// Explicitly opt-in live mode (`--live` or VIBECODE2_BENCH_LIVE=1); API keys come from a named
// environment variable and are never printed or written to the report.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { arch, cpus, platform, release, tmpdir, totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BenchClient } from './client.mjs'
import { flagValue, parseLiveConfig } from './live-config.mjs'
import { createLiveBenchmarkTasks } from './live-tasks.mjs'
import {
  findOpencodeBinary,
  headToHead,
  opencodeArgs,
  opencodeProviderConfig,
  parseAgentList,
  parseOpencodeJson,
  renderCrossAgentMarkdown,
  summarizeAgentResults
} from './cross-agent-lib.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const sidecarBinary =
  process.env.VIBECODE2_SIDECAR_BIN ??
  join(repoRoot, 'sidecar', '.build', 'debug', 'vibecode2-headless')

const args = process.argv.slice(2)
const verbose = args.includes('--verbose')
const keep = args.includes('--keep')
const strict = args.includes('--strict')
const outDir = resolve(flagValue(args, 'out') ?? process.env.VIBECODE2_BENCH_OUT ?? join(repoRoot, 'benchmarks', 'results'))
const onlyId = flagValue(args, 'id')
const category = flagValue(args, 'category')
const limitRaw = flagValue(args, 'limit')
const limit = limitRaw === undefined ? undefined : Number(limitRaw)

function fail(message) {
  console.error(`cross-agent FAIL: ${message}`)
  process.exit(1)
}

const liveConfig = parseLiveConfig({ args, env: process.env })
if (!liveConfig.ok) fail(liveConfig.error)
if (!liveConfig.live) fail('cross-agent benchmark requires live mode: pass --live --base-url <url> --model <id>')
let agents
try {
  agents = parseAgentList(flagValue(args, 'agents') ?? process.env.VIBECODE2_CROSS_AGENTS)
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}
if (agents.includes('vibecode2') && !existsSync(sidecarBinary)) {
  fail(`sidecar binary not found at ${sidecarBinary}; run npm run sidecar:build`)
}
const opencodeBin = agents.includes('opencode') ? findOpencodeBinary(process.env) : null
if (agents.includes('opencode') && !opencodeBin) {
  fail('OpenCode CLI not found; install opencode or set VIBECODE2_OPENCODE_BIN')
}

function prepareRoot(task) {
  const root = mkdtempSync(join(tmpdir(), `vc2-cross-${task.id}-`))
  for (const [path, content] of Object.entries(task.files ?? {})) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
  return root
}

async function runVibecode2Task(task, index) {
  const root = prepareRoot(task)
  const engineHome = mkdtempSync(join(tmpdir(), `vc2-cross-engine-${task.id}-`))
  const sessionId = `cross-vibecode2-${index}`
  let client
  let finishedReason = ''
  let failure = null
  const startedAt = Date.now()
  try {
    client = new BenchClient(sidecarBinary, { VIBECODE2_ENGINE_HOME: engineHome })
    const ready = await client.request(
      { type: 'hello', id: 1, client: 'vibecode2-cross-agent', clientVersion: '0.0.1', protocolVersion: 0 },
      (message) => message.type === 'ready' && message.replyTo === 1,
      15_000
    )
    if (ready.type !== 'ready') throw new Error(`hello failed: ${JSON.stringify(ready)}`)
    const model = {
      id: liveConfig.model,
      ...(liveConfig.contextLength ? { contextLength: liveConfig.contextLength } : {}),
      ...(liveConfig.parameterCountB ? { parameterCountB: liveConfig.parameterCountB } : {}),
      ...(liveConfig.quantization ? { quantization: liveConfig.quantization } : {})
    }
    const backend = {
      kind: liveConfig.backendKind,
      baseURL: liveConfig.baseURL,
      ...(liveConfig.apiKey ? { apiKey: liveConfig.apiKey } : {})
    }
    const started = await client.request(
      {
        type: 'session.start',
        id: 2,
        sessionId,
        projectRoot: root,
        backend,
        model,
        permission: task.permission ?? 'yolo',
        ...(task.rules ? { rules: task.rules } : {}),
        ...(task.engine ? { engine: task.engine } : {})
      },
      (message) => (message.type === 'session.started' || message.type === 'error') && message.replyTo === 2,
      30_000
    )
    if (started.type !== 'session.started') throw new Error(`session.start failed: ${JSON.stringify(started)}`)
    client.send({ type: 'user.message', id: 3, sessionId, text: task.prompt })
    await client.next((message) => message.type === 'turn.accepted' && message.replyTo === 3, liveConfig.timeoutMs)
    for (;;) {
      const gate = await client.next(
        (message) =>
          message.type === 'approval.requested' ||
          message.type === 'patch.requested' ||
          message.type === 'question.asked' ||
          message.type === 'turn.finished',
        liveConfig.timeoutMs
      )
      if (gate.type === 'turn.finished') {
        finishedReason = gate.reason ?? ''
        break
      }
      if (gate.type === 'approval.requested') {
        const decision = task.approvalPolicy === 'deny' ? 'deny' : 'once'
        client.send({ type: 'approval.decision', id: 20, sessionId, requestId: gate.id, decision })
        await client.next((message) => message.type === 'approval.settled' && message.id === gate.id, liveConfig.timeoutMs)
      } else if (gate.type === 'patch.requested') {
        client.send({ type: 'patch.decision', id: 21, sessionId, requestId: gate.id, decision: task.patchDecision ?? 'acceptAll' })
        await client.next((message) => message.type === 'patch.settled' && message.id === gate.id, liveConfig.timeoutMs)
      } else if (gate.type === 'question.asked') {
        client.send({ type: 'question.answer', id: 22, sessionId, requestId: gate.id, answer: gate.options?.[0] ?? 'Proceed' })
      }
    }
    try {
      await client.request(
        { type: 'session.close', id: 99, sessionId },
        (message) => message.type === 'ack' && message.replyTo === 99,
        5_000
      )
    } catch {
      // Metrics still count; client.close below terminates a stuck child.
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  }
  const wallMs = Date.now() - startedAt
  const transcript = client?.transcript ?? []
  if (verbose) console.error(`\nTRANSCRIPT vibecode2 ${task.id}:`, JSON.stringify(transcript, null, 2))
  const results = transcript
    .filter((message) => message.type === 'tool.result')
    .map((message) => ({ name: message.invocation?.name, isError: message.result?.isError === true, content: message.result?.content ?? '' }))
  const toolResults = results.map((result) => result.content)
  const assistantText = transcript
    .filter((message) => message.type === 'message.assistant' && typeof message.content === 'string')
    .map((message) => message.content)
    .join('\n')
  const toolNames = transcript.filter((message) => message.type === 'tool.started').map((message) => message.name)
  const toolErrors = results.filter((result) => result.isError).length
  const steps =
    transcript.filter((message) => message.type === 'step.started').length ||
    transcript.filter((message) => message.type === 'iteration.started').length
  const tokensInput = transcript
    .filter((message) => message.type === 'usage')
    .reduce((sum, message) => sum + (Number(message.promptTokens) || 0), 0)
  const tokensOutput = transcript
    .filter((message) => message.type === 'usage')
    .reduce((sum, message) => sum + (Number(message.completionTokens) || 0), 0)
  const turnError = transcript.some((message) => message.type === 'turn.error')
  let ok = false
  let detail = ''
  if (failure) {
    detail = failure
  } else {
    try {
      const outcome = task.verify?.({
        root,
        transcript,
        results,
        toolResults,
        assistantText,
        read: (path) => readFileSync(join(root, path), 'utf8'),
        exists: (path) => existsSync(join(root, path))
      })
      ok = outcome !== false && !finishedReason.startsWith('error') && !turnError
      if (!ok && !detail) detail = outcome === false ? 'verifier returned false' : `turn finished: ${finishedReason}`
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error)
    }
  }
  if (!ok && !detail) detail = failure ?? 'verification failed'
  try {
    if (client) {
      const closed = await client.close(2_000)
      if (closed === null) client.kill()
    }
  } catch {
    client?.kill()
  }
  if (!keep) {
    rmSync(root, { recursive: true, force: true })
    rmSync(engineHome, { recursive: true, force: true })
  }
  return {
    agent: 'vibecode2',
    id: task.id,
    category: task.category,
    ok,
    detail,
    wallMs,
    steps,
    toolCalls: toolNames.length,
    toolErrors,
    tokensInput,
    tokensOutput,
    finishReason: finishedReason,
    ...(keep ? { root } : {})
  }
}

function runProcess(bin, commandArgs, { cwd, env, timeoutMs }) {
  return new Promise((resolveProcess) => {
    const detached = process.platform !== 'win32'
    const child = spawn(bin, commandArgs, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        if (detached && child.pid) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {
        try {
          child.kill('SIGKILL')
        } catch {
          // already gone
        }
      }
    }, timeoutMs)
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolveProcess({ code: null, signal: null, stdout, stderr, timedOut, error })
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolveProcess({ code, signal, stdout, stderr, timedOut, error: null })
    })
  })
}

async function runOpencodeTask(task, index) {
  const root = prepareRoot(task)
  writeFileSync(join(root, 'opencode.json'), `${JSON.stringify(opencodeProviderConfig(liveConfig), null, 2)}\n`)
  const home = mkdtempSync(join(tmpdir(), `vc2-cross-opencode-home-${task.id}-`))
  const startedAt = Date.now()
  const environment = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_CACHE_HOME: join(home, 'cache'),
    OPENCODE_DISABLE_AUTOUPDATE: '1'
  }
  let processResult
  try {
    processResult = await runProcess(opencodeBin, opencodeArgs({ config: liveConfig, task }), {
      cwd: root,
      env: environment,
      timeoutMs: liveConfig.timeoutMs
    })
  } catch (error) {
    processResult = { code: null, stdout: '', stderr: String(error), timedOut: false, error }
  }
  const wallMs = Date.now() - startedAt
  // Remove the temporary provider config (may carry the API key) before verification, so
  // OpenCode and VibeCode2 are graded against the same workspace contents.
  try {
    rmSync(join(root, 'opencode.json'), { force: true })
  } catch {
    // already gone
  }
  const parsed = parseOpencodeJson(processResult.stdout)
  if (verbose) console.error(`\nTRANSCRIPT opencode ${task.id}:`, processResult.stdout.slice(0, 8000), processResult.stderr.slice(0, 4000))
  let ok = false
  let detail = ''
  if (processResult.error) {
    detail = processResult.error instanceof Error ? processResult.error.message : String(processResult.error)
  } else if (processResult.timedOut) {
    detail = `timed out after ${liveConfig.timeoutMs}ms`
  } else if (processResult.code !== 0) {
    detail = `opencode exited ${processResult.code}${processResult.stderr ? `: ${processResult.stderr.trim().slice(0, 200)}` : ''}`
  } else {
    try {
      const outcome = task.verify?.({
        root,
        transcript: [],
        results: parsed.toolResults.map((content) => ({ name: 'opencode', isError: false, content })),
        toolResults: parsed.toolResults,
        assistantText: parsed.assistantText,
        read: (path) => readFileSync(join(root, path), 'utf8'),
        exists: (path) => existsSync(join(root, path))
      })
      ok = outcome !== false && parsed.errors.length === 0 && parsed.finishReason !== 'error'
      if (!ok && !detail) {
        detail = outcome === false
          ? 'verifier returned false'
          : parsed.errors[0] ?? `turn finished: ${parsed.finishReason || 'unknown'}`
      }
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error)
    }
  }
  if (!ok && !detail) detail = 'verification failed'
  if (!keep) {
    rmSync(root, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
  return {
    agent: 'opencode',
    id: task.id,
    category: task.category,
    ok,
    detail,
    wallMs,
    steps: parsed.steps,
    toolCalls: parsed.toolCalls,
    toolErrors: parsed.toolErrors,
    tokensInput: parsed.tokensInput,
    tokensOutput: parsed.tokensOutput,
    finishReason: parsed.finishReason,
    ...(keep ? { root } : {})
  }
}

let selected = createLiveBenchmarkTasks()
if (liveConfig.repeats > 1) {
  selected = selected.flatMap((task) =>
    Array.from({ length: liveConfig.repeats }, (_, attempt) => ({ ...task, attempt: attempt + 1 }))
  )
}
if (category) selected = selected.filter((task) => task.category === category)
if (onlyId) selected = selected.filter((task) => task.id === onlyId)
if (limit !== undefined) {
  if (!Number.isInteger(limit) || limit < 1) fail('--limit must be a positive integer')
  selected = selected.slice(0, limit)
}
if (selected.length === 0) fail('no tasks matched the filter')

const startedAt = Date.now()
const results = []
let runIndex = 0
for (const [index, task] of selected.entries()) {
  for (const agent of agents) {
    runIndex += 1
    process.stdout.write(
      `[${runIndex}/${selected.length * agents.length}] ${task.id}${task.attempt ? ` #${task.attempt}` : ''} · ${agent} … `
    )
    const result = agent === 'vibecode2'
      ? await runVibecode2Task(task, index)
      : await runOpencodeTask(task, index)
    results.push({ ...result, attempt: task.attempt ?? 1 })
    console.log(`${result.ok ? 'PASS' : 'FAIL'} (${result.wallMs}ms)${result.ok ? '' : ` — ${result.detail}`}`)
  }
}

const resultsByAgent = Object.fromEntries(
  agents.map((agent) => [agent, results.filter((result) => result.agent === agent)])
)
const report = {
  version: 1,
  mode: 'cross-agent',
  target: liveConfig.target,
  agents,
  environment: {
    platform: platform(),
    release: release(),
    arch: arch(),
    cpu: cpus()[0]?.model?.trim() ?? 'unknown',
    memoryBytes: totalmem(),
    node: process.version,
    sidecar: process.env.VIBECODE2_SIDECAR_BIN ? 'custom-path' : 'sidecar/.build/debug/vibecode2-headless',
    opencode: opencodeBin ? 'custom-path' : null
  },
  configuration: {
    timeoutMs: liveConfig.timeoutMs,
    contextLength: liveConfig.contextLength,
    parameterCountB: liveConfig.parameterCountB,
    repeats: liveConfig.repeats,
    modelDigest: liveConfig.modelDigest,
    quantization: liveConfig.quantization,
    apiKeyConfigured: liveConfig.apiKeyPresent
  },
  generatedAt: new Date().toISOString(),
  durationMs: Date.now() - startedAt,
  summary: {
    byAgent: Object.fromEntries(agents.map((agent) => [agent, summarizeAgentResults(resultsByAgent[agent])])),
    headToHead: headToHead(results, agents)
  },
  results
}
mkdirSync(outDir, { recursive: true })
const jsonPath = join(outDir, 'cross-agent-latest.json')
const markdownPath = join(outDir, 'cross-agent-latest.md')
writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`)
const markdown = renderCrossAgentMarkdown(report)
writeFileSync(markdownPath, markdown)
console.log('')
console.log(markdown)
console.log(`Reports written to ${jsonPath} and ${markdownPath}`)
const anyFailed = Object.values(report.summary.byAgent).some((summary) => summary.failed > 0)
process.exit(strict && anyFailed ? 1 : 0)
