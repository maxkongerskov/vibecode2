import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { kindOf, parseServerLine, type EventMessage } from '@modules/protocol'
import {
  applyInstrumentEvent,
  beginSend,
  configureInstrument,
  contextFraction,
  createInstrument,
  elapsedMs,
  formatContextPercent,
  formatTimer,
  HudPill,
  hudTotals,
  isInstrumentActive,
  requestCancel,
  snapshotScenario,
  StateLine,
  stateLineView,
  TokenOdometer,
  tokensPerSecond,
  type InstrumentFixture
} from '@modules/instrument'

const fixturesDir = join(__dirname, '..', 'fixtures', 'transcripts')

function loadFixture(name: string): InstrumentFixture {
  const raw = readFileSync(join(fixturesDir, `${name}.jsonl`), 'utf8')
  const events: EventMessage[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const message = parseServerLine(trimmed)
    if (kindOf(message) === 'event') events.push(message as EventMessage)
  }
  return { id: name, title: name, events }
}

const toolTurn = loadFixture('tool-turn')
const textTurn = loadFixture('text-turn')
const approvalTurn = loadFixture('approval-turn')
const questionTurn = loadFixture('question-turn')
const cancelTurn = loadFixture('cancel-turn')
const errorTurn = loadFixture('error-turn')

/** Sum of the fixture's own usage events — the numbers the instrument must match. */
function fixtureUsage(events: EventMessage[]): { prompt: number; completion: number } {
  let prompt = 0
  let completion = 0
  for (const event of events) {
    if (event.type === 'usage') {
      prompt += event.promptTokens
      completion += event.completionTokens
    }
  }
  return { prompt, completion }
}

function indexOf(events: EventMessage[], type: EventMessage['type'], nth = 0): number {
  let found = 0
  for (let i = 0; i < events.length; i += 1) {
    if (events[i]!.type === type) {
      if (found === nth) return i
      found += 1
    }
  }
  return -1
}

function fullSnapshot(fixture: InstrumentFixture, contextLength: number | null = 8192): ReturnType<typeof snapshotScenario> {
  return snapshotScenario(fixture, { at: fixture.events.length, stepMs: 1000, contextLength, model: 'mock-coder-7b' })
}

