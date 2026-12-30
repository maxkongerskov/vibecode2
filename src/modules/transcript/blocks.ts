// Transcript block model — protocol events folded into an ordered, immutable node list.
// The reduction is structural-sharing: an event replaces at most the blocks it touches,
// so earlier blocks keep their object identity and memoised renderers skip them. That is
// what "stable append" means for the streaming prose below.
import type { ApprovalDecision, EventMessage, PatchDecision, UserAttachment } from '@modules/protocol'
import { PLAN_TOOLS, parsePlanChecklist, type PlanStepStatus } from './plan'
export type { PlanStepStatus } from './plan'

export type Verbosity = 'quiet' | 'standard' | 'verbose'

export interface BlockBase {
  /** Stable across the whole session — React key and memo identity. */
  id: string
  turnId: string
}

export interface UserBlock extends BlockBase {
  kind: 'user'
  content: string
  timestamp: string
  /** Attachment cards that were attached to the input card when this draft was sent. */
  attachments?: UserAttachment[]
}

export interface AssistantBlock extends BlockBase {
  kind: 'assistant'
  content: string
  /** True while text.delta is still arriving. */
  streaming: boolean
  timestamp?: string
  workDurationSeconds?: number
  thinkingDurationSeconds?: number
  /** Number of tool calls announced in the final message (0 for a pure prose answer). */
  toolCallCount?: number
}

export interface ThinkingBlock extends BlockBase {
  kind: 'thinking'
  content: string
  streaming: boolean
  durationSeconds?: number
  /** Client arrival stamp when the first reasoning delta opened this block. */
  startedAtMs?: number
  /** Client arrival stamp when the block sealed (prose/tool/final message/turn end). */
  finishedAtMs?: number
}

export type ToolState = 'running' | 'ok' | 'error'

export interface ToolBlock extends BlockBase {
  kind: 'tool'
  callId: string
  name: string
  label: string
  state: ToolState
  /** Live output fragments (tool.updated). */
  output?: string
  /** JSON arguments as the engine sent them (tool.result.invocation.arguments). */
  arguments?: string
  /** Final result body (tool.result). */
  resultContent?: string
  isError?: boolean
  mutatedPaths?: string[]
  startedAtMs?: number
  finishedAtMs?: number
  durationMs?: number
}

export interface BuildGuardBlock extends BlockBase {
  kind: 'build-guard'
  status: 'passed' | 'failed' | 'skipped'
  log?: string
  reason?: string
}

export interface CompactionBlock extends BlockBase {
  kind: 'compaction'
  summaryPreview: string
  droppedMessages: number
}

export interface QuestionBlock extends BlockBase {
  kind: 'question'
  expired?: boolean
  questionId: string
  question: string
  options: string[]
  answer?: string
}

export interface ApprovalBlock extends BlockBase {
  kind: 'approval'
  expired?: boolean
  requestId: string
  toolName: string
  command?: string
  detail: string
  reason: string
  projectRoot?: string
  decision?: ApprovalDecision
}

/** Ask-mode host patch review: one unified-diff preview awaiting Accept / Reject. */
export interface PatchBlock extends BlockBase {
  kind: 'patch'
  expired?: boolean
  requestId: string
  path: string
  diff: string
  fileCount: number
  decision?: PatchDecision
}

/** The session plan checklist (create_plan / update_todo / revise_plan result). */
export interface PlanBlock extends BlockBase {
  kind: 'plan'
  goal: string
  steps: { id: string; status: PlanStepStatus; text: string; result?: string }[]
  complete: number
  total: number
}

export interface InfoBlock extends BlockBase {
  kind: 'info'
  tone: 'info' | 'stalled' | 'cap' | 'usage' | 'step' | 'notice' | 'allowlist' | 'job' | 'browser'
  message: string
  /** Detail line shown when expanded / in verbose. */
  detail?: string
}

