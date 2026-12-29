// Phase-10 UX/UI gate stage (`#/ux`). Replays one scripted multi-step turn — thinking,
// streamed prose with code/list/table, a live plan card, a tool call, a hero approval row,
// and a final answer — through the real transcript + instrument reducers and views.
// `?snapshot=1` renders the settled result for evidence; otherwise Play runs it live.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { EventMessage } from '@modules/protocol'
import {
  applyInstrumentEvent,
  beginSend,
  configureInstrument,
  createInstrument,
  HudPill,
  StateLine,
  type InstrumentState
} from '@modules/instrument'
import {
  applyEvent,
  emptyTranscript,
  Transcript,
  type TranscriptState,
  type Verbosity,
  type ViewOptions
} from '@modules/transcript'
import './ux-stage.css'

interface Step {
  delay: number
  event: EventMessage
}

const THINKING = [
  'Let me think about the choreography: ',
  'stream the prose with a smooth rAF cadence, ',
  'seal the thinking card with its duration, ',
  'track the plan card as each step settles, ',
  'then pause at the approval row'
]
const THINKING_FULL = THINKING.join('')

const PROSE = `### Warm Instrument, finished

Token deltas drain on \`requestAnimationFrame\`, so the caret advances smoothly instead of jumping with each network burst.

\`\`\`ts
const cadence = requestAnimationFrame(drain)
stream((burst) => queue.push(burst))
\`\`\`

| Surface | Motion |
| --- | --- |
| Thinking | shimmer → seal |
| Tools | fade + rise |
| Approvals | hero card |

- thinking seals with *Thought for Ns*
- plan steps settle in place
- approvals stay the hero card

`

const PLAN_0 = `Plan — Ship Phase 10
1. [~] Quiet thinking receipt
2. [ ] Stream prose smoothly
3. [ ] Gate the shell command
Progress: 0/3 complete`

const PLAN_1 = `Plan — Ship Phase 10
1. [x] Quiet thinking receipt → sealed
2. [~] Stream prose smoothly
3. [ ] Gate the shell command
Progress: 1/3 complete`

const PLAN_2 = `Plan — Ship Phase 10
1. [x] Quiet thinking receipt → sealed
2. [x] Stream prose smoothly → settled
3. [~] Gate the shell command
Progress: 2/3 complete`

const PLAN_3 = `Plan — Ship Phase 10
1. [x] Quiet thinking receipt → sealed
2. [x] Stream prose smoothly → settled
3. [x] Gate the shell command → approved
Progress: 3/3 complete`

const FINAL = 'The approval landed once and every plan step has settled. The desk is ready for your next turn.'

function splitChunks(text: string, size: number): string[] {
  const chunks: string[] = []
  for (let index = 0; index < text.length; index += size) chunks.push(text.slice(index, index + size))
  return chunks
}