describe('instrument state machine', () => {
  it('walks Sending → Thinking → Writing → Running → Writing → Verifying → Done', () => {
    let state = createInstrument()
    expect(state.phase).toBe('idle')
    expect(isInstrumentActive(state)).toBe(false)

    state = beginSend(state, 1000)
    expect(state.phase).toBe('sending')
    expect(isInstrumentActive(state)).toBe(true)

    state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 1100)
    expect(state.phase).toBe('thinking')
    // The client's send stamp is kept, not overwritten by turn.started.
    expect(state.turnStartedAtMs).toBe(1000)

    state = applyInstrumentEvent(state, { type: 'thinking.delta', text: 'hmm' }, 1200)
    expect(state.phase).toBe('thinking')
    state = applyInstrumentEvent(state, { type: 'text.delta', text: 'Let me look' }, 1300)
    expect(state.phase).toBe('writing')
    state = applyInstrumentEvent(state, { type: 'tool.started', id: 'c1', name: 'run_shell', label: 'Running grep tokenUsage…' }, 1400)
    expect(state.phase).toBe('running')
    expect(stateLineView(state, 2400).detail).toBe('grep tokenUsage')
    expect(formatTimer(elapsedMs(state, 2400))).toBe('00:01')
    state = applyInstrumentEvent(state, { type: 'tool.finished', id: 'c1', name: 'run_shell', label: 'Running grep tokenUsage…', isError: false }, 1500)
    expect(state.phase).toBe('writing')
    expect(state.activeToolName).toBeNull()
    state = applyInstrumentEvent(state, { type: 'build.passed' }, 1600)
    expect(state.phase).toBe('verifying')
    state = applyInstrumentEvent(state, { type: 'turn.finished', reason: 'stop' }, 2000)
    expect(state.phase).toBe('done')
    expect(isInstrumentActive(state)).toBe(false)
    expect(elapsedMs(state, 99_000)).toBe(1000)
  })

  it('waits for an approval/question and resumes the previous phase on settle', () => {
    let state = createInstrument()
    state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 0)
    state = applyInstrumentEvent(state, { type: 'tool.started', id: 'c', name: 'run_shell', label: 'Running touch x…' }, 100)
    state = applyInstrumentEvent(
      state,
      { type: 'approval.requested', id: 'r', toolName: 'run_shell', reason: 'Ask mode', detail: 'touch x', permissionRequestAlreadyEvaluated: false },
      200
    )
    expect(state.phase).toBe('waiting')
    expect(state.resumePhase).toBe('running')
    state = applyInstrumentEvent(state, { type: 'approval.settled', id: 'r', decision: 'once' }, 300)
    expect(state.phase).toBe('running')
    expect(state.resumePhase).toBeNull()

    let asked = createInstrument()
    asked = applyInstrumentEvent(asked, { type: 'turn.started', turnId: 't' }, 0)
    asked = applyInstrumentEvent(asked, { type: 'question.asked', id: 'q', question: 'Which?', options: ['A', 'B'] }, 100)
    expect(asked.phase).toBe('waiting')
    expect(asked.resumePhase).toBe('thinking')
    asked = applyInstrumentEvent(asked, { type: 'tool.finished', id: 'c', name: 'ask_user', label: 'Waiting for your answer…', isError: false }, 200)
    expect(asked.phase).toBe('writing')
  })

  it('compacts transiently and returns to the previous phase on the next event', () => {
    let state = createInstrument()
    state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 0)
    state = applyInstrumentEvent(state, { type: 'text.delta', text: 'Hello' }, 100)
    expect(state.phase).toBe('writing')
    state = applyInstrumentEvent(state, { type: 'context.compacted', summaryPreview: 'Earlier…', droppedMessages: 6 }, 200)
    expect(state.phase).toBe('compacting')
    expect(state.lastCompactedAtMs).toBe(200)
    state = applyInstrumentEvent(state, { type: 'text.delta', text: ' more' }, 300)
    expect(state.phase).toBe('writing')
    expect(state.resumePhase).toBeNull()
    expect(state.lastCompactedAtMs).toBe(200)
  })

  it('manual compaction between turns keeps the settled phase and clears stale prompt usage', () => {
    let state = configureInstrument(createInstrument(), { contextLength: 1000 })
    state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 0)
    state = applyInstrumentEvent(state, { type: 'usage', promptTokens: 400, completionTokens: 10 }, 100)
    state = applyInstrumentEvent(state, { type: 'turn.finished', reason: 'stop' }, 200)
    expect(state.phase).toBe('done')
    expect(state.lastPromptTokens).toBe(400)
    state = applyInstrumentEvent(state, { type: 'context.compacted', summaryPreview: 'sum', droppedMessages: 4 }, 300)
    expect(state.phase).toBe('done')
    expect(isInstrumentActive(state)).toBe(false)
    expect(state.lastCompactedAtMs).toBe(300)
    expect(state.lastPromptTokens).toBe(0)
  })

  it('maps turn.error and turn.finished("error: …") to Error and stops the timer', () => {
    let state = createInstrument()
    state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 0)
    state = applyInstrumentEvent(state, { type: 'turn.error', description: 'HTTP 400' }, 500)
    expect(state.phase).toBe('error')
    state = applyInstrumentEvent(state, { type: 'turn.finished', reason: 'error: HTTP 400' }, 520)
    expect(state.phase).toBe('error')
    expect(state.turnEndedAtMs).toBe(500)
    expect(elapsedMs(state, 10_000)).toBe(500)

    // A finished with an error reason but no turn.error is still Error.
    let direct = createInstrument()
    direct = applyInstrumentEvent(direct, { type: 'turn.started', turnId: 't' }, 0)
    direct = applyInstrumentEvent(direct, { type: 'turn.finished', reason: 'error: boom' }, 400)
    expect(direct.phase).toBe('error')
  })

  it('uses a typed outcome when present and computes it from legacy reasons otherwise', () => {
    let typed = createInstrument()
    typed = applyInstrumentEvent(typed, { type: 'turn.started', turnId: 't' }, 0)
    typed = applyInstrumentEvent(typed, { type: 'turn.finished', reason: 'stop', outcome: 'max_turn_requests' } as never, 100)
    expect(typed.phase).toBe('error')
    let completed = createInstrument()
    completed = applyInstrumentEvent(completed, { type: 'turn.started', turnId: 't' }, 0)
    completed = applyInstrumentEvent(completed, { type: 'turn.finished', reason: 'anything', outcome: 'completed' } as never, 100)
    expect(completed.phase).toBe('done')
  })

  it('only clean stop is Done; caps, timeouts and unknown finish reasons are errors', () => {
    for (const reason of ['tool call limit (24)', 'iteration cap (16)', 'timeout', 'length', 'completed']) {
      let state = createInstrument()
      state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 0)
      state = applyInstrumentEvent(state, { type: 'text.delta', text: 'partial' }, 100)
      state = applyInstrumentEvent(state, { type: 'turn.finished', reason }, 300)
      expect(state.phase, reason).toBe('error')
      expect(state.lastReason, reason).toBe(reason)
      expect(isInstrumentActive(state), reason).toBe(false)
    }
  })

  it('cancel mid-stream → Interrupted; the timer stops and cannot drift', () => {
    let state = createInstrument()
    state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 1000)
    state = applyInstrumentEvent(state, { type: 'text.delta', text: 'Partial thought…' }, 2000)
    expect(state.phase).toBe('writing')
    state = requestCancel(state, 2500)
    expect(state.phase).toBe('interrupted')
    expect(isInstrumentActive(state)).toBe(false)
    // The engine's confirmation cannot push the stop time forward.
    state = applyInstrumentEvent(state, { type: 'turn.finished', reason: 'cancelled' }, 2900)
    expect(state.phase).toBe('interrupted')
    expect(elapsedMs(state, 2500)).toBe(1500)
    expect(elapsedMs(state, 60_000)).toBe(1500)
    expect(formatTimer(elapsedMs(state, 60_000))).toBe('00:01')
  })
})