export interface FooterBlock extends BlockBase {
  kind: 'footer'
  reason: string
  durationMs?: number
  promptTokens: number
  completionTokens: number
  /** completion tokens ÷ stream seconds (first delta → turn end); absent without deltas/timing. */
  tokPerSecond?: number
  model?: string
}

export interface ErrorBlock extends BlockBase {
  kind: 'error'
  description: string
}

export interface DiffBlockModel extends BlockBase {
  kind: 'diff'
  path: string
  /** Unified diff text. */
  text: string
}

export type TranscriptBlock =
  | UserBlock
  | AssistantBlock
  | ThinkingBlock
  | ToolBlock
  | BuildGuardBlock
  | CompactionBlock
  | QuestionBlock
  | ApprovalBlock
  | PatchBlock
  | PlanBlock
  | InfoBlock
  | FooterBlock
  | ErrorBlock
  | DiffBlockModel

export interface TranscriptState {
  blocks: TranscriptBlock[]
  activeTurnId: string | null
  turnKey: string
  turnStartedAtMs: number | null
  activeAssistantId: string | null
  activeThinkingId: string | null
  assistantSeq: number
  thinkingSeq: number
  toolSeq: number
  promptTokens: number
  completionTokens: number
  /** Arrival stamp of the turn's first streamed delta (text or thinking). */
  firstDeltaAtMs: number | null
  /** Arrival stamp of the most recent delta. */
  lastDeltaAtMs: number | null
  /** True between turn.started and turn.finished. */
  running: boolean
}

export function emptyTranscript(): TranscriptState {
  return {
    blocks: [],
    activeTurnId: null,
    turnKey: 't0',
    turnStartedAtMs: null,
    activeAssistantId: null,
    activeThinkingId: null,
    assistantSeq: 0,
    thinkingSeq: 0,
    toolSeq: 0,
    promptTokens: 0,
    completionTokens: 0,
    firstDeltaAtMs: null,
    lastDeltaAtMs: null,
    running: false
  }
}

function patch<T extends TranscriptBlock>(blocks: TranscriptBlock[], id: string, update: (block: T) => T): TranscriptBlock[] {
  let changed = false
  const next = blocks.map((block) => {
    if (block.id !== id) return block
    const updated = update(block as T)
    if (updated === block) return block
    changed = true
    return updated
  })
  return changed ? next : blocks
}

function findLast<T extends TranscriptBlock>(
  blocks: TranscriptBlock[],
  predicate: (block: TranscriptBlock) => boolean
): T | undefined {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i]
    if (block && predicate(block)) return block as T
  }
  return undefined
}

// A provider can reuse a call id in a later turn, including after a restart.
function toolBlockId(state: TranscriptState, callId: string): string {
  const id = `tool-${callId}`
  return state.blocks.some(b => b.id === id && b.turnId !== (state.activeTurnId ?? state.turnKey))
    ? `${state.turnKey}-${id}` : id
}

/** Close open streams and controls. Losing a waiter confirms neither a decision nor a tool outcome. */
function sealStreaming(state: TranscriptState, blocks: TranscriptBlock[], nowMs?: number): TranscriptBlock[] {
  return blocks.map((block) => {
    if (((block.kind === 'patch' || block.kind === 'approval') && !block.decision) ||
        (block.kind === 'question' && block.answer === undefined)) return { ...block, expired: true }
    if (block.kind === 'tool' && block.state === 'running') {
      return { kind: 'info', id: block.id, turnId: block.turnId, tone: 'notice',
        message: `Interrupted: ${block.label || block.name} No result was confirmed.`, detail: block.output }
    }
    if (block.kind === 'assistant' && block.streaming) {
      return { ...block, streaming: false }
    }
    if (block.kind === 'thinking' && block.streaming) {
      const finishedAtMs = nowMs ?? block.finishedAtMs
      const durationSeconds =
        block.durationSeconds ??
        (block.startedAtMs !== undefined && finishedAtMs !== undefined
          ? Math.max(0, finishedAtMs - block.startedAtMs) / 1000
          : undefined)
      return { ...block, streaming: false, finishedAtMs, ...(durationSeconds !== undefined ? { durationSeconds } : {}) }
    }
    return block
  })
}

