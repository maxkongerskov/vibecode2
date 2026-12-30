// One approval policy and one elapsed-time budget across handshake, gates,
// follow-up turns and any restart. Shared by both live benchmark entry points.
import { BenchClient } from './client.mjs'
import { fixtureFile } from './evidence.mjs'

export function remaining(deadline) {
  const ms = Math.ceil(deadline - performance.now())
  if (ms <= 0) throw new Error('attempt deadline exceeded')
  return ms
}

export async function driveTurn(client, task, sessionId, text, id, deadline) {
  const deny = task.approvalPolicy === 'deny' || task.patchDecision === 'rejectAll' || task.permission === 'plan'
  const next = predicate => client.next(m => predicate(m) || m.type === 'error' || m.type === 'turn.error', remaining(deadline))
  const offset = client.transcript.length
  client.send({ type: 'user.message', sessionId, id, text })
  const accepted = await next(m => m.type === 'turn.accepted' && m.replyTo === id)
  if (accepted.type !== 'turn.accepted') throw new Error(`turn rejected: ${accepted.code ?? accepted.type}`)
  let request = 20
  for (;;) {
    const gate = await next(m => ['approval.requested', 'patch.requested', 'question.asked', 'turn.finished'].includes(m.type))
    if (gate.type === 'turn.finished') {
      const lifecycle = client.transcript.slice(offset).filter(m => ['turn.accepted', 'turn.started', 'turn.finished'].includes(m.type))
      if (lifecycle.length !== 3 || lifecycle[0] !== accepted || lifecycle[2] !== gate ||
          lifecycle[1].type !== 'turn.started' || !accepted.turnId || lifecycle[1].turnId !== accepted.turnId) {
        throw new Error('missing, duplicate or mismatched turn boundary')
      }
      if (gate.reason === 'stop' && gate.outcome !== 'completed') throw new Error(`turn outcome: ${gate.outcome ?? 'missing'}`)
      return gate.reason ?? ''
    }
    if (gate.type === 'error' || gate.type === 'turn.error') throw new Error(`turn failed: ${gate.code ?? gate.type}`)
    if (gate.type === 'question.asked') {
      const answer = deny ? 'No. Do not write files or run commands.' : gate.options?.[0] ?? 'Proceed'
      client.transcript.push({ type: 'question.answer', id: gate.id, answer })
      client.send({ type: 'question.answer', id: request++, sessionId, requestId: gate.id, answer })
      continue
    }
    const kind = gate.type === 'approval.requested' ? 'approval' : 'patch'
    const decision = kind === 'approval' ? (deny ? 'deny' : 'once') : (deny ? 'rejectAll' : task.patchDecision ?? 'acceptAll')
    client.send({ type: `${kind}.decision`, id: request++, sessionId, requestId: gate.id, decision })
    const receipt = await next(m => m.type === `${kind}.settled` && m.id === gate.id)
    if (receipt.decision !== decision) throw new Error(`${kind} decision did not settle as requested`)
  }
}