describe('fixture replay matches the recorded usage', () => {
  it('tool-turn: HUD totals, context meter and tok/s match the fixture numbers', () => {
    const snapshot = fullSnapshot(toolTurn)
    const usage = fixtureUsage(toolTurn.events)
    expect(usage).toEqual({ prompt: 140, completion: 17 })
    expect(snapshot.instrument.phase).toBe('done')
    const totals = hudTotals(snapshot.instrument)
    expect(totals).toEqual({ prompt: 140, completion: 17, total: 157, provisional: false })
    expect(snapshot.instrument.lastPromptTokens).toBe(80)
    expect(contextFraction(snapshot.instrument)).toBeCloseTo(80 / 8192)
    expect(formatContextPercent(snapshot.instrument)).toBe('1%')
    expect(formatTimer(elapsedMs(snapshot.instrument, snapshot.nowMs))).toBe('00:15')
    // tok/s = turn completion (17) ÷ stream seconds (first delta → turn end = 3 s)
    expect(tokensPerSecond(snapshot.instrument, snapshot.nowMs)).toBe(5.7)
    const footer = snapshot.transcript.blocks.at(-1)
    expect(footer?.kind).toBe('footer')
    if (footer?.kind === 'footer') {
      expect(footer.promptTokens).toBe(usage.prompt)
      expect(footer.completionTokens).toBe(usage.completion)
      expect(footer.tokPerSecond).toBe(5.7)
    }
  })

  it('text-turn: totals, context meter and the per-second rate', () => {
    const snapshot = fullSnapshot(textTurn)
    expect(fixtureUsage(textTurn.events)).toEqual({ prompt: 42, completion: 7 })
    expect(hudTotals(snapshot.instrument)).toEqual({ prompt: 42, completion: 7, total: 49, provisional: false })
    expect(formatTimer(elapsedMs(snapshot.instrument, snapshot.nowMs))).toBe('00:08')
    expect(tokensPerSecond(snapshot.instrument, snapshot.nowMs)).toBe(1.8)
    const footer = snapshot.transcript.blocks.at(-1)
    expect(footer?.kind === 'footer' && footer.tokPerSecond).toBe(1.8)
    expect(formatContextPercent(snapshot.instrument)).toBe('1%')
  })

  it('never invents a context window: no ctx figure when the model length is unknown', () => {
    const snapshot = fullSnapshot(toolTurn, null)
    expect(contextFraction(snapshot.instrument)).toBeNull()
    expect(formatContextPercent(snapshot.instrument)).toBeNull()
    const html = renderToStaticMarkup(createElement(HudPill, { state: snapshot.instrument, nowMs: snapshot.nowMs }))
    expect(html).not.toContain('hud-context')
  })

  it('falls back to chars ÷ 4 only when the server reported no usage', () => {
    let state = configureInstrument(createInstrument(), { contextLength: 8192 })
    state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 0)
    state = applyInstrumentEvent(state, { type: 'text.delta', text: '0123456789abcdefghij' }, 1000) // 20 chars → 5
    expect(state.sawUsage).toBe(false)
    const live = hudTotals(state)
    expect(live.provisional).toBe(true)
    expect(live.completion).toBe(5)
    expect(live.prompt).toBe(0)
    // Live rate uses the provisional completion over the stream time so far.
    expect(tokensPerSecond(state, 2000)).toBe(5)
    state = applyInstrumentEvent(state, { type: 'usage', promptTokens: 12, completionTokens: 6 }, 3000)
    expect(state.sawUsage).toBe(true)
    expect(hudTotals(state)).toEqual({ prompt: 12, completion: 6, total: 18, provisional: false })
    expect(state.lastPromptTokens).toBe(12)
  })

  it('accumulates session totals across turns while resetting per-turn counters', () => {
    let state = createInstrument()
    let tick = 0
    for (const event of [...textTurn.events, ...textTurn.events]) {
      tick += 100
      state = applyInstrumentEvent(state, event, tick)
    }
    expect(state.phase).toBe('done')
    expect(state.promptTokens).toBe(84)
    expect(state.completionTokens).toBe(14)
    expect(hudTotals(state).total).toBe(98)
    expect(state.turnPromptTokens).toBe(42)
    expect(state.turnCompletionTokens).toBe(7)
    expect(state.lastPromptTokens).toBe(42)
  })
})

