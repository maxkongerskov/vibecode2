import { expect, it } from 'vitest'
import {
  COMPACTION_METHODS,
  compactWithMethod,
  conversationTokens,
  createCompactionFixture,
  renderCompactionMarkdown,
  runCompactionBenchmark
} from '../scripts/benchmark/compaction-lib.mjs'

it('the tagged-line proxy retains the fixture labels and keeps recent context in budget', () => {
  const fixture = createCompactionFixture({ turns: 28, filler: 4000 })
  const result = compactWithMethod('background-summary', fixture.messages, {
    facts: fixture.facts,
    windowTokens: 8192
  })
  expect(result.triggered).toBe(true)
  expect(result.windowCompliant).toBe(true)
  expect(result.factsRetained).toBe(result.factsTotal)
  expect(result.missingFacts).toEqual([])
  expect(result.recentMarkerRetained).toBe(true)
  expect(result.reductionRatio).toBeGreaterThan(0.5)
  expect(result.retainedTokens).toBeLessThanOrEqual(8192)
})

it('changing the grading key cannot change summary size or rescue an omitted fact', () => {
  const fixture = createCompactionFixture()
  fixture.messages[0].content = `${'detail '.repeat(100)}unlabelled missing fact`
  for (const method of ['background-summary', 'opencode-like-reference']) {
    const first = compactWithMethod(method, fixture.messages, { windowTokens: 8192, facts: fixture.facts })
    const second = compactWithMethod(method, fixture.messages, { windowTokens: 8192, facts: ['unlabelled missing fact'] })
    expect(second.summaryTokens).toBe(first.summaryTokens)
    expect(second.factsCoverage).toBe(0)
  }
})

it('compares all strategies deterministically and never invents window violations', () => {
  const a = runCompactionBenchmark()
  const b = runCompactionBenchmark()
  expect(a).toEqual(b)
  expect(a.rows).toHaveLength(4 * COMPACTION_METHODS.length)
  expect(a.rows.every((row) => row.windowCompliant)).toBe(true)
  expect(a.summary.byMethod['background-summary'].avgFactsCoverage).toBeGreaterThan(
    a.summary.byMethod['full-replace-truncate'].avgFactsCoverage
  )
  expect(a.summary.byMethod['background-summary'].avgFactsCoverage).toBeGreaterThanOrEqual(
    a.summary.byMethod['extractive-old'].avgFactsCoverage
  )
  const markdown = renderCompactionMarkdown(a)
  expect(markdown).toContain('background-summary')
  expect(markdown).toContain('Window compliant')
  expect(conversationTokens(createCompactionFixture().messages)).toBeGreaterThan(4096)
})
