// Transcript renderer — one component per block kind, memoised on the block object.
// Structural sharing in blocks.ts means an arriving text.delta re-renders only the
// streaming prose; every earlier row is skipped by React.memo identity comparison.
import { Fragment, memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { Badge, Button, Icon, type BadgeTone, type IconName } from '@modules/design-system'
import type { ApprovalDecision, PatchDecision } from '@modules/protocol'
import { suggestionForApproval, suggestionLabel, type PermissionRule } from '@modules/permissions'
import {
  effectiveVerbosity,
  isBlockHidden,
  type ApprovalBlock,
  type AssistantBlock,
  type BuildGuardBlock,
  type CompactionBlock,
  type FooterBlock,
  type InfoBlock,
  type PatchBlock,
  type PlanBlock,
  type QuestionBlock,
  type ThinkingBlock,
  type ToolBlock,
  type TranscriptBlock,
  type TranscriptState,
  type UserBlock,
  type Verbosity,
  type ViewOptions,
  turnCopyText
} from './blocks'
import { CodeBlock, DiffBlock } from './CodeBlock'
import {
  formatClock,
  formatDuration,
  formatSeconds,
  formatTokens,
  friendlyApprovalPrompt,
  friendlyToolLabel,
  prettyArguments,
  summarizeToolArgs,
  tidyEngineText,
} from './format'
import { deriveTurnFileChanges, type FileChangeSummary } from './file-changes'
import { Markdown } from './markdown'

export interface TranscriptActions {
  onAnswer?: (questionId: string, answer: string) => void
  onDecideApproval?: (requestId: string, decision: ApprovalDecision) => void
  onDecidePatch?: (requestId: string, decision: PatchDecision) => void
  /** Persist a suggested rule (the approval row then allows this call once). */
  onAddRule?: (rule: PermissionRule) => void
  onForkTurn?: (turnId: string) => void
  /** Restore the files edited by a turn (Claude-style file card Undo). */
  onUndoEdit?: (turnId: string) => void
}

export interface PendingUserComment {
  id: string
  content: string
  state: 'queued' | 'steering' | 'steered'
  onSteer?(): void
  onDismiss?(): void
}

export interface TranscriptProps extends TranscriptActions {
  state: TranscriptState
  view: ViewOptions
  /** Scroll a search hit's turn into view (nonce re-triggers the same turn). */
  scrollTarget?: { turnId: string; nonce: number }
  /** Model name printed in each turn footer when the block itself carries none. */
  modelName?: string
  /** Rendered when there are no blocks yet. */
  empty?: ReactNode
  /** Live desk: follow new blocks at the bottom unless the reader scrolled up. */
  follow?: boolean
  /** Follow-ups typed while a turn is running, shown beneath the transcript. */
  pendingComments?: PendingUserComment[]
}


function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * rAF-batched text cadence for streaming prose: the network may deliver a burst of deltas
 * (or one huge delta); painting eases toward the latest full text a frame at a time so the
 * caret advances smoothly instead of jumping. Settled or reduced-motion content is exact.
 */
function useSmoothText(full: string, streaming: boolean): string {
  const [shown, setShown] = useState(full)
  const shownRef = useRef(full)
  const targetRef = useRef(full)
  targetRef.current = full
  useEffect(() => {
    if (!streaming || prefersReducedMotion()) {
      shownRef.current = full
      setShown(full)
      return
    }
    let frame = 0
    const tick = (): void => {
      const target = targetRef.current
      const current = shownRef.current
      if (current === target) return
      if (current.length >= target.length) {
        shownRef.current = target
        setShown(target)
        return
      }
      const step = Math.max(1, Math.ceil((target.length - current.length) * 0.36))
      const next = target.slice(0, current.length + step)
      shownRef.current = next
      setShown(next)
      if (next.length < target.length) frame = requestAnimationFrame(tick)
    }
    if (shownRef.current !== full) frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
    // The loop reads targetRef so a new delta only updates the ref and restarts smoothly
    // when the previous frame batch went idle.
  }, [full, streaming])
  return streaming ? shown : full
}

/** Live elapsed seconds for a streaming thinking card; sealed cards use its duration. */
function useThinkingElapsed(block: ThinkingBlock): number | undefined {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!block.streaming || block.startedAtMs === undefined) return
    const timer = window.setInterval(() => setTick((value) => value + 1), 200)
    return () => window.clearInterval(timer)
  }, [block.streaming, block.startedAtMs])
  if (!block.streaming) {
    if (block.durationSeconds !== undefined) return block.durationSeconds
    if (block.startedAtMs !== undefined && block.finishedAtMs !== undefined) {
      return Math.max(0, block.finishedAtMs - block.startedAtMs) / 1000
    }
    return undefined
  }
  if (block.startedAtMs === undefined) return undefined
  return Math.max(0, Date.now() - block.startedAtMs) / 1000
}