function withDeltaStamp(state: TranscriptState, nowMs: number | undefined): TranscriptState {
  if (nowMs === undefined) return state
  return {
    ...state,
    firstDeltaAtMs: state.firstDeltaAtMs ?? nowMs,
    lastDeltaAtMs: nowMs
  }
}

/** Fold one protocol event into the transcript. `nowMs` is the client arrival stamp. */
export function applyEvent(state: TranscriptState, event: EventMessage, nowMs?: number): TranscriptState {
  switch (event.type) {
    case 'turn.started': {
      const seq = Number(state.turnKey.slice(1)) + 1
      return {
        ...state,
        activeTurnId: event.turnId,
        turnKey: `t${seq}`,
        turnStartedAtMs: nowMs ?? null,
        activeAssistantId: null,
        activeThinkingId: null,
        assistantSeq: 0,
        thinkingSeq: 0,
        toolSeq: 0,
        promptTokens: 0,
        completionTokens: 0,
        firstDeltaAtMs: null,
        lastDeltaAtMs: null,
        running: true
      }
    }

    case 'message.user': {
      const attachments =
        event.attachments && event.attachments.length > 0
          ? event.attachments.map((entry) => ({ ...entry }))
          : undefined
      const block: UserBlock = {
        kind: 'user',
        id: `user-${event.id}`,
        turnId: state.activeTurnId ?? state.turnKey,
        content: event.content,
        timestamp: event.timestamp,
        ...(attachments ? { attachments } : {})
      }
      return { ...state, blocks: [...state.blocks, block] }
    }

    case 'thinking.delta': {
      if (!event.text) return state
      const timed = withDeltaStamp(state, nowMs)
      if (timed.activeThinkingId) {
        const id = timed.activeThinkingId
        return {
          ...timed,
          blocks: patch<ThinkingBlock>(timed.blocks, id, (b) => ({ ...b, content: b.content + event.text }))
        }
      }
      const id = `${timed.turnKey}-th${timed.thinkingSeq + 1}`
      const block: ThinkingBlock = {
        kind: 'thinking',
        id,
        turnId: timed.activeTurnId ?? timed.turnKey,
        content: event.text,
        streaming: true,
        ...(nowMs !== undefined ? { startedAtMs: nowMs } : {})
      }
      return {
        ...timed,
        thinkingSeq: timed.thinkingSeq + 1,
        activeThinkingId: id,
        blocks: [...timed.blocks, block]
      }
    }

    case 'text.delta': {
      if (!event.text) return state
      const timed = withDeltaStamp(state, nowMs)
      if (timed.activeAssistantId) {
        const id = timed.activeAssistantId
        return {
          ...timed,
          blocks: patch<AssistantBlock>(timed.blocks, id, (b) => ({ ...b, content: b.content + event.text }))
        }
      }
      const id = `${timed.turnKey}-a${timed.assistantSeq + 1}`
      const block: AssistantBlock = {
        kind: 'assistant',
        id,
        turnId: timed.activeTurnId ?? timed.turnKey,
        content: event.text,
        streaming: true
      }
      return {
        ...timed,
        assistantSeq: timed.assistantSeq + 1,
        activeAssistantId: id,
        blocks: [...timed.blocks, block]
      }
    }

    case 'message.assistant': {
      const finalizeThinking = (blocks: TranscriptBlock[]): TranscriptBlock[] => {
        if (!state.activeThinkingId) return blocks
        return patch<ThinkingBlock>(blocks, state.activeThinkingId, (b) => {
          const durationSeconds =
            event.thinkingDurationSeconds ??
            (b.startedAtMs !== undefined && nowMs !== undefined
              ? Math.max(0, nowMs - b.startedAtMs) / 1000
              : b.durationSeconds)
          return {
            ...b,
            streaming: false,
            content: b.content || event.reasoningContent || '',
            ...(nowMs !== undefined ? { finishedAtMs: nowMs } : {}),
            ...(durationSeconds !== undefined ? { durationSeconds } : {})
          }
        })
      }
      const meta = {
        timestamp: event.timestamp,
        workDurationSeconds: event.workDurationSeconds,
        thinkingDurationSeconds: event.thinkingDurationSeconds,
        toolCallCount: event.toolCalls.length
      }
      if (state.activeAssistantId) {
        const blocks = finalizeThinking(
          patch<AssistantBlock>(state.blocks, state.activeAssistantId, (b) => ({
            ...b,
            ...meta,
            content: event.content,
            streaming: false
          }))
        )
        return { ...state, blocks, activeAssistantId: null, activeThinkingId: null }
      }
      // No streamed text (a pure tool-call step, or a server that sent no deltas).
      if (!event.content && !event.reasoningContent) {
        const blocks = finalizeThinking(state.blocks)
        return { ...state, blocks, activeThinkingId: null }
      }
      let blocks = finalizeThinking(state.blocks)
      const id = `${state.turnKey}-a${state.assistantSeq + 1}`
      const block: AssistantBlock = {
        kind: 'assistant',
        id,
        turnId: state.activeTurnId ?? state.turnKey,
        content: event.content,
        streaming: false,
        ...meta
      }
      blocks = [...blocks, block]
      return { ...state, blocks, assistantSeq: state.assistantSeq + 1, activeAssistantId: null, activeThinkingId: null }
    }

    case 'tool.started': {
      const id = toolBlockId(state, event.id)
      const existing = state.blocks.find((b) => b.kind === 'tool' && b.id === id)
      if (existing) return state
      const block: ToolBlock = {
        kind: 'tool',
        id,
        turnId: state.activeTurnId ?? state.turnKey,
        callId: event.id,
        name: event.name,
        label: event.label,
        state: 'running',
        startedAtMs: nowMs
      }
      return { ...state, blocks: [...state.blocks, block] }
    }

    case 'tool.updated': {
      return {
        ...state,
        blocks: patch<ToolBlock>(state.blocks, toolBlockId(state, event.id), (b) => ({
          ...b,
          output: (b.output ?? '') + event.output
        }))
      }
    }

    case 'tool.finished': {
      return {
        ...state,
        blocks: patch<ToolBlock>(state.blocks, toolBlockId(state, event.id), (b) => ({
          ...b,
          // A refusal that already landed stays red: AgentCore's completion event reports
          // the execution outcome, and a call the gate refused never executed.
          state: event.isError || b.isError ? 'error' : b.state === 'error' ? 'error' : 'ok',
          label: event.label,
          finishedAtMs: nowMs,
          durationMs: b.startedAtMs !== undefined && nowMs !== undefined ? Math.max(0, nowMs - b.startedAtMs) : b.durationMs
        }))
      }
    }

    case 'tool.result': {
      const callId = event.invocation.id
      const id = toolBlockId(state, callId)
      const exists = state.blocks.some((b) => b.id === id)
      let blocks: TranscriptBlock[]
      if (exists) {
        blocks = patch<ToolBlock>(state.blocks, id, (b) => ({
          ...b,
          arguments: event.invocation.arguments,
          resultContent: event.result.content,
          isError: event.result.isError,
          mutatedPaths: event.result.mutatedPaths,
          state: event.result.isError ? 'error' : b.state === 'error' ? 'error' : b.state === 'running' ? 'ok' : b.state
        }))
      } else {
        // A result with no lifecycle events: still show the card.
        blocks = [
          ...state.blocks,
          {
            kind: 'tool',
            id,
            turnId: state.activeTurnId ?? state.turnKey,
            callId,
            name: event.invocation.name,
            label: event.invocation.name,
            state: event.result.isError ? 'error' : 'ok',
            arguments: event.invocation.arguments,
            resultContent: event.result.content,
            isError: event.result.isError,
            mutatedPaths: event.result.mutatedPaths
          }
        ]
      }
      // ask_user: the answer comes back as the tool result — settle the question card.
      if (event.invocation.name === 'ask_user' && !event.result.isError) {
        const open = findLast<QuestionBlock>(blocks, (b) => b.kind === 'question' && !b.expired && b.answer === undefined)
        if (open) {
          blocks = patch<QuestionBlock>(blocks, open.id, (b) => ({ ...b, answer: event.result.content }))
        }
      }
      // Plan tools: fold the rendered checklist into one live plan card.
      if (PLAN_TOOLS.has(event.invocation.name) && !event.result.isError) {
        const parsed = parsePlanChecklist(event.result.content)
        if (parsed) {
          const existing = blocks.find((b) => b.kind === 'plan')
          if (existing) {
            blocks = patch<PlanBlock>(blocks, existing.id, (b) => ({ ...b, ...parsed }))
          } else {
            blocks = [
              ...blocks,
              {
                kind: 'plan',
                id: 'plan',
                turnId: state.activeTurnId ?? state.turnKey,
                ...parsed
              }
            ]
          }
        }
      }
      return { ...state, blocks }
    }

    case 'build.passed':
      return {
        ...state,
        blocks: [
          ...state.blocks,
          { kind: 'build-guard', id: `${state.turnKey}-bg${state.blocks.length}`, turnId: state.activeTurnId ?? state.turnKey, status: 'passed' }
        ]
      }

    case 'build.failed':
      return {
        ...state,
        blocks: [
          ...state.blocks,
          { kind: 'build-guard', id: `${state.turnKey}-bg${state.blocks.length}`, turnId: state.activeTurnId ?? state.turnKey, status: 'failed', log: event.log }
        ]
      }

    case 'build.skipped':
      return {
        ...state,
        blocks: [
          ...state.blocks,
          { kind: 'build-guard', id: `${state.turnKey}-bg${state.blocks.length}`, turnId: state.activeTurnId ?? state.turnKey, status: 'skipped', reason: event.reason }
        ]
      }

    case 'context.compacted':
      return {
        ...state,
        blocks: [
          ...state.blocks,
          {
            kind: 'compaction',
            id: `${state.turnKey}-cp${state.blocks.length}`,
            turnId: state.activeTurnId ?? state.turnKey,
            summaryPreview: event.summaryPreview,
            droppedMessages: event.droppedMessages
          }
        ]
      }

    case 'question.asked': {
      const exists = state.blocks.some((b) => b.kind === 'question' && b.id === `q-${event.id}`)
      if (exists) return state
      const block: QuestionBlock = {
        kind: 'question',
        id: `q-${event.id}`,
        turnId: state.activeTurnId ?? state.turnKey,
        questionId: event.id,
        question: event.question,
        options: event.options
      }
      return { ...state, blocks: [...state.blocks, block] }
    }

    case 'approval.requested': {
      const exists = state.blocks.some((b) => b.kind === 'approval' && b.id === `ap-${event.id}`)
      if (exists) return state
      const block: ApprovalBlock = {
        kind: 'approval',
        id: `ap-${event.id}`,
        turnId: state.activeTurnId ?? state.turnKey,
        requestId: event.id,
        toolName: event.toolName,
        command: event.command,
        detail: event.detail,
        reason: event.reason,
        projectRoot: event.projectRoot
      }
      return { ...state, blocks: [...state.blocks, block] }
    }

    case 'approval.settled': {
      return {
        ...state,
        blocks: patch<ApprovalBlock>(state.blocks, `ap-${event.id}`, (b) => ({ ...b, decision: event.decision }))
      }
    }

    case 'patch.requested': {
      const exists = state.blocks.some((b) => b.kind === 'patch' && b.id === `pa-${event.id}`)
      if (exists) return state
      const block: PatchBlock = {
        kind: 'patch',
        id: `pa-${event.id}`,
        turnId: state.activeTurnId ?? state.turnKey,
        requestId: event.id,
        path: event.path,
        diff: event.diff,
        fileCount: event.fileCount
      }
      return { ...state, blocks: [...state.blocks, block] }
    }

    case 'patch.settled': {
      return {
        ...state,
        blocks: patch<PatchBlock>(state.blocks, `pa-${event.id}`, (b) => ({ ...b, decision: event.decision }))
      }
    }

    case 'hunk.recorded': {
      // The protocol carries the hunk id + path; the diff text arrives in the tool result.
      const id = `${state.turnKey}-hunk-${event.hunkId}`
      if (state.blocks.some((b) => b.id === id)) return state
      const block: DiffBlockModel = {
        kind: 'diff',
        id,
        turnId: state.activeTurnId ?? state.turnKey,
        path: event.path,
        text: ''
      }
      return { ...state, blocks: [...state.blocks, block] }
    }

    case 'usage': {
      return {
        ...state,
        promptTokens: state.promptTokens + event.promptTokens,
        completionTokens: state.completionTokens + event.completionTokens,
        blocks: [
          ...state.blocks,
          {
            kind: 'info',
            id: `${state.turnKey}-usage-${state.blocks.length}`,
            turnId: state.activeTurnId ?? state.turnKey,
            tone: 'usage',
            message: `${event.promptTokens.toLocaleString('en-US')} in · ${event.completionTokens.toLocaleString('en-US')} out`
          }
        ]
      }
    }

    case 'info':
      return {
        ...state,
        blocks: [
          ...state.blocks,
          { kind: 'info', id: `${state.turnKey}-info-${state.blocks.length}`, turnId: state.activeTurnId ?? state.turnKey, tone: 'info', message: event.message }
        ]
      }

    case 'stalled':
      return {
        ...state,
        blocks: [
          ...state.blocks,
          {
            kind: 'info',
            id: `${state.turnKey}-stalled-${state.blocks.length}`,
            turnId: state.activeTurnId ?? state.turnKey,
            tone: 'stalled',
            message: 'The model repeated the same step',
            detail: event.repeatedSignature
          }
        ]
      }

    case 'iteration.cap_hit':
      return {
        ...state,
        blocks: [
          ...state.blocks,
          {
            kind: 'info',
            id: `${state.turnKey}-cap-${state.blocks.length}`,
            turnId: state.activeTurnId ?? state.turnKey,
            tone: 'cap',
            message: `Iteration cap reached (${event.cap} steps)`
          }
        ]
      }

    case 'tool.allowlist_stripped':
      return {
        ...state,
        blocks: [
          ...state.blocks,
          {
            kind: 'info',
            id: `${state.turnKey}-allowlist-${state.blocks.length}`,
            turnId: state.activeTurnId ?? state.turnKey,
            tone: 'allowlist',
            message: event.summary,
            detail: `stripped: ${[...event.strippedUnknown, ...event.strippedBanned].join(', ')}`
          }
        ]
      }

    case 'background.job.completed':
      return {
        ...state,
        blocks: [
          ...state.blocks,
          {
            kind: 'info',
            id: `${state.turnKey}-job-${event.taskId}`,
            turnId: state.activeTurnId ?? state.turnKey,
            tone: 'job',
            message: `${event.summary}`,
            detail: `${event.kind} · ${event.status}`
          }
        ]
      }

    case 'turn.error': {
      return {
        ...state,
        blocks: [
          ...state.blocks,
          { kind: 'error', id: `${state.turnKey}-err`, turnId: state.activeTurnId ?? state.turnKey, description: event.description }
        ]
      }
    }

    case 'browser.visit': {
      const ok = event.ok
      const host = event.host
      const title = event.title?.trim() || host
      const message = ok ? `Browsed ${host} — ${title}` : `Refused ${host}`
      const detail = ok ? event.url : event.detail ?? 'Host not on allow-list'
      const block: InfoBlock = {
        kind: 'info',
        id: `${state.turnKey}-browse-${event.id}`,
        turnId: state.activeTurnId ?? state.turnKey,
        tone: 'browser',
        message,
        detail
      }
      return { ...state, blocks: [...state.blocks, block] }
    }

    case 'turn.finished': {
      const sealed = sealStreaming(state, state.blocks, nowMs)
      const durationMs =
        state.turnStartedAtMs !== undefined && state.turnStartedAtMs !== null && nowMs !== undefined
          ? Math.max(0, nowMs - state.turnStartedAtMs)
          : undefined
      const streamMs = state.firstDeltaAtMs !== null && nowMs !== undefined ? nowMs - state.firstDeltaAtMs : undefined
      const perSecondBase = streamMs !== undefined && streamMs > 0 ? streamMs : durationMs
      const tokPerSecond =
        perSecondBase !== undefined && perSecondBase > 0
          ? Math.round((state.completionTokens / (perSecondBase / 1000)) * 10) / 10
          : undefined
      const footer: FooterBlock = {
        kind: 'footer',
        id: `${state.turnKey}-footer`,
        // Same turn identity as the turn's prose/tool blocks so hover grouping and the
        // copy-answer action find the matching answer.
        turnId: state.activeTurnId ?? state.turnKey,
        reason: event.reason,
        durationMs,
        promptTokens: state.promptTokens,
        completionTokens: state.completionTokens,
        ...(tokPerSecond !== undefined && state.completionTokens > 0 ? { tokPerSecond } : {})
      }
      return {
        ...state,
        blocks: [...sealed, footer],
        running: false,
        activeTurnId: null,
        activeAssistantId: null,
        activeThinkingId: null
      }
    }

    // Presentation-neutral or verbose-only rows that carry no block of their own.
    case 'iteration.started':
    case 'step.started':
    case 'step.finished':
      return state

    default:
      return state
  }
}