function buildScript(): Step[] {
  const steps: Step[] = []
  const push = (event: EventMessage, delay = 42): void => {
    steps.push({ delay, event })
  }
  const now = new Date().toISOString()
  push({ type: 'turn.started', turnId: 'ux-turn-1' }, 60)
  push({ type: 'message.user', id: 'ux-user-1', content: 'Ship the Phase 10 polish and show me the plan.', timestamp: now }, 80)
  push({ type: 'iteration.started', iteration: 1 }, 30)
  push({ type: 'step.started', iteration: 1 }, 30)
  for (const chunk of THINKING) push({ type: 'thinking.delta', text: chunk }, 95)
  push({ type: 'text.delta', text: '### Warm Instrument, finished\n\n' }, 60)
  for (const chunk of splitChunks(PROSE.slice(PROSE.indexOf('\n\n') + 2), 24)) {
    push({ type: 'text.delta', text: chunk }, 26)
  }
  push(
    {
      type: 'message.assistant',
      id: 'ux-assistant-1',
      content: PROSE,
      reasoningContent: THINKING_FULL,
      toolCalls: [],
      timestamp: now,
      workDurationSeconds: 8.6,
      thinkingDurationSeconds: 3.2
    },
    40
  )
  push(
    {
      type: 'tool.result',
      invocation: { id: 'ux-plan-1', name: 'create_plan', arguments: '{"goal":"Ship Phase 10"}' },
      result: { content: PLAN_0, isError: false, mutatedPaths: [] }
    },
    60
  )
  push(
    {
      type: 'tool.result',
      invocation: { id: 'ux-plan-2', name: 'update_todo', arguments: '{"step":2}' },
      result: { content: PLAN_1, isError: false, mutatedPaths: [] }
    },
    220
  )
  push(
    {
      type: 'tool.started',
      id: 'ux-shell',
      name: 'run_shell',
      label: 'Running shell — touch DEPLOY_MARKER'
    },
    90
  )
  push(
    {
      type: 'approval.requested',
      id: 'ux-approval-1',
      toolName: 'run_shell',
      reason: 'Ask mode requires approval for run_shell',
      command: 'touch DEPLOY_MARKER',
      detail: 'Runs in the project folder · writes DEPLOY_MARKER',
      permissionRequestAlreadyEvaluated: true
    },
    180
  )
  push({ type: 'tool.updated', id: 'ux-shell', output: 'waiting for approval…' }, 120)
  push(
    {
      type: 'tool.result',
      invocation: { id: 'ux-plan-3', name: 'update_todo', arguments: '{"step":3}' },
      result: { content: PLAN_2, isError: false, mutatedPaths: [] }
    },
    240
  )
  push({ type: 'approval.settled', id: 'ux-approval-1', decision: 'once' }, 260)
  push({ type: 'tool.finished', id: 'ux-shell', name: 'run_shell', label: 'Ran shell — touch DEPLOY_MARKER', isError: false }, 60)
  push(
    {
      type: 'tool.result',
      invocation: { id: 'ux-shell', name: 'run_shell', arguments: '{"command":"touch DEPLOY_MARKER"}' },
      result: { content: '$ touch DEPLOY_MARKER\n[exit 0]\n', isError: false, mutatedPaths: ['DEPLOY_MARKER'] }
    },
    70
  )
  push(
    {
      type: 'tool.result',
      invocation: { id: 'ux-plan-4', name: 'update_todo', arguments: '{"step":4}' },
      result: { content: PLAN_3, isError: false, mutatedPaths: [] }
    },
    160
  )
  for (const chunk of splitChunks(FINAL, 16)) push({ type: 'text.delta', text: chunk }, 24)
  push(
    {
      type: 'message.assistant',
      id: 'ux-assistant-2',
      content: FINAL,
      toolCalls: [],
      timestamp: now,
      workDurationSeconds: 2.1
    },
    40
  )
  push({ type: 'usage', promptTokens: 420, completionTokens: 96 }, 50)
  push({ type: 'turn.finished', reason: 'stop' }, 60)
  return steps
}

const SCRIPT = buildScript()

