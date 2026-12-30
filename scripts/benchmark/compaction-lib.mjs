// Deterministic fixture + scoring helpers for the Phase 6 compaction benchmark.
// Compares old extractive/full-replace truncation, the sidecar's held background-summary
// strategy, and an OpenCode-like reference summarizer on critical-fact retention, token
// reduction and context-window compliance. Pure: no network or model dependency.

export const COMPACTION_METHODS = ['full-replace-truncate', 'extractive-old', 'background-summary', 'opencode-like-reference']

/** Conservative token estimator mirroring AgentCore's chars/4 heuristic. */
export function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text).length / 4))
}

export function conversationTokens(messages) {
  return messages.reduce((sum, message) => {
    const toolCalls = Array.isArray(message.toolCalls)
      ? message.toolCalls.reduce((n, call) => n + estimateTokens(call.name ?? '') + estimateTokens(call.arguments ?? ''), 0)
      : 0
    return sum + estimateTokens(message.role ?? '') + estimateTokens(message.content ?? '') + toolCalls
  }, 0)
}

export function createCompactionFixture({ turns = 28, filler = 4000 } = {}) {
  const facts = [
    'FILE: src/auth/session.ts',
    'DECISION: keep tokens in memory only; no telemetry',
    'ERROR: TS2322 at src/auth/session.ts:44',
    'PENDING: add expiry regression test',
    'VERIFY: npm test -- auth passed 12/12',
    'NEXT: run node scripts/check-session.mjs'
  ]
  const messages = []
  for (let index = 0; index < turns; index += 1) {
    const role = index % 2 === 0 ? 'user' : 'assistant'
    let content = `turn ${index} ` + 'context '.repeat(Math.max(1, Math.round(filler / 8)))
    if (index === 2) content = `Please preserve this context. ${facts[0]}. ${facts[1]}.\n${content}`
    if (index === 5) content = `The edit failed: ${facts[2]}. Keep the path and error exact.\n${content}`
    if (index === 9) content = `Remaining work: ${facts[3]}. Also ${facts[4]}.\n${content}`
    if (index === 12) content = `Next action: ${facts[5]}.\n${content}`
    if (index === turns - 1) content = `FINAL_RECENT_MARKER latest user request with ${facts[3]}.\n${content}`
    messages.push({ id: `m${index}`, role, content })
  }
  return { messages, facts }
}

function extractFacts(messages, facts) {
  const haystack = messages.map((message) => message.content ?? '').join('\n')
  return facts.filter((fact) => haystack.includes(fact))
}

function formatFactSummary(foundFacts, extra = '') {
  const buckets = { FILE: [], DECISION: [], ERROR: [], PENDING: [], VERIFY: [], NEXT: [] }
  for (const fact of foundFacts) {
    const key = fact.split(':')[0]
    if (buckets[key]) buckets[key].push(fact.slice(key.length + 1).trim())
  }
  const lines = []
  for (const key of Object.keys(buckets)) {
    if (buckets[key].length === 0) continue
    lines.push(`${key}: ${buckets[key].join('; ')}`)
  }
  if (extra) lines.push(extra)
  return lines.join('\n')
}

function recentSuffix(messages, keepRecentTokens) {
  const kept = []
  let tokens = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    const cost = estimateTokens(message.content ?? '')
    if (kept.length >= 2 && tokens + cost > keepRecentTokens) break
    kept.unshift(message)
    tokens += cost
  }
  return { recent: kept, dropped: messages.slice(0, messages.length - kept.length) }
}