/** Replay a whole event list (a fixture or a restored session). */
export function replayEvents(events: EventMessage[], clock?: (event: EventMessage, index: number) => number | undefined): TranscriptState {
  return events.reduce((state, event, index) => applyEvent(state, event, clock?.(event, index)), emptyTranscript())
}

/**
 * Restore a stored transcript (Phase 6 — resume/session reload from VibeCode2's store).
 * Blocks come back from disk: malformed entries are dropped, anything still marked
 * streaming is sealed (the app closed mid-turn), and the turn counter continues after
 * the highest turn already present so new block ids never collide with restored ones.
 */
export function hydrateTranscript(raw: unknown[]): TranscriptState {
  const base = emptyTranscript()
  const blocks: TranscriptBlock[] = []
  let maxTurn = 0
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const source = entry as TranscriptBlock
    if (typeof source.id !== 'string' || typeof source.kind !== 'string' || typeof source.turnId !== 'string') continue
    const match = /^t(\d+)-/.exec(source.id) ?? /^t(\d+)$/.exec(source.turnId)
    if (match) maxTurn = Math.max(maxTurn, Number(match[1]))
    if (source.kind === 'assistant' || source.kind === 'thinking') {
      blocks.push({ ...source, streaming: false })
    } else {
      blocks.push(source)
    }
  }
  const last = blocks.at(-1)
  // A saved user request without its terminal footer survived a process loss.
  // Only the sidecar can decide whether it has a matching recovery point.
  if (last && blocks.some(b => b.turnId === last.turnId && b.kind === 'user') &&
      !blocks.some(b => b.turnId === last.turnId && b.kind === 'footer')) {
    blocks.push({ kind: 'footer', id: `interrupted-${last.turnId}`, turnId: last.turnId,
      reason: 'interrupted', promptTokens: 0, completionTokens: 0 })
  }
  return { ...base, blocks: sealStreaming(base, blocks), turnKey: `t${maxTurn}`, running: false }
}

