import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { kindOf, parseServerLine, type EventMessage } from '@modules/protocol'
import {
  answerQuestion,
  applyEvent,
  decideApproval,
  effectiveVerbosity,
  emptyTranscript,
  hydrateTranscript,
  formatDuration,
  formatTokens,
  highlight,
  isBlockHidden,
  Markdown,
  parseMarkdown,
  tidyEngineText,
  parseUnifiedDiff,
  diffStats,
  replayEvents,
  Transcript,
  turnCopyText,
  type ApprovalBlock,
  type AssistantBlock,
  type QuestionBlock,
  type ThinkingBlock,
  type ToolBlock,
  type TranscriptState
} from '@modules/transcript'

const fixturesDir = join(__dirname, '..', 'fixtures', 'transcripts')

function loadFixture(name: string): EventMessage[] {
  const raw = readFileSync(join(fixturesDir, `${name}.jsonl`), 'utf8')
  const events: EventMessage[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const message = parseServerLine(trimmed)
    if (kindOf(message) === 'event') events.push(message as EventMessage)
  }
  return events
}

function replayFixture(name: string, stepMs = 700): TranscriptState {
  return replayEvents(loadFixture(name), (_event, index) => index * stepMs)
}

function render(state: TranscriptState, view: { verbose: 'quiet' | 'standard' | 'verbose'; focus: boolean }): string {
  return renderToStaticMarkup(createElement(Transcript, { state, view }))
}