function query(): URLSearchParams {
  const hash = window.location.hash.replace(/^#\/?/, '')
  const [, raw = ''] = hash.split('?')
  return new URLSearchParams(raw)
}

function applyAll(view: ViewOptions): { transcript: TranscriptState; instrument: InstrumentState; nowMs: number } {
  let transcript = emptyTranscript()
  let instrument = configureInstrument(createInstrument(), { contextLength: 8192, model: 'ux-preview-model · 8K' })
  instrument = beginSend(instrument, 0)
  let stamp = 0
  for (const step of SCRIPT) {
    stamp += 320
    transcript = applyEvent(transcript, step.event, stamp)
    instrument = applyInstrumentEvent(instrument, step.event, stamp)
  }
  void view
  return { transcript, instrument, nowMs: stamp }
}

export function UxStage() {
  const params = useMemo(() => query(), [])
  const snapshotMode = params.get('snapshot') === '1'
  const theme = params.get('theme')
  const verbosityParam = params.get('verbosity')
  const verbosity: Verbosity =
    verbosityParam === 'quiet' || verbosityParam === 'verbose' ? verbosityParam : 'standard'
  const focus = params.get('focus') === 'on'
  const view: ViewOptions = { verbose: verbosity, focus }
  const pace = Number(params.get('pace')) || 1
  const initial = useMemo(() => {
    if (snapshotMode) return applyAll(view)
    const instrument = configureInstrument(createInstrument(), { contextLength: 8192, model: 'ux-preview-model · 8K' })
    return { transcript: emptyTranscript(), instrument, nowMs: 0 }
  }, [snapshotMode])

  const [transcript, setTranscript] = useState<TranscriptState>(initial.transcript)
  const [instrument, setInstrument] = useState<InstrumentState>(initial.instrument)
  const [cursor, setCursor] = useState(snapshotMode ? SCRIPT.length : 0)
  const [playing, setPlaying] = useState(false)
  const [done, setDone] = useState(snapshotMode)
  const [clock, setClock] = useState(initial.nowMs)
  const startedAtRef = useRef(0)
  const timers = useRef<number[]>([])

  useEffect(() => {
    if (!theme) return
    document.documentElement.dataset.theme = theme
    return () => {
      delete document.documentElement.dataset.theme
    }
  }, [theme])

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setClock(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [playing])

  const clearTimers = useCallback(() => {
    for (const id of timers.current) window.clearTimeout(id)
    timers.current = []
  }, [])
  useEffect(() => clearTimers, [clearTimers])

  const play = useCallback(() => {
    clearTimers()
    const start = Date.now()
    startedAtRef.current = start
    let base = configureInstrument(createInstrument(), { contextLength: 8192, model: 'ux-preview-model · 8K' })
    base = beginSend(base, start)
    setTranscript(emptyTranscript())
    setInstrument(base)
    setCursor(0)
    setClock(start)
    setDone(false)
    setPlaying(true)
    const runStep = (index: number): void => {
      const step = SCRIPT[index]
      if (!step) return
      const timer = window.setTimeout(() => {
        const stamp = Date.now()
        setTranscript((previous) => applyEvent(previous, step.event, stamp))
        setInstrument((previous) => applyInstrumentEvent(previous, step.event, stamp))
        setCursor(index + 1)
        setClock(stamp)
        if (index + 1 >= SCRIPT.length) {
          setPlaying(false)
          setDone(true)
          return
        }
        runStep(index + 1)
      }, Math.max(1, step.delay * pace))
      timers.current.push(timer)
    }
    runStep(0)
  }, [clearTimers, pace])

  return (
    <div
      className="vc-ux"
      data-testid="ux-stage"
      data-playing={String(playing)}
      data-done={String(done)}
      data-cursor={cursor}
      data-total={SCRIPT.length}
      data-phase={instrument.phase}
    >
      <header className="vc-ux__bar">
        <span className="vc-ux__brand">VibeCode2</span>
        <span className="vc-ux__crumb">Warm Instrument · Phase 10</span>
        <span className="vc-ux__spacer" />
        <HudPill state={instrument} nowMs={playing ? clock : undefined} compact={focus} />
      </header>
      <main className="vc-ux__stage">
        <div className="vc-ux__column">
          {!snapshotMode ? (
            <div className="vc-ux__controls">
              <button type="button" className="vc-ux__play" data-testid="ux-play" onClick={play} disabled={playing}>
                {playing ? 'Playing…' : done ? 'Replay stream' : 'Play stream'}
              </button>
              <span className="vc-ux__mode" data-testid="ux-mode">
                {verbosity} · {focus ? 'focus on' : 'focus off'} · {theme ?? 'system'}
              </span>
            </div>
          ) : null}
          <Transcript
            state={transcript}
            view={view}
            follow
            modelName="ux-preview-model · 8K"
            empty={<span>Press Play to watch one scripted turn.</span>}
          />
          <footer className="vc-ux__dock">
            <StateLine state={instrument} nowMs={playing ? clock : undefined} />
            <div className="vc-ux__composer" aria-hidden="true">
              <span>Ask, plan, or paste a diff…</span>
              <span className="vc-ux__send">Send</span>
            </div>
          </footer>
        </div>
      </main>
    </div>
  )
}