/* ── Client-side updates (the user acted before the engine echoed) ────────── */

export function answerQuestion(state: TranscriptState, questionId: string, answer: string): TranscriptState {
  return {
    ...state,
    blocks: patch<QuestionBlock>(state.blocks, `q-${questionId}`, (b) => ({ ...b, answer }))
  }
}

export function decideApproval(state: TranscriptState, requestId: string, decision: ApprovalDecision): TranscriptState {
  return {
    ...state,
    blocks: patch<ApprovalBlock>(state.blocks, `ap-${requestId}`, (b) => ({ ...b, decision }))
  }
}

export function decidePatch(state: TranscriptState, requestId: string, decision: PatchDecision): TranscriptState {
  return {
    ...state,
    blocks: patch<PatchBlock>(state.blocks, `pa-${requestId}`, (b) => ({ ...b, decision }))
  }
}

/* ── Presentation policy (DIRECTION §6, Verbose) ───────────────────────────── */

export interface ViewOptions {
  verbose: Verbosity
  /** Focus overrides Verbose to Quiet and folds tool cards to the state line. */
  focus: boolean
}

/**
 * Effective verbosity: Focus forces Quiet regardless of the Verbose chip.
 * Returns what the renderer uses to decide which rows survive.
 */
export function effectiveVerbosity(view: ViewOptions): Verbosity {
  return view.focus ? 'quiet' : view.verbose
}

