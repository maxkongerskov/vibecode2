// The instrument's surfaces: the state line above the composer and the HUD pill in
// the title bar. Both are pure views of InstrumentState — they never derive values
// the engine did not report except through the documented selectors.
import { memo } from 'react'
import { Icon } from '@modules/design-system'
import { formatTokens } from '@modules/transcript'
import {
  formatContextPercent,
  hudTotals,
  isInstrumentActive,
  stateLineView,
  tokensPerSecond,
  turnCompletionTokens,
  type InstrumentState
} from './instrument'

function cx(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(' ')
}

export interface StateLineProps {
  state: InstrumentState
  /** Injectable clock (tests/smoke); defaults to the wall clock. */
  nowMs?: number
  className?: string
}

/**
 * Three-dot streaming indicator, matched to Claude Desktop: the accent dots
 * bunch, spread and orbit while the model is generating. Static layout under
 * reduced-motion (see stream-dots.css).
 */
export const StreamDots = memo(function StreamDots() {
  return (
    <span className="vc-stream-dots" data-testid="stream-dots" aria-hidden="true">
      <span className="vc-stream-dots__dot" />
      <span className="vc-stream-dots__dot" />
      <span className="vc-stream-dots__dot" />
      <svg className="vc-stream-spark" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <path
          d="M3.9 14.7c2.3-3.2 5.2-7 7.7-9.6 1.5-1.6 3.7-.6 3.3 1.7-.4 2.6-2.7 4.8-4.8 4.1-1.3-.4-.7-2 .9-2.5"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
})

/**
 * State line above the composer: state word + active tool + turn timer.
 * While the model works, the three-dot streaming indicator replaces the static pulse;
 * the word crossfades on phase change.
 */
export const StateLine = memo(function StateLine({ state, nowMs, className }: StateLineProps) {
  const now = nowMs ?? Date.now()
  const active = isInstrumentActive(state)
  const view = stateLineView(state, now)
  const streaming = active && state.phase !== 'waiting' && state.phase !== 'compacting'
  const streamingText = state.phase === 'thinking' || state.phase === 'writing'
  const tokens = Math.round(turnCompletionTokens(state))
  return (
    <div
      className={cx(
        'vc-stateline',
        `vc-stateline--${state.phase}`,
        active && 'is-active',
        streaming && 'vc-stateline--streaming',
        className
      )}
      data-testid="state-line"
      data-phase={state.phase}
      data-active={active ? 'true' : 'false'}
      role="status"
      aria-live="polite"
    >
      {streaming ? <StreamDots /> : <span className="vc-stateline__pulse" aria-hidden="true" />}
      <span className="vc-stateline__text">
        <span key={view.word} className="vc-stateline__word">
          {view.word}
        </span>
        {view.detail ? (
          <span className="vc-stateline__detail" title={state.activeToolLabel ?? undefined}>
            {view.detail}
          </span>
        ) : null}
        {view.timer ? (
          <span className="vc-stateline__timer" data-testid="state-timer">
            {view.timer}
          </span>
        ) : null}
        {streamingText && tokens > 0 ? (
          <>
            <span className="vc-stateline__sep" aria-hidden="true">
              ·
            </span>
            <span className="vc-stateline__tokens" data-testid="state-tokens">
              {formatTokens(tokens)} {tokens === 1 ? 'token' : 'tokens'}
            </span>
          </>
        ) : null}
      </span>
      {active || streaming ? (
        <Icon name="chevron-right" size={12} className="vc-stateline__chevron" />
      ) : null}
      {state.phase === 'waiting' ? (
        <span className="vc-stateline__wait" aria-hidden="true">
          <Icon name="shield" size={12} />
        </span>
      ) : null}
    </div>
  )
})

/* ── Token odometer ─────────────────────────────────────────────────────────── */

export interface TokenOdometerProps {
  value: number
  className?: string
}

/**
 * Tabular counter whose digits roll vertically (180 ms) when they change. Each changed
 * character remounts (keyed by position + glyph) so only the moving digit animates.
 */
export const TokenOdometer = memo(function TokenOdometer({ value, className }: TokenOdometerProps) {
  const text = formatTokens(value)
  return (
    <span className={cx('vc-odo', className)} aria-label={value.toLocaleString('en-US')} title={value.toLocaleString('en-US')}>
      {Array.from(text).map((glyph, index) => (
        <span
          key={`${index}:${glyph}`}
          className={/\d/.test(glyph) ? 'vc-odo__glyph vc-odo__glyph--roll' : 'vc-odo__glyph'}
          aria-hidden="true"
        >
          {glyph}
        </span>
      ))}
    </span>
  )
})

/* ── HUD pill ───────────────────────────────────────────────────────────────── */

export interface HudPillProps {
  state: InstrumentState
  nowMs?: number
  /** Focus collapses the pill to a single figure (Σ total). */
  compact?: boolean
  className?: string
}

/**
 * Title-bar HUD pill: `Σ 12.4k ↑ 3.1k ↓ · 41 tok/s · ctx 38%` — tabular, live while
 * streaming. Tokens are session totals; ctx is the latest call's prompt over the model
 * window (hidden when the window is unknown — never invented).
 */
export const HudPill = memo(function HudPill({ state, nowMs, compact = false, className }: HudPillProps) {
  const now = nowMs ?? Date.now()
  const totals = hudTotals(state)
  const rate = tokensPerSecond(state, now)
  const context = formatContextPercent(state)
  const rateText = rate === null ? '— tok/s' : `${Math.round(rate)} tok/s`
  const aria = compact
    ? `Total tokens ${totals.total.toLocaleString('en-US')}`
    : `Total ${totals.total.toLocaleString('en-US')} tokens, ${totals.prompt.toLocaleString('en-US')} in, ${totals.completion.toLocaleString('en-US')} out, ${rateText}${context ? `, context ${context}` : ''}`
  return (
    <div
      className={cx('vc-hud', compact && 'vc-hud--compact', className)}
      data-testid="hud-pill"
      data-compact={compact ? 'true' : 'false'}
      role="status"
      aria-label={aria}
      title={aria}
    >
      <span className="vc-hud__seg" data-testid="hud-total">
        <span className="vc-hud__sigil">Σ</span>
        <TokenOdometer value={totals.total} />
      </span>
      {!compact ? (
        <>
          <span className="vc-hud__seg vc-hud__seg--in" data-testid="hud-in">
            <span className="vc-hud__arrow" aria-hidden="true">
              ↑
            </span>
            <TokenOdometer value={totals.prompt} />
          </span>
          <span className="vc-hud__seg vc-hud__seg--out" data-testid="hud-out">
            <span className="vc-hud__arrow" aria-hidden="true">
              ↓
            </span>
            <TokenOdometer value={totals.completion} />
            {totals.provisional ? <span className="vc-hud__est" title="Estimated — the server has not reported usage yet">≈</span> : null}
          </span>
          <span className="vc-hud__rule" aria-hidden="true">
            ·
          </span>
          <span className="vc-hud__seg vc-hud__rate" data-testid="hud-rate">
            {rateText}
          </span>
          {context !== null ? (
            <>
              <span className="vc-hud__rule" aria-hidden="true">
                ·
              </span>
              <span className="vc-hud__seg vc-hud__ctx" data-testid="hud-context">
                ctx {context}
              </span>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  )
})
