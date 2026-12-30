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
