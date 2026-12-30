// The session title in the desk bar: title + chevron menu (rename, duplicate, export,
// isolate in worktree, review, delete). DIRECTION §7: the title is the session's menu;
// model/project/mode choices never live in the title bar.
import { useEffect, useRef, useState } from 'react'
import { Icon, type IconName } from '@modules/design-system'
import { titleMenuBindLabel } from '@modules/session'

export interface TitleMenuProps {
  title: string
  /** True when this chat is already bound to a folder. */
  hasFolder?: boolean
  /** The chat already runs in a worktree → offer Review changes. */
  hasWorktree: boolean
  /** The chat's project is a git repo and the chat is not isolated yet → offer Isolate. */
  canIsolate: boolean
  onRename(title: string): void
  onDuplicate(): void
  onExport(): void
  onBindFolder(): void
  onIsolate(): void
  onReviewWorktree(): void
  onDelete(): void
}


interface MenuEntry {
  id: string
  label: string
  icon: IconName
  run(): void
  danger?: boolean
}

export function TitleMenu({
  title,
  hasFolder = false,
  hasWorktree,
  canIsolate,
  onRename,
  onDuplicate,
  onExport,
  onBindFolder,
  onIsolate,
  onReviewWorktree,
  onDelete
}: TitleMenuProps) {
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(title)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent): void => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    if (!open) setConfirmDelete(false)
  }, [open])

  useEffect(() => {
    if (renaming) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [renaming])

  const close = (): void => setOpen(false)

  const beginRename = (): void => {
    setDraft(title)
    setRenaming(true)
    close()
  }

  const commitRename = (): void => {
    const next = draft.replace(/\s+/g, ' ').trim()
    setRenaming(false)
    if (next && next !== title) onRename(next)
  }

  if (renaming) {
    return (
      <span className="vc-titlemenu vc-titlemenu--editing">
        <input
          ref={inputRef}
          className="vc-input vc-titlemenu__input"
          value={draft}
          aria-label="Chat title"
          data-testid="title-rename-input"
          maxLength={120}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitRename}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commitRename()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              setRenaming(false)
            }
          }}
        />
      </span>
    )
  }

  const entries: MenuEntry[] = [
    { id: 'rename', label: 'Rename', icon: 'pencil', run: beginRename },
    { id: 'duplicate', label: 'Duplicate', icon: 'copy', run: onDuplicate },
    { id: 'bind', label: titleMenuBindLabel(hasFolder), icon: 'folder-open', run: onBindFolder },
    { id: 'export', label: 'Export as Markdown…', icon: 'download', run: onExport }
  ]
  if (hasWorktree) {
    entries.push({ id: 'review', label: 'Review worktree changes…', icon: 'eye', run: onReviewWorktree })
  }
  if (canIsolate) {
    entries.push({ id: 'isolate', label: 'Isolate in worktree', icon: 'git-branch', run: onIsolate })
  }
  entries.push({
    id: 'delete',
    label: confirmDelete ? 'Delete this chat? Click again to confirm' : 'Delete chat',
    icon: 'trash',
    run: confirmDelete
      ? () => {
          close()
          onDelete()
        }
      : () => setConfirmDelete(true),
    danger: true
  })

  return (
    <span className="vc-titlemenu" ref={wrapRef}>
      <button
        type="button"
        className="vc-titlemenu__button"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="title-menu"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="vc-titlemenu__title" data-testid="session-title">
          {title}
        </span>
        <Icon name="chevron-down" size={12} />
      </button>
      {open ? (
        <div className="vc-menu vc-titlemenu__menu" role="menu" aria-label="Chat actions">
          {entries.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="menuitem"
              className={`vc-menu__item${entry.danger ? ' vc-titlemenu__item--danger' : ''}`}
              data-testid={`title-action-${entry.id}`}
              onClick={() => {
                if (entry.id !== 'delete') close()
                entry.run()
              }}
            >
              <Icon name={entry.icon} size={14} />
              <span className="vc-menu__item-label">{entry.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </span>
  )
}