/**
 * The assistant's prose answer for one turn — what the copy-answer action puts on the
 * clipboard. Tool output, thinking, user bubbles and other turns are deliberately excluded.
 */
export function turnCopyText(blocks: readonly TranscriptBlock[], turnId: string): string {
  return blocks
    .filter(
      (block): block is AssistantBlock =>
        block.kind === 'assistant' && block.turnId === turnId && !block.streaming && block.content.trim() !== ''
    )
    .map((block) => block.content.trim())
    .join('\n\n')
}

/** Blocks hidden at this verbosity (the raw list stays intact — only the view narrows). */
export function isBlockHidden(block: TranscriptBlock, view: ViewOptions): boolean {
  const verbosity = effectiveVerbosity(view)
  switch (block.kind) {
    case 'info':
      // Usage/info/step rows are the Verbose drawer's content; notices still show in Standard.
      if (verbosity === 'verbose') return false
      if (block.tone === 'browser') return false
      if (block.tone === 'stalled' || block.tone === 'cap' || block.tone === 'notice' || block.tone === 'allowlist' || block.tone === 'job') {
        return verbosity === 'quiet'
      }
      return true
    case 'diff':
      return verbosity === 'quiet'
    case 'tool':
      // ask_user is represented by its QuestionCard in Standard/Quiet; Verbose shows the raw call too.
      if (block.name === 'ask_user') return verbosity !== 'verbose'
      // Plan tools fold into the plan card; Verbose keeps the raw calls.
      if (PLAN_TOOLS.has(block.name)) return verbosity !== 'verbose'
      // Focus folds tool cards to the state line only; Quiet keeps a one-line receipt (the component decides).
      return view.focus
    case 'compaction':
      // A completed compaction is a structural event in the conversation: always show
      // its clear separator line, even in Quiet/Focus, so the transcript stays honest
      // about when earlier context was summarized.
      return false
    case 'build-guard':
      // A skipped build check is developer detail, not conversation chrome.
      return block.status === 'skipped' && verbosity !== 'verbose'
    case 'approval':
      // A settled receipt leaves the prose column in Focus; a pending one blocks the turn and stays.
      return view.focus && block.decision !== undefined
    case 'patch':
      // Same rule as approvals: pending blocks the turn, settled recedes in Focus.
      return view.focus && block.decision !== undefined
    case 'plan':
      return false
    case 'thinking':
      // Quiet collapses reasoning to a chip; the block stays and the component collapses it.
      return false
    default:
      return false
  }
}
