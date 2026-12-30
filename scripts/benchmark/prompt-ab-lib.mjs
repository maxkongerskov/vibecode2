// Prompt A/B comparison: compares a live benchmark report WITH family guidance against
// one WITHOUT family guidance (VIBECODE2_DISABLE_FAMILY_GUIDANCE=1). A guidance line is
// kept only if removing it does not improve task accuracy; this avoids prompt folklore.

export function reportOutcome(report) {
  const results = report.results ?? []
  const attempts = results.length
  const passed = results.filter((row) => row.ok === true).length
  const toolErrors = results.reduce((sum, row) => sum + (Number(row.toolErrors) || 0), 0)
  const tokensInput = results.reduce((sum, row) => sum + (Number(row.tokensInput) || 0), 0)
  const tokensOutput = results.reduce((sum, row) => sum + (Number(row.tokensOutput) || 0), 0)
  const wallMs = results.reduce((sum, row) => sum + (Number(row.wallMs) || 0), 0)
  return {
    attempts,
    passed,
    successRate: attempts ? passed / attempts : 0,
    toolErrors,
    tokens: tokensInput + tokensOutput,
    wallMs,
    byTask: Object.fromEntries(results.map((row) => [row.id, row.ok === true]))
  }
}

export function comparePromptAB(withGuidance, withoutGuidance) {
  const baseline = reportOutcome(withGuidance)
  const variant = reportOutcome(withoutGuidance)
  const deltaPoints = variant.attempts && baseline.attempts
    ? variant.successRate - baseline.successRate
    : null
  let decision = 'insufficient-data'
  let reason = 'Both reports need matched attempts before deciding.'
  if (baseline.attempts > 0 && variant.attempts === baseline.attempts) {
    if (deltaPoints !== null && deltaPoints > 0.05) {
      decision = 'remove-guidance'
      reason = `Without guidance scored ${(deltaPoints * 100).toFixed(1)} points higher; remove or retune this family guidance.`
    } else if (deltaPoints !== null && deltaPoints < -0.05) {
      decision = 'keep-guidance'
      reason = `With guidance scored ${(-deltaPoints * 100).toFixed(1)} points higher; keep it.`
    } else {
      decision = baseline.tokens <= variant.tokens ? 'keep-guidance' : 'neutral'
      reason = 'Accuracy is within the 5-point noise band; keep the lower-token variant and re-run if needed.'
    }
  }
  const flipped = Object.keys(baseline.byTask).filter(
    (id) => baseline.byTask[id] !== undefined && variant.byTask[id] !== undefined && baseline.byTask[id] !== variant.byTask[id]
  )
  return {
    version: 1,
    kind: 'prompt-ab',
    baseline,
    variant,
    deltaSuccessPoints: deltaPoints === null ? null : Number((deltaPoints * 100).toFixed(1)),
    decision,
    reason,
    flippedTasks: flipped
  }
}

export function renderPromptABMarkdown(report) {
  const lines = [
    '# Family prompt guidance A/B',
    '',
    `Decision: **${report.decision}** — ${report.reason}`,
    '',
    '| Variant | Attempts | Passed | Success | Tool errors | Tokens | Wall ms |',
    '|---|---:|---:|---:|---:|---:|---:|',
    `| with guidance | ${report.baseline.attempts} | ${report.baseline.passed} | ${(report.baseline.successRate * 100).toFixed(1)}% | ${report.baseline.toolErrors} | ${report.baseline.tokens} | ${report.baseline.wallMs} |`,
    `| without guidance | ${report.variant.attempts} | ${report.variant.passed} | ${(report.variant.successRate * 100).toFixed(1)}% | ${report.variant.toolErrors} | ${report.variant.tokens} | ${report.variant.wallMs} |`,
    '',
    `Delta success points (without − with): ${report.deltaSuccessPoints ?? 'n/a'}`,
    `Flipped tasks: ${report.flippedTasks.join(', ') || 'none'}`
  ]
  return `${lines.join('\n')}\n`
}
