// Input-card permission menu, matching Unsloth Studio's permission menu:
//   header: Permissions + Sandbox Enabled/Disabled toggle
//   rows: Ask for approval · Approve for me · Run automatically · Full access
//   extra: Plan only (read-only)
// Full access is explicit and confirmed, and means the host turns the sandbox off.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from '@modules/design-system'
import {
  PERMISSION_OPTIONS,
  PRIMARY_PERMISSION_OPTIONS,
  setPermission,
  type ModesState,
  type PermissionMode
} from '@modules/modes'

const OPTION_ICONS: Record<PermissionMode, IconName> = {
  ask: 'hand',
  approve: 'shield',
  auto: 'bolt',
  full: 'warning',
  plan: 'file'
}

export interface PermissionMenuProps {
  modes: ModesState
  onModesChange(next: ModesState): void
  /** Whether the OS sandbox is enabled for this chat (default true). */
  sandbox?: boolean
  /** Toggle the sandbox directly from the permissions header. */
  onSandboxChange?(enabled: boolean): void
  /** Test/SSR hook: render the popover open initially. */
  defaultOpen?: boolean
}

export function PermissionMenu({
  modes,
  onModesChange,
  sandbox = true,
  onSandboxChange,
  defaultOpen = false
}: PermissionMenuProps) {
  const [open, setOpen] = useState(defaultOpen)
  const [confirmFull, setConfirmFull] = useState(false)
  const wrapRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popoverId = useId()
  const titleId = useId()
  const current = PERMISSION_OPTIONS.find((option) => option.value === modes.permission) ?? PERMISSION_OPTIONS[0]!
  const effectiveSandbox = modes.permission === 'full' ? false : sandbox
  const selectedIcon = OPTION_ICONS[current.value]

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

  useEffect(() => {
    if (!confirmFull) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConfirmFull(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [confirmFull])

  const choose = (mode: PermissionMode): void => {
    if (mode === 'full' && modes.permission !== 'full') {
      setOpen(false)
      setConfirmFull(true)
      return
    }
    if (mode !== modes.permission) onModesChange(setPermission(modes, mode))
    setOpen(false)
  }

  const toggleSandbox = (): void => {
    if (!onSandboxChange) return
    onSandboxChange(!effectiveSandbox)
  }

  const row = (mode: PermissionMode): ReactNode => {
    const option = PERMISSION_OPTIONS.find((entry) => entry.value === mode)!
    const selected = modes.permission === mode
    const full = mode === 'full'
    return (
      <button
        key={mode}
        type="button"
        role="menuitemradio"
        aria-checked={selected}
        className={`vc-permission-row${selected ? ' is-selected' : ''}${full ? ' vc-permission-row--full' : ''}`}
        data-testid={`permission-option-${mode}`}
        onClick={() => choose(mode)}
      >
        <Icon name={OPTION_ICONS[mode]} size={19} className="vc-permission-row__icon" />
        <span className="vc-permission-row__body">
          <span className="vc-permission-row__label">{option.label}</span>
          <span className="vc-permission-row__desc">{option.description}</span>
        </span>
        {selected ? <Icon name="check" size={16} className="vc-permission-row__check" /> : null}
      </button>
    )
  }

  const confirmDialog = confirmFull && typeof document !== 'undefined'
    ? createPortal(
        <div
          className="vc-permission-confirm-overlay"
          data-testid="permission-full-confirm"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setConfirmFull(false)
          }}
        >
          <div
            className="vc-permission-confirm"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
          >
            <h2 className="vc-permission-confirm__title" id={titleId}>
              <Icon name="warning" size={20} />
              <span>Give VibeCode2 full access?</span>
            </h2>
            <p className="vc-permission-confirm__lead">
              VibeCode2 will be able to work without asking first, including:
            </p>
            <ul className="vc-permission-confirm__list">
              <li>
                <Icon name="file" size={17} />
                <span>
                  <strong>Files</strong>
                  <em>Read, change or delete any file on this Mac</em>
                </span>
              </li>
              <li>
                <Icon name="bolt" size={17} />
                <span>
                  <strong>Commands</strong>
                  <em>Run commands and code, and install tools it needs</em>
                </span>
              </li>
              <li>
                <Icon name="external" size={17} />
                <span>
                  <strong>Internet</strong>
                  <em>Use the internet and connected tools</em>
                </span>
              </li>
            </ul>
            <p className="vc-permission-confirm__note">
              Only continue if you trust this task and the model. You can turn this off anytime by
              choosing another permission level or turning the sandbox back on.
            </p>
            <div className="vc-permission-confirm__actions">
              <button
                type="button"
                className="vc-btn vc-btn--ghost vc-btn--sm"
                data-testid="permission-full-cancel"
                onClick={() => setConfirmFull(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="vc-btn vc-btn--danger vc-btn--sm"
                data-testid="permission-full-confirm-button"
                onClick={() => {
                  setConfirmFull(false)
                  onModesChange(setPermission(modes, 'full'))
                }}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>,
        document.body
      )
    : null

  return (
    <span className="vc-permission-menu-wrap vc-no-drag" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`vc-chip vc-permission-chip${modes.permission === 'full' ? ' vc-chip--warn' : ''}`}
        aria-label="Permission"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={selectedIcon} size={15} />
        <span className="vc-chip__label">Permission</span>
        <span className="vc-chip__value">{current.label}</span>
        <Icon name="chevron-down" size={13} className="vc-chip__chevron" />
      </button>
      {open ? (
        <div
          id={popoverId}
          className="vc-permission-popover"
          data-testid="permission-menu"
          role="menu"
          aria-label="Permissions"
        >
          <div className="vc-permission-popover__head">
            <span className="vc-permission-popover__title">Permissions</span>
            <button
              type="button"
              className="vc-permission-sandbox"
              data-testid="permission-sandbox"
              data-enabled={String(effectiveSandbox)}
              aria-pressed={!effectiveSandbox}
              aria-label={`Sandbox ${effectiveSandbox ? 'enabled' : 'disabled'} — click to ${effectiveSandbox ? 'disable' : 'enable'}`}
              title={
                modes.permission === 'full'
                  ? 'Full access turns the sandbox off. Enabling it leaves Full access.'
                  : effectiveSandbox
                    ? 'Turn the sandbox off for this chat'
                    : 'Turn the sandbox on for this chat'
              }
              disabled={!onSandboxChange}
              onClick={toggleSandbox}
            >
              <span className="vc-permission-sandbox__label">Sandbox</span>
              <span className={`vc-permission-sandbox__state${effectiveSandbox ? '' : ' is-off'}`}>
                {effectiveSandbox ? 'Enabled' : 'Disabled'}
              </span>
              <Icon name="chevron-right" size={13} />
            </button>
          </div>
          <div className="vc-permission-popover__list" role="group">
            {PRIMARY_PERMISSION_OPTIONS.map((option) => row(option.value))}
          </div>
          <div className="vc-permission-popover__divider" />
          <div className="vc-permission-popover__list" role="group">
            {row('plan')}
          </div>
          {modes.permission === 'full' ? (
            <p className="vc-permission-popover__note">
              Full access is on: the sandbox is disabled and tools run without asking.
            </p>
          ) : null}
        </div>
      ) : null}
      {confirmDialog}
    </span>
  )
}
