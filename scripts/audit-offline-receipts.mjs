#!/usr/bin/env node
// Independent replay of the default seed-47 offline evidence. Use the public
// fixture definitions for prompts and expected calls only. Do not run the
// sidecar, the runner's parsers/graders, or any code from the receipt files.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createBenchmarkTasks } from './benchmark/tasks.mjs'
import { createEnduranceTask, createLongTasks } from './benchmark/long-horizon.mjs'

const [binary, scripted, long, endurance] = process.argv.slice(2)
if (!endurance) throw new Error('Usage: node scripts/audit-offline-receipts.mjs <sidecar> <scripted-dir> <long-dir> <endurance-dir>')
const sha = data => createHash('sha256').update(data).digest('hex')
const executable = sha(readFileSync(binary))
const harness = join(import.meta.dirname, 'benchmark')
const files = readdirSync(harness).filter(name => name.endsWith('.mjs')).sort()
const sources = files.map(name => [name, sha(readFileSync(join(harness, name)))])
sources.push(['mock-model.ts', sha(readFileSync(join(import.meta.dirname, '../tests/helpers/mock-model.ts')))])
const harnessHash = sha(JSON.stringify(sources))
const revision = readFileSync(join(import.meta.dirname, '../sidecar/Package.swift'), 'utf8')
  .match(/pinnedAgentCoreRevision = "([a-f0-9]{40})"/)[1]
let scope = 'run'
function check(ok, label) {
  // Do not echo the contents of a failed assertion: receipts are private.
  if (!ok) throw new Error(`${scope}: ${label}`)
}
const equal = (value, expected, label) => check(isDeepStrictEqual(value, expected), label)
const events = (rows, type) => rows.filter(row => row.type === type)
const unique = (rows, type) => {
  const matches = events(rows, type)
  equal(matches.length, 1, `${type} count`)
  return matches[0]
}
function readPrivate(file) {
  const info = lstatSync(file)
  check(info.isFile() && info.nlink === 1 && info.uid === process.getuid() && (info.mode & 0o777) === 0o600, 'file ownership or mode')
  const bytes = readFileSync(file)
  return { hash: sha(bytes), data: JSON.parse(bytes) }
}

// Final contents specified independently of the benchmark's verify callbacks.
// Any other input must be unchanged. Missing outputs are explicit nulls.
const changes = {
  'write-note': { 'notes/todo.txt': 'ship parity\n' },
  'edit-greeting': { 'hello.txt': 'hello VibeCode2\n' },
  'fix-js-bug': { 'math.js': 'function add(a, b) { return a + b }\nconsole.log(add(19, 23))\n' },
  'grep-then-edit': { 'src/b.txt': 'FIXED here\n' },
  'multi-block-edit': { 'config.txt': 'host=new\nport=443\n' },
  'write-two-files-batch': { 'a.txt': 'A\n', 'b.txt': 'B\n' },
  'edit-two-files': { 'one.txt': 'new\n', 'two.txt': 'new\n' },
  'create-module-and-run': { 'lib.mjs': 'export const square = (n) => n * n\n', 'run.mjs': "import { square } from './lib.mjs'\nconsole.log(square(7))\n" },
  'config-and-doc': { 'data/config.json': '{"mode":"local"}\n', 'README.md': '# Demo\n\nLocal first.\n' },
  'missing-then-create': { 'missing.txt': 'created\n' },
  'bad-search-then-fix': { 'note.txt': 'omega\nbeta\n' },
  'unknown-tool-then-recover': { 'recovered.txt': 'recovered\n' },
  'malformed-arguments-repair': { 'repaired.txt': 'fixed\n' },
  'overwrite-needs-read': { 'protected.txt': 'new\n' },
  'ambiguous-edit-then-replace-all': { 'dup.txt': 'y\ny\n' },
  'repeat-failing-call': { 'nope.txt': 'recovered\n' },
  'approval-allow-patch': { 'approved.txt': 'approved\n' },
  'repair-47-0': { 'calc-0.js': 'console.log(57 + 2)\n' },
  'repair-47-1': { 'calc-1.js': 'console.log(74 * 3)\n' },
  'repair-47-2': { 'calc-2.js': 'console.log(12 - 4)\n' },
  'realistic-47': { 'src/math.js': 'export function add(a, b) { return a + b }\n' }
}
const errors = {
  'missing-then-create': { r1: /no such file/i }, 'bad-search-then-fix': { e1: /failed to match/i },
  'unknown-tool-then-recover': { bad1: /unknown tool/i }, 'shell-fail-then-success': { s1: /\[exit 1\]/ },
  'overwrite-needs-read': { w1: /read-before-edit/i }, 'ambiguous-edit-then-replace-all': { e1: /ambiguous/i },
  'repeat-failing-call': { r1: /no such file/i, r2: /identical consecutive/i }, 'plan-blocks-write': { w1: /plan mode/i },
  'disabled-tool': { g1: /disabled/i }, 'deny-rule-shell': { s1: /denied by rule/i },
  'approval-deny-patch': { w1: /user rejected/i }, 'shell-approval-deny': { s1: /user denied/i },
  'cua-allow-list': { a2: /not on the allow-list/i }, 'cua-no-selection-deny': { c1: /no allowed app/i },
  'cua-deny-override': { a1: /denied by the app rule/i }
}
const decisions = {
  'approval-allow-patch': ['patch', 'acceptAll'], 'approval-deny-patch': ['patch', 'rejectAll'],
  'shell-approval-deny': ['approval', 'deny'], 'cua-ask-approval': ['approval', 'once']
}
const answers = { 'repair-47-0': ['28.5', '59'], 'repair-47-1': ['24.666666666666668', '222'],
  'repair-47-2': ['3', '8'], 'realistic-47': ['66', '78'] }

