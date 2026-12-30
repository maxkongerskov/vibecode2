// Primitives — Button, IconButton, Chip (+ dropdown), Tooltip, Input, Divider, Card,
// Sheet, Toast, Badge. Every state (idle/hover/focus/active/disabled) lives in
// primitives.css on top of the tokens; motion collapses to opacity under reduced motion.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './icons'

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/* ── Button ─────────────────────────────────────────────────────────────── */

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost' | 'quiet' | 'danger'
  size?: 'sm' | 'md'
  icon?: IconName
}

export function Button({ variant = 'ghost', size = 'md', icon, children, className, type, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={cx('vc-btn', `vc-btn--${variant}`, size === 'sm' && 'vc-btn--sm', className)}
      {...rest}
    >
      {icon ? <Icon name={icon} size={size === 'sm' ? 14 : 16} /> : null}
      {children}
    </button>
  )
}

/* ── IconButton ─────────────────────────────────────────────────────────── */

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  icon: IconName
  /** Accessible name — also the tooltip text. */
  label: string
  variant?: 'ghost' | 'outlined' | 'solid' | 'danger'
  size?: 'sm' | 'md'
  tooltipSide?: TooltipSide
}

export function IconButton({
  icon,
  label,
  variant = 'ghost',
  size = 'md',
  tooltipSide = 'top',
  className,
  type,
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip content={label} side={tooltipSide}>
      <button
        type={type ?? 'button'}
        aria-label={label}
        className={cx('vc-iconbtn', variant !== 'ghost' && `vc-iconbtn--${variant}`, size === 'sm' && 'vc-iconbtn--sm', className)}
        {...rest}
      >
        <Icon name={icon} size={size === 'sm' ? 15 : 17} />
      </button>
    </Tooltip>
  )
}

/* ── Chip + dropdown ────────────────────────────────────────────────────── */

export interface ChipItemBadge {
  label: string
  tone?: 'default' | 'ok'
}

export interface ChipItem {
  id: string
  label: string
  description?: string
  /** Small status pill shown before the description (e.g. green "Loaded"). */
  badge?: ChipItemBadge
  shortcut?: string
  selected?: boolean
  disabled?: boolean
  onSelect: () => void
}

export interface ChipProps {
  icon?: IconName
  /** Muted prefix, e.g. "Think". */
  label?: string
  /** Current value, e.g. "High". */
  value?: ReactNode
  items?: ChipItem[]
  menuTitle?: string
  align?: 'left' | 'right'
  /** Open upwards (composer sits at the bottom). */
  up?: boolean
  tone?: 'default' | 'accent' | 'warn'
  active?: boolean
  className?: string
  disabled?: boolean
  /** Accessible name when no visible label/value is enough. */
  ariaLabel?: string
  /** Show a type-to-filter field at the top of the dropdown and make the list scroll. */
  searchable?: boolean
  searchPlaceholder?: string
  searchLabel?: string
  onClick?: () => void
  /** Called when the dropdown is about to open (e.g. refresh live model inventory). */
  onOpen?: () => void
}

export function filterChipItems(items: ChipItem[], rawQuery: string): ChipItem[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return items
  return items.filter((item) => `${item.label} ${item.badge?.label ?? ''} ${item.description ?? ''} ${item.id}`.toLowerCase().includes(query))
}

