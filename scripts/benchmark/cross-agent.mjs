#!/usr/bin/env node
// Cross-agent benchmark: run the SAME natural-prompt live tasks against VibeCode2 and OpenCode
// with the same endpoint/model, task fixture, prompt, verifier, timeout and repeat count.
// Explicitly opt-in live mode (`--live` or VIBECODE2_BENCH_LIVE=1); API keys come from a named
// environment variable and are never printed or written to the report.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { arch, cpus, platform, release, tmpdir, totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BenchClient } from './client.mjs'
import { flagValue, parseLiveConfig } from './live-config.mjs'
import { createAdversarialLiveTasks, createLiveBenchmarkTasks } from './live-tasks.mjs'
import {
  claudeArgs,
  codexArgs,
  findClaudeBinary,
  findCodexBinary,
  findOpencodeBinary,
  headToHead,
  opencodeArgs,
  opencodeProviderConfig,
  parseAgentList,
  parseClaudeJson,
  parseCodexJson,
  parseOpencodeJson,
  renderCrossAgentMarkdown,
  summarizeAgentResults
} from './cross-agent-lib.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
function gitRevision() {
  if (process.env.VIBECODE2_BENCH_CODE_REVISION) return process.env.VIBECODE2_BENCH_CODE_REVISION
  try {
    return execFileSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return null
  }
}
function agentCoreRevision() {
  try {
    const source = readFileSync(join(repoRoot, 'sidecar', 'Sources', 'vibecode2-headless', 'Sidecar.swift'), 'utf8')
    return source.match(/engineRevision\s*=\s*"([0-9a-f]+)"/)?.[1] ?? null
  } catch {
    return null
  }
}
const codeRevision = gitRevision()
const pinnedAgentCoreRevision = agentCoreRevision()
const sidecarBinary =
  process.env.VIBECODE2_SIDECAR_BIN ??
  join(repoRoot, 'sidecar', '.build', 'debug', 'vibecode2-headless')

const args = process.argv.slice(2)
const verbose = args.includes('--verbose')
const keep = args.includes('--keep')
const strict = args.includes('--strict')
const resume = args.includes('--resume')
const outDir = resolve(flagValue(args, 'out') ?? process.env.VIBECODE2_BENCH_OUT ?? join(repoRoot, 'benchmarks', 'results'))
const onlyId = flagValue(args, 'id')
const category = flagValue(args, 'category')
const limitRaw = flagValue(args, 'limit')
const limit = limitRaw === undefined ? undefined : Number(limitRaw)
const concurrencyRaw = flagValue(args, 'concurrency') ?? process.env.VIBECODE2_BENCH_CONCURRENCY ?? '1'
const concurrency = Number(concurrencyRaw)
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) {
  fail('--concurrency must be an integer between 1 and 64')
}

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
const codexBin = agents.includes('codex') ? findCodexBinary(process.env) : null
if (agents.includes('codex') && !codexBin) {
  fail('Codex CLI not found; install codex or set VIBECODE2_CODEX_BIN')
}
const claudeBin = agents.includes('claude') ? findClaudeBinary(process.env) : null
if (agents.includes('claude') && !claudeBin) {
  fail('Claude Code CLI not found; install claude or set VIBECODE2_CLAUDE_BIN')
}

function safeRemove(path) {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  } catch {
    // A just-exited external CLI (Codex/Claude) can still be flushing SQLite
    // logs in its isolated home; never fail the whole benchmark on temp cleanup.
  }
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

async function startVibecode2Session({ engineHome, root, sessionId, liveConfig, task, history }) {
  const client = new BenchClient(sidecarBinary, { VIBECODE2_ENGINE_HOME: engineHome })
  try {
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
        ...(task.engine ? { engine: task.engine } : {}),
        ...(history ? { history } : {})
      },
      (message) => (message.type === 'session.started' || message.type === 'error') && message.replyTo === 2,
      30_000
    )
    if (started.type !== 'session.started') throw new Error(`session.start failed: ${JSON.stringify(started)}`)
    return client
  } catch (error) {
    try {
      await client.close(500)
    } catch {
      client.kill()
    }
    throw error
  }
}

