// Instrument gate stage (#/instrument) — streams recorded engine events through both
// reducers (transcript + instrument) on a real clock, with Replay and Stop (cancel).
// `snapshotScenario` gives the same pipeline a deterministic virtual clock for tests
// and smoke screenshots.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Chip } from '@modules/design-system'
import type { EventMessage } from '@modules/protocol'
import { applyEvent, emptyTranscript, Transcript, type TranscriptState, type Verbosity, type ViewOptions } from '@modules/transcript'
import { HudPill, StateLine } from './components'
import {
  applyInstrumentEvent,
  configureInstrument,
  createInstrument,
  isInstrumentActive,
  requestCancel,
  type InstrumentContext,
  type InstrumentState
} from './instrument'

export interface InstrumentFixture {
  id: string
  title: string
  events: EventMessage[]
}

export interface ScenarioOptions extends InstrumentContext {
  /** Apply the first `at` events of the fixture. */
  at: number
  /** Simulate a cancel after the `at` events (mid-stream → Interrupted). */
  cancel?: boolean
  /** Virtual milliseconds between events (default 1000). */
  stepMs?: number
}

export interface ScenarioSnapshot {
  fixtureId: string
  transcript: TranscriptState
  instrument: InstrumentState
  /** Virtual "now" after the last applied event (half a step later). */
  nowMs: number
  cursor: number
  cancelled: boolean
}

const CANCEL_EVENT: EventMessage = { type: 'turn.finished', reason: 'cancelled' }

/** Deterministic replay: the first `at` events at index × stepMs, optionally cancelled. */
export function snapshotScenario(fixture: InstrumentFixture, options: ScenarioOptions): ScenarioSnapshot {
  const stepMs = options.stepMs ?? 1000
  let transcript = emptyTranscript()
  let instrument = configureInstrument(createInstrument(), {
    contextLength: options.contextLength ?? null,
    model: options.model ?? null
  })
  // `at` counts displayed/behavioural events; a session.history side-channel carries no
  // instrument time, so it neither advances the timer nor consumes an `at` step.
  const target = Math.max(0, options.at)
  let applied = 0
  let cursor = 0
  for (let index = 0; index < fixture.events.length && applied < target; index += 1) {
    const event = fixture.events[index]!
    cursor = index + 1
    if (event.type === 'session.history') continue
    const stamp = applied * stepMs
    applied += 1
    transcript = applyEvent(transcript, event, stamp)
    instrument = applyInstrumentEvent(instrument, event, stamp)
  }
  const nowMs = applied === 0 ? 0 : (applied - 1) * stepMs + Math.floor(stepMs / 2)
  let cancelled = false
  if (options.cancel && transcript.running) {
    cancelled = true
    instrument = applyInstrumentEvent(instrument, CANCEL_EVENT, nowMs)
    transcript = applyEvent(transcript, CANCEL_EVENT, nowMs)
  }
  return { fixtureId: fixture.id, transcript, instrument, nowMs, cursor, cancelled }
}

export interface InstrumentStageProps {
  fixtures: InstrumentFixture[]
  contextLength?: number | null
  model?: string | null
  /** Start from a deterministic snapshot (gate screenshots/tests). The timer ticks virtually. */
  initial?: ({ fixture: string } & ScenarioOptions)
  /** Which fixture the live path replays first (also selectable in the toolbar chips). */
  initialFixture?: string
  /** Live replay pacing: milliseconds between events. */
  paceMs?: number
  verbose?: Verbosity
  focus?: boolean
}

type StageMode = 'snapshot' | 'live'

