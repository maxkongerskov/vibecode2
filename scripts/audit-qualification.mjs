#!/usr/bin/env node
// Recalculate the archived outcomes without importing the runner or executing
// any code from the snapshot. Reads Git blobs only. No provider or API key.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const revision = '2215a5cf4d94cd20e836e584648ee2a53ebc098a'
const engine = '40e22f88fc7e847f643b2e297407b8f6f92dfcaf'
const root = fileURLToPath(new URL('../', import.meta.url))
const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], { cwd: root, encoding: 'utf8' })
const blob = path => git('cat-file', 'blob', `${revision}:${path}`)
const directory = 'benchmarks/results/qualification'
const paths = git('ls-tree', '-r', '--name-only', revision, directory).trim().split('\n').filter(p => p.endsWith('.json'))
assert.equal(paths.length, 15)
assert(blob('sidecar/Package.swift').includes(engine))

const sum = (rows, field) => rows.reduce((total, row) => total + Number(row[field]), 0)
function totals(rows) {
  const tasks = rows.length
  const passed = sum(rows, 'ok')
  return {
    tasks, passed, failed: tasks - passed, successRate: passed / tasks,
    avgSteps: Number((sum(rows, 'steps') / tasks).toFixed(2)), avgWallMs: Math.round(sum(rows, 'wallMs') / tasks),
    toolCalls: sum(rows, 'toolCalls'), toolErrors: sum(rows, 'toolErrors'),
    tokensInput: sum(rows, 'tokensInput'), tokensOutput: sum(rows, 'tokensOutput')
  }
}
const agentRows = (rows, agent) => rows.filter(row => row.agent === agent)
const key = row => JSON.stringify([row.model, row.digest, row.quant, row.id, row.attempt])
function pair(rows, first, second) {
  const a = agentRows(rows, first)
  const b = agentRows(rows, second)
  const matches = new Map(b.map(row => [key(row), row]))
  assert.equal(matches.size, b.length)
  const counts = { tasksCompared: a.length, bothPassed: 0, onlyFirst: 0, onlySecond: 0, bothFailed: 0, first, second }
  for (const row of a) {
    const match = matches.get(key(row))
    assert(match && match.category === row.category, `missing or duplicate pair: ${key(row)}`)
    matches.delete(key(row))
    counts[row.ok ? (match.ok ? 'bothPassed' : 'onlyFirst') : (match.ok ? 'onlySecond' : 'bothFailed')]++
  }
  assert.equal(matches.size, 0)
  return counts
}
const runs = new Map()
const byReport = {}
for (const path of paths) {
  const name = path.split('/').at(-2)
  const report = JSON.parse(blob(path))
  const { agents, configuration, target, summary, codeRevision, agentCoreRevision } = report
  assert.equal(agentCoreRevision, engine)
  const rows = report.results.map(row => ({ ...row, model: target.model, digest: configuration.modelDigest, quant: configuration.quantization }))
  assert.equal(new Set(rows.map(row => `${row.agent}:${key(row)}`)).size, rows.length)
  assert(rows.every(row => agents.includes(row.agent) && typeof row.ok === 'boolean' && Number.isInteger(row.attempt) &&
    row.attempt >= 1 && row.attempt <= configuration.repeats))
  for (const agent of agents) {
    const selected = agentRows(rows, agent)
    const tasks = name.startsWith('adversarial-') ? 24 : 20
    assert.equal(new Set(selected.map(row => row.id)).size, tasks)
    assert.equal(selected.length, tasks * configuration.repeats)
    assert.deepEqual(totals(selected), summary.byAgent[agent], `${name}/${agent} totals differ`)
  }
  if (agents.length > 1) assert.deepEqual(pair(rows, agents[0], agents[1]), summary.headToHead)
  runs.set(name, rows)
  byReport[name] = { codeRevision, ...Object.fromEntries(agents.map(a => [a, sum(agentRows(rows, a), 'ok')])) }
}
const select = pattern => [...runs].filter(([name]) => pattern.test(name)).flatMap(([, rows]) => rows)
const all = select(/./)
assert.equal(all.length, 1312)
const local = select(/^(?:local-|qwen4-)/)
const hosted = select(/-hosted$/)
const comparators = [...hosted, ...select(/^comparator-full-/)]
const main = [...select(/^qwen4-/), ...hosted]
const natural = [...local, ...hosted]
const quant = JSON.parse(blob('docs/evidence/quantization-latest.json'))
const groups = rows => new Set(rows.map(row => JSON.stringify([row.model, row.digest, row.quant, row.agent])))
assert.equal(groups(natural).size, quant.groups.length)
const remaining = groups(natural)
for (const { model, digest, quantization, agent, ...actual } of quant.groups) {
  assert(remaining.delete(JSON.stringify([model, digest, quantization, agent])))
  const rows = natural.filter(r => r.model === model && r.digest === digest && r.quant === quantization && r.agent === agent)
  const { tasks, ...stats } = totals(rows)
  const categories = {}
  for (const row of rows) {
    const bucket = categories[row.category] ??= { attempts: 0, passed: 0 }
    bucket.attempts++
    bucket.passed += Number(row.ok)
  }
  // The quantization export alone rounds success to four decimals.
  assert.deepEqual({ attempts: tasks, ...stats, successRate: Number(stats.successRate.toFixed(4)), categories }, actual)
}
assert.deepEqual(quant.summary, {
  groups: quant.groups.length, models: new Set(natural.map(row => row.model)).size,
  quantizations: [...new Set(natural.map(row => row.quant))].sort(), attempts: natural.length, passed: sum(natural, 'ok')
})

const stats = rows => Object.fromEntries([...new Set(rows.map(r => r.agent))].map(agent => [agent, totals(agentRows(rows, agent))]))
const summary = rows => ({ byAgent: stats(rows), pairs: Object.keys(stats(rows)).filter(a => a !== 'vibecode2').map(a => pair(rows, 'vibecode2', a)) })
const challenge = select(/^adversarial-/)
const withGuidance = select(/^ab-.*-with$/)
const withoutGuidance = select(/^ab-.*-without$/)
const comparison = pair([...withGuidance, ...withoutGuidance.map(row => ({ ...row, agent: 'without' }))], 'vibecode2', 'without')
const flipped = withGuidance.filter(a => withoutGuidance.some(b => key(a) === key(b) && a.ok !== b.ok)).map(row => [row.id, row.attempt])
const nonStops = rows => agentRows(rows, 'vibecode2').filter(row => row.ok && row.finishReason !== 'stop')
  .map(row => [row.model, row.id, row.attempt, row.finishReason.split(' ')[0]])
console.log(JSON.stringify({
  revision, engine, rows: all.length, byReport, main: summary(main), local: summary(local), hosted: summary(comparators),
  earlyComparators: summary(select(/^comparators-/)), abnormalPasses: nonStops(hosted),
  challenge: { controls: stats(challenge.filter(row => !row.id.startsWith('live-adv-'))),
    adversarial: stats(challenge.filter(row => row.id.startsWith('live-adv-'))), abnormalPasses: nonStops(challenge) },
  ab: { with: totals(withGuidance), without: totals(withoutGuidance), comparison, flipped, abnormalPasses: nonStops(withGuidance) },
  quantization: quant.summary
}, null, 2))
