import { expect, it } from 'vitest'
import { comparePromptAB, renderPromptABMarkdown } from '../scripts/benchmark/prompt-ab-lib.mjs'

const makeReport = (outcomes: boolean[], tokens = 100) => ({
  results: outcomes.map((ok, index) => ({
    id: `task-${index}`,
    ok,
    wallMs: 100,
    steps: 2,
    toolCalls: 1,
    toolErrors: ok ? 0 : 1,
    tokensInput: tokens,
    tokensOutput: 0
  }))
})

it('keeps guidance when it improves accuracy and removes it when the variant clearly wins', () => {
  const keep = comparePromptAB(makeReport([true, true, false, true]), makeReport([true, false, false, false]))
  expect(keep.decision).toBe('keep-guidance')
  expect(keep.deltaSuccessPoints).toBe(-50)
  expect(keep.flippedTasks).toEqual(['task-1', 'task-3'])

  const remove = comparePromptAB(makeReport([true, false, false, false]), makeReport([true, true, true, false]))
  expect(remove.decision).toBe('remove-guidance')
  expect(renderPromptABMarkdown(remove)).toContain('remove-guidance')

  const noise = comparePromptAB(makeReport([true, false, true, false], 200), makeReport([true, false, true, false], 100))
  expect(noise.decision).toBe('neutral')
  expect(comparePromptAB(makeReport([true]), makeReport([true, false])).decision).toBe('insufficient-data')
})

it('compares repeated attempts by agent, id and repeat even if the final repeat agrees', () => {
  const rows = [true, false, true].map((ok, i) => ({ agent: 'vibecode2', id: 'run', attempt: i + 1, ok }))
  const report = comparePromptAB({ results: rows }, { results: rows.map(row => ({ ...row, ok: true })).reverse() })
  expect(report.flippedTasks).toEqual(['vibecode2/run #2'])
  expect(Object.keys(report.baseline.byTask)).toHaveLength(3)
  for (const change of [{ attempt: 1 }, { id: 'other' }, { agent: 'other' }]) {
    const other = rows.map((row, i) => (i === 1 ? { ...row, ...change } : row))
    expect(comparePromptAB({ results: rows }, { results: other })).toMatchObject({
      decision: 'insufficient-data', deltaSuccessPoints: null, flippedTasks: []
    })
  }
  const a = { results: rows, target: { model: 'a' }, configuration: { familyGuidanceEnabled: true } }
  expect(comparePromptAB(a, a).decision).toBe('insufficient-data')
  expect(comparePromptAB(a, { ...a, target: { model: 'b' }, configuration: { familyGuidanceEnabled: false } }).decision).toBe('insufficient-data')
})
