// Prompt A/B comparison: compares a live benchmark report WITH family guidance against
// one WITHOUT family guidance (VIBECODE2_DISABLE_FAMILY_GUIDANCE=1).
import { isDeepStrictEqual } from 'node:util'

function attemptKey(row) {
  return JSON.stringify([row.agent ?? null, row.id, row.attempt ?? 1])
}

function attemptLabel(row) {
  return `${row.agent ? `${row.agent}/` : ''}${row.id}${row.attempt === undefined ? '' : ` #${row.attempt}`}`
}

function matchedAttempts(a, b) {
  const first = a.results ?? []
  const second = b.results ?? []
  if (!first.length || first.length !== second.length) return false
  for (const rows of [first, second]) {
    if (rows.some(row => !row.id || typeof row.ok !== 'boolean' || !Number.isInteger(row.attempt ?? 1) || (row.attempt ?? 1) < 1)) return false
  }
  const keys = new Set(first.map(attemptKey))
  if (keys.size !== first.length || !second.every(row => keys.delete(attemptKey(row)))) return false
  for (const [left, right, fields] of [
    [a, b, ['version', 'mode', 'codeRevision', 'agentCoreRevision']],
    [a.target, b.target, ['backendKind', 'baseURL', 'model', 'apiKeyConfigured']],
    [a.configuration, b.configuration, ['modelDigest', 'quantization', 'contextLength', 'parameterCountB', 'repeats', 'timeoutMs', 'concurrency']],
    [a.provenance, b.provenance, ['harnessSHA256', 'tasksSHA256', 'executableSHA256', 'trackedChanges']],
    [a.environment, b.environment, ['platform', 'release', 'arch', 'cpu', 'memoryBytes', 'node']]
  ]) {
    if (fields.some(key => !isDeepStrictEqual(left?.[key], right?.[key]))) return false
  }
  const enabled = a.configuration?.familyGuidanceEnabled
  const disabled = b.configuration?.familyGuidanceEnabled
  return (!(a.version >= 2) && enabled === undefined && disabled === undefined) || (enabled === true && disabled === false)
}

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
    byTask: Object.fromEntries(results.map((row) => [attemptLabel(row), row.ok === true]))
  }
}

export function comparePromptAB(withGuidance, withoutGuidance) {
  const baseline = reportOutcome(withGuidance)
  const variant = reportOutcome(withoutGuidance)
  const matched = matchedAttempts(withGuidance, withoutGuidance)
  const deltaPoints = matched ? (variant.passed - baseline.passed) / baseline.attempts : null
  let decision = 'insufficient-data'
  let reason = 'Both reports need the same unique agent, task and attempt keys, matching run settings and opposite guidance flags when recorded.'
  if (matched) {
    if (deltaPoints > 0.05) {
      decision = 'remove-guidance'
      reason = `Without guidance scored ${(deltaPoints * 100).toFixed(1)} points higher; remove or retune this family guidance.`
    } else if (deltaPoints < -0.05) {
      decision = 'keep-guidance'
      reason = `With guidance scored ${(-deltaPoints * 100).toFixed(1)} points higher; keep it.`
    } else {
      decision = 'neutral'
      reason = 'Accuracy is within the 5-point decision band. Repeat before changing guidance.'
    }
  }
  const outcomes = new Map((withoutGuidance.results ?? []).map(row => [attemptKey(row), row.ok]))
  const flipped = matched ? withGuidance.results.filter(row => row.ok !== outcomes.get(attemptKey(row))).map(attemptLabel) : []
  return {
    version: 2,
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
    `Flipped attempts: ${report.deltaSuccessPoints === null ? 'n/a' : report.flippedTasks.join(', ') || 'none'}`
  ]
  return `${lines.join('\n')}\n`
}