describe('transcript block model', () => {
  it('folds the text-turn fixture into user, assistant prose, and a footer with the fixture usage', () => {
    const events = loadFixture('text-turn')
    const state = replayFixture('text-turn')
    const kinds = state.blocks.map((block) => block.kind)
    expect(kinds).toEqual(['user', 'assistant', 'info', 'footer'])

    const usage = events.filter((event) => event.type === 'usage')
    const prompt = usage.reduce((sum, event) => sum + (event.type === 'usage' ? event.promptTokens : 0), 0)
    const completion = usage.reduce((sum, event) => sum + (event.type === 'usage' ? event.completionTokens : 0), 0)
    const footer = state.blocks.at(-1)
    expect(footer?.kind).toBe('footer')
    if (footer?.kind === 'footer') {
      expect(footer.promptTokens).toBe(prompt)
      expect(footer.completionTokens).toBe(completion)
      expect(footer.reason).toBe('stop')
      expect(footer.durationMs).toBe((events.length - 1) * 700)
    }
    const assistant = state.blocks.find((block) => block.kind === 'assistant') as AssistantBlock
    expect(assistant.content).toBe('Hello from the mock model.')
    expect(assistant.streaming).toBe(false)
  })

  it('streams text and thinking incrementally while earlier blocks keep their identity', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = applyEvent(state, { type: 'message.user', id: 'u1', content: 'Hi', timestamp: '2026-12-28T10:00:00Z' }, 10)
    const userBlock = state.blocks[0]
    state = applyEvent(state, { type: 'thinking.delta', text: 'Let me ' }, 20)
    state = applyEvent(state, { type: 'thinking.delta', text: 'think.' }, 30)
    const thinking = state.blocks[1] as ThinkingBlock
    expect(thinking.kind).toBe('thinking')
    expect(thinking.content).toBe('Let me think.')
    expect(thinking.streaming).toBe(true)
    expect(state.blocks[0]).toBe(userBlock)

    state = applyEvent(state, { type: 'text.delta', text: 'Hel' }, 40)
    const firstDelta = state.blocks[2]
    state = applyEvent(state, { type: 'text.delta', text: 'lo' }, 50)
    expect((state.blocks[2] as AssistantBlock).content).toBe('Hello')
    expect((state.blocks[2] as AssistantBlock).streaming).toBe(true)
    expect(state.blocks[2]).not.toBe(firstDelta)
    // Earlier blocks were never rebuilt by the deltas.
    expect(state.blocks[0]).toBe(userBlock)
    expect(state.blocks[1]).toBe(thinking)

    state = applyEvent(
      state,
      {
        type: 'message.assistant',
        id: 'a1',
        content: 'Hello!',
        reasoningContent: 'Let me think.',
        toolCalls: [],
        timestamp: '2026-12-28T10:00:02Z',
        workDurationSeconds: 2.4,
        thinkingDurationSeconds: 1.1
      },
      60
    )
    const thinkingDone = state.blocks[1] as ThinkingBlock
    expect(thinkingDone.streaming).toBe(false)
    expect(thinkingDone.durationSeconds).toBe(1.1)
    const assistantDone = state.blocks[2] as AssistantBlock
    expect(assistantDone.streaming).toBe(false)
    expect(assistantDone.content).toBe('Hello!')
    expect(assistantDone.workDurationSeconds).toBe(2.4)
    expect(assistantDone.toolCallCount).toBe(0)

    state = applyEvent(state, { type: 'turn.finished', reason: 'stop' }, 70)
    expect(state.running).toBe(false)
    expect(state.blocks.at(-1)?.kind).toBe('footer')
  })

  it('builds a tool card from lifecycle + result events and measures its duration', () => {
    const state = replayFixture('tool-turn')
    const tools = state.blocks.filter((block): block is ToolBlock => block.kind === 'tool')
    expect(tools).toHaveLength(1)
    const tool = tools[0]!
    expect(tool.name).toBe('list_directory')
    expect(tool.state).toBe('ok')
    expect(tool.arguments).toBe('{"path":"."}')
    expect(tool.resultContent).toContain('hello.txt')
    expect(tool.durationMs).toBe(700)
    const footer = state.blocks.at(-1)
    if (footer?.kind !== 'footer') throw new Error('missing footer')
    expect(footer.promptTokens).toBe(140)
    expect(footer.completionTokens).toBe(17)
  })

  it('settles approval and question cards from engine events', () => {
    const approvalState = replayFixture('approval-turn')
    const approvals = approvalState.blocks.filter((block): block is ApprovalBlock => block.kind === 'approval')
    expect(approvals).toHaveLength(1)
    expect(approvals[0]!.decision).toBe('deny')
    expect(approvals[0]!.command).toBe('touch SHOULD_NOT_RUN')

    // Optimistic client updates mirror what approval.settled / tool.result will confirm.
    const pending = applyEvent(emptyTranscript(), {
      type: 'approval.requested',
      id: 'req-1',
      toolName: 'run_shell',
      reason: 'Ask mode',
      detail: 'touch x',
      permissionRequestAlreadyEvaluated: false
    })
    expect((pending.blocks[0] as ApprovalBlock).decision).toBeUndefined()
    expect((decideApproval(pending, 'req-1', 'once').blocks[0] as ApprovalBlock).decision).toBe('once')

    const questionState = replayFixture('question-turn')
    const questions = questionState.blocks.filter((block): block is QuestionBlock => block.kind === 'question')
    expect(questions).toHaveLength(1)
    expect(questions[0]!.options).toEqual(['Red', 'Blue'])
    expect(questions[0]!.answer).toBe('Blue')

    const asked = applyEvent(emptyTranscript(), { type: 'question.asked', id: 'q-1', question: 'Pick one', options: ['A', 'B'] })
    expect((asked.blocks[0] as QuestionBlock).answer).toBeUndefined()
    expect((answerQuestion(asked, 'q-1', 'A').blocks[0] as QuestionBlock).answer).toBe('A')
  })

  it('records interrupted and failed turns as footers and an error card', () => {
    const cancel = replayFixture('cancel-turn')
    const cancelFooters = cancel.blocks.filter((block) => block.kind === 'footer')
    expect(cancelFooters.map((block) => (block.kind === 'footer' ? block.reason : ''))).toEqual(['cancelled', 'stop'])
    expect(cancel.blocks.filter((block) => block.kind === 'assistant').every((block) => block.kind === 'assistant' && !block.streaming)).toBe(true)

    const error = replayFixture('error-turn')
    const errorBlock = error.blocks.find((block) => block.kind === 'error')
    expect(errorBlock?.kind).toBe('error')
    if (errorBlock?.kind === 'error') expect(errorBlock.description).toContain('mock upstream said no')
    const footers = error.blocks.filter((block) => block.kind === 'footer')
    expect(footers).toHaveLength(2)
    expect(footers[0]?.kind === 'footer' && footers[0].reason.startsWith('error:')).toBe(true)
    expect(footers[1]?.kind === 'footer' && footers[1].reason).toBe('stop')
  })
})

