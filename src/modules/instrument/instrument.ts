// The instrument — the HUD state, derived only from protocol events and client stamps
// (DIRECTION §5). Pure and time-injectable: every transition takes the arrival stamp
// `nowMs`, so the same fixture replays to the same numbers.
//
//   Idle ─send→ Sending ─iterationStarted→ Thinking (thinkingDelta)
//        Thinking ─assistantMessage→ Writing (textDelta)
//        Writing ─toolStarted→ Running <label> ─toolFinished→ Writing
//        Writing ─buildPassed/buildFailed→ Verifying ─→ Writing / Done
//        any ─pendingQuestion | approvalRequested→ Waiting for you
//        any ─contextCompacted→ Compacting ─→ previous state
//        any ─finished→ Done · ─error→ Error · user cancel→ Interrupted
import type { EventMessage } from '@modules/protocol'

export type InstrumentPhase =
  | 'idle'
  | 'sending'
  | 'thinking'
  | 'writing'
  | 'running'
  | 'verifying'
  | 'waiting'
  | 'compacting'
  | 'done'
  | 'error'
  | 'interrupted'

export interface InstrumentState {
  phase: InstrumentPhase
  /** Where a transient phase (waiting / compacting) returns to. */
  resumePhase: InstrumentPhase | null
  activeToolName: string | null
  activeToolLabel: string | null
  /** Client stamp when the turn began (beginSend) or the engine's turn.started. */
  turnStartedAtMs: number | null
  /** First terminal stamp (turn.finished / turn.error / cancel) — the timer stops here. */
  turnEndedAtMs: number | null
  /** Session totals — what the HUD pill shows. */
  promptTokens: number
  completionTokens: number
  /** Current (or last) turn's reported totals. */
  turnPromptTokens: number
  turnCompletionTokens: number
  /** chars ÷ 4 fallback while a server gives no usage this turn. */
  provisionalTokens: number
  sawUsage: boolean
  /** Latest reported prompt tokens — the context meter reads this. */
  lastPromptTokens: number
  contextLength: number | null
  model: string | null
  /** Arrival stamp of the latest context.compacted event (context inspector footer). */
  lastCompactedAtMs: number | null
  /** Arrival stamp of the first streamed delta this turn. */
  streamStartedAtMs: number | null
  lastDeltaAtMs: number | null
  lastReason: string | null
  cancelRequested: boolean
}

export interface InstrumentContext {
  contextLength?: number | null
  model?: string | null
}

export function createInstrument(context: InstrumentContext = {}): InstrumentState {
  return {
    phase: 'idle',
    resumePhase: null,
    activeToolName: null,
    activeToolLabel: null,
    turnStartedAtMs: null,
    turnEndedAtMs: null,
    promptTokens: 0,
    completionTokens: 0,
    turnPromptTokens: 0,
    turnCompletionTokens: 0,
    provisionalTokens: 0,
    sawUsage: false,
    lastPromptTokens: 0,
    contextLength: context.contextLength ?? null,
    model: context.model ?? null,
    lastCompactedAtMs: null,
    streamStartedAtMs: null,
    lastDeltaAtMs: null,
    lastReason: null,
    cancelRequested: false
  }
}

export function configureInstrument(state: InstrumentState, context: InstrumentContext): InstrumentState {
  return {
    ...state,
    contextLength: context.contextLength !== undefined ? context.contextLength : state.contextLength,
    model: context.model !== undefined ? context.model : state.model
  }
}

const ACTIVE_PHASES: ReadonlySet<InstrumentPhase> = new Set([
  'sending',
  'thinking',
  'writing',
  'running',
  'verifying',
  'waiting',
  'compacting'
])

/** True while a turn is in flight (timer runs, HUD ticks). */
export function isInstrumentActive(state: InstrumentState): boolean {
  return ACTIVE_PHASES.has(state.phase)
}

/** Client-side: the user pressed send, before the engine's turn.started arrives. */
export function beginSend(state: InstrumentState, nowMs: number): InstrumentState {
  return {
    ...state,
    phase: 'sending',
    resumePhase: null,
    activeToolName: null,
    activeToolLabel: null,
    turnStartedAtMs: nowMs,
    turnEndedAtMs: null,
    turnPromptTokens: 0,
    turnCompletionTokens: 0,
    provisionalTokens: 0,
    sawUsage: false,
    streamStartedAtMs: null,
    lastDeltaAtMs: null,
    lastReason: null,
    cancelRequested: false
  }
}

/** Client-side: cancel pressed. The timer stops here; the engine's turn.finished
 *  ("cancelled") then confirms the same terminal state. */
export function requestCancel(state: InstrumentState, nowMs: number): InstrumentState {
  if (!isInstrumentActive(state)) return state
  return {
    ...state,
    phase: 'interrupted',
    resumePhase: null,
    activeToolName: null,
    activeToolLabel: null,
    cancelRequested: true,
    turnEndedAtMs: state.turnEndedAtMs ?? nowMs
  }
}