export function InstrumentStage({
  fixtures,
  contextLength = null,
  model = null,
  initial,
  initialFixture: firstFixture,
  paceMs = 420,
  verbose = 'standard',
  focus = false
}: InstrumentStageProps) {
  const initialFixture = initial?.fixture ?? firstFixture ?? fixtures[0]?.id ?? ''
  const startSnapshot = useMemo(() => {
    if (!initial) return null
    const fixture = fixtures.find((entry) => entry.id === initial.fixture) ?? fixtures[0]
    if (!fixture) return null
    return snapshotScenario(fixture, {
      ...initial,
      contextLength: contextLength ?? initial.contextLength ?? null,
      model: model ?? initial.model ?? null
    })
  }, [initial, fixtures, contextLength, model])

  const [fixtureId, setFixtureId] = useState(initialFixture)
  const [mode, setMode] = useState<StageMode>(startSnapshot ? 'snapshot' : 'live')
  const [transcript, setTranscript] = useState<TranscriptState>(() => startSnapshot?.transcript ?? emptyTranscript())
  const [instrument, setInstrument] = useState<InstrumentState>(
    () => startSnapshot?.instrument ?? configureInstrument(createInstrument(), { contextLength, model })
  )
  const [transport, setTransport] = useState<'idle' | 'playing' | 'cancelled'>(startSnapshot?.cancelled ? 'cancelled' : 'idle')
  const [nowMs, setNowMs] = useState(() => startSnapshot?.nowMs ?? Date.now())
  const timers = useRef<number[]>([])

  const clearTimers = useCallback(() => {
    for (const id of timers.current) window.clearTimeout(id)
    timers.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const active = isInstrumentActive(instrument)

  // Clock: virtual in snapshot mode, wall clock in live mode; stops with the turn.
  useEffect(() => {
    if (!active) return
    if (mode === 'snapshot') {
      const id = window.setInterval(() => setNowMs((value) => value + 1000), 1000)
      return () => window.clearInterval(id)
    }
    setNowMs(Date.now())
    const id = window.setInterval(() => setNowMs(Date.now()), 200)
    return () => window.clearInterval(id)
  }, [active, mode])

  const resetTo = useCallback(
    (id: string) => {
      clearTimers()
      setFixtureId(id)
      setMode('live')
      setTransport('idle')
      setTranscript(emptyTranscript())
      setInstrument(configureInstrument(createInstrument(), { contextLength, model }))
      setNowMs(Date.now())
    },
    [clearTimers, contextLength, model]
  )

  const replay = useCallback(() => {
    const fixture = fixtures.find((entry) => entry.id === fixtureId)
    if (!fixture) return
    clearTimers()
    setMode('live')
    setTransport('playing')
    setTranscript(emptyTranscript())
    setInstrument(configureInstrument(createInstrument(), { contextLength, model }))
    setNowMs(Date.now())
    fixture.events.forEach((event, index) => {
      const id = window.setTimeout(() => {
        const stamp = Date.now()
        setTranscript((current) => applyEvent(current, event, stamp))
        setInstrument((current) => applyInstrumentEvent(current, event, stamp))
        if (index === fixture.events.length - 1) setTransport('idle')
      }, index * paceMs)
      timers.current.push(id)
    })
  }, [clearTimers, contextLength, fixtureId, fixtures, model, paceMs])

  const stop = useCallback(() => {
    clearTimers()
    const stamp = Date.now()
    setNowMs(stamp)
    setInstrument((current) => applyInstrumentEvent(requestCancel(current, stamp), CANCEL_EVENT, stamp))
    setTranscript((current) => (current.running ? applyEvent(current, CANCEL_EVENT, stamp) : current))
    setTransport('cancelled')
  }, [clearTimers])

  const view: ViewOptions = useMemo(() => ({ verbose, focus }), [verbose, focus])

  return (
    <div
      className="vc-stage"
      data-testid="instrument-stage"
      data-fixture={fixtureId}
      data-mode={mode}
      data-transport={transport}
      data-phase={instrument.phase}
    >
      <header className="vc-stage__titlebar">
        <span className="vc-stage__title">VibeCode2</span>
        <span className="vc-stage__subtitle">{model ?? 'no model'}</span>
        <span className="vc-stage__spacer" />
        <HudPill state={instrument} nowMs={nowMs} compact={focus} />
      </header>
      <div className="vc-stage__toolbar">
        <div className="vc-gallery__fixtures" role="group" aria-label="Fixture">
          {fixtures.map((entry) => (
            <Chip key={entry.id} label={entry.title} active={entry.id === fixtureId} onClick={() => resetTo(entry.id)} />
          ))}
        </div>
        <span className="vc-stage__spacer" />
        <Button size="sm" icon="refresh" onClick={replay} disabled={transport === 'playing'} data-testid="stage-replay">
          Replay
        </Button>
        <Button size="sm" icon="stop" variant="danger" onClick={stop} disabled={!active && transport !== 'playing'} data-testid="stage-stop">
          Stop
        </Button>
      </div>
      <div className="vc-stage__main">
        <Transcript
          state={transcript}
          view={view}
          modelName={model ?? undefined}
          empty="Press Replay to stream a recorded turn through the instrument."
        />
      </div>
      <div className="vc-stage__dock">
        <StateLine state={instrument} nowMs={nowMs} />
        <div className="vc-stage__composer">
          <span className="vc-stage__placeholder">Ask, plan, or paste a diff…</span>
        </div>
        <span className="vc-stage__note">Phase 4 gate · instrument stage</span>
      </div>
    </div>
  )
}