export function Chip({
  icon,
  label,
  value,
  items,
  menuTitle,
  align = 'left',
  up = false,
  tone = 'default',
  active,
  className,
  disabled,
  ariaLabel,
  searchable = false,
  searchPlaceholder = 'Search…',
  searchLabel,
  onClick,
  onOpen
}: ChipProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapRef = useRef<HTMLSpanElement>(null)
  const menuId = useId()
  const hasMenu = items !== undefined

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    const onPointer = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        wrapRef.current?.querySelector<HTMLButtonElement>('.vc-chip')?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span className="vc-chip-wrap vc-no-drag" ref={wrapRef}>
      <button
        type="button"
        className={cx('vc-chip', tone !== 'default' && `vc-chip--${tone}`, className)}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-pressed={hasMenu ? undefined : active}
        aria-haspopup={hasMenu ? 'listbox' : undefined}
        aria-expanded={hasMenu ? open : undefined}
        aria-controls={hasMenu && open ? menuId : undefined}
        onClick={() => {
          if (hasMenu) {
            if (!open) onOpen?.()
            setQuery('')
            setOpen((v) => !v)
          }
          onClick?.()
        }}
      >
        {icon ? <Icon name={icon} size={15} /> : null}
        {label ? <span className="vc-chip__label">{label}</span> : null}
        {value !== undefined ? <span className="vc-chip__value">{value}</span> : null}
        {hasMenu ? <Icon name="chevron-down" size={13} className="vc-chip__chevron" /> : null}
      </button>
      {open && hasMenu ? (
        <div
          id={menuId}
          className={cx('vc-menu', align === 'right' && 'vc-menu--right', up && 'vc-menu--up')}
          role="listbox"
          aria-label={menuTitle ?? label}
        >
          {menuTitle ? <div className="vc-menu__title">{menuTitle}</div> : null}
          {searchable ? (
            <div className="vc-menu__search">
              <input
                className="vc-input vc-menu__search-input"
                type="search"
                value={query}
                placeholder={searchPlaceholder}
                aria-label={searchLabel ?? searchPlaceholder}
                data-testid="chip-menu-search"
                autoFocus
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    const first = filterChipItems(items, query).find((item) => !item.disabled)
                    if (first) {
                      first.onSelect()
                      setOpen(false)
                    }
                  }
                }}
              />
            </div>
          ) : null}
          {(() => {
            const filtered = searchable ? filterChipItems(items, query) : items
            const visible = searchable ? filtered.slice(0, 60) : filtered
            if (visible.length === 0) {
              return <div className="vc-menu__empty">No matches</div>
            }
            const rows: ReactNode[] = visible.map((item) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={item.selected ?? false}
                disabled={item.disabled}
                className="vc-menu__item"
                onClick={() => {
                  item.onSelect()
                  setOpen(false)
                }}
              >
                <span className="vc-menu__item-body">
                  <span className="vc-menu__item-label">{item.label}</span>
                  {item.badge || item.description ? (
                    <span className="vc-menu__item-desc">
                      {item.badge ? (
                        <span
                          className={`vc-menu__badge vc-menu__badge--${item.badge.tone ?? 'default'}`}
                          data-tone={item.badge.tone ?? 'default'}
                        >
                          {item.badge.label}
                        </span>
                      ) : null}
                      {item.badge && item.description ? ' · ' : null}
                      {item.description}
                    </span>
                  ) : null}
                </span>
                {item.shortcut ? <span className="vc-menu__shortcut">{item.shortcut}</span> : null}
                {item.selected ? <Icon name="check" size={15} className="vc-menu__item-check" /> : null}
              </button>
            ))
            if (searchable && filtered.length > visible.length) {
              rows.push(
                <div className="vc-menu__more" key="__more">
                  {filtered.length - visible.length} more — type to narrow
                </div>
              )
            }
            return searchable ? <div className="vc-menu__scroll">{rows}</div> : rows
          })()}
        </div>
      ) : null}
    </span>
  )
}

/* ── Tooltip ────────────────────────────────────────────────────────────── */

export type TooltipSide = 'top' | 'bottom'

export interface TooltipProps {
  content: ReactNode
  side?: TooltipSide
  children: ReactNode
}

export function Tooltip({ content, side = 'top', children }: TooltipProps) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wrapRef = useRef<HTMLSpanElement>(null)

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])

  const show = useCallback(() => {
    clear()
    timer.current = setTimeout(() => {
      const rect = wrapRef.current?.getBoundingClientRect()
      if (!rect) return
      setPos({ top: side === 'top' ? rect.top - 8 : rect.bottom + 8, left: rect.left + rect.width / 2 })
    }, 350)
  }, [clear, side])

  const hide = useCallback(() => {
    clear()
    setPos(null)
  }, [clear])

  useEffect(() => clear, [clear])

  return (
    <span
      ref={wrapRef}
      className="vc-tooltip-wrap"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      style={{ display: 'inline-flex' }}
    >
      {children}
      {pos && content
        ? createPortal(
            <span
              role="tooltip"
              className="vc-tooltip"
              style={{
                top: pos.top,
                left: pos.left,
                transform: side === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)'
              }}
            >
              {content}
            </span>,
            document.body
          )
        : null}
    </span>
  )
}

/* ── Input ──────────────────────────────────────────────────────────────── */

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  hint?: string
  error?: string
  mono?: boolean
}

export function Input({ label, hint, error, mono, className, id, ...rest }: InputProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined
  const field = (
    <input
      id={inputId}
      className={cx('vc-input', error && 'vc-input--error', className)}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy}
      style={mono ? { fontFamily: 'var(--vc-font-mono)', fontSize: 'var(--vc-text-mono)' } : undefined}
      {...rest}
    />
  )
  if (!label && !hint && !error) return field
  return (
    <div className="vc-field">
      {label ? (
        <label className="vc-field__label" htmlFor={inputId}>
          {label}
        </label>
      ) : null}
      {field}
      {error ? (
        <div className="vc-field__error" id={`${inputId}-error`} role="alert">
          {error}
        </div>
      ) : hint ? (
        <div className="vc-field__hint" id={`${inputId}-hint`}>
          {hint}
        </div>
      ) : null}
    </div>
  )
}