function addProvisional(state: InstrumentState, chars: number): number {
  return state.provisionalTokens + chars / 4
}

function startNewTurn(state: InstrumentState, nowMs: number | undefined): InstrumentState {
  return {
    ...state,
    phase: 'thinking',
    resumePhase: null,
    activeToolName: null,
    activeToolLabel: null,
    turnStartedAtMs: state.turnStartedAtMs ?? nowMs ?? null,
    turnEndedAtMs: null,
    turnPromptTokens: 0,
    turnCompletionTokens: 0,
    provisionalTokens: 0,
    sawUsage: false,
    streamStartedAtMs: null,
    lastDeltaAtMs: null,
    lastReason: null,
    cancelRequested: false
  }
}

/** Fold one protocol event into the instrument. `nowMs` is the client arrival stamp. */
export function applyInstrumentEvent(state: InstrumentState, event: EventMessage, nowMs?: number): InstrumentState {
  // Compacting is transient: the next non-compaction event resumes the previous phase first.
  if (
    state.phase === 'compacting' &&
    event.type !== 'context.compacted' &&
    event.type !== 'turn.finished' &&
    event.type !== 'turn.error'
  ) {
    state = { ...state, phase: state.resumePhase ?? 'thinking', resumePhase: null }
  }

  switch (event.type) {
    case 'turn.started':
      return startNewTurn(state, nowMs)

    case 'iteration.started':
      if (state.phase === 'idle' || state.phase === 'sending') return { ...state, phase: 'thinking' }
      return state

    case 'thinking.delta': {
      if (!event.text) return state
      return {
        ...state,
        phase: state.phase === 'waiting' || state.phase === 'verifying' ? state.phase : 'thinking',
        streamStartedAtMs: state.streamStartedAtMs ?? nowMs ?? null,
        lastDeltaAtMs: nowMs ?? state.lastDeltaAtMs,
        provisionalTokens: addProvisional(state, event.text.length)
      }
    }

    case 'text.delta': {
      if (!event.text) return state
      return {
        ...state,
        phase: state.phase === 'waiting' || state.phase === 'verifying' ? state.phase : 'writing',
        streamStartedAtMs: state.streamStartedAtMs ?? nowMs ?? null,
        lastDeltaAtMs: nowMs ?? state.lastDeltaAtMs,
        provisionalTokens: addProvisional(state, event.text.length)
      }
    }

    case 'message.assistant': {
      if (event.content !== '' && (state.phase === 'thinking' || state.phase === 'sending' || state.phase === 'idle')) {
        return { ...state, phase: 'writing' }
      }
      return state
    }

    case 'usage': {
      return {
        ...state,
        promptTokens: state.promptTokens + event.promptTokens,
        completionTokens: state.completionTokens + event.completionTokens,
        turnPromptTokens: state.turnPromptTokens + event.promptTokens,
        turnCompletionTokens: state.turnCompletionTokens + event.completionTokens,
        provisionalTokens: 0,
        sawUsage: true,
        lastPromptTokens: event.promptTokens
      }
    }

    case 'tool.started':
      return { ...state, phase: 'running', activeToolName: event.name, activeToolLabel: event.label }

    case 'tool.finished': {
      if (state.phase === 'waiting' && event.name === 'ask_user') {
        return { ...state, phase: 'writing', resumePhase: null, activeToolName: null, activeToolLabel: null }
      }
      if (state.phase !== 'running') return state
      return { ...state, phase: 'writing', activeToolName: null, activeToolLabel: null }
    }

    case 'build.passed':
    case 'build.failed':
      return { ...state, phase: 'verifying', activeToolName: null, activeToolLabel: null }

    case 'question.asked':
    case 'approval.requested': {
      if (state.phase === 'waiting') return state
      return { ...state, phase: 'waiting', resumePhase: state.phase }
    }

    case 'approval.settled': {
      if (state.phase !== 'waiting') return state
      return { ...state, phase: state.resumePhase ?? 'thinking', resumePhase: null }
    }

    case 'tool.result': {
      if (event.invocation.name === 'ask_user' && state.phase === 'waiting') {
        return { ...state, phase: state.resumePhase ?? 'writing', resumePhase: null }
      }
      return state
    }

    case 'context.compacted': {
      const lastCompactedAtMs = nowMs ?? state.lastCompactedAtMs
      // Manual compaction runs between turns: keep the settled phase instead of parking
      // the instrument in Compacting. The old prompt total no longer describes the window.
      if (!isInstrumentActive(state) || state.phase === 'compacting') {
        return { ...state, lastCompactedAtMs, lastPromptTokens: 0 }
      }
      return { ...state, phase: 'compacting', resumePhase: state.phase, lastCompactedAtMs, lastPromptTokens: 0 }
    }

    case 'turn.error':
      return {
        ...state,
        phase: 'error',
        resumePhase: null,
        activeToolName: null,
        activeToolLabel: null,
        lastReason: event.description,
        turnEndedAtMs: state.turnEndedAtMs ?? nowMs ?? null
      }

    case 'turn.finished': {
      const wasCancelled = state.cancelRequested || event.reason === 'cancelled'
      const outcome = event.outcome ?? (event.reason === 'stop' ? 'completed' : wasCancelled ? 'cancelled' : 'error')
      const phase: InstrumentPhase =
        wasCancelled || outcome === 'cancelled' || event.reason === 'interrupted'
          ? 'interrupted'
          : outcome === 'completed' && state.phase !== 'error'
            ? 'done'
            : 'error'
      return {
        ...state,
        phase,
        resumePhase: null,
        activeToolName: null,
        activeToolLabel: null,
        lastReason: event.reason,
        cancelRequested: false,
        // A client cancel already stamped the stop time; keep it so the timer cannot drift.
        turnEndedAtMs: wasCancelled && state.turnEndedAtMs !== null ? state.turnEndedAtMs : (state.turnEndedAtMs ?? nowMs ?? null)
      }
    }

    default:
      // info, stalled, iteration.cap_hit, step.*, hunk.recorded, job, allowlist — no phase change.
      return state
  }
}