describe('view policy', () => {
  it('Focus overrides Verbose to Quiet', () => {
    expect(effectiveVerbosity({ verbose: 'verbose', focus: false })).toBe('verbose')
    expect(effectiveVerbosity({ verbose: 'verbose', focus: true })).toBe('quiet')
    expect(effectiveVerbosity({ verbose: 'standard', focus: true })).toBe('quiet')
  })

  it('hides usage rows below Verbose and tool cards in Focus, but always shows compaction lines', () => {
    const usageInfo = { kind: 'info', id: 'i1', turnId: 't1', tone: 'usage', message: '1 in · 2 out' } as const
    const noticeInfo = { kind: 'info', id: 'i2', turnId: 't1', tone: 'cap', message: 'cap' } as const
    expect(isBlockHidden(usageInfo, { verbose: 'standard', focus: false })).toBe(true)
    expect(isBlockHidden(usageInfo, { verbose: 'verbose', focus: false })).toBe(false)
    expect(isBlockHidden(noticeInfo, { verbose: 'standard', focus: false })).toBe(false)
    expect(isBlockHidden(noticeInfo, { verbose: 'quiet', focus: false })).toBe(true)

    const tool = { kind: 'tool', id: 'x', turnId: 't1', callId: 'c', name: 'grep', label: 'Grep', state: 'ok' } as const
    expect(isBlockHidden(tool, { verbose: 'standard', focus: false })).toBe(false)
    expect(isBlockHidden(tool, { verbose: 'standard', focus: true })).toBe(true)

    const compaction = { kind: 'compaction', id: 'c1', turnId: 't1', summaryPreview: '', droppedMessages: 3 } as const
    expect(isBlockHidden(compaction, { verbose: 'standard', focus: false })).toBe(false)
    expect(isBlockHidden(compaction, { verbose: 'quiet', focus: false })).toBe(false)
    expect(isBlockHidden(compaction, { verbose: 'quiet', focus: true })).toBe(false)

    const pendingApproval = {
      kind: 'approval',
      id: 'a',
      turnId: 't1',
      requestId: 'r',
      toolName: 'run_shell',
      detail: '',
      reason: ''
    } as const
    const settledApproval = { ...pendingApproval, decision: 'once' } as const
    expect(isBlockHidden(pendingApproval, { verbose: 'standard', focus: true })).toBe(false)
    expect(isBlockHidden(settledApproval, { verbose: 'standard', focus: true })).toBe(true)
  })
})

describe('markdown, highlighting, diffs', () => {
  it('parses headings, lists, tables, quotes and inline marks', () => {
    const blocks = parseMarkdown(
      [
        '## Summary',
        '',
        'A *small* change with `code` and **bold** and [docs](https://example.com).',
        '',
        '- one',
        '- two',
        '  - nested',
        '',
        '| file | state |',
        '| --- | --- |',
        '| a.txt | new |',
        '',
        '> quoted',
        '',
        '---'
      ].join('\n')
    )
    expect(blocks.map((block) => block.type)).toEqual(['heading', 'paragraph', 'list', 'table', 'blockquote', 'hr'])
    const paragraph = blocks[1]
    if (paragraph?.type !== 'paragraph') throw new Error('expected paragraph')
    expect(paragraph.inlines.map((inline) => inline.type)).toEqual(['text', 'em', 'text', 'code', 'text', 'strong', 'text', 'link', 'text'])
    const list = blocks[2]
    if (list?.type !== 'list') throw new Error('expected list')
    expect(list.items).toHaveLength(2)
    expect(list.items[1]?.map((block) => block.type)).toEqual(['paragraph', 'list'])
    const table = blocks[3]
    if (table?.type !== 'table') throw new Error('expected table')
    expect(table.head).toEqual(['file', 'state'])
    expect(table.rows).toEqual([['a.txt', 'new']])
  })

  it('keeps an unterminated fence as a code block while streaming', () => {
    const blocks = parseMarkdown('```ts\nconst a = 1')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toEqual({ type: 'code', lang: 'ts', text: 'const a = 1' })
  })

  it('renders prose to HTML with authored classes', () => {
    const html = renderToStaticMarkup(createElement(Markdown, { text: 'Hello **world** with `x`' }))
    expect(html).toContain('<strong><span>world</span></strong>')
    expect(html).toContain('vc-md__code')
    expect(html).toContain('vc-md')
  })

  it('tokenises code into keyword, string, number, comment and fn kinds', () => {
    const tokens = highlight('// note\nconst answer = compute("x", 42)', 'ts')
    const kinds = new Map(tokens.map((token) => [token.text, token.kind]))
    expect(kinds.get('// note')).toBe('comment')
    expect(kinds.get('const')).toBe('keyword')
    expect(kinds.get('compute')).toBe('fn')
    expect(kinds.get('"x"')).toBe('string')
    expect(kinds.get('42')).toBe('number')
  })

  it('classifies unified diff lines and counts additions/deletions', () => {
    const diff = ['--- a/file.txt', '+++ b/file.txt', '@@ -1,2 +1,2 @@', ' keep', '-old', '+new', '+added'].join('\n')
    const lines = parseUnifiedDiff(diff)
    expect(lines.map((line) => line.kind)).toEqual(['file', 'file', 'hunk', 'ctx', 'del', 'add', 'add'])
    expect(diffStats(diff)).toEqual({ additions: 2, deletions: 1 })
    expect(parseUnifiedDiff('')).toEqual([])
  })

  it('formats durations and tokens for the instrument', () => {
    expect(formatDuration(700)).toBe('0.7 s')
    expect(formatDuration(3200)).toBe('3.2 s')
    expect(formatDuration(72_000)).toBe('1m 12s')
    expect(formatDuration(undefined)).toBeUndefined()
    expect(formatTokens(842)).toBe('842')
    expect(formatTokens(12_400)).toBe('12.4k')
  })
})