function shortElapsed(seconds: number | undefined): string | undefined {
  if (seconds === undefined || !Number.isFinite(seconds)) return undefined
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/* ── Shared bits ────────────────────────────────────────────────────────────── */

function StateGlyph({ state }: { state: ToolBlock['state'] }) {
  if (state === 'running') return <span className="vc-spin" role="img" aria-label="Running" />
  if (state === 'error') return <Icon name="warning" size={14} className="vc-glyph vc-glyph--err" aria-label="Failed" />
  return <Icon name="check" size={14} className="vc-glyph vc-glyph--ok" aria-label="Done" />
}

function toolIcon(name: string): IconName {
  switch (name) {
    case 'run_shell':
      return 'bolt'
    case 'read_file':
      return 'file'
    case 'write_file':
    case 'edit_file':
    case 'apply_patch':
      return 'pencil'
    case 'list_directory':
      return 'folder-open'
    case 'grep':
    case 'glob':
    case 'search':
      return 'search'
    case 'ask_user':
      return 'question'
    case 'web_fetch':
      return 'external'
    default:
      return 'bolt'
  }
}

function looksLikeDiff(text: string): boolean {
  return /(^|\n)(diff --git |@@ |--- [ab]\/|\+\+\+ [ab]\/)/.test(text)
}

/* ── Rows ───────────────────────────────────────────────────────────────────── */

const UserRow = memo(function UserRow({ block }: { block: UserBlock }) {
  const clock = formatClock(block.timestamp)
  return (
    <div className="vc-block vc-block--user" data-block="user">
      <div className="vc-user-bubble">
        <div className="vc-user-text">{block.content}</div>
        {clock ? (
          <time className="vc-user-time" dateTime={block.timestamp} title={block.timestamp}>
            {clock}
          </time>
        ) : null}
      </div>
    </div>
  )
})

const PendingUserRow = memo(function PendingUserRow({ comment }: { comment: PendingUserComment }) {
  return (
    <div
      className="vc-block vc-block--user vc-block--pending"
      data-block="user"
      data-pending={comment.state}
      data-testid="pending-comment"
    >
      <div className="vc-user-bubble">
        <div className="vc-user-text">{comment.content}</div>
      </div>
      <div className="vc-user-pending-actions">
        {comment.state === 'queued' ? (
          <>
            <span className="vc-user-pending-label">Queued</span>
            {comment.onSteer ? (
              <button
                type="button"
                className="vc-user-steer"
                data-testid="pending-comment-steer"
                title="Stop the current turn and send this comment now"
                onClick={comment.onSteer}
              >
                Steer
              </button>
            ) : null}
            {comment.onDismiss ? (
              <button
                type="button"
                className="vc-user-dismiss"
                aria-label="Remove queued message"
                title="Remove queued message"
                onClick={comment.onDismiss}
              >
                <Icon name="close" size={12} />
              </button>
            ) : null}
          </>
        ) : comment.state === 'steering' ? (
          <span className="vc-user-pending-label vc-user-pending-label--steered" data-testid="pending-comment-steering">
            Stopping the agent…
          </span>
        ) : (
          <span className="vc-user-pending-label vc-user-pending-label--steered">
            Steered · applies at the next checkpoint
          </span>
        )}
      </div>
    </div>
  )
})

const AssistantProse = memo(function AssistantProse({ block, verbosity }: { block: AssistantBlock; verbosity: Verbosity }) {
  // rAF-batched display text; settled/reduced-motion renders the exact content immediately.
  const visible = useSmoothText(block.content, block.streaming)
  // Nothing written yet while the model is still thinking — the instrument shows that state.
  if (block.content === '' && block.streaming) return null
  const meta =
    verbosity === 'verbose'
      ? [
          block.workDurationSeconds !== undefined ? `worked ${formatSeconds(block.workDurationSeconds)}` : undefined,
          block.toolCallCount !== undefined && block.toolCallCount > 0
            ? `${block.toolCallCount} tool call${block.toolCallCount === 1 ? '' : 's'}`
            : undefined
        ].filter(Boolean)
      : []
  return (
    <div className="vc-block vc-block--assistant" data-block="assistant" data-streaming={block.streaming}>
      <Markdown
        text={visible}
        className={`vc-prose vc-prose--${verbosity}${block.streaming ? ' vc-prose--streaming' : ''}`}
      />
      {meta.length > 0 ? <div className="vc-assistant-meta">{meta.join(' · ')}</div> : null}
    </div>
  )
})

const ThinkingBlockView = memo(function ThinkingBlockView({ block, verbosity }: { block: ThinkingBlock; verbosity: Verbosity }) {
  const elapsed = useThinkingElapsed(block)
  const duration = formatSeconds(block.durationSeconds ?? elapsed)
  const liveClock = shortElapsed(elapsed)
  const label = block.streaming ? 'Thinking' : `Thought${duration ? ` for ${duration}` : ''}`
  if (verbosity === 'quiet') {
    return (
      <div className="vc-block vc-block--thinking" data-block="thinking" data-streaming={block.streaming}>
        <span className="vc-thinking-chip">
          <Icon name="bolt" size={12} />
          <span>{block.streaming ? `Thinking${liveClock ? ` · ${liveClock}` : '…'}` : label}</span>
        </span>
      </div>
    )
  }
  return (
    <details className={`vc-thinking${block.streaming ? ' vc-thinking--live' : ' vc-thinking--sealed'}`} data-block="thinking" data-streaming={block.streaming} open={verbosity === 'verbose'}>
      <summary className="vc-thinking__summary">
        <Icon name="bolt" size={13} className="vc-thinking__glyph" />
        <span className="vc-thinking__label">{label}</span>
        {block.streaming && liveClock ? (
          <span className="vc-thinking__meta" data-testid="thinking-elapsed">
            {liveClock}
          </span>
        ) : null}
        <Icon name="chevron-right" size={13} className="vc-thinking__chev" />
      </summary>
      <div className="vc-thinking__body">
        <Markdown text={block.content} className="vc-prose vc-prose--thinking" />
      </div>
    </details>
  )
})

const ToolCardView = memo(function ToolCardView({ block, verbosity }: { block: ToolBlock; verbosity: Verbosity }) {
  const [open, setOpen] = useState(verbosity === 'verbose')
  const args = summarizeToolArgs(block.name, block.arguments)
  const duration = formatDuration(block.durationMs)
  const friendly = friendlyToolLabel(block.name, block.isError === true)
  const technicalLabel = block.label || block.name
  const bodyContent = block.isError ? tidyEngineText(block.resultContent ?? block.output) : (block.resultContent ?? block.output)
  const hasBody = Boolean(block.arguments || bodyContent || (block.mutatedPaths && block.mutatedPaths.length > 0))

  if (verbosity === 'quiet') {
    return (
      <div className={`vc-tool-receipt vc-tool-receipt--${block.state}`} data-block="tool" data-state={block.state} title={technicalLabel}>
        <StateGlyph state={block.state} />
        <span className="vc-tool-receipt__label">{friendly}</span>
        {duration ? <span className="vc-tool-receipt__time">{duration}</span> : null}
      </div>
    )
  }

  return (
    <div className={`vc-tool vc-tool--${block.state}`} data-block="tool" data-state={block.state}>
      <button
        type="button"
        className="vc-tool__head"
        aria-expanded={hasBody ? open : undefined}
        disabled={!hasBody}
        title={technicalLabel}
        onClick={() => {
          if (hasBody) setOpen((value) => !value)
        }}
      >
        <span className="vc-tool__icon">
          {block.state === 'running' ? (
            <span className="vc-spin" role="img" aria-label="Running" />
          ) : block.isError === true || block.state === 'error' ? (
            <Icon name="warning" size={14} className="vc-glyph--err" aria-label="Failed" />
          ) : (
            <Icon name={toolIcon(block.name)} size={14} aria-label="Done" />
          )}
        </span>
        <span className="vc-tool__label">{friendly}</span>
        {verbosity === 'verbose' && args ? <span className="vc-tool__args">{args}</span> : null}
        <span className="vc-tool__spacer" />
        {duration ? <span className="vc-tool__time">{duration}</span> : null}
        {hasBody ? <Icon name="chevron-down" size={13} className={`vc-tool__chev${open ? ' is-open' : ''}`} /> : null}
      </button>
      {hasBody && open ? (
        <div className="vc-tool__body">
          {block.arguments ? (
            <div className="vc-tool__section">
              <div className="vc-tool__caption">Technical details</div>
              <CodeBlock code={prettyArguments(block.arguments) ?? block.arguments} lang="json" />
            </div>
          ) : null}
          {bodyContent ? (
            <div className="vc-tool__section">
              <div className="vc-tool__caption">{block.isError ? 'Error' : 'Output'}</div>
              {looksLikeDiff(bodyContent) ? (
                <DiffBlock text={bodyContent} />
              ) : (
                <CodeBlock code={bodyContent} lang={block.isError ? 'text' : undefined} copyable className={block.isError ? 'vc-code--error' : undefined} />
              )}
            </div>
          ) : null}
          {block.mutatedPaths && block.mutatedPaths.length > 0 ? (
            <div className="vc-tool__paths">
              {block.mutatedPaths.map((path) => (
                <span key={path} className="vc-tool__path">
                  <Icon name="pencil" size={12} />
                  {path}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
})

/** A run of consecutive tool calls folds into one quiet Claude-style activity line. */
const ToolActivityView = memo(function ToolActivityView({
  tools,
  rows
}: {
  tools: ToolBlock[]
  rows: ReactNode
}) {
  const active = tools.some((block) => block.state === 'running')
  const failures = tools.filter((block) => block.state === 'error').length
  const latest = tools[tools.length - 1]!
  const totalMs = tools.reduce((sum, block) => sum + (block.durationMs ?? 0), 0)
  const duration = totalMs >= 100 ? formatDuration(totalMs) : undefined
  const steps = tools.length
  const label = active
    ? `${friendlyToolLabel(latest.name)}…`
    : `Worked${duration ? ` for ${duration}` : ''}`
  return (
    <details
      className={`vc-tool-group${active ? ' is-active' : ''}${failures > 0 ? ' has-failure' : ''}`}
      data-testid="tool-activity"
      data-block="tool-group"
      data-state={active ? 'running' : failures > 0 ? 'failed' : 'done'}
      data-count={steps}
      data-failures={failures}
    >
      <summary className="vc-tool-group__summary">
        {active ? (
          <span className="vc-spin" role="img" aria-label="Working" />
        ) : failures > 0 ? (
          <Icon name="warning" size={13} className="vc-glyph--err" aria-label="Some steps failed" />
        ) : (
          <Icon name="check" size={13} className="vc-tool-group__ok" aria-label="Done" />
        )}
        <span className="vc-tool-group__label">{label}</span>
        <span className="vc-tool-group__meta">· {steps} {steps === 1 ? 'step' : 'steps'}</span>
        {failures > 0 ? <span className="vc-tool-group__failed">· {failures} failed</span> : null}
        <Icon name="chevron-down" size={13} className="vc-tool-group__chev" />
      </summary>
      <div className="vc-tool-group__rows">{rows}</div>
    </details>
  )
})

const BuildGuardView = memo(function BuildGuardView({ block }: { block: BuildGuardBlock }) {
  if (block.status === 'passed') {
    return (
      <div className="vc-block vc-guard vc-guard--ok" data-block="build-guard" data-status="passed">
        <Icon name="check" size={13} className="vc-glyph vc-glyph--ok" />
        <span>Build passed</span>
      </div>
    )
  }
  if (block.status === 'skipped') {
    return (
      <div className="vc-block vc-guard vc-guard--skipped" data-block="build-guard" data-status="skipped">
        <Icon name="info" size={13} />
        <span>Build skipped{block.reason ? ` · ${block.reason}` : ''}</span>
      </div>
    )
  }
  return (
    <div className="vc-guard vc-guard--failed" data-block="build-guard" data-status="failed">
      <div className="vc-guard__head">
        <Badge tone="err">Build failed</Badge>
        <span className="vc-guard__hint">Fix the build before moving on.</span>
      </div>
      {block.log ? <CodeBlock code={block.log} lang="text" /> : null}
    </div>
  )
})

const CompactionView = memo(function CompactionView({ block, verbosity }: { block: CompactionBlock; verbosity: Verbosity }) {
  return (
    <div className="vc-compaction" data-block="compaction" data-testid="compaction-line" role="separator" aria-label="Context compacted">
      <span className="vc-compaction__line" />
      <span className="vc-compaction__label">
        <Icon name="refresh" size={12} />
        Context compacted — {block.droppedMessages} earlier message{block.droppedMessages === 1 ? '' : 's'} summarized
      </span>
      <span className="vc-compaction__line" />
      {verbosity === 'verbose' && block.summaryPreview ? <div className="vc-compaction__preview">{block.summaryPreview}</div> : null}
    </div>
  )
})

const QuestionView = memo(function QuestionView({ block, onAnswer }: { block: QuestionBlock; onAnswer?: TranscriptActions['onAnswer'] }) {
  const answered = block.answer !== undefined
  const freeform = answered && !block.options.includes(block.answer ?? '')
  return (
    <div className={`vc-question${answered ? ' vc-question--answered' : ''}`} data-block="question" data-answered={answered}>
      <div className="vc-question__head">
        <Icon name="question" size={15} className="vc-question__glyph" />
        <span className="vc-question__title">{block.question}</span>
      </div>
      {block.options.length > 0 ? (
        <div className="vc-question__options" role="group" aria-label="Answer options">
          {block.options.map((option) => {
            const chosen = block.answer === option
            return (
              <button
                key={option}
                type="button"
                className={`vc-question__option${chosen ? ' is-chosen' : ''}`}
                disabled={answered || !onAnswer}
                aria-pressed={chosen}
                onClick={() => onAnswer?.(block.questionId, option)}
              >
                {chosen ? <Icon name="check" size={13} /> : null}
                <span>{option}</span>
              </button>
            )
          })}
        </div>
      ) : null}
      {freeform ? <div className="vc-question__answer">Answered: {block.answer}</div> : null}
    </div>
  )
})

function decisionLabel(decision: ApprovalDecision | undefined, toolName: string): string {
  switch (decision) {
    case 'once':
      return `Allowed once · ${toolName}`
    case 'always':
      return `Always allowed · ${toolName}`
    case 'never':
      return `Denied · never ask again for ${toolName}`
    case 'deny':
      return `Denied · ${toolName}`
    default:
      return `Approval needed · ${toolName}`
  }
}

const ApprovalView = memo(function ApprovalView({
  block,
  verbosity,
  onDecide,
  onAddRule
}: {
  block: ApprovalBlock
  verbosity: Verbosity
  onDecide?: TranscriptActions['onDecideApproval']
  onAddRule?: TranscriptActions['onAddRule']
}) {
  const pending = block.decision === undefined
  const allowed = block.decision === 'once' || block.decision === 'always'
  const tone: BadgeTone = pending ? 'warn' : allowed ? 'ok' : 'err'
  const suggestion = pending ? suggestionForApproval(block.toolName, block.command) : null
  // Browser mutations always need a fresh row: no lasting Always/Never grant for page actions.
  const browserVerb = block.toolName === 'browser_click' || block.toolName === 'browser_type'

  if (!pending && verbosity === 'quiet') {
    return (
      <div className="vc-approval-receipt" data-block="approval" data-decision={block.decision}>
        <Icon name="shield" size={13} className={allowed ? 'vc-glyph--ok' : 'vc-glyph--err'} />
        <span>{decisionLabel(block.decision, block.toolName)}</span>
      </div>
    )
  }

  return (
    <div
      className={`vc-approval${pending ? ' vc-approval--pending' : ' vc-approval--settled'}`}
      data-block="approval"
      data-pending={pending}
      data-decision={block.decision ?? 'pending'}
    >
      <div className="vc-approval__head">
        <Icon name="shield" size={15} className="vc-approval__glyph" />
        <span className="vc-approval__title">{decisionLabel(block.decision, block.toolName)}</span>
        {pending && block.reason ? <span className="vc-approval__reason">{block.reason}</span> : null}
        {!pending ? <Badge tone={tone}>{allowed ? 'Allowed' : 'Denied'}</Badge> : null}
      </div>
      {pending ? <p className="vc-approval__ask">{friendlyApprovalPrompt(block.toolName)}</p> : null}
      {block.command || (pending && block.detail && block.detail !== block.command) ? (
        <details className="vc-approval__technical">
          <summary>Technical details</summary>
          {block.command ? (
            <div className="vc-approval__command">
              <span className="vc-approval__prompt" aria-hidden="true">
                $
              </span>
              <code>{block.command}</code>
            </div>
          ) : null}
          {pending && block.detail && block.detail !== block.command ? <div className="vc-approval__detail">{block.detail}</div> : null}
        </details>
      ) : null}
      {pending ? (
        <div className="vc-approval__actions">
          <Button size="sm" onClick={() => onDecide?.(block.requestId, 'deny')}>
            Deny
          </Button>
          <Button size="sm" variant="primary" onClick={() => onDecide?.(block.requestId, 'once')}>
            Allow once
          </Button>
          {!browserVerb ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => onDecide?.(block.requestId, 'always')}>
                Always allow
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onDecide?.(block.requestId, 'never')}>
                Never allow
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {pending && suggestion && onAddRule ? (
        <button
          type="button"
          className="vc-approval__suggestion"
          data-testid="approval-suggestion"
          onClick={() => {
            onAddRule(suggestion)
            onDecide?.(block.requestId, 'once')
          }}
        >
          <Icon name="plus" size={12} />
          <span>{suggestionLabel(suggestion)}</span>
          <span className="vc-approval__suggestion-hint">adds an allow rule for this prefix</span>
        </button>
      ) : null}
    </div>
  )
})

function patchDecisionLabel(decision: PatchDecision | undefined, path: string): string {
  switch (decision) {
    case 'acceptAll':
      return `Patch accepted · ${path}`
    case 'rejectAll':
      return `Patch rejected · ${path}`
    default:
      return `Patch review needed · ${path}`
  }
}

const PatchView = memo(function PatchView({
  block,
  verbosity,
  onDecide
}: {
  block: PatchBlock
  verbosity: Verbosity
  onDecide?: TranscriptActions['onDecidePatch']
}) {
  const pending = block.decision === undefined
  const accepted = block.decision === 'acceptAll'
  const [open, setOpen] = useState(false)
  if (!pending && verbosity === 'quiet') {
    return (
      <div className="vc-approval-receipt vc-patch-receipt" data-block="patch" data-decision={block.decision}>
        <Icon name="file" size={13} className={accepted ? 'vc-glyph--ok' : 'vc-glyph--err'} />
        <span>{patchDecisionLabel(block.decision, block.path)}</span>
      </div>
    )
  }
  return (
    <div
      className={`vc-patch-disclosure${pending ? ' vc-patch-disclosure--pending' : ' vc-patch-disclosure--settled'}`}
      data-block="patch"
      data-pending={pending}
      data-decision={block.decision ?? 'pending'}
      data-open={open ? 'true' : 'false'}
    >
      <div className="vc-patch-disclosure__row">
        <button
          type="button"
          className="vc-patch-disclosure__toggle"
          data-testid="review-changes-toggle"
          aria-expanded={open}
          aria-label={open ? 'Hide changes' : 'Review changes'}
          onClick={() => setOpen((value) => !value)}
        >
          <Icon name="chevron-down" size={14} className={`vc-patch-disclosure__caret${open ? ' is-open' : ''}`} />
          <span className="vc-patch-disclosure__title">{patchDecisionLabel(block.decision, block.path)}</span>
          <span className="vc-patch-disclosure__count">{block.fileCount === 1 ? '1 file' : `${block.fileCount} files`}</span>
          {!pending ? <Badge tone={accepted ? 'ok' : 'err'}>{accepted ? 'Accepted' : 'Rejected'}</Badge> : null}
        </button>
        {pending ? (
          <div className="vc-approval__actions vc-patch-disclosure__actions">
            <Button size="sm" onClick={() => onDecide?.(block.requestId, 'rejectAll')}>
              Reject
            </Button>
            <Button size="sm" variant="primary" onClick={() => onDecide?.(block.requestId, 'acceptAll')}>
              Accept changes
            </Button>
          </div>
        ) : null}
      </div>
      {open && block.diff ? (
        <div className="vc-patch__diff">
          <DiffBlock path={block.path} text={block.diff} />
        </div>
      ) : null}
    </div>
  )
})

function planMarker(status: PlanBlock['steps'][number]['status']): ReactNode {
  switch (status) {
    case 'done':
      return <Icon name="check" size={13} className="vc-glyph vc-glyph--ok" aria-label="Done" />
    case 'inProgress':
      return <span className="vc-spin" role="img" aria-label="In progress" />
    case 'failed':
      return <Icon name="warning" size={13} className="vc-glyph vc-glyph--err" aria-label="Failed" />
    case 'skipped':
      return <span className="vc-plan__skip" aria-label="Skipped">–</span>
    default:
      return <span className="vc-plan__todo" aria-label="Pending" />
  }
}

const PlanCardView = memo(function PlanCardView({ block }: { block: PlanBlock }) {
  const total = block.total || block.steps.length
  const complete = Math.min(block.complete, total)
  const pct = total > 0 ? Math.round((complete / total) * 100) : 0
  return (
    <div className="vc-plan" data-block="plan" data-complete={complete} data-total={total} data-testid="plan-card" role="group" aria-label={`Plan progress ${complete} of ${total}`} aria-valuenow={complete} aria-valuemax={total}>
      <div className="vc-plan__head">
        <span className="vc-plan__title">{block.goal}</span>
        <Badge tone={total > 0 && complete >= total ? 'ok' : 'neutral'}>
          {complete}/{total} complete
        </Badge>
      </div>
      <div className="vc-plan__bar" aria-hidden="true">
        <span className="vc-plan__bar-fill" style={{ width: `${pct}%` }} />
      </div>
      <ol className="vc-plan__steps">
        {block.steps.map((step) => (
          <li key={step.id} className={`vc-plan__step vc-plan__step--${step.status}`} data-status={step.status}>
            <span className="vc-plan__marker">{planMarker(step.status)}</span>
            <span className="vc-plan__step-text">
              {step.text}
              {step.result ? <span className="vc-plan__step-result"> → {step.result}</span> : null}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
})

function infoIcon(tone: InfoBlock['tone']): IconName {
  switch (tone) {
    case 'usage':
      return 'clock'
    case 'stalled':
    case 'cap':
      return 'warning'
    case 'job':
      return 'bolt'
    case 'step':
      return 'chevron-right'
    case 'allowlist':
      return 'shield'
    case 'browser':
      return 'external'
    default:
      return 'info'
  }
}

const InfoRowView = memo(function InfoRowView({ block, verbosity }: { block: InfoBlock; verbosity: Verbosity }) {
  const showDetail = block.detail && (verbosity === 'verbose' || block.tone === 'stalled' || block.tone === 'cap' || block.tone === 'browser')
  return (
    <div className={`vc-info vc-info--${block.tone}`} data-block="info" data-tone={block.tone}>
      <Icon name={infoIcon(block.tone)} size={12} className="vc-info__glyph" />
      <span className="vc-info__msg">{block.message}</span>
      {showDetail ? <span className="vc-info__detail">{block.detail}</span> : null}
    </div>
  )
})

function reasonMeta(reason: string): { label: string; tone: BadgeTone } {
  if (reason === 'stop' || reason === 'completed' || reason === 'done') return { label: 'Done', tone: 'ok' }
  if (reason === 'cancelled') return { label: 'Interrupted', tone: 'warn' }
  if (reason.startsWith('error:')) return { label: 'Turn failed', tone: 'err' }
  if (reason.includes('cap')) return { label: 'Step cap reached', tone: 'warn' }
  return { label: reason, tone: 'neutral' }
}

const TurnFooterView = memo(function TurnFooterView({
  block,
  verbosity,
  modelName,
  copyText,
  answerTimestamp,
  onFork
}: {
  block: FooterBlock
  verbosity: Verbosity
  modelName?: string
  /** Assistant prose for this turn when it has a settled answer worth copying. */
  copyText?: string
  answerTimestamp?: string
  onFork?: (turnId: string) => void
}) {
  const meta = reasonMeta(block.reason)
  const duration = formatDuration(block.durationMs)
  const total = block.promptTokens + block.completionTokens
  const model = block.model ?? modelName
  const normalStop = block.reason === 'stop'
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (copiedTimer.current !== undefined) window.clearTimeout(copiedTimer.current)
    },
    []
  )

  const copyAnswer = (): void => {
    if (!copyText) return
    // SSR and plain-node renders have no navigator.clipboard; stay a quiet no-op there.
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
    if (!clipboard) return
    void clipboard
      .writeText(copyText)
      .then(() => {
        setCopied(true)
        if (copiedTimer.current !== undefined) window.clearTimeout(copiedTimer.current)
        copiedTimer.current = window.setTimeout(() => setCopied(false), 1600)
      })
      .catch(() => undefined)
  }

  return (
    <div className="vc-turn-footer" data-block="footer" data-reason={block.reason}>
      {!normalStop || verbosity === 'verbose' ? <Badge tone={meta.tone}>{meta.label}</Badge> : null}
      <span className="vc-turn-footer__meta">
        {answerTimestamp ? (
          <time className="vc-turn-footer__time" dateTime={answerTimestamp} title={answerTimestamp}>
            {formatClock(answerTimestamp)}
          </time>
        ) : null}
        {duration ? <span>{duration}</span> : null}
        {total > 0 ? (
          <span data-testid="turn-tokens">
            {verbosity === 'verbose'
              ? `${formatTokens(block.promptTokens)} in · ${formatTokens(block.completionTokens)} out`
              : `${formatTokens(block.promptTokens)}↑ ${formatTokens(block.completionTokens)}↓`}
          </span>
        ) : null}
        {block.tokPerSecond !== undefined ? (
          <span data-testid="turn-rate">{block.tokPerSecond} tok/s</span>
        ) : null}
        {model ? <span className="vc-turn-footer__model">{model}</span> : null}
      </span>
      {copyText ? (
        <button
          type="button"
          className="vc-turn-footer__copy"
          data-testid="copy-turn-answer"
          data-copied={copied ? 'true' : undefined}
          title={copied ? 'Copied' : 'Copy answer'}
          aria-label={copied ? 'Copied' : 'Copy answer'}
          onClick={copyAnswer}
        >
          <Icon name={copied ? 'check' : 'copy'} size={14} />
        </button>
      ) : null}
      {onFork ? (
        <button
          type="button"
          className="vc-turn-footer__fork"
          data-testid="fork-turn"
          title="Fork a new chat from this turn"
          aria-label="Fork a new chat from this turn"
          onClick={() => onFork(block.turnId)}
        >
          <Icon name="git-branch" size={14} />
        </button>
      ) : null}
      {copyText ? (
        <span className="vc-turn-footer__status" role="status" aria-live="polite">
          {copied ? 'Copied' : ''}
        </span>
      ) : null}
    </div>
  )
})

const ErrorView = memo(function ErrorView({ block }: { block: Extract<TranscriptBlock, { kind: 'error' }> }) {
  return (
    <div className="vc-error" data-block="error" role="alert">
      <div className="vc-error__head">
        <Icon name="warning" size={15} className="vc-glyph vc-glyph--err" />
        <span className="vc-error__title">The model call failed</span>
      </div>
      <div className="vc-error__detail">{block.description}</div>
    </div>
  )
})

const DiffView = memo(function DiffView({ block }: { block: Extract<TranscriptBlock, { kind: 'diff' }> }) {
  return (
    <div className="vc-block vc-block--diff" data-block="diff">
      <DiffBlock path={block.path} text={block.text} />
    </div>
  )
})

const FileChangeCard = memo(function FileChangeCard({
  change,
  onUndo
}: {
  change: FileChangeSummary
  onUndo?: (turnId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const hasDiff = change.diff.trim().length > 0
  return (
    <div
      className={`vc-filecard${open ? ' is-open' : ''}`}
      data-block="file-change"
      data-path={change.path}
      data-additions={change.additions}
      data-deletions={change.deletions}
      data-created={change.created ? 'true' : 'false'}
    >
      <div className="vc-filecard__row">
        <button
          type="button"
          className="vc-filecard__toggle"
          aria-expanded={hasDiff ? open : undefined}
          aria-label={hasDiff ? `${open ? 'Hide' : 'Show'} changes to ${change.path}` : change.path}
          disabled={!hasDiff}
          onClick={() => {
            if (hasDiff) setOpen((value) => !value)
          }}
        >
          <Icon name="file" size={14} />
          <span className="vc-filecard__path">{change.path}</span>
          {change.additions > 0 ? (
            <span className="vc-filecard__stat vc-filecard__stat--add">+{change.additions}</span>
          ) : null}
          {change.deletions > 0 ? (
            <span className="vc-filecard__stat vc-filecard__stat--del">−{change.deletions}</span>
          ) : null}
        </button>
        {onUndo ? (
          <button
            type="button"
            className="vc-filecard__undo"
            data-testid="file-change-undo"
            title="Undo this edit"
            aria-label={`Undo changes to ${change.path}`}
            onClick={() => onUndo(change.turnId)}
          >
            Undo
          </button>
        ) : null}
      </div>
      {open && hasDiff ? (
        <div className="vc-filecard__diff">
          <DiffBlock path={change.path} text={change.diff} />
        </div>
      ) : null}
    </div>
  )
})

/* ── Transcript ─────────────────────────────────────────────────────────────── */

function isComputerTool(block: TranscriptBlock): boolean {
  return block.kind === 'tool' && block.name.startsWith('cua_driver__')
}

/** A short, human-readable action line from the tool's own JSON arguments. */
function computerActionSummary(block: ToolBlock): string {
  const tool = block.name.replace(/^cua_driver__/, '')
  let args: Record<string, unknown> | null = null
  try {
    const parsed = block.arguments ? (JSON.parse(block.arguments) as unknown) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>
    }
  } catch {
    args = null
  }
  if (tool === 'apps') {
    if (typeof args?.launch === 'string' && args.launch.trim()) return `open ${args.launch.trim()}`
    if (typeof args?.select === 'number') return `select app #${args.select}`
    return 'list apps'
  }
  if (tool === 'computer') {
    if (args?.stop === true) return 'stop'
    const actions = Array.isArray(args?.actions) ? args.actions : []
    if (actions.length > 0) {
      const first = actions[0]
      if (first && typeof first === 'object') {
        const entries = Object.entries(first as Record<string, unknown>)
        const [verb, detail] = entries[0] ?? ['action', null]
        const label = verb.replace(/_/g, ' ')
        if (verb === 'key' && typeof detail === 'string') return `${label} ${detail}`
        if (verb === 'menu' && Array.isArray(detail)) return `${label} ${detail.join(' › ')}`
        if (verb === 'click' && detail && typeof detail === 'object') {
          const target = detail as Record<string, unknown>
          if (typeof target.name === 'string') return `click ${target.name}`
          if (typeof target.row === 'number') return `click row ${target.row}`
          if (Array.isArray(target.point)) return `click ${target.point.join(',')}`
        }
        if (verb === 'type' && detail && typeof detail === 'object') {
          const value = (detail as Record<string, unknown>).value
          if (typeof value === 'string') {
            const preview = value.replace(/\s+/g, ' ').slice(0, 28)
            return `type “${preview}${value.length > 28 ? '…' : ''}”`
          }
        }
        if (verb === 'insert' && typeof detail === 'string') {
          const preview = detail.replace(/\s+/g, ' ').slice(0, 28)
          return `insert “${preview}${detail.length > 28 ? '…' : ''}”`
        }
        return label
      }
    }
    if (typeof args?.view === 'number') return `observe view ${args.view}`
    if (typeof args?.window === 'number') return `window ${args.window}`
    return 'observe'
  }
  if (tool === 'browser') {
    if (typeof args?.app === 'string') return `browser ${args.app}`
    if (typeof args?.pid === 'number') return `browser #${args.pid}`
    return 'browser'
  }
  return block.label || tool
}

function computerFailureSummary(block: ToolBlock): string {
  const text = (block.resultContent ?? block.output ?? '').trim()
  const first = text.split('\n').map((line) => line.trim()).find(Boolean) ?? ''
  const cleaned = first.replace(/^Denied by VibeCode2 computer-use policy:\s*/i, 'Denied: ')
  return cleaned.length > 72 ? `${cleaned.slice(0, 71)}…` : cleaned
}

/** Codex-style grouped computer activity: one quiet summary row per consecutive CUA batch. */
const ComputerActivityView = memo(function ComputerActivityView({
  blocks,
  verbosity,
  actions,
  modelName
}: {
  blocks: ToolBlock[]
  verbosity: Verbosity
  actions: TranscriptActions
  modelName?: string
}) {
  const active = blocks.some((block) => block.state === 'running')
  const failures = blocks.filter((block) => block.state === 'error').length
  const [open, setOpen] = useState(active)
  const latest = blocks[blocks.length - 1]
  const latestLabel = latest ? computerActionSummary(latest) : 'computer'
  const failureBlock = blocks.find((block) => block.state === 'error')
  const failureLabel = failureBlock ? computerFailureSummary(failureBlock) : ''
  const unit = blocks.length === 1 ? 'action' : 'actions'
  return (
    <div
      className={`vc-computer-group${active ? ' is-active' : ''}${failures > 0 ? ' has-failure' : ''}`}
      data-testid="computer-activity"
      data-block="computer"
      data-state={active ? 'active' : failures > 0 ? 'failed' : 'done'}
      data-count={blocks.length}
      data-failures={failures}
    >
      <button
        type="button"
        className="vc-computer-group__head"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="vc-computer-group__dot" aria-hidden="true" />
        <span className="vc-computer-group__title">{active ? 'Using computer' : 'Used computer'}</span>
        <span className="vc-computer-group__meta">· {blocks.length} {unit}</span>
        {failures > 0 ? <span className="vc-computer-group__failed">· {failures} failed</span> : null}
        <span className="vc-computer-group__latest" title={failureLabel || latestLabel}>
          {failures > 0 && failureLabel ? failureLabel : latestLabel}
        </span>
        <Icon name="chevron-down" size={13} className={`vc-computer-group__chev${open ? ' is-open' : ''}`} />
      </button>
      {open ? (
        <div className="vc-computer-group__rows">
          {blocks.map((block) => renderBlock(block, verbosity, actions, modelName))}
        </div>
      ) : null}
    </div>
  )
})

function renderBlock(
  block: TranscriptBlock,
  verbosity: Verbosity,
  actions: TranscriptActions,
  modelName?: string,
  copyText?: string,
  answerTimestamp?: string
): ReactNode {
  switch (block.kind) {
    case 'user':
      return <UserRow key={block.id} block={block} />
    case 'assistant':
      return <AssistantProse key={block.id} block={block} verbosity={verbosity} />
    case 'thinking':
      return <ThinkingBlockView key={block.id} block={block} verbosity={verbosity} />
    case 'tool':
      return <ToolCardView key={block.id} block={block} verbosity={verbosity} />
    case 'build-guard':
      return <BuildGuardView key={block.id} block={block} />
    case 'compaction':
      return <CompactionView key={block.id} block={block} verbosity={verbosity} />
    case 'question':
      return <QuestionView key={block.id} block={block} onAnswer={actions.onAnswer} />
    case 'approval':
      return (
        <ApprovalView
          key={block.id}
          block={block}
          verbosity={verbosity}
          onDecide={actions.onDecideApproval}
          onAddRule={actions.onAddRule}
        />
      )
    case 'patch':
      return <PatchView key={block.id} block={block} verbosity={verbosity} onDecide={actions.onDecidePatch} />
    case 'plan':
      return <PlanCardView key={block.id} block={block} />
    case 'info':
      return <InfoRowView key={block.id} block={block} verbosity={verbosity} />
    case 'footer':
      return (
        <TurnFooterView
          key={block.id}
          block={block}
          verbosity={verbosity}
          modelName={modelName}
          copyText={copyText}
          answerTimestamp={answerTimestamp}
          onFork={actions.onForkTurn}
        />
      )
    case 'error':
      return <ErrorView key={block.id} block={block} />
    case 'diff':
      return <DiffView key={block.id} block={block} />
  }
}

/**
 * The transcript column. Blocks stay in the model regardless of verbosity; the view
 * option only decides which rows render, so switching Verbose/Focus never loses data.
 */
export function Transcript({
  state,
  view,
  empty,
  modelName,
  onAnswer,
  onDecideApproval,
  onDecidePatch,
  onAddRule,
  onForkTurn,
  onUndoEdit,
  follow = false,
  pendingComments = [],
  scrollTarget
}: TranscriptProps) {
  const verbosity = effectiveVerbosity(view)
  const actions: TranscriptActions = { onAnswer, onDecideApproval, onDecidePatch, onAddRule, onForkTurn, onUndoEdit }
  const scrollerRef = useRef<HTMLDivElement>(null)
  const stuckRef = useRef(true)
  const pendingKey = pendingComments.map((comment) => `${comment.id}:${comment.state}:${comment.content}`).join('|')

  // Live desk: stay at the bottom while content grows, unless the reader scrolled up.
  useEffect(() => {
    const node = scrollerRef.current
    if (!follow || !node || !stuckRef.current) return
    node.scrollTop = node.scrollHeight
  }, [follow, state.blocks, state.running, view.focus, view.verbose, pendingKey])

  // Search-result jump: scroll the matching turn into view once its blocks are rendered.
  useEffect(() => {
    if (!scrollTarget) return
    const node = scrollerRef.current
    if (!node) return
    const target = Array.from(node.querySelectorAll<HTMLElement>('.vc-turn')).find(
      (element) => element.getAttribute('data-turn') === scrollTarget.turnId
    )
    if (!target) return
    stuckRef.current = false
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [scrollTarget?.turnId, scrollTarget?.nonce, state.blocks.length])

  const onScroll = (): void => {
    const node = scrollerRef.current
    if (!node) return
    stuckRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 96
  }

  if (state.blocks.length === 0 && pendingComments.length === 0) {
    return (
      <div className="vc-transcript vc-transcript--empty" data-testid="transcript" data-verbosity={verbosity} data-focus={view.focus ? 'on' : 'off'}>
        <div className="vc-transcript__inner">
          <div className="vc-transcript__empty">{empty ?? 'Nothing here yet.'}</div>
        </div>
      </div>
    )
  }
  return (
    <div
      ref={scrollerRef}
      className="vc-transcript"
      data-testid="transcript"
      data-verbosity={verbosity}
      data-focus={view.focus ? 'on' : 'off'}
      onScroll={follow ? onScroll : undefined}
    >
      <div className="vc-transcript__inner">
        {(() => {
          const visible = state.blocks.filter(
            (block) => !isBlockHidden(block, view) && !(block.kind === 'footer' && block.reason === 'cancelled')
          )
          const entries: Array<{ key: string; turnId: string; node: ReactNode; footer?: boolean }> = []
          for (let index = 0; index < visible.length; index += 1) {
            const block = visible[index]!
            if (isComputerTool(block)) {
              const run: ToolBlock[] = [block as ToolBlock]
              while (index + 1 < visible.length && isComputerTool(visible[index + 1]!)) {
                index += 1
                run.push(visible[index] as ToolBlock)
              }
              entries.push({
                key: `computer-${run[0]!.id}`,
                turnId: run[0]!.turnId,
                node: (
                  <ComputerActivityView
                    blocks={run}
                    verbosity={verbosity}
                    actions={actions}
                    modelName={modelName}
                  />
                )
              })
            } else if (verbosity === 'standard' && block.kind === 'tool') {
              const run: ToolBlock[] = [block]
              const members: TranscriptBlock[] = [block]
              let cursor = index + 1
              while (cursor < visible.length) {
                const next = visible[cursor]!
                if (next.kind === 'tool' && !isComputerTool(next)) {
                  run.push(next)
                  members.push(next)
                  cursor += 1
                  continue
                }
                if (next.kind === 'thinking') {
                  let look = cursor
                  while (look < visible.length && visible[look]!.kind === 'thinking') look += 1
                  const follower = visible[look]
                  if (follower?.kind === 'tool' && !isComputerTool(follower)) {
                    for (let member = cursor; member < look; member += 1) members.push(visible[member]!)
                    run.push(follower)
                    members.push(follower)
                    cursor = look + 1
                    continue
                  }
                }
                break
              }
              if (run.length > 1) {
                index = cursor - 1
                entries.push({
                  key: `tools-${run[0]!.id}`,
                  turnId: run[0]!.turnId,
                  node: (
                    <ToolActivityView
                      tools={run}
                      rows={members.map((member) => (
                        <Fragment key={member.id}>{renderBlock(member, verbosity, actions, modelName)}</Fragment>
                      ))}
                    />
                  )
                })
              } else {
                entries.push({
                  key: block.id,
                  turnId: block.turnId,
                  node: renderBlock(block, verbosity, actions, modelName)
                })
              }
            } else {
              entries.push({
                key: block.id,
                turnId: block.turnId,
                footer: block.kind === 'footer',
                node: renderBlock(
                  block,
                  verbosity,
                  actions,
                  modelName,
                  block.kind === 'footer' ? turnCopyText(state.blocks, block.turnId) : undefined,
                  block.kind === 'footer'
                    ? state.blocks.find(
                        (entry) => entry.kind === 'assistant' && entry.turnId === block.turnId && entry.timestamp
                      )?.kind === 'assistant'
                      ? (state.blocks.find(
                          (entry) => entry.kind === 'assistant' && entry.turnId === block.turnId && entry.timestamp
                        ) as AssistantBlock).timestamp
                      : undefined
                    : undefined
                )
              })
            }
          }
          // Group each turn so its quiet metadata (thinking, footer/actions) can reveal on
          // hover without cluttering the resting transcript.
          const rows: ReactNode[] = []
          for (let index = 0; index < entries.length; index += 1) {
            const turnId = entries[index]!.turnId
            const groupStart = index
            const group = [entries[index]!]
            while (index + 1 < entries.length && entries[index + 1]!.turnId === turnId) {
              index += 1
              group.push(entries[index]!)
            }
            const bodyEntries = group.filter((entry) => !entry.footer)
            const footerEntries = group.filter((entry) => entry.footer)
            const fileChanges = verbosity !== 'quiet' ? deriveTurnFileChanges(state.blocks, turnId) : []
            rows.push(
              <div className="vc-turn" data-turn={turnId} key={`turn-${turnId}-${groupStart}`}>
                {bodyEntries.map((entry) => (
                  <Fragment key={entry.key}>{entry.node}</Fragment>
                ))}
                {fileChanges.map((change) => (
                  <FileChangeCard key={`file-${turnId}-${change.path}`} change={change} onUndo={onUndoEdit} />
                ))}
                {footerEntries.map((entry) => (
                  <Fragment key={entry.key}>{entry.node}</Fragment>
                ))}
              </div>
            )
          }
          for (const comment of pendingComments) {
            rows.push(
              <div className="vc-turn vc-turn--pending" key={`pending-${comment.id}`}>
                <PendingUserRow comment={comment} />
              </div>
            )
          }
          return rows
        })()}
      </div>
    </div>
  )
}