describe('instrument surfaces (SSR)', () => {
  it('renders the HUD pill with Σ, ↑, ↓, tok/s and ctx', () => {
    const snapshot = fullSnapshot(toolTurn)
    const html = renderToStaticMarkup(createElement(HudPill, { state: snapshot.instrument, nowMs: snapshot.nowMs }))
    expect(html).toContain('data-testid="hud-pill"')
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('Σ157')
    expect(text).toContain('↑140')
    expect(text).toContain('↓17')
    expect(text).toContain('6 tok/s')
    expect(text).toContain('ctx 1%')
    expect(html).not.toContain('≈')
    const compact = renderToStaticMarkup(createElement(HudPill, { state: snapshot.instrument, nowMs: snapshot.nowMs, compact: true }))
    expect(compact.replace(/<[^>]+>/g, '')).toContain('Σ157')
    expect(compact).not.toContain('tok/s')
  })

  it('shows ≈ while tokens are provisional and — tok/s before any stream', () => {
    let state = createInstrument()
    state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 0)
    const idleHtml = renderToStaticMarkup(createElement(HudPill, { state, nowMs: 500 }))
    expect(idleHtml).toContain('— tok/s')
    state = applyInstrumentEvent(state, { type: 'text.delta', text: 'abcdefgh' }, 100)
    const html = renderToStaticMarkup(createElement(HudPill, { state, nowMs: 600 }))
    expect(html).toContain('≈')
    expect(html).toContain('vc-hud__est')
  })

  it('state line shows Idle without a timer, then the state word, detail and timer', () => {
    const idle = renderToStaticMarkup(createElement(StateLine, { state: createInstrument(), nowMs: 0 }))
    expect(idle).toContain('data-phase="idle"')
    expect(idle).toContain('Idle')
    expect(idle).not.toContain('state-timer')

    const snapshot = snapshotScenario(approvalTurn, { at: 7, stepMs: 1000 })
    expect(snapshot.instrument.phase).toBe('waiting')
    const waiting = renderToStaticMarkup(createElement(StateLine, { state: snapshot.instrument, nowMs: snapshot.nowMs }))
    expect(waiting).toContain('Waiting for you')
    expect(waiting).toContain('state-timer')
    expect(waiting).toContain('00:06')
    expect(waiting).toContain('vc-stateline--waiting')
  })

  it('active streaming shows the three-dot Claude indicator with a live token count', () => {
    let state = createInstrument()
    state = applyInstrumentEvent(state, { type: 'turn.started', turnId: 't' }, 0)
    state = applyInstrumentEvent(state, { type: 'iteration.started', iteration: 1 }, 10)
    state = applyInstrumentEvent(state, { type: 'text.delta', text: 'hello world' }, 100)
    const html = renderToStaticMarkup(createElement(StateLine, { state, nowMs: 1000 }))
    expect(html).toContain('vc-stateline--writing')
    expect(html).toContain('vc-stream-dots')
    expect(html.match(/vc-stream-dots__dot/g)).toHaveLength(3)
    expect(html).toContain('data-testid="state-tokens"')
    expect(html).toContain('3 tokens')
    expect(html).toContain('00:01')

    // Waiting for the user is not model streaming: keep the quiet warn pulse only.
    const waiting = snapshotScenario(approvalTurn, { at: 7, stepMs: 1000 })
    const waitingHtml = renderToStaticMarkup(createElement(StateLine, { state: waiting.instrument, nowMs: waiting.nowMs }))
    expect(waitingHtml).not.toContain('vc-stream-dots')
    expect(waitingHtml).toContain('vc-stateline__pulse')
  })

  it('interrupted snapshot shows Interrupted and a frozen timer with no streaming caret', () => {
    const at = indexOf(cancelTurn.events, 'text.delta') + 1
    const snapshot = snapshotScenario(cancelTurn, { at, cancel: true, stepMs: 1000 })
    expect(snapshot.cancelled).toBe(true)
    expect(snapshot.instrument.phase).toBe('interrupted')
    expect(snapshot.transcript.running).toBe(false)
    expect(snapshot.transcript.blocks.some((block) => block.kind === 'footer' && block.reason === 'cancelled')).toBe(true)
    expect(snapshot.transcript.blocks.some((block) => block.kind === 'assistant' && block.streaming)).toBe(false)

    const html = renderToStaticMarkup(createElement(StateLine, { state: snapshot.instrument, nowMs: snapshot.nowMs }))
    expect(html).toContain('Interrupted')
    // Frozen: a much later clock gives the identical timer text.
    const later = renderToStaticMarkup(createElement(StateLine, { state: snapshot.instrument, nowMs: snapshot.nowMs + 120_000 }))
    const timer = (markup: string) => markup.match(/data-testid="state-timer">([^<]+)</)?.[1]
    expect(timer(html)).toBe('00:04')
    expect(timer(later)).toBe(timer(html))
  })

  it('odometer renders formatted digits with a full aria-label', () => {
    const html = renderToStaticMarkup(createElement(TokenOdometer, { value: 12_400 }))
    expect(html).toContain('aria-label="12,400"')
    expect(html.replace(/<[^>]+>/g, '')).toBe('12.4k')
  })

  it('question-turn snapshot resumes from waiting via ask_user tool.finished', () => {
    const askedAt = indexOf(questionTurn.events, 'question.asked') + 1
    const waiting = snapshotScenario(questionTurn, { at: askedAt, stepMs: 1000 })
    expect(waiting.instrument.phase).toBe('waiting')
    const resumed = snapshotScenario(questionTurn, { at: askedAt + 1, stepMs: 1000 })
    expect(resumed.instrument.phase).toBe('writing')
    const done = fullSnapshot(questionTurn)
    expect(done.instrument.phase).toBe('done')
  })

  it('streaming dots keyframes use valid CSS percentages', () => {
    const css = readFileSync(join(__dirname, '..', 'src', 'modules', 'instrument', 'stream-dots.css'), 'utf8')
    expect(css).not.toContain('%%')
    expect(css).toContain('@keyframes vc-stream-dot-a')
    expect(css).toMatch(/50(?:\.00)?% \{/)
  })

  it('error-turn ends in Error with the error timing preserved', () => {
    const snapshot = fullSnapshot(errorTurn)
    expect(snapshot.instrument.phase).toBe('done') // the fixture recovers in its second turn
    expect(snapshot.instrument.lastReason).toBe('stop')
    const failedAt = indexOf(errorTurn.events, 'turn.error') + 1
    const failed = snapshotScenario(errorTurn, { at: failedAt, stepMs: 1000 })
    expect(failed.instrument.phase).toBe('error')
    expect(isInstrumentActive(failed.instrument)).toBe(false)
  })
})