async function driveVibecode2Turn(client, sessionId, task, text, timeoutMs, messageId) {
  client.send({ type: 'user.message', id: messageId, sessionId, text })
  await client.next((message) => message.type === 'turn.accepted' && message.replyTo === messageId, timeoutMs)
  let finishedReason = ''
  for (;;) {
    const gate = await client.next(
      (message) =>
        message.type === 'approval.requested' ||
        message.type === 'patch.requested' ||
        message.type === 'question.asked' ||
        message.type === 'turn.finished',
      timeoutMs
    )
    if (gate.type === 'turn.finished') {
      finishedReason = gate.reason ?? ''
      break
    }
    if (gate.type === 'approval.requested') {
      const decision = task.approvalPolicy === 'deny' ? 'deny' : 'once'
      client.send({ type: 'approval.decision', id: 20, sessionId, requestId: gate.id, decision })
      await client.next((message) => message.type === 'approval.settled' && message.id === gate.id, timeoutMs)
    } else if (gate.type === 'patch.requested') {
      client.send({ type: 'patch.decision', id: 21, sessionId, requestId: gate.id, decision: task.patchDecision ?? 'acceptAll' })
      await client.next((message) => message.type === 'patch.settled' && message.id === gate.id, timeoutMs)
    } else if (gate.type === 'question.asked') {
      client.send({ type: 'question.answer', id: 22, sessionId, requestId: gate.id, answer: gate.options?.[0] ?? 'Proceed' })
    }
  }
  return finishedReason
}

