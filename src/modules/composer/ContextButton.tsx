// Context button — the circular context meter below the input card. Clicking the ring
// opens a small inspector: a donut over the model window plus a token breakdown anchored
// to the last reported prompt. No horizontal bar, no invented numbers.
import { useEffect, useId, useRef, useState } from 'react'
import { Icon } from '@modules/design-system'
import {
  formatCompactedAgo,
  formatContextCount,
  type ContextCategoryId,
  type ContextView
} from '@modules/instrument'

function cx(...names: Array<string | false | undefined>): string {
  return names.filter(Boolean).join(' ')
}

function ringTone(percent: number | null): string | undefined {
  if (percent === null) return undefined
  if (percent >= 90) return 'vc-context-ring--danger'
  if (percent >= 70) return 'vc-context-ring--warn'
  return undefined
}

export interface ContextRingProps {
  view: ContextView
  size?: number
  strokeWidth?: number
  className?: string
}

/** Small progress ring used as the trigger below the composer. */
export function ContextRing({ view, size = 18, strokeWidth = 2.4, className }: ContextRingProps) {
  const radius = 9
  const circumference = 2 * Math.PI * radius
  const clamped = view.fraction === null ? 0 : Math.max(0, Math.min(1, view.fraction))
  const offset = circumference * (1 - clamped)
  return (
    <svg
      className={cx('vc-context-ring', ringTone(view.percent), className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-hidden="true"
      focusable="false"
    >
      <circle className="vc-context-ring__track" cx="12" cy="12" r={radius} fill="none" strokeWidth={strokeWidth} />
      {view.fraction !== null ? (
        <circle
          className="vc-context-ring__progress"
          cx="12"
          cy="12"
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 12 12)"
        />
      ) : null}
    </svg>
  )
}

interface DonutSegment {
  id: ContextCategoryId | 'used'
  tokens: number
}

/** Larger segmented donut for the popover summary — replaces the reference bar. */
export function ContextDonut({ view }: { view: ContextView }) {
  const windowTokens = view.windowTokens
  const segments: DonutSegment[] =
    view.categories.length > 0
      ? view.categories.map((category) => ({ id: category.id, tokens: category.tokens }))
      : view.usedTokens > 0
        ? [{ id: 'used', tokens: view.usedTokens }]
        : []
  let cumulative = 0
  const label = view.percent === null ? '—' : `${view.percent}%`
  return (
    <svg className="vc-context-donut" width="64" height="64" viewBox="0 0 72 72" role="img" aria-label={`Context ${label} used`}>
      <circle className="vc-context-donut__track" cx="36" cy="36" r="27" fill="none" strokeWidth="8" pathLength={100} />
      {windowTokens !== null
        ? segments.map((segment) => {
            const span = Math.max(0, Math.min(100, (segment.tokens / windowTokens) * 100))
            const dash = `${span} ${100 - span}`
            const offset = -cumulative
            cumulative += span
            if (span <= 0) return null
            return (
              <circle
                key={segment.id}
                className={`vc-context-donut__seg vc-context-donut__seg--${segment.id}`}
                cx="36"
                cy="36"
                r="27"
                fill="none"
                strokeWidth="8"
                pathLength={100}
                strokeDasharray={dash}
                strokeDashoffset={offset}
                transform="rotate(-90 36 36)"
              />
            )
          })
        : null}
      <text className="vc-context-donut__label" x="36" y="36" textAnchor="middle" dominantBaseline="central">
        {label}
      </text>
    </svg>
  )
}

export interface ContextPopoverProps {
  view: ContextView
  id?: string
  /** Injectable clock for deterministic tests. */
  nowMs?: number
  compacting?: boolean
  onCompact?(): void
}

/** Messages kept verbatim by the sidecar's manual compactor (keepRecent = 6). */
const COMPACT_MIN_MESSAGES = 8

export function ContextPopover({ view, id, nowMs, compacting = false, onCompact }: ContextPopoverProps) {
  const windowTokens = view.windowTokens
  const hasUsage = view.usedTokens > 0
  const now = nowMs ?? Date.now()
  const percentLabel = view.percent === null ? '—' : `${view.percent}%`
  const canCompact = view.messageCount >= COMPACT_MIN_MESSAGES
  return (
    <div id={id} className="vc-context-popover" data-testid="context-popover" role="dialog" aria-label="Context usage">
      <div className="vc-context-popover__head">
        <span className="vc-context-popover__title">Context</span>
        {view.lastCompactedAtMs !== null ? (
          <span className="vc-context-popover__compacted">Compacted {formatCompactedAgo(view.lastCompactedAtMs, now)}</span>
        ) : null}
      </div>
      <div className="vc-context-summary">
        <ContextDonut view={view} />
        <div className="vc-context-summary__text">
          <span className="vc-context-summary__pct">
            {view.percent === null ? 'Context window unknown' : `${percentLabel} used`}
          </span>
          {windowTokens !== null ? (
            <span className="vc-context-summary__count">
              {formatContextCount(view.usedTokens)} / {formatContextCount(windowTokens)}
            </span>
          ) : (
            <span className="vc-context-summary__count">
              {hasUsage ? `${formatContextCount(view.usedTokens)} tokens in the latest prompt` : 'No prompt reported yet'}
            </span>
          )}
        </div>
      </div>
      {windowTokens === null && hasUsage ? (
        <div className="vc-context-note">Set a context window for this model in Settings → Models to see the percentage.</div>
      ) : null}
      {view.categories.length > 0 || view.freeTokens !== null ? (
        <div className="vc-context-rows">
          {view.categories.map((category) => (
            <div className="vc-context-row" data-category={category.id} key={category.id}>
              <span className={`vc-context-swatch vc-context-swatch--${category.id}`} aria-hidden="true" />
              <span className="vc-context-row__body">
                <span className="vc-context-row__label">{category.label}</span>
                {category.detail ? <span className="vc-context-row__detail">{category.detail}</span> : null}
              </span>
              <span className="vc-context-row__tokens">{formatContextCount(category.tokens)}</span>
              <span className="vc-context-row__pct">
                {windowTokens !== null && windowTokens > 0 ? `${Math.round((category.tokens / windowTokens) * 100)}%` : '—'}
              </span>
            </div>
          ))}
          {view.freeTokens !== null ? (
            <div className="vc-context-row vc-context-row--free" data-category="free">
              <span className="vc-context-swatch vc-context-swatch--free" aria-hidden="true" />
              <span className="vc-context-row__body">
                <span className="vc-context-row__label">Free space</span>
              </span>
              <span className="vc-context-row__tokens">{formatContextCount(view.freeTokens)}</span>
              <span className="vc-context-row__pct">
                {windowTokens !== null && windowTokens > 0 ? `${Math.round((view.freeTokens / windowTokens) * 100)}%` : '—'}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
      {view.estimated ? (
        <div className="vc-context-note">Estimated from the conversation — the server has not reported prompt usage yet.</div>
      ) : null}
      {!hasUsage && windowTokens !== null ? (
        <div className="vc-context-empty">Send a message to see how much of the window is in use.</div>
      ) : null}
      {onCompact ? (
        <div className="vc-context-popover__foot">
          <button
            type="button"
            className="vc-context-compact"
            data-testid="context-compact"
            onClick={onCompact}
            disabled={compacting || !canCompact}
          >
            <Icon name="refresh" size={13} />
            <span>{compacting ? 'Compacting…' : 'Compact now'}</span>
          </button>
          <span className="vc-context-popover__hint">
            {canCompact
              ? 'Summarize older messages and keep the recent turns.'
              : 'A few more messages are needed before compacting.'}
          </span>
        </div>
      ) : null}
    </div>
  )
}

export interface ContextButtonProps {
  view: ContextView
  compacting?: boolean
  onCompact?(): void
}

/** The circular context trigger in the composer meta strip. */
export function ContextButton({ view, compacting = false, onCompact }: ContextButtonProps) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popoverId = useId()

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const label =
    view.windowTokens === null
      ? `Context usage: window unknown${view.usedTokens > 0 ? `, ${formatContextCount(view.usedTokens)} tokens in the latest prompt` : ''}`
      : `Context usage: ${view.percent}% used, ${formatContextCount(view.usedTokens)} of ${formatContextCount(view.windowTokens)} tokens`

  return (
    <span className="vc-composer__context vc-no-drag" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="vc-context-trigger"
        data-testid="context-button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <ContextRing view={view} />
      </button>
      {open ? (
        <ContextPopover id={popoverId} view={view} compacting={compacting} onCompact={onCompact} />
      ) : null}
    </span>
  )
}
