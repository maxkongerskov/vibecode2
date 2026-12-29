// Context inspector: the circular trigger below the composer and the popover that breaks
// the latest reported prompt into real categories from the exact engine history. Unknown
// windows stay unknown; estimates are anchored to server-reported usage when available.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Composer, ContextButton, ContextDonut, ContextPopover, ContextRing } from '@modules/composer'
import {
  contextCategories,
  contextView,
  estimateTokens,
  formatCompactedAgo,
  formatContextCount,
  type ContextSource
} from '@modules/instrument'
import { DEFAULT_MODES } from '@modules/modes'

const HISTORY = JSON.stringify([
  { role: 'user', content: 'x'.repeat(40) },
  {
    role: 'assistant',
    content: 'y'.repeat(20),
    reasoningContent: 'z'.repeat(8),
    toolCalls: [{ id: 'c1', name: 'read_file', arguments: 'a'.repeat(16) }]
  },
  { role: 'tool', content: 't'.repeat(12) }
])

const SOURCE: ContextSource = { lastPromptTokens: 100, contextLength: 1000, lastCompactedAtMs: null }

describe('context breakdown math', () => {
  it('estimates tokens with ceil(chars ÷ 4)', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens(undefined)).toBe(0)
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('abcde')).toBe(2)
  })

  it('reads real categories from the exact engine ChatMessage history', () => {
    expect(contextCategories(null)).toEqual([])
    expect(contextCategories('not json')).toEqual([])
    expect(contextCategories(JSON.stringify({ role: 'user' }))).toEqual([])
    const categories = contextCategories(HISTORY)
    expect(categories.map((category) => [category.id, category.tokens])).toEqual([
      ['user', 10],
      ['assistant', 5],
      ['reasoning', 2],
      ['tools', 3],
      ['tool_calls', 7]
    ])
    expect(categories.find((category) => category.id === 'user')?.detail).toBe('1 message')
    expect(categories.find((category) => category.id === 'tools')?.detail).toBe('1 result')
    expect(categories.find((category) => category.id === 'tool_calls')?.detail).toBe('1 call')
  })

  it('anchors to reported prompt usage and shows the engine overhead as system + tools', () => {
    const view = contextView(SOURCE, HISTORY)
    expect(view.usedTokens).toBe(100)
    expect(view.windowTokens).toBe(1000)
    expect(view.fraction).toBeCloseTo(0.1)
    expect(view.percent).toBe(10)
    expect(view.freeTokens).toBe(900)
    expect(view.estimated).toBe(false)
    expect(view.categories.reduce((sum, category) => sum + category.tokens, 0)).toBe(100)
    expect(view.categories[0]).toMatchObject({
      id: 'system',
      label: 'System prompt & tools',
      tokens: 73
    })
  })

  it('scales the estimate down when it overcounts the reported total', () => {
    const view = contextView({ ...SOURCE, lastPromptTokens: 20 }, HISTORY)
    expect(view.usedTokens).toBe(20)
    expect(view.categories.reduce((sum, category) => sum + category.tokens, 0)).toBe(20)
    expect(view.categories.some((category) => category.id === 'system')).toBe(false)
  })

  it('falls back to the history estimate when no usage has been reported', () => {
    const view = contextView({ ...SOURCE, lastPromptTokens: 0 }, HISTORY)
    expect(view.usedTokens).toBe(27)
    expect(view.estimated).toBe(true)
    expect(view.percent).toBe(3)
    expect(view.freeTokens).toBe(973)
  })

  it('counts only the active suffix after a manual compaction boundary', () => {
    const compacted = JSON.stringify([
      { role: 'user', content: 'old '.repeat(200) },
      { role: 'assistant', content: 'old answer' },
      { role: 'system', content: '[Compacted: earlier work]' },
      { role: 'user', content: 'x'.repeat(40) },
      { role: 'assistant', content: 'y'.repeat(20) }
    ])
    const view = contextView({ ...SOURCE, lastPromptTokens: 0, lastCompactedAtMs: 500 }, compacted)
    expect(view.messageCount).toBe(3)
    expect(view.categories.map((category) => [category.id, category.tokens])).toEqual([
      ['user', 10],
      ['assistant', 5],
      ['system', estimateTokens('[Compacted: earlier work]')]
    ])
    expect(view.estimated).toBe(true)
    expect(view.lastCompactedAtMs).toBe(500)
  })

  it('never invents a context window', () => {
    const view = contextView({ ...SOURCE, contextLength: null }, HISTORY)
    expect(view.windowTokens).toBeNull()
    expect(view.fraction).toBeNull()
    expect(view.percent).toBeNull()
    expect(view.freeTokens).toBeNull()
    expect(view.usedTokens).toBe(100)
  })

  it('formats counts and compacted ages for the popover', () => {
    expect(formatContextCount(41)).toBe('41')
    expect(formatContextCount(1234)).toBe('1.2K')
    expect(formatContextCount(41_200)).toBe('41.2K')
    expect(formatContextCount(67_400)).toBe('67.4K')
    expect(formatContextCount(200_000)).toBe('200K')
    expect(formatContextCount(1_500_000)).toBe('1.5M')
    expect(formatCompactedAgo(1000, 1000)).toBe('just now')
    expect(formatCompactedAgo(0, 12 * 60_000)).toBe('12m ago')
    expect(formatCompactedAgo(0, 60 * 60_000)).toBe('1 hour ago')
    expect(formatCompactedAgo(0, 4 * 60 * 60_000)).toBe('4 hours ago')
    expect(formatCompactedAgo(0, 2 * 24 * 60 * 60_000)).toBe('2 days ago')
  })
})