function auditCommand(task, invocation, result, run, digest) {
  const { id, arguments: raw } = invocation
  const { command, background } = JSON.parse(raw)
  equal(run.command, command, 'command')
  equal(digest.commandSHA256, sha(command), 'command hash')
  const refused = ['shell-approval-deny', 'deny-rule-shell'].includes(task.id)
  const exit = refused ? undefined : result.isError ? 1 : 0
  for (const code of [result.shellExitCode, run.exitCode, digest.exitCode]) equal(code, exit, 'exit code')
  for (const ok of [run.ok, digest.ok]) equal(ok, exit === 0, 'command outcome')
  check(!background, 'background job')
  equal(!!run.superseded, id === 'before' || id === 'syntax', 'freshness')
  equal(digest.superseded, run.superseded, 'freshness summary')
  equal(digest.outputSHA256, sha(run.output), 'output hash')
  if (refused) return equal(run.output, '', 'refusal output')
  const [label, fence, status, ...lines] = result.content.split('\n')
  equal([label, fence, status], [`$ ${command}`, '[seatbelt: unconfirmed]', `[exit ${exit}]`], 'shell headers')
  equal(run.output, lines.join('\n'), 'raw command output')
  const body = run.output.trim()
  if (id === 'diff') {
    const path = task.path
    equal(lines.filter(line => /^[+-]/.test(line)), [`--- a/${path}`, `+++ b/${path}`,
      `-${task.files[path].trimEnd()}`, `+${changes[task.id][path].trimEnd()}`], 'diff')
  } else if (task.id === 'shell-output-truncated') {
    check(body.length < 68000 && body.includes('truncated') && body.startsWith('xxxx'), 'truncation')
  } else if (task.id === 'shell-output-maxbytes') {
    check(body.length < 1800 && /^HEAD_MARK[\s\S]*bytes omitted[\s\S]*TAIL_MARK$/.test(body), 'output budget')
  } else {
    const output = answers[task.id]?.[id === 'before' ? 0 : 1]
    const expected = id === 'syntax' || exit === 1 ? '' : output ?? {
      'shell-verify': '42', 'fix-js-bug': '42', 'create-module-and-run': '49', 'shell-fail-then-success': 'RECOVERED'
    }[task.id]
    equal(body, expected, 'exact output')
  }
}