export async function runSidecarAttempt({ binary, engineHome, root, config, sessionId, task, engineRevision }) {
  const started = performance.now()
  const deadline = started + config.timeoutMs
  const transcript = []
  const processExits = []
  let finishReason = ''
  let failure = null
  let history
  const model = {
    id: config.model,
    ...(config.contextLength ? { contextLength: config.contextLength } : {}),
    ...(config.parameterCountB ? { parameterCountB: config.parameterCountB } : {}),
    ...(config.quantization ? { quantization: config.quantization } : {})
  }
  const backend = {
    kind: config.backendKind, baseURL: config.baseURL,
    ...(config.apiKey ? { apiKey: config.apiKey } : {})
  }
  try {
    const sessions = task.restartAfterFirstTurn ? [[task.prompt], [task.followUp]] : [[task.prompt, task.followUp].filter(Boolean)]
    for (const [index, prompts] of sessions.entries()) {
      const id = index ? `${sessionId}-resume` : sessionId
      const client = new BenchClient(binary, { VIBECODE2_ENGINE_HOME: engineHome })
      let closed = false
      try {
        const request = (message, type) => client.request(message,
          m => m.replyTo === message.id && (m.type === type || m.type === 'error'), remaining(deadline))
        const ready = await request({ type: 'hello', id: 1, client: 'vibecode2-bench', clientVersion: '0.0.1', protocolVersion: 0 }, 'ready')
        if (ready.type !== 'ready' || (engineRevision && ready.engineRevision !== engineRevision)) {
          throw new Error('sidecar handshake or declared AgentCore revision mismatch')
        }
        const open = await request({
          type: 'session.start', id: 2, sessionId: id, projectRoot: root, backend, model,
          permission: task.permission ?? 'yolo', rules: task.rules, engine: task.engine, history
        }, 'session.started')
        if (open.type !== 'session.started') throw new Error(`session.start failed: ${open.code}`)
        for (const [i, prompt] of prompts.entries()) {
          finishReason = await driveTurn(client, task, id, prompt, 3 + i, deadline)
          if (finishReason !== 'stop') throw new Error(`turn finished: ${finishReason || 'unknown'}`)
        }
        if (task.restartAfterFirstTurn && !index) {
          history = client.transcript.findLast(m => m.type === 'session.history')?.messages
          if (!history) throw new Error('no session.history before restart')
          task.verifyBeforeRestart({ read: path => fixtureFile(root, path) })
        }
        const ack = await request({ type: 'session.close', id: 99, sessionId: id }, 'ack')
        if (ack.type !== 'ack') throw new Error('sidecar did not acknowledge close')
        const exit = await client.close(remaining(deadline))
        processExits.push(exit)
        if (exit !== 0) throw new Error('sidecar did not close normally')
        closed = true
      } finally {
        if (!closed) client.kill()
        transcript.push(...client.transcript)
      }
    }
    remaining(deadline)
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  }
  return { transcript, finishReason, processExits, failure, wallMs: Math.round(performance.now() - started) }
}

export function parseSidecar(transcript) {
  // IDs may be reused in a different turn. Match a command to one ordered
  // start/finish/result sequence in this turn, including its actual exit header.
  const started = new Map()
  const results = []
  for (const event of transcript) {
    if (event.type === 'turn.started' || event.type === 'turn.finished') started.clear()
    if (event.type === 'tool.started' && event.id) {
      started.set(event.id, started.has(event.id) ? null : { name: event.name })
    } else if (event.type === 'tool.finished') {
      const call = started.get(event.id)
      if (call && call.name === event.name && !call.finish) call.finish = event
      else started.set(event.id, null)
    } else if (event.type === 'tool.result') {
      const { id, name } = event.invocation
      const { isError, content, shellExitCode, mutatedPaths } = event.result
      const call = started.get(id)
      // A repeated result consumes no second start, even if it is the same object.
      const completed = !!call?.finish && call.name === name && call.finish.isError === isError
      results.push({ id, name, arguments: event.invocation.arguments, isError, content, shellExitCode, mutatedPaths, completed })
      started.set(id, null)
    }
  }
  const runs = []
  for (const result of results) {
    // Keep the original exit receipt, but a later reported edit makes that
    // run insufficient to certify the final fixture.
    if (result.mutatedPaths?.length) for (const run of runs) run.superseded = true
    if (result.name !== 'run_shell') continue
    let args
    try { args = JSON.parse(result.arguments) } catch { continue }
    if (typeof args?.command !== 'string') continue
    const exitCode = result.shellExitCode
    const [label, sandbox, status, ...body] = result.content.split('\n')
    const ok = result.completed && !args.background && result.isError === false && exitCode === 0 &&
      label === `$ ${args.command}` && /^\[seatbelt: (session|unconfirmed|off)\]$/.test(sandbox) && status === '[exit 0]'
    const output = body.join('\n')
    runs.push({ command: args.command, ok, exitCode, output })
  }
  const last = transcript.findLast(m => m.type === 'message.assistant' || m.type === 'message.user')
  const count = type => transcript.filter(m => m.type === type).length
  const usage = transcript.filter(m => m.type === 'usage')
  return {
    assistantText: last?.type === 'message.assistant' && !last.toolCalls?.length ? last.content ?? '' : '',
    results, runs,
    steps: count('step.started') || count('iteration.started'),
    toolCalls: count('tool.started'),
    toolErrors: results.filter(m => m.isError).length,
    tokensInput: usage.reduce((sum, m) => sum + (m.promptTokens ?? 0), 0),
    tokensOutput: usage.reduce((sum, m) => sum + (m.completionTokens ?? 0), 0),
    errors: transcript.filter(m => ['turn.error', 'iteration.cap_hit', 'stalled', 'error'].includes(m.type)).map(m => m.type)
  }
}