/* ── Divider / Card / Badge ─────────────────────────────────────────────── */

export function Divider({ label, className }: { label?: ReactNode; className?: string }) {
  if (!label) return <div className={cx('vc-divider vc-divider--plain', className)} role="separator" />
  return (
    <div className={cx('vc-divider', className)} role="separator">
      <span>{label}</span>
    </div>
  )
}

export interface CardProps {
  title?: ReactNode
  actions?: ReactNode
  inset?: boolean
  flat?: boolean
  className?: string
  children: ReactNode
}

export function Card({ title, actions, inset, flat, className, children }: CardProps) {
  return (
    <div className={cx('vc-card', inset && 'vc-card--inset', flat && 'vc-card--flat', className)}>
      {title || actions ? (
        <div className="vc-card__head">
          <div className="vc-card__title">{title}</div>
          {actions}
        </div>
      ) : null}
      <div className="vc-card__body">{children}</div>
    </div>
  )
}

export type BadgeTone = 'neutral' | 'ok' | 'warn' | 'err' | 'think' | 'accent'

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={cx('vc-badge', tone !== 'neutral' && `vc-badge--${tone}`)}>{children}</span>
}

/* ── Switch ───────────────────────────────────────────────────────────── */

export interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  hint?: ReactNode
  disabled?: boolean
  /** Short reason shown instead of the hint when the switch cannot be moved. */
  locked?: ReactNode
  id?: string
}

/**
 * A named on/off control — one per row, never a bare checkbox. The label is the control's
 * accessible name, so the row reads correctly to a screen reader and to keyboard users.
 */
export function Switch({ checked, onChange, label, hint, disabled = false, locked, id }: SwitchProps) {
  const generated = useId()
  const inputId = id ?? generated
  const describedBy = hint || locked ? `${inputId}-hint` : undefined
  return (
    <div className={cx('vc-switch-row', disabled && 'is-disabled')}>
      <label className="vc-switch-row__text" htmlFor={inputId}>
        <span className="vc-switch-row__label">{label}</span>
        {(hint || locked) && (
          <span className="vc-switch-row__hint" id={`${inputId}-hint`}>
            {disabled && locked ? locked : hint}
          </span>
        )}
      </label>
      <button
        type="button"
        id={inputId}
        role="switch"
        className="vc-switch"
        aria-checked={checked}
        aria-describedby={describedBy}
        aria-label={typeof label === 'string' ? label : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="vc-switch__thumb" />
      </button>
    </div>
  )
}

/* ── Sheet ──────────────────────────────────────────────────────────────── */

export interface SheetProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: ReactNode
  width?: number
  footer?: ReactNode
  children: ReactNode
}

export function Sheet({ open, onClose, title, subtitle, width = 420, footer, children }: SheetProps) {
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <>
      <div className="vc-sheet-overlay" onClick={onClose} />
      <aside
        className="vc-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{ ['--vc-sheet-width' as string]: `${width}px` }}
      >
        <div className="vc-sheet__head">
          <div>
            <h2 className="vc-sheet__title" id={titleId}>
              {title}
            </h2>
            {subtitle ? <div className="vc-sheet__subtitle">{subtitle}</div> : null}
          </div>
          <IconButton icon="close" label="Close" size="sm" onClick={onClose} />
        </div>
        <div className="vc-sheet__body">{children}</div>
        {footer ? <div className="vc-sheet__foot">{footer}</div> : null}
      </aside>
    </>,
    document.body
  )
}

/* ── Toast ──────────────────────────────────────────────────────────────── */

type ToastTone = 'neutral' | 'ok' | 'warn' | 'err'
interface ToastItem {
  id: number
  message: ReactNode
  tone: ToastTone
}
interface ToastApi {
  push(message: ReactNode, tone?: ToastTone): void
}

const ToastContext = createContext<ToastApi | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const nextId = useRef(1)
  const push = useCallback((message: ReactNode, tone: ToastTone = 'neutral') => {
    const id = nextId.current++
    setItems((list) => [...list.slice(-3), { id, message, tone }])
    setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 4200)
  }, [])
  const api = useMemo(() => ({ push }), [push])
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="vc-toast-stack" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={cx('vc-toast', item.tone !== 'neutral' && `vc-toast--${item.tone}`)}>
            {item.tone !== 'neutral' ? (
              <Icon
                name={item.tone === 'ok' ? 'check' : item.tone === 'err' ? 'warning' : 'info'}
                size={15}
                className="vc-toast__icon"
              />
            ) : null}
            <span>{item.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>')
  return ctx
}