function auditGates(task, trace, evidence) {
  const gates = trace.filter(m => /^(?:approval|patch|question)\./.test(m.type))
  const decision = decisions[task.id]
  equal(gates.length, decision ? 2 : 0, 'gate count')
  equal(evidence.gates.length, gates.length, 'gate summary count')
  if (!decision) return
  const [kind, choice] = decision
  const [request, settlement] = gates
  const started = unique(trace, 'tool.started')
  const finished = unique(trace, 'tool.finished')
  const args = JSON.parse(unique(trace, 'tool.result').invocation.arguments)
  check(request.id && trace.indexOf(started) < trace.indexOf(request) && trace.indexOf(settlement) < trace.indexOf(finished), 'review timing')
  equal([request.type, settlement.type, settlement.id, settlement.decision],
    [`${kind}.requested`, `${kind}.settled`, request.id, choice], 'decision')
  equal(evidence.gates.map(g => [g.type, g.id, g.decision]), gates.map(g => [g.type, g.id, g.decision]), 'decision summary')
  if (kind === 'patch') equal(request.path, args.path, 'patch target')
  else equal([request.toolName, request.command], [started.name, args.command], 'approval target')
}

const seen = new Set()
const summaries = []
let codeRevision
for (const [dir, name, mode, tasks] of [
  [scripted, 'latest', 'scripted-local', createBenchmarkTasks()],
  [long, 'long-horizon', 'long-horizon', createLongTasks(47)],
  [endurance, 'endurance', 'endurance', [createEnduranceTask(47, 100)]]
]) {
  scope = mode
  const { hash, data: report } = readPrivate(join(dir, `${name}.json`))
  codeRevision ??= report.codeRevision
  check(/^[0-9a-f]{40}$/.test(codeRevision), 'revision')
  equal([report.version, report.mode, report.agents, report.codeRevision, report.agentCoreRevision],
    [2, mode, ['vibecode2'], codeRevision, revision], 'run identity')
  equal(report.configuration, { repeats: 1, concurrency: 1, familyGuidanceEnabled: true, receipts: true }, 'configuration')
  equal(report.provenance.executableSHA256, { vibecode2: executable }, 'binary')
  equal(report.provenance.harnessSHA256, harnessHash, 'harness')
  equal(report.provenance.tasksSHA256, sha(JSON.stringify(tasks)), 'fixture digest')
  equal(report.results.map(r => r.id), tasks.map(task => task.id), 'tasks')
  const receipts = join(dir, 'receipts')
  const storage = lstatSync(receipts)
  check(storage.isDirectory() && storage.uid === process.getuid() && !(storage.mode & 0o077), 'receipt directory')
  equal(readdirSync(receipts).sort(), tasks.map(t => `vibecode2-${t.id}-1.json`).sort(), 'receipt set')
  const stats = { mode, reportSHA256: hash, tasks: tasks.length, turns: 0, requests: 0, extra: 0,
    tools: 0, errors: 0, commands: 0, decisions: 0, summaries: 0, compactions: 0 }
  for (const [index, task] of tasks.entries()) {
    const { id } = task
    scope = id
    const row = report.results[index]
    const { evidence } = row
    const path = `receipts/vibecode2-${id}-1.json`
    equal(evidence.receipt.path, path, 'receipt path')
    const { hash: receiptHash, data: raw } = readPrivate(join(dir, path))
    equal(receiptHash, evidence.receipt.sha256, 'receipt hash')
    equal([raw.agent, raw.task, raw.attempt, row.attempt ?? 1], ['vibecode2', id, 1, 1], 'attempt')
    equal([raw.finishReason, row.finishedReason, row.turnFinished, raw.processExits, evidence.processExits],
      ['stop', 'stop', true, [0], [0]], 'termination')
    const { transcript: trace, mockInputs: inputs } = raw
    equal(unique(trace, 'ready').engineRevision, revision, 'handshake')
    equal(evidence.engineRevision, revision, 'engine declaration')
    equal(unique(trace, 'session.started').sessionId, `bench-${index}`, 'session')
    equal(trace.at(-1), { type: 'ack', replyTo: 99 }, 'close')
    check(!trace.some(m => ['error', 'turn.error', 'iteration.cap_hit', 'stalled'].includes(m.type)), 'unexpected error')
    const expected = { ...task.files, ...Object.fromEntries((task.outputs ?? []).map(p => [p, null])), ...changes[id] }
    equal(raw.workspace, expected, 'final declared files')
    equal(events(trace, 'tool.result').flatMap(m => m.result.mutatedPaths).sort(), Object.keys(changes[id] ?? {}).sort(), 'effects')
    auditGates(task, trace, evidence)
    const prompts = task.prompts ?? [task.prompt]
    const replies = task.script.flatMap(r => r.chunks.filter(c => c.content).map(c => c.content))
    equal(replies.length, prompts.length, 'fixture answers')
    equal([raw.assistantText, evidence.finalAnswerSHA256], [replies.at(-1), sha(replies.at(-1))], 'answer and hash')
    equal(events(trace, 'message.user').map(m => m.content), prompts, 'user messages')
    const extra = inputs.length - task.script.length
    check(extra >= 0 && extra <= (task.prompts ? 0 : 2) && extra === row.extraScriptedReplies, 'retry budget')
    equal([events(trace, 'iteration.started').length, row.steps], [inputs.length, inputs.length], 'iteration accounting')
    const boundaries = trace.filter(m => ['turn.accepted', 'turn.started', 'turn.finished'].includes(m.type))
    equal(boundaries.length, prompts.length * 3, 'turn count')
    equal(evidence.turns, prompts.map(() => 'stop'), 'turn summary')
    const expectedErrors = task.path ? { missing: /no such file/i } : errors[id] ?? {}
    const expectedCalls = task.script.flatMap(r => r.chunks.flatMap(c => c.toolCall ? [c.toolCall] : []))
    const starts = events(trace, 'tool.started')
    const results = events(trace, 'tool.result')
    const failed = results.filter(m => m.result.isError)
    equal(failed.map(m => m.invocation.id), Object.keys(expectedErrors), 'expected failures')
    equal(results.length, expectedCalls.length, 'result count')
    equal(starts.length, id === 'disabled-tool' ? 0 : results.length, 'dispatch count')
    equal([row.toolCalls, row.toolErrors], [starts.length, failed.length], 'tool accounting')
    equal(events(trace, 'tool.finished').length, starts.length, 'finish count')
    let request = 0
    let tool = 0
    let command = 0
    for (const [i, prompt] of prompts.entries()) {
      const [accepted, started, finished] = boundaries.slice(i * 3, i * 3 + 3)
      equal([accepted.type, accepted.replyTo, started.type, started.turnId, finished.type, finished.reason, finished.outcome],
        ['turn.accepted', i + 3, 'turn.started', accepted.turnId, 'turn.finished', 'stop', 'completed'], 'turn boundary')
      check(accepted.turnId && !seen.has(accepted.turnId), 'duplicate turn')
      seen.add(accepted.turnId)
      const turn = trace.slice(trace.indexOf(started), trace.indexOf(finished))
      equal(unique(turn, 'message.user').content, prompt, 'turn prompt')
      const answer = events(turn, 'message.assistant').filter(m => m.content)
      equal(answer.map(m => m.content), [replies[i]], 'visible messages')
      equal(events(turn, 'text.delta').map(m => m.text).join(''), replies[i], 'stream')
      const saved = JSON.parse(unique(turn, 'session.history').messages).at(-1)
      equal([saved.role, saved.content], ['assistant', replies[i]], 'persisted answer')
      const turnResults = events(turn, 'tool.result')
      const ids = turnResults.map(m => m.invocation.id)
      if (task.prompts) {
        equal(ids, task.endurance ? [`soak-read-${i}`] : task.expectedTools[i], 'per-turn calls')
        equal([row.horizon.providerRequestIndices[i], row.horizon.turnTools[i]], [request, ids], 'per-turn summary')
      }
      const iterations = events(turn, 'iteration.started')
      if (task.prompts) equal(iterations.length, ids.length + 1, 'per-turn requests')
      const current = inputs.slice(request, request + iterations.length)
      equal(current[0].at(-1), { role: 'user', content: prompt }, 'first provider input')
      if (task.prompts) {
        const tokens = Math.max(...current.map(messages => Math.round(JSON.stringify(messages).length / 4)))
        check(tokens > 0 && tokens < 32768 && tokens === row.horizon.context[i], 'context estimate')
      }
      if (task.endurance) {
        for (const messages of current) {
          const tagged = messages.filter(m => m.content?.includes('SENTINEL_47'))
          check(tagged.length === 1 && tagged[0].role === 'user' && tagged[0].content.endsWith(prompts[0]), 'first-turn reminder')
        }
        check(!i || !prompt.includes('SENTINEL_47'), 'repeated reminder in prompt')
      }
      for (const m of turnResults) {
        const { invocation: call, result } = m
        const wanted = expectedCalls[tool++]
        equal([call.id, call.name], [wanted.id, wanted.name], 'scripted call')
        const args = JSON.parse(call.arguments)
        equal(args, id === 'malformed-arguments-repair' ? { path: 'repaired.txt', content: 'fixed\n' } : JSON.parse(wanted.arguments), 'tool arguments')
        const requested = events(turn, 'message.assistant').filter(a => a.toolCalls?.some(c => isDeepStrictEqual(c, call)))
        equal(requested.length, 1, 'assistant invocation')
        const start = starts.filter(s => s.id === call.id)
        if (id !== 'disabled-tool') {
          const stop = unique(turn.filter(e => e.id === call.id), 'tool.finished')
          equal([start.length, start[0].name, stop.name, stop.isError], [1, call.name, call.name, result.isError], 'tool identity')
          check(turn.indexOf(requested[0]) < turn.indexOf(start[0]) && turn.indexOf(start[0]) < turn.indexOf(stop) &&
            turn.indexOf(stop) < turn.indexOf(m), 'tool lifecycle')
        }
        equal(raw.offeredTools.includes(call.name), !['disabled-tool', 'unknown-tool-then-recover'].includes(id) || call.name === 'write_file', 'offered tools')
        if (result.isError) check(expectedErrors[call.id].test(result.content), 'error reason')
        const next = current[iterations.filter(e => turn.indexOf(e) < turn.indexOf(m)).length]
        const reply = next.filter(e => e.role === 'tool' && e.tool_call_id === call.id)
        equal([reply.length, reply[0]?.name], [1, call.name], 'tool delivery')
        if (id === 'shell-output-truncated') {
          check(reply[0].content.length <= 8192 && reply[0].content.includes('bytes omitted') &&
            reply[0].content.startsWith(result.content.slice(0, 256)), 'provider truncation')
        } else equal(reply[0].content, result.content, 'provider tool result')
        if (call.name === 'run_shell') {
          auditCommand(task, call, result, raw.runs[command], evidence.commands[command])
          command++
        }
        if (task.endurance) equal(result.content.trim(), `1 | ${task.files[args.path].trim()}`, 'soak read')
        if (id === 'read-offset') check(/20 \| line 20\s+21 \| line 21\s+22 \| line 22\s+… \[8 more lines\]$/.test(result.content), 'line range')
        if (id === 'read-max-lines') check(result.content.includes('5 | row 5') && !result.content.includes('6 |') && result.content.includes('more lines'), 'max lines')
        if (!result.isError && task.cua) check(result.content.includes('CUA_OK apps') && result.content.includes(args.launch), 'mock app target')
      }
      request += current.length
    }
    equal([tool, command, command, request], [results.length, raw.runs.length, evidence.commands.length, inputs.length], 'coverage')
    const dropped = events(trace, 'context.compacted').map(m => m.droppedMessages)
    const compact = id.startsWith('compact-') || task.prompts
    equal(dropped.length, task.endurance ? 5 : compact ? 1 : 0, 'compaction count')
    check(dropped.every(n => n > 0) && raw.summaryInputs.length >= dropped.length, 'summary requests')
    if (id === 'compact-background-retention') {
      const body = JSON.stringify(inputs[0])
      check(body.includes('RECENT_MARKER') && !body.includes('OLDEST_MARKER') && body.includes('Mock summary'), 'summary use')
    }
    if (task.prompts) {
      equal([row.horizon.dropped, row.horizon.changed, row.horizon.untracked], [dropped, Object.keys(changes[id] ?? {}), ''], 'diff summary')
      if (task.endurance) equal(row.horizon.missingFactTurns, [], 'reminder summary')
    }
    check(row.ok === true && !row.detail, 'runner disagrees with evidence')
    stats.turns += prompts.length
    stats.requests += request
    stats.extra += extra
    stats.tools += starts.length
    stats.errors += failed.length
    stats.commands += command
    stats.decisions += Number(!!decisions[id])
    stats.summaries += raw.summaryInputs.length
    stats.compactions += dropped.length
  }
  equal([report.summary.tasks, report.summary.passed, report.summary.toolCalls, report.summary.toolErrors],
    [tasks.length, tasks.length, stats.tools, stats.errors], 'totals')
  summaries.push(stats)
}
equal(summaries.map(s => s.tasks), [35, 4, 1], 'default suite sizes')
console.log(JSON.stringify({ executable, harnessHash, codeRevision, declaredEngine: revision, summaries }, null, 2))
