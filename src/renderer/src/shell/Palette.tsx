// ⌘K command palette: jump to a chat, start a new one, bind a folder, export, review a
// worktree or open settings. Keyboard-first (↑ ↓ ⏎ Esc); pointer clicks work too.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from '@modules/design-system'
import { filterSessions, relativeTimeLabel, type WorkspaceSession } from '@modules/session'

export interface PaletteAction {
  id: string
  label: string
  hint?: string
  icon: IconName
  run(): void
}

export interface PaletteProps {
  open: boolean
  onClose(): void
  actions: PaletteAction[]
  sessions: WorkspaceSession[]
  activeSessionId: string | null
  now: number
  onPickSession(id: string): void
}

type Row =
  | { kind: 'action'; id: string; label: string; hint: string; icon: IconName; run(): void }
  | { kind: 'chat'; id: string; label: string; hint: string; active: boolean }

export function Palette({ open, onClose, actions, sessions, activeSessionId, now, onPickSession }: PaletteProps) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    setQuery('')
    setIndex(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const needle = query.trim().toLowerCase()
  const matchedActions = actions.filter((action) => !needle || action.label.toLowerCase().includes(needle))
  const matchedChats = filterSessions(sessions, query).slice(0, 8)
  const rows: Row[] = [
    ...matchedActions.map((action): Row => ({
      kind: 'action',
      id: `a-${action.id}`,
      label: action.label,
      hint: action.hint ?? '',
      icon: action.icon,
      run: action.run
    })),
    ...matchedChats.map((session): Row => ({
      kind: 'chat',
      id: `c-${session.id}`,
      label: session.title,
      hint: relativeTimeLabel(session.updatedAt, now),
      active: session.id === activeSessionId
    }))
  ]
  const selected = Math.min(index, Math.max(0, rows.length - 1))

  const choose = (row: Row): void => {
    onClose()
    if (row.kind === 'action') row.run()
    else onPickSession(row.id.slice(2))
  }

  let flat = -1
  const renderGroup = (title: string, kind: Row['kind'], icon?: IconName): ReactNode => {
    const group = rows.filter((row) => row.kind === kind)
    if (group.length === 0) return null
    return (
      <div className="vc-palette__group" role="group" aria-label={title}>
        <div className="vc-palette__group-title">{title}</div>
        {group.map((row) => {
          flat += 1
          const position = flat
          return (
            <button
              key={row.id}
              type="button"
              role="option"
              aria-selected={position === selected}
              className="vc-palette__row"
              data-testid="palette-row"
              onPointerMove={() => setIndex(position)}
              onClick={() => choose(row)}
            >
              <span className="vc-palette__row-icon">
                <Icon name={row.kind === 'action' ? row.icon : (icon ?? 'chat')} size={15} />
              </span>
              <span className="vc-palette__row-label">{row.label}</span>
              {row.hint ? <span className="vc-palette__row-hint">{row.hint}</span> : null}
            </button>
          )
        })}
      </div>
    )
  }

  return createPortal(
    <div
      className="vc-palette-overlay"
      data-testid="palette"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="vc-palette" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="vc-palette__field">
          <Icon name="command" size={15} />
          <input
            ref={inputRef}
            className="vc-palette__input"
            value={query}
            placeholder="Search chats or run a command…"
            aria-label="Command palette"
            aria-labelledby={titleId}
            aria-controls={titleId}
            data-testid="palette-input"
            onChange={(event) => {
              setQuery(event.target.value)
              setIndex(0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setIndex((current) => Math.min(rows.length - 1, current + 1))
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setIndex((current) => Math.max(0, current - 1))
              } else if (event.key === 'Enter') {
                event.preventDefault()
                const row = rows[selected]
                if (row) choose(row)
              }
            }}
          />
          <span className="vc-palette__esc">esc</span>
        </div>
        <h2 className="vc-palette__sr" id={titleId}>
          Command palette
        </h2>
        <div className="vc-palette__list" role="listbox" aria-label="Commands and chats">
          {renderGroup('Actions', 'action')}
          {renderGroup('Chats', 'chat')}
          {rows.length === 0 ? <div className="vc-palette__empty">No commands or chats match “{query.trim()}”.</div> : null}
        </div>
      </div>
    </div>,
    document.body
  )
}