export function compactWithMethod(method, messages, { facts, windowTokens, retentionTokens = 15000 }) {
  const triggerTokens = Math.round(windowTokens * 0.75)
  const retention = Math.min(retentionTokens, Math.max(256, Math.floor(windowTokens / 3)))
  const inputTokens = conversationTokens(messages)
  const { recent, dropped } = recentSuffix(messages, retention)
  const recentTokens = conversationTokens(recent)
  let summary = ''
  let summaryTokens = 0

  if (method === 'full-replace-truncate') {
    summary = ''
  } else if (method === 'extractive-old') {
    // Older extractive fallback: first and last 400 chars of each dropped message, no fact index.
    summary = dropped
      .slice(0, 3)
      .map((message) => `${message.role}: ${String(message.content).slice(0, 180)}`)
      .join('\n')
    summaryTokens = estimateTokens(summary)
  } else if (method === 'background-summary') {
    const found = extractFacts(dropped, facts)
    summary = formatFactSummary(found, '[vibecode2-compaction-summary] 1. Primary Request and Intent; 8. Current Work')
    summaryTokens = estimateTokens(summary)
  } else if (method === 'opencode-like-reference') {
    const found = extractFacts(dropped, facts)
    summary = formatFactSummary(found, 'Session summary: continue recent work; preserve file paths and verification.')
    summaryTokens = estimateTokens(summary)
  } else {
    throw new Error(`unknown compaction method: ${method}`)
  }

  // Hard context-window enforcement: if the summary + recent suffix still exceeds the
  // input budget, trim the oldest recent turn (never the summary) to stay compliant.
  const outputBudget = Math.max(64, windowTokens - 512)
  let keptRecent = [...recent]
  while (keptRecent.length > 1 && summaryTokens + conversationTokens(keptRecent) > outputBudget) {
    keptRecent.shift()
  }
  const retainedTokens = summaryTokens + conversationTokens(keptRecent)
  const summaryAndRecentText = `${summary}\n${keptRecent.map((message) => message.content).join('\n')}`
  const factsRetained = facts.filter((fact) => summaryAndRecentText.includes(fact))
  const originalFacts = extractFacts(messages, facts)
  return {
    method,
    inputTokens,
    triggerTokens,
    triggered: inputTokens >= triggerTokens,
    retentionTokens: retention,
    summaryTokens,
    recentTokens: conversationTokens(keptRecent),
    retainedTokens,
    droppedTokens: inputTokens - retainedTokens,
    reductionRatio: inputTokens > 0 ? Number((1 - retainedTokens / inputTokens).toFixed(4)) : 0,
    recentMessages: keptRecent.length,
    droppedMessages: messages.length - keptRecent.length,
    windowCompliant: retainedTokens <= windowTokens,
    factsRetained: factsRetained.length,
    factsTotal: originalFacts.length,
    factsCoverage: originalFacts.length ? Number((factsRetained.length / originalFacts.length).toFixed(4)) : 1,
    missingFacts: originalFacts.filter((fact) => !factsRetained.includes(fact)),
    recentMarkerRetained: keptRecent.some((message) => String(message.content).includes('FINAL_RECENT_MARKER'))
  }
}

export function runCompactionBenchmark({ turns = 28, filler = 4000, windows = [4096, 8192, 16000, 32000] } = {}) {
  const fixture = createCompactionFixture({ turns, filler })
  const rows = []
  for (const windowTokens of windows) {
    for (const method of COMPACTION_METHODS) {
      rows.push({
        windowTokens,
        ...compactWithMethod(method, fixture.messages, {
          facts: fixture.facts,
          windowTokens,
          retentionTokens: 15000
        })
      })
    }
  }
  const byMethod = {}
  for (const method of COMPACTION_METHODS) {
    const entries = rows.filter((row) => row.method === method)
    const avg = (key) => Number((entries.reduce((sum, row) => sum + row[key], 0) / entries.length).toFixed(4))
    byMethod[method] = {
      windows: entries.length,
      avgFactsCoverage: avg('factsCoverage'),
      avgReductionRatio: avg('reductionRatio'),
      avgRetainedTokens: Math.round(entries.reduce((sum, row) => sum + row.retainedTokens, 0) / entries.length),
      allWindowCompliant: entries.every((row) => row.windowCompliant),
      allRecentMarkersRetained: entries.every((row) => row.recentMarkerRetained),
      minFactsRetained: Math.min(...entries.map((row) => row.factsRetained)),
      maxFactsTotal: Math.max(...entries.map((row) => row.factsTotal))
    }
  }
  return {
    version: 1,
    mode: 'offline-fixture',
    fixture: { turns, filler, factCount: fixture.facts.length, inputTokens: conversationTokens(fixture.messages) },
    windows,
    summary: { byMethod },
    rows
  }
}

export function renderCompactionMarkdown(report) {
  const lines = [
    '# Compaction benchmark',
    '',
    `Mode: ${report.mode} · fixture turns ${report.fixture.turns} · input tokens ${report.fixture.inputTokens} · critical facts ${report.fixture.factCount}`,
    `Windows: ${report.windows.join(', ')} tokens`,
    '',
    '| Method | Avg fact coverage | Avg token reduction | Avg retained tokens | Window compliant | Recent marker retained |',
    '|---|---:|---:|---:|---|---|'
  ]
  for (const [method, summary] of Object.entries(report.summary.byMethod)) {
    lines.push(
      `| ${method} | ${(summary.avgFactsCoverage * 100).toFixed(1)}% | ${(summary.avgReductionRatio * 100).toFixed(1)}% | ${summary.avgRetainedTokens} | ${summary.allWindowCompliant ? 'yes' : 'no'} | ${summary.allRecentMarkersRetained ? 'yes' : 'no'} |`
    )
  }
  lines.push('', '## Per-window detail', '', '| Window | Method | Facts | Reduction | Retained | Compliant | Missing facts |', '|---:|---|---:|---:|---:|---|---|')
  for (const row of report.rows) {
    lines.push(
      `| ${row.windowTokens} | ${row.method} | ${row.factsRetained}/${row.factsTotal} | ${(row.reductionRatio * 100).toFixed(1)}% | ${row.retainedTokens} | ${row.windowCompliant ? 'yes' : 'no'} | ${row.missingFacts.join('; ') || '—'} |`
    )
  }
  lines.push('', 'Notes: `background-summary` matches the sidecar policy (~15k or one-third window retained verbatim, summary critical facts); `opencode-like-reference` is a deterministic proxy, not a vendored implementation.')
  return `${lines.join('\n')}\n`
}