export function applyInstrumentEvents(
  state: InstrumentState,
  events: EventMessage[],
  clock?: (event: EventMessage, index: number) => number | undefined
): InstrumentState {
  return events.reduce((current, event, index) => applyInstrumentEvent(current, event, clock?.(event, index)), state)
}

/* ── Selectors ──────────────────────────────────────────────────────────────── */

export function elapsedMs(state: InstrumentState, nowMs: number): number {
  if (state.turnStartedAtMs === null) return 0
  const end = state.turnEndedAtMs ?? nowMs
  return Math.max(0, end - state.turnStartedAtMs)
}

export interface HudTotals {
  prompt: number
  completion: number
  total: number
  /** True while completion comes from the chars ÷ 4 fallback (no usage event yet). */
  provisional: boolean
}

export function hudTotals(state: InstrumentState): HudTotals {
  const provisional = !state.sawUsage && state.provisionalTokens > 0
  const completion = state.completionTokens + (provisional ? Math.round(state.provisionalTokens) : 0)
  return {
    prompt: state.promptTokens,
    completion,
    total: state.promptTokens + completion,
    provisional
  }
}

/** Current-turn completion tokens: reported when the server sent usage, else the estimate. */
export function turnCompletionTokens(state: InstrumentState): number {
  return state.sawUsage ? state.turnCompletionTokens : Math.round(state.provisionalTokens)
}

/** completion tokens ÷ stream seconds (first delta → turn end, or now while streaming). */
export function tokensPerSecond(state: InstrumentState, nowMs: number): number | null {
  if (state.streamStartedAtMs === null) return null
  const end = state.turnEndedAtMs ?? nowMs
  const seconds = (end - state.streamStartedAtMs) / 1000
  if (seconds <= 0) return null
  const completion = turnCompletionTokens(state)
  if (completion <= 0) return null
  return Math.round((completion / seconds) * 10) / 10
}

/** Latest prompt tokens ÷ model context length; null when either is unknown. */
export function contextFraction(state: InstrumentState): number | null {
  if (state.lastPromptTokens <= 0 || state.contextLength === null || state.contextLength <= 0) return null
  return state.lastPromptTokens / state.contextLength
}

export function formatContextPercent(state: InstrumentState): string | null {
  const fraction = contextFraction(state)
  if (fraction === null) return null
  const percent = Math.round(fraction * 100)
  if (percent === 0 && fraction > 0) return '<1%'
  return `${percent}%`
}

/* ── Formatting ─────────────────────────────────────────────────────────────── */

export function phaseWord(phase: InstrumentPhase): string {
  switch (phase) {
    case 'idle':
      return 'Idle'
    case 'sending':
      return 'Sending'
    case 'thinking':
      return 'Thinking'
    case 'writing':
      return 'Writing'
    case 'running':
      return 'Running tool'
    case 'verifying':
      return 'Verifying'
    case 'waiting':
      return 'Waiting for you'
    case 'compacting':
      return 'Compacting'
    case 'done':
      return 'Done'
    case 'error':
      return 'Error'
    case 'interrupted':
      return 'Interrupted'
  }
}

/** mm:ss (hh:mm:ss past an hour) — tabular, frozen at the terminal stamp. */
export function formatTimer(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (value: number) => value.toString().padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`
}

/** The running-tool target shown after the state word: the label without its verb tail. */
export function activeToolDetail(state: InstrumentState): string | null {
  if (state.phase !== 'running') return null
  const label = state.activeToolLabel?.replace(/^Running\s+/, '').replace(/…+$/, '').trim()
  if (label) return label
  return state.activeToolName
}

export interface StateLineView {
  word: string
  detail: string | null
  /** Frozen timer text; null while Idle (nothing has run yet). */
  timer: string | null
}

export function stateLineView(state: InstrumentState, nowMs: number): StateLineView {
  return {
    word: phaseWord(state.phase),
    detail: activeToolDetail(state),
    timer: state.phase === 'idle' ? null : formatTimer(elapsedMs(state, nowMs))
  }
}