describe('context surfaces (SSR)', () => {
  it('renders the circular trigger with a percentage aria-label', () => {
    const view = contextView(SOURCE, HISTORY)
    const ring = renderToStaticMarkup(createElement(ContextRing, { view }))
    expect(ring).toContain('vc-context-ring')
    expect(ring).toContain('vc-context-ring__progress')
    expect(ring).not.toContain('vc-context-ring--warn')

    const button = renderToStaticMarkup(createElement(ContextButton, { view }))
    expect(button).toContain('data-testid="context-button"')
    expect(button).toContain('aria-label="Context usage: 10% used, 100 of 1K tokens"')
    expect(button).toContain('aria-expanded="false"')
    expect(button).not.toContain('data-testid="context-popover"')
  })

  it('renders the donut and breakdown rows with free space', () => {
    const view = contextView({ ...SOURCE, lastCompactedAtMs: 0 }, HISTORY)
    const donut = renderToStaticMarkup(createElement(ContextDonut, { view }))
    expect(donut).toContain('vc-context-donut')
    expect(donut).toContain('vc-context-donut__seg--user')
    expect(donut).toContain('vc-context-donut__seg--system')
    expect(donut).toContain('>10%<')

    const popover = renderToStaticMarkup(createElement(ContextPopover, { view, nowMs: 4 * 60 * 60_000 }))
    expect(popover).toContain('data-testid="context-popover"')
    expect(popover).toContain('Context')
    expect(popover).toContain('10% used')
    expect(popover).toContain('100 / 1K')
    expect(popover).toContain('Your messages')
    expect(popover).toContain('System prompt &amp; tools')
    expect(popover).toContain('Free space')
    expect(popover).toContain('Compacted 4 hours ago')
    expect(popover).toContain('data-category="free"')
  })

  it('explains an unknown window instead of inventing a percentage', () => {
    const view = contextView({ ...SOURCE, contextLength: null }, HISTORY)
    const popover = renderToStaticMarkup(createElement(ContextPopover, { view }))
    expect(popover).toContain('Context window unknown')
    expect(popover).toContain('100 tokens in the latest prompt')
    expect(popover).not.toContain('Free space')
    expect(popover).toContain('Set a context window for this model in Settings')
  })

  it('offers Compact now at the bottom of the popover once there is enough history', () => {
    const shortView = contextView(SOURCE, HISTORY)
    const disabled = renderToStaticMarkup(createElement(ContextPopover, { view: shortView, onCompact: () => undefined }))
    expect(disabled).toContain('data-testid="context-compact"')
    expect(disabled).toContain('Compact now')
    expect(disabled).toContain('disabled=""')
    expect(disabled).toContain('A few more messages are needed before compacting.')

    const longHistory = JSON.stringify(
      Array.from({ length: 8 }, (_, index) => ({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: 'message '.repeat(10)
      }))
    )
    const longView = contextView(SOURCE, longHistory)
    expect(longView.messageCount).toBe(8)
    const enabled = renderToStaticMarkup(createElement(ContextPopover, { view: longView, onCompact: () => undefined }))
    expect(enabled).toContain('Compact now')
    expect(enabled).not.toContain('disabled=""')
    expect(enabled).toContain('Summarize older messages and keep the recent turns.')

    const busy = renderToStaticMarkup(
      createElement(ContextPopover, { view: longView, compacting: true, onCompact: () => undefined })
    )
    expect(busy).toContain('Compacting…')
    expect(busy).toContain('disabled=""')
  })

  it('shows the button in the composer meta strip only when context is supplied', () => {
    const base = {
      value: '',
      onChange: () => undefined,
      onSubmit: () => undefined,
      busy: false,
      modes: DEFAULT_MODES,
      onModesChange: () => undefined,
      capability: null,
      models: [],
      activeModelId: null
    }
    const without = renderToStaticMarkup(createElement(Composer, base))
    expect(without).not.toContain('data-testid="context-button"')
    const withContext = renderToStaticMarkup(createElement(Composer, { ...base, context: contextView(SOURCE, HISTORY) }))
    expect(withContext).toContain('data-testid="context-button"')
  })
})