describe('transcript renderer (SSR)', () => {
  const state = replayFixture('tool-turn')

  it('Standard shows the tool card collapsed and hides usage rows', () => {
    const html = render(state, { verbose: 'standard', focus: false })
    expect(html).toContain('data-verbosity="standard"')
    expect(html).toContain('vc-tool vc-tool--ok')
    expect(html).toContain('List directory…')
    expect(html).not.toContain('vc-tool__body')
    expect(html).not.toContain('data-tone="usage"')
    expect(html).toContain('class="vc-turn"')
    expect(html).toContain('data-reason="stop"')
    expect(html).not.toContain('>Done<')
    expect(html).toContain('data-testid="turn-tokens"')
  })

  it('Verbose opens the tool body and shows usage rows and durations', () => {
    const html = render(state, { verbose: 'verbose', focus: false })
    expect(html).toContain('vc-tool__body')
    expect(html).toContain('Technical details')
    expect(html).toContain('hello.txt')
    expect(html).toContain('data-tone="usage"')
    expect(html).toContain('Done')
    expect(html).toContain('140 in · 17 out')
  })

  it('Quiet renders tool rows as one-line receipts', () => {
    const html = render(state, { verbose: 'quiet', focus: false })
    expect(html).toContain('data-verbosity="quiet"')
    expect(html).toContain('vc-tool-receipt')
    expect(html).toContain('List directory…')
    expect(html).not.toContain('vc-tool ')
    expect(html).not.toContain('data-tone="usage"')
  })

  it('Focus folds tool rows to the state line: prose column only, no cards or receipts', () => {
    const html = render(state, { verbose: 'verbose', focus: true })
    expect(html).toContain('data-verbosity="quiet"')
    expect(html).toContain('data-focus="on"')
    expect(html).not.toContain('data-block="tool"')
    expect(html).not.toContain('data-tone="usage"')
    expect(html).toContain('The folder contains hello.txt.')
  })

  it('folds consecutive standard tool calls into one quiet activity summary', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = applyEvent(state, { type: 'tool.started', id: 'c1', name: 'run_shell', label: 'Ran shell' }, 10)
    state = applyEvent(state, { type: 'tool.finished', id: 'c1', name: 'run_shell', label: 'Ran shell', isError: false }, 130)
    state = applyEvent(
      state,
      {
        type: 'tool.result',
        invocation: { id: 'c1', name: 'run_shell', arguments: '{"command":"echo one"}' },
        result: { content: 'one', isError: false, mutatedPaths: [] }
      },
      140
    )
    state = applyEvent(state, { type: 'thinking.delta', text: 'Next step.' }, 150)
    state = applyEvent(state, { type: 'tool.started', id: 'c2', name: 'run_shell', label: 'Ran shell' }, 160)
    state = applyEvent(state, { type: 'tool.finished', id: 'c2', name: 'run_shell', label: 'Ran shell', isError: false }, 280)
    state = applyEvent(
      state,
      {
        type: 'tool.result',
        invocation: { id: 'c2', name: 'run_shell', arguments: '{"command":"echo two"}' },
        result: { content: 'two', isError: false, mutatedPaths: [] }
      },
      290
    )
    const html = render(state, { verbose: 'standard', focus: false })
    expect(html).toContain('data-testid="tool-activity"')
    expect(html).toContain('data-count="2"')
    expect(html).toContain('vc-tool-group__summary')
    expect(html).toContain('Ran 2 commands')
    expect((html.match(/class="vc-tool /g) ?? []).length).toBe(2)
    expect(html).not.toContain('vc-tool__args')

    const verbose = render(state, { verbose: 'verbose', focus: false })
    expect(verbose).not.toContain('data-testid="tool-activity"')
    expect((verbose.match(/class="vc-tool /g) ?? []).length).toBe(2)
  })

  it('renders an inline file-change card with stats and diff disclosure for writes', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = applyEvent(state, { type: 'tool.started', id: 'w1', name: 'write_file', label: 'Writing notes.txt' }, 10)
    state = applyEvent(
      state,
      {
        type: 'tool.result',
        invocation: { id: 'w1', name: 'write_file', arguments: JSON.stringify({ path: 'notes.txt', content: 'Title\n\n- one\n- two' }) },
        result: { content: 'Wrote notes.txt', isError: false, mutatedPaths: ['notes.txt'] }
      },
      20
    )
    const html = render(state, { verbose: 'standard', focus: false })
    expect(html).toContain('data-block="file-change"')
    expect(html).toContain('notes.txt')
    expect(html).toContain('vc-filecard__stat--add')
    expect(html).toContain('+4')
    expect(html).not.toContain('vc-filecard__diff')
    const quiet = render(state, { verbose: 'quiet', focus: false })
    expect(quiet).not.toContain('data-block="file-change"')
  })

  it('renders the streaming caret only while prose is streaming', () => {
    let streaming = emptyTranscript()
    streaming = applyEvent(streaming, { type: 'turn.started', turnId: 't1' }, 0)
    streaming = applyEvent(streaming, { type: 'text.delta', text: 'Partial' }, 10)
    expect(render(streaming, { verbose: 'standard', focus: false })).toContain('vc-prose--streaming')
    streaming = applyEvent(
      streaming,
      { type: 'message.assistant', id: 'a1', content: 'Partial', toolCalls: [], timestamp: '2026-12-28T10:00:00Z' },
      20
    )
    streaming = applyEvent(streaming, { type: 'turn.finished', reason: 'stop' }, 30)
    const html = render(streaming, { verbose: 'standard', focus: false })
    expect(html).not.toContain('vc-prose--streaming')
  })

  it('renders pending approvals with decision buttons and settled ones as receipts', () => {
    const pending = applyEvent(emptyTranscript(), {
      type: 'approval.requested',
      id: 'req-9',
      toolName: 'run_shell',
      reason: 'Ask mode requires approval',
      command: 'rm -rf build',
      detail: 'rm -rf build',
      permissionRequestAlreadyEvaluated: false
    })
    const pendingHtml = render(pending, { verbose: 'standard', focus: false })
    expect(pendingHtml).toContain('data-pending="true"')
    expect(pendingHtml).toContain('Allow once')
    expect(pendingHtml).toContain('Always allow')
    expect(pendingHtml).toContain('rm -rf build')
    const settledHtml = render(decideApproval(pending, 'req-9', 'once'), { verbose: 'standard', focus: false })
    expect(settledHtml).toContain('data-pending="false"')
    expect(settledHtml).not.toContain('Allow once')

    const approvalTurn = render(replayFixture('approval-turn'), { verbose: 'quiet', focus: false })
    expect(approvalTurn).toContain('vc-approval-receipt')
    expect(approvalTurn).toContain('Denied · run_shell')
  })

  it('renders question options and marks the chosen answer', () => {
    const html = render(replayFixture('question-turn'), { verbose: 'standard', focus: false })
    expect(html).toContain('data-answered="true"')
    expect(html).toContain('is-chosen')
    expect(html).toContain('Blue')
  })

  it('folds a refusal lead-in the engine prefixes twice', () => {
    expect(tidyEngineText('Tool error: Permission denied: Permission denied: User denied \'run_shell\': ask')).toBe(
      'Tool error: Permission denied: User denied \'run_shell\': ask',
    )
    expect(tidyEngineText('Tool error: Permission denied: Plan mode is read-only for shell.')).toBe(
      'Tool error: Permission denied: Plan mode is read-only for shell.',
    )
    expect(tidyEngineText('total: 3\ntotal: 3')).toBe('total: 3\ntotal: 3')
    expect(tidyEngineText(undefined)).toBeUndefined()
  })

  it('keeps cancelled turns quiet in the transcript and renders failed turns normally', () => {
    const cancel = render(replayFixture('cancel-turn'), { verbose: 'standard', focus: false })
    expect(cancel).not.toContain('Interrupted')
    expect(cancel).not.toContain('data-reason="cancelled"')
    const failed = render(replayFixture('error-turn'), { verbose: 'standard', focus: false })
    expect(failed).toContain('vc-error')
    expect(failed).toContain('Turn failed')
    expect(failed).toContain('mock upstream said no')
  })

  it('renders the copy-answer action in the completed turn hover footer and keeps one turn group', () => {
    const state = replayFixture('text-turn')
    const footer = state.blocks.at(-1)
    expect(footer?.kind).toBe('footer')
    // The footer shares the turn identity of the prose so hover/focus reveals it with the turn.
    if (footer?.kind === 'footer') expect(footer.turnId).toBe(state.blocks[1]?.turnId)

    const html = render(state, { verbose: 'standard', focus: false })
    expect((html.match(/class="vc-turn"/g) ?? []).length).toBe(1)
    expect(html).toContain('data-testid="copy-turn-answer"')
    expect(html).toContain('aria-label="Copy answer"')
    expect(html).toContain('title="Copy answer"')
    expect(html).toContain('type="button"')
    expect(html).toContain('role="status"')
    expect(html).not.toContain('data-copied="true"')
  })

  it('renders copy alongside fork when the turn can be forked', () => {
    const html = renderToStaticMarkup(
      createElement(Transcript, {
        state: replayFixture('text-turn'),
        view: { verbose: 'standard', focus: false },
        onForkTurn: () => undefined
      })
    )
    expect(html).toContain('data-testid="copy-turn-answer"')
    expect(html).toContain('data-testid="fork-turn"')
    expect(html.indexOf('data-testid="copy-turn-answer"')).toBeLessThan(html.indexOf('data-testid="fork-turn"'))
  })

  it('omits the copy action when a turn has no assistant prose', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 'turn-1' }, 0)
    state = applyEvent(state, { type: 'message.user', id: 'u1', content: 'Hi', timestamp: '2026-12-28T10:00:00Z' }, 10)
    state = applyEvent(state, { type: 'turn.finished', reason: 'stop' }, 20)
    const html = render(state, { verbose: 'standard', focus: false })
    expect(html).not.toContain('data-testid="copy-turn-answer"')
  })
})

describe('turnCopyText', () => {
  it('copies only settled assistant prose for the matching turn', () => {
    const state = replayFixture('tool-turn')
    const turnId = state.blocks.find((block) => block.kind === 'assistant')?.turnId
    expect(turnId).toBeTruthy()
    const copy = turnCopyText(state.blocks, turnId!)
    expect(copy).toBe('The folder contains hello.txt.')
    expect(copy).not.toContain('List directory')

    const blocks = [
      { kind: 'user', id: 'u', turnId: 't1', content: 'User question', timestamp: '' },
      { kind: 'thinking', id: 'th', turnId: 't1', content: 'Secret thinking', streaming: false },
      { kind: 'assistant', id: 'a1', turnId: 't1', content: '  First paragraph.  ', streaming: false },
      { kind: 'tool', id: 'tool', turnId: 't1', callId: 'c', name: 'grep', label: 'Grep', state: 'ok', resultContent: 'tool output' },
      { kind: 'assistant', id: 'a2', turnId: 't1', content: 'Second paragraph.', streaming: false },
      { kind: 'assistant', id: 'a3', turnId: 't1', content: 'Still streaming', streaming: true },
      { kind: 'assistant', id: 'a4', turnId: 't2', content: 'Other turn', streaming: false }
    ] as TranscriptState['blocks']
    expect(turnCopyText(blocks, 't1')).toBe('First paragraph.\n\nSecond paragraph.')
    expect(turnCopyText(blocks, 't3')).toBe('')
  })
})

describe('computer activity grouping', () => {
  const tool = (
    id: string,
    name: string,
    state: ToolBlock['state'],
    start = 0,
    end = 100,
    args = '{}',
    result: string | undefined = undefined
  ): ToolBlock => ({
    id,
    kind: 'tool',
    turnId: 't1',
    callId: id,
    name,
    label: name.replace('cua_driver__', ''),
    state,
    startedAtMs: start,
    finishedAtMs: end,
    durationMs: end - start,
    arguments: args,
    ...(state === 'error' ? { isError: true, resultContent: result ?? 'element_disabled' } : {})
  })

  it('groups consecutive cua_driver tools into one quiet summary with failure count', () => {
    const done = {
      ...emptyTranscript(),
      blocks: [
        tool('c1', 'cua_driver__apps', 'ok', 0, 20, '{"launch":"Calculator"}'),
        tool('c2', 'cua_driver__computer', 'error', 20, 50, '{"view":1,"actions":[{"click":{"name":"Equals"}}]}', 'element_disabled'),
        tool('c3', 'cua_driver__computer', 'ok', 60, 120, '{"view":2,"actions":[{"key":"enter"}]}')
      ]
    } as TranscriptState
    const html = render(done, { verbose: 'standard', focus: false })
    expect(html).toContain('data-testid="computer-activity"')
    expect(html).toContain('Used computer')
    expect(html).toContain('3 actions')
    expect(html).toContain('1 failed')
    expect(html).toContain('data-count="3"')
    expect(html).toContain('element_disabled')
    expect(html).not.toContain('data-block="tool"')

    const active = {
      ...emptyTranscript(),
      blocks: [tool('c4', 'cua_driver__computer', 'running', 0, 0, '{"view":1,"actions":[{"type":{"value":"19*23"}}]}')]
    } as TranscriptState
    const live = render(active, { verbose: 'standard', focus: false })
    expect(live).toContain('Using computer')
    expect(live).toContain('1 action')
    expect(live).toContain('type “19*23”')
    expect(live).toContain('data-block="tool"')
  })
})

describe('Thread UI refinements', () => {
  it('renders pending review changes as a collapsed down-arrow disclosure', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = applyEvent(
      state,
      { type: 'patch.requested', id: 'pa-1', path: 'a.ts', diff: '--- a/a.ts\n+++ b/a.ts\n@@\n-old\n+new', fileCount: 1 },
      10
    )
    const html = render(state, { verbose: 'standard', focus: false })
    expect(html).toContain('data-block="patch"')
    expect(html).toContain('data-pending="true"')
    expect(html).toContain('data-testid="review-changes-toggle"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('Review changes')
    expect(html).toContain('Accept changes')
    expect(html).not.toContain('vc-patch__diff')
  })

  it('renders the answer timestamp under the assistant block for hover reveal', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = applyEvent(
      state,
      { type: 'message.user', id: 'u1', content: 'Hi', timestamp: '2026-12-30T10:00:00Z' },
      10
    )
    state = applyEvent(
      state,
      {
        type: 'message.assistant',
        id: 'a1',
        content: 'Hello.',
        reasoningContent: '',
        toolCalls: [],
        timestamp: '2026-12-30T10:00:02Z'
      },
      20
    )
    state = applyEvent(state, { type: 'turn.finished', reason: 'stop' }, 30)
    const html = render(state, { verbose: 'standard', focus: false })
    expect(html).toContain('vc-turn-footer__time')
    expect(html).toMatch(/vc-turn-footer__time[^>]*dateTime="2026-12-30T10:00:02Z"/)
    expect(html).not.toContain('vc-answer-time')
  })

  it('renders folder attachment cards above the sent user message and keeps them across restore', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = applyEvent(
      state,
      {
        type: 'message.user',
        id: 'u1',
        content: 'inspect this',
        timestamp: '2026-12-30T10:00:00Z',
        attachments: [
          {
            kind: 'folder',
            name: 'Claude Desktop Demo',
            path: '/Users/maxkongerskov/Desktop/Claude Desktop Demo'
          }
        ]
      },
      10
    )
    const html = render(state, { verbose: 'standard', focus: false })
    expect(html).toContain('data-testid="user-attachments"')
    expect(html).toContain('data-kind="folder"')
    expect(html).toContain('Claude Desktop Demo')
    expect(html).toContain('~/Desktop')
    expect(html).toContain('inspect this')
    // The card precedes the bubble inside the user row (attachment on top, draft below).
    expect(html.indexOf('user-attachments')).toBeLessThan(html.indexOf('vc-user-bubble'))

    // Persisted conversation blocks keep the attachment metadata through hydration.
    const hydrated = hydrateTranscript(JSON.parse(JSON.stringify(state.blocks)) as unknown[])
    const restored = render(hydrated, { verbose: 'standard', focus: false })
    expect(restored).toContain('Claude Desktop Demo')
    expect(restored).toContain('~/Desktop')

    // Queued follow-ups carry the same cards.
    const queued = renderToStaticMarkup(
      createElement(Transcript, {
        state,
        view: { verbose: 'standard', focus: false },
        pendingComments: [
          {
            id: 'queue',
            content: 'also inspect this',
            state: 'queued',
            attachments: [{ kind: 'folder', name: 'Notes', path: '/Users/me/Desktop/Notes' }]
          }
        ]
      })
    )
    expect(queued).toContain('Notes')
    expect(queued).toContain('~/Desktop')
  })

  it('renders no assistant icon or name above the answer', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 't1' }, 0)
    state = applyEvent(
      state,
      { type: 'message.user', id: 'u1', content: 'Hi', timestamp: '2026-12-30T10:00:00Z' },
      10
    )
    state = applyEvent(
      state,
      {
        type: 'message.assistant',
        id: 'a1',
        content: 'Hello.',
        reasoningContent: '',
        toolCalls: [],
        timestamp: '2026-12-30T10:00:02Z'
      },
      20
    )
    const html = render(state, { verbose: 'standard', focus: false })
    expect(html).not.toContain('vc-assistant-signature')
    expect(html).not.toContain('vc-assistant-mark')
    expect(html).not.toContain('>VibeCode2<')
  })
})