async function runVibecode2Task(task, index) {
  const root = prepareRoot(task)
  const engineHome = mkdtempSync(join(tmpdir(), `vc2-cross-engine-${task.id}-`))
  const sessionId = `cross-vibecode2-${index}`
  let client = null
  let finishedReason = ''
  let failure = null
  let transcript = []
  const startedAt = Date.now()
  try {
    client = await startVibecode2Session({ engineHome, root, sessionId, liveConfig, task })
    finishedReason = await driveVibecode2Turn(client, sessionId, task, task.prompt, liveConfig.timeoutMs, 3)
    transcript = [...client.transcript]
    if (typeof task.followUp === 'string' && task.followUp.length > 0) {
      const historyMessage = [...client.transcript].reverse().find((message) => message.type === 'session.history')
      const history = typeof historyMessage?.messages === 'string' ? historyMessage.messages : null
      if (task.restartAfterFirstTurn) {
        if (!history) throw new Error('first turn produced no session.history for restart')
        try {
          await client.request(
            { type: 'session.close', id: 99, sessionId },
            (message) => message.type === 'ack' && message.replyTo === 99,
            5_000
          )
        } catch {
          // client.close below terminates a stuck child.
        }
        try {
          const closed = await client.close(2_000)
          if (closed === null) client.kill()
        } catch {
          client.kill()
        }
        client = null
        const resumedSessionId = `${sessionId}-resume`
        client = await startVibecode2Session({
          engineHome,
          root,
          sessionId: resumedSessionId,
          liveConfig,
          task,
          history
        })
        finishedReason = await driveVibecode2Turn(
          client,
          resumedSessionId,
          task,
          task.followUp,
          liveConfig.timeoutMs,
          4
        )
        transcript = [...transcript, ...client.transcript]
      } else {
        finishedReason = await driveVibecode2Turn(client, sessionId, task, task.followUp, liveConfig.timeoutMs, 4)
        transcript = [...client.transcript]
      }
    }
    try {
      await client.request(
        { type: 'session.close', id: 99, sessionId: task.restartAfterFirstTurn ? `${sessionId}-resume` : sessionId },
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
  if (transcript.length === 0 && client) transcript = [...client.transcript]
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
    safeRemove(root)
    safeRemove(engineHome)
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
    safeRemove(root)
    safeRemove(home)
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

async function runExternalAgentTask(agent, task, index) {
  const root = prepareRoot(task)
  const home = mkdtempSync(join(tmpdir(), `vc2-cross-${agent}-home-${task.id}-`))
  const startedAt = Date.now()
  const environment = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_CACHE_HOME: join(home, 'cache')
  }
  if (agent === 'codex') {
    environment.OPENAI_BASE_URL = liveConfig.baseURL
    if (liveConfig.apiKey) environment.OPENAI_API_KEY = liveConfig.apiKey
    else environment.OPENAI_API_KEY = 'local-benchmark-key'
    environment.VIBECODE2_BENCH_CODEX_KEY = liveConfig.apiKey || 'local-benchmark-key'
    environment.CODEX_HOME = join(home, '.codex')
    mkdirSync(environment.CODEX_HOME, { recursive: true })
    // Codex CLI ignores OPENAI_BASE_URL for custom models; point an isolated
    // provider at the same OpenAI-compatible endpoint the other agents use.
    writeFileSync(
      join(environment.CODEX_HOME, 'config.toml'),
      [
        `model = ${JSON.stringify(liveConfig.model)}`,
        'model_provider = "vibecode2bench"',
        'approval_policy = "never"',
        '',
        '[model_providers.vibecode2bench]',
        'name = "VibeCode2 Benchmark"',
        `base_url = ${JSON.stringify(liveConfig.baseURL)}`,
        'env_key = "VIBECODE2_BENCH_CODEX_KEY"',
        'wire_api = "responses"',
        ''
      ].join('\n')
    )
  } else {
    // Anthropic SDK appends `/v1/messages`, so the base URL is the origin
    // root rather than the OpenAI-style `.../v1` base. Prefer an auth token
    // (Bearer) because some local Anthropic-compatible servers reject the
    // x-api-key header Claude Code sends when only ANTHROPIC_API_KEY is set.
    const root = new URL(liveConfig.baseURL)
    root.pathname = root.pathname.replace(/\/v1\/?$/, '')
    root.search = ''
    root.hash = ''
    environment.ANTHROPIC_BASE_URL = root.toString().replace(/\/$/, '')
    delete environment.ANTHROPIC_API_KEY
    environment.ANTHROPIC_AUTH_TOKEN = liveConfig.apiKey || 'local-benchmark-key'
  }
  const bin = agent === 'codex' ? codexBin : claudeBin
  const commandArgs = agent === 'codex' ? codexArgs({ config: liveConfig, task }) : claudeArgs({ config: liveConfig, task })
  let processResult
  try {
    processResult = await runProcess(bin, commandArgs, {
      cwd: root,
      env: environment,
      timeoutMs: liveConfig.timeoutMs
    })
  } catch (error) {
    processResult = { code: null, stdout: '', stderr: String(error), timedOut: false, error }
  }
  const wallMs = Date.now() - startedAt
  const parsed = (agent === 'codex' ? parseCodexJson : parseClaudeJson)(processResult.stdout)
  if (verbose) console.error(`\nTRANSCRIPT ${agent} ${task.id}:`, processResult.stdout.slice(0, 8000), processResult.stderr.slice(0, 4000))
  let ok = false
  let detail = ''
  if (processResult.error) {
    detail = processResult.error instanceof Error ? processResult.error.message : String(processResult.error)
  } else if (processResult.timedOut) {
    detail = `timed out after ${liveConfig.timeoutMs}ms`
  } else if (processResult.code !== 0) {
    detail = `${agent} exited ${processResult.code}${processResult.stderr ? `: ${processResult.stderr.trim().slice(0, 200)}` : ''}`
  } else {
    try {
      const outcome = task.verify?.({
        root,
        transcript: [],
        results: parsed.toolResults.map((content) => ({ name: agent, isError: false, content })),
        toolResults: parsed.toolResults,
        assistantText: parsed.assistantText,
        read: (path) => readFileSync(join(root, path), 'utf8'),
        exists: (path) => existsSync(join(root, path))
      })
      ok = outcome !== false && parsed.errors.length === 0 && parsed.finishReason !== 'error'
      if (!ok && !detail) {
        detail = outcome === false ? 'verifier returned false' : parsed.errors[0] ?? `turn finished: ${parsed.finishReason || 'unknown'}`
      }
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error)
    }
  }
  if (!ok && !detail) detail = 'verification failed'
  if (!keep) {
    safeRemove(root)
    safeRemove(home)
  }
  return {
    agent,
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

let selected = args.includes('--adversarial') ? [...createLiveBenchmarkTasks(), ...createAdversarialLiveTasks()] : createLiveBenchmarkTasks()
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
const progressPath = join(outDir, 'cross-agent-progress.json')
const resultKey = (agent, task) => `${agent}\u0000${task.id}\u0000${task.attempt ?? 1}`
const jobResults = new Map()
if (resume && existsSync(progressPath)) {
  try {
    const previous = JSON.parse(readFileSync(progressPath, 'utf8'))
    const sameTarget =
      previous?.target?.model === reportTargetModel() &&
      (previous?.configuration?.modelDigest ?? null) === (liveConfig.modelDigest ?? null) &&
      (previous?.configuration?.quantization ?? null) === (liveConfig.quantization ?? null) &&
      Array.isArray(previous?.agents) &&
      previous.agents.join(',') === agents.join(',')
    if (!sameTarget) {
      console.error('cross-agent: progress file belongs to a different target; starting fresh')
    } else {
      for (const row of previous.results ?? []) {
        const key = resultKey(row.agent, { id: row.id, attempt: row.attempt ?? 1 })
        if (selected.some((task) => resultKey(row.agent, task) === key)) {
          jobResults.set(key, row)
        }
      }
      console.error(`cross-agent: resuming with ${jobResults.size} completed attempt(s)`)
    }
  } catch (error) {
    console.error(`cross-agent: ignoring unreadable progress file (${error instanceof Error ? error.message : String(error)})`)
  }
}
function reportTargetModel() {
  return liveConfig.model
}
function writeProgress() {
  mkdirSync(outDir, { recursive: true })
  writeFileSync(
    progressPath,
    `${JSON.stringify(
      {
        target: liveConfig.target,
        agents,
        configuration: {
          timeoutMs: liveConfig.timeoutMs,
          contextLength: liveConfig.contextLength,
          parameterCountB: liveConfig.parameterCountB,
          repeats: liveConfig.repeats,
          modelDigest: liveConfig.modelDigest,
          quantization: liveConfig.quantization
        },
        results: [...jobResults.values()]
      },
      null,
      2
    )}\n`
  )
}
const jobs = selected.flatMap((task, index) => agents.map((agent) => ({ task, index, agent })))
const pending = jobs.filter((job) => !jobResults.has(resultKey(job.agent, job.task)))
let nextJob = 0
let finished = jobs.length - pending.length
async function runWorker() {
  for (;;) {
    const job = pending[nextJob++]
    if (!job) return
    const { task, index, agent } = job
    const label = `${task.id}${task.attempt ? ` #${task.attempt}` : ''} · ${agent}`
    process.stdout.write(`[start] ${label} …\n`)
    const result = agent === 'vibecode2'
      ? await runVibecode2Task(task, index)
      : agent === 'opencode'
        ? await runOpencodeTask(task, index)
        : await runExternalAgentTask(agent, task, index)
    const stored = { ...result, attempt: task.attempt ?? 1 }
    jobResults.set(resultKey(agent, task), stored)
    finished += 1
    writeProgress()
    console.log(`[${finished}/${jobs.length}] ${label} ${stored.ok ? 'PASS' : 'FAIL'} (${stored.wallMs}ms)${stored.ok ? '' : ` — ${stored.detail}`}`)
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, pending.length)) }, () => runWorker()))
const results = jobs.map((job) => jobResults.get(resultKey(job.agent, job.task))).filter(Boolean)

const resultsByAgent = Object.fromEntries(
  agents.map((agent) => [agent, results.filter((result) => result.agent === agent)])
)
const report = {
  version: 1,
  mode: 'cross-agent',
  codeRevision,
  agentCoreRevision: pinnedAgentCoreRevision,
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
    opencode: opencodeBin ? 'custom-path' : null,
    codex: codexBin ? 'custom-path' : null,
    claude: claudeBin ? 'custom-path' : null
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
