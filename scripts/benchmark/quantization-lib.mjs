// Quantization-aware evaluation aggregation. Reads opt-in live/cross-agent JSON reports
// (or deterministic fixtures in tests) and groups outcomes by model, quantization and
// model digest. Pure: never reads secrets or contacts a server.

export function resultQuantization(row, report = {}) {
  return (
    row.quantization ??
    report.configuration?.quantization ??
    report.quantization ??
    'unknown'
  )
}

export function resultModel(row, report = {}) {
  return row.model ?? report.configuration?.model ?? report.target?.model ?? 'unknown'
}

export function resultDigest(row, report = {}) {
  return row.modelDigest ?? report.configuration?.modelDigest ?? report.modelDigest ?? 'unspecified'
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
}

function summarize(rows) {
  const attempts = rows.length
  const passed = rows.filter((row) => row.ok === true).length
  const categories = {}
  for (const row of rows) {
    const category = row.category ?? 'uncategorized'
    const entry = categories[category] ?? { attempts: 0, passed: 0 }
    entry.attempts += 1
    if (row.ok === true) entry.passed += 1
    categories[category] = entry
  }
  return {
    attempts,
    passed,
    failed: attempts - passed,
    successRate: attempts ? Number((passed / attempts).toFixed(4)) : 0,
    avgWallMs: Math.round(average(rows.map((row) => Number(row.wallMs) || 0))),
    avgSteps: Number(average(rows.map((row) => Number(row.steps) || 0)).toFixed(2)),
    toolCalls: rows.reduce((sum, row) => sum + (Number(row.toolCalls) || 0), 0),
    toolErrors: rows.reduce((sum, row) => sum + (Number(row.toolErrors) || 0), 0),
    tokensInput: rows.reduce((sum, row) => sum + (Number(row.tokensInput) || 0), 0),
    tokensOutput: rows.reduce((sum, row) => sum + (Number(row.tokensOutput) || 0), 0),
    categories
  }
}

/** Aggregate one or more report objects into model × quantization × digest × agent groups. */
export function aggregateQuantizationReports(reports, { source } = {}) {
  const groups = new Map()
  for (const report of reports) {
    for (const row of report.results ?? []) {
      const model = resultModel(row, report)
      const quantization = resultQuantization(row, report)
      const digest = resultDigest(row, report)
      const agent = row.agent ?? report.agent ?? report.mode ?? 'vibecode2'
      const key = `${model}\0${quantization}\0${digest}\0${agent}`
      const entry = groups.get(key) ?? { model, quantization, digest, agent, rows: [] }
      entry.rows.push(row)
      groups.set(key, entry)
    }
  }
  const entries = [...groups.values()]
    .map((entry) => ({
      model: entry.model,
      quantization: entry.quantization,
      digest: entry.digest,
      agent: entry.agent,
      ...summarize(entry.rows)
    }))
    .sort(
      (a, b) =>
        a.model.localeCompare(b.model) ||
        a.quantization.localeCompare(b.quantization) ||
        a.agent.localeCompare(b.agent)
    )
  return {
    version: 1,
    kind: 'quantization-report',
    source: source ?? 'provided-reports',
    generatedAt: new Date().toISOString(),
    groups: entries,
    summary: {
      groups: entries.length,
      models: new Set(entries.map((entry) => entry.model)).size,
      quantizations: [...new Set(entries.map((entry) => entry.quantization))].sort(),
      attempts: entries.reduce((sum, entry) => sum + entry.attempts, 0),
      passed: entries.reduce((sum, entry) => sum + entry.passed, 0)
    }
  }
}

export function renderQuantizationMarkdown(report) {
  const lines = [
    '# Quantization-aware evaluation report',
    '',
    `Source: ${report.source} · groups ${report.summary.groups} · models ${report.summary.models} · quantizations ${report.summary.quantizations.join(', ') || 'none'} · attempts ${report.summary.attempts}`,
    '',
    '| Model | Quantization | Digest | Agent | Attempts | Passed | Success | Avg steps | Tool errors | Avg wall ms |',
    '|---|---|---|---|---:|---:|---:|---:|---:|---:|'
  ]
  for (const group of report.groups) {
    lines.push(
      `| ${group.model} | ${group.quantization} | ${group.digest} | ${group.agent} | ${group.attempts} | ${group.passed} | ${(group.successRate * 100).toFixed(1)}% | ${group.avgSteps} | ${group.toolErrors} | ${group.avgWallMs} |`
    )
  }
  lines.push('', '## Category breakdown', '', '| Model | Quantization | Agent | Category | Passed / Attempts |', '|---|---|---|---|---:|')
  for (const group of report.groups) {
    for (const [category, stats] of Object.entries(group.categories)) {
      lines.push(`| ${group.model} | ${group.quantization} | ${group.agent} | ${category} | ${stats.passed}/${stats.attempts} |`)
    }
  }
  lines.push('', 'All data comes from explicit opt-in benchmark reports; no telemetry or server keys are included.')
  return `${lines.join('\n')}\n`
}

/** Deterministic offline fixture used by tests and as a report schema example. */
export function offlineQuantizationFixtureReports() {
  const rows = []
  for (const [quantization, digest, passEvery] of [
    ['Q4_K_M', 'sha256:q4fixture', 2],
    ['Q5_K_M', 'sha256:q5fixture', 3],
    ['Q8_0', 'sha256:q8fixture', 4],
    ['MLX-4bit', 'sha256:mlxfixture', 4]
  ]) {
    for (let index = 0; index < 6; index += 1) {
      rows.push({
        agent: 'vibecode2',
        model: 'qwen3-8b',
        quantization,
        modelDigest: digest,
        id: `fixture-task-${index}`,
        category: index < 2 ? 'read_fix_verify' : index < 4 ? 'multi_file' : 'context',
        ok: (index + passEvery) % passEvery !== 0,
        wallMs: 900 + index * 100,
        steps: 2 + (index % 3),
        toolCalls: 1 + (index % 2),
        toolErrors: index % 4 === 0 ? 1 : 0,
        tokensInput: 500 + index * 50,
        tokensOutput: 80 + index * 5
      })
    }
  }
  return [
    {
      mode: 'live',
      target: { model: 'qwen3-8b' },
      configuration: { quantization: 'mixed-fixture', modelDigest: null },
      results: rows
    }
  ]
}