describe('pending user comments', () => {
  it('renders a queued follow-up under the transcript with a Steer action until steered', () => {
    const state = applyEvent(emptyTranscript(), {
      type: 'message.user',
      id: 'u-1',
      content: 'first ask',
      timestamp: '2026-01-01T00:00:00Z'
    } as EventMessage, 0)
    const queued = renderToStaticMarkup(
      createElement(Transcript, {
        state,
        view: { verbose: 'standard', focus: false },
        pendingComments: [
          {
            id: 'queue',
            content: 'change course',
            state: 'queued',
            onSteer: () => undefined,
            onDismiss: () => undefined
          }
        ]
      })
    )
    expect(queued).toContain('data-testid="pending-comment"')
    expect(queued).toContain('change course')
    expect(queued).toContain('Queued')
    expect(queued).toContain('data-testid="pending-comment-steer"')
    expect(queued).toContain('>Steer<')

    const steering = renderToStaticMarkup(
      createElement(Transcript, {
        state,
        view: { verbose: 'standard', focus: false },
        pendingComments: [{ id: 'queue', content: 'change course', state: 'steering' }]
      })
    )
    expect(steering).toContain('Stopping the agent')
    expect(steering).toContain('data-testid="pending-comment-steering"')
    expect(steering).not.toContain('data-testid="pending-comment-steer"')

    const steered = renderToStaticMarkup(
      createElement(Transcript, {
        state,
        view: { verbose: 'standard', focus: false },
        pendingComments: [{ id: 'steer', content: 'change course', state: 'steered' }]
      })
    )
    expect(steered).toContain('Steered')
    expect(steered).not.toContain('data-testid="pending-comment-steer"')
  })
})
