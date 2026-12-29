// Rules chip popover — a small, project-agnostic set of basic permissions. Advanced
// per-tool rules and the blocked log stay in the full Permissions sheet from Settings.
import { useEffect, useId, useRef, useState } from 'react'
import type { PermissionRule } from '@modules/protocol'
import type { PermissionRuleKind } from '@modules/permissions'
import { Icon } from '@modules/design-system'

export interface BasicGroup {
  id: string
  label: string
  tools: string[]
}

const BASIC_GROUPS: BasicGroup[] = [
  {
    id: 'read',
    label: 'Read files',
    tools: ['read_file', 'list_directory', 'glob_files', 'grep_code', 'code_search']
  },
  {
    id: 'edit',
    label: 'Write files',
    tools: ['write_file', 'edit_file', 'apply_patch', 'delete_file', 'move_file']
  },
  { id: 'shell', label: 'Run shell', tools: ['run_shell'] },
  { id: 'web', label: 'Web & browser', tools: ['fetch_url', 'web_search', 'browser_navigate'] }
]

const OPTIONS: { id: PermissionRuleKind; label: string }[] = [
  { id: 'allow', label: 'Allow' },
  { id: 'ask', label: 'Ask' },
  { id: 'deny', label: 'Deny' }
]

function isWholeToolRule(rule: PermissionRule): boolean {
  return (
    rule.commandContains === undefined &&
    rule.ruleContent === undefined &&
    rule.commandPrefix === undefined &&
    rule.host === undefined &&
    rule.domain === undefined
  )
}

export function basicGroupState(rules: PermissionRule[], group: BasicGroup): PermissionRuleKind {
  const whole = rules.filter((rule) => rule.tool !== undefined && group.tools.includes(rule.tool) && isWholeToolRule(rule))
  if (whole.some((rule) => rule.kind === 'deny')) return 'deny'
  if (whole.some((rule) => rule.kind === 'ask')) return 'ask'
  if (whole.some((rule) => rule.kind === 'allow')) return 'allow'
  return 'ask'
}

export function setBasicGroup(rules: PermissionRule[], group: BasicGroup, kind: PermissionRuleKind): PermissionRule[] {
  const kept = rules.filter(
    (rule) => !(rule.tool !== undefined && group.tools.includes(rule.tool) && isWholeToolRule(rule))
  )
  return [...kept, ...group.tools.map((tool) => ({ kind, tool }))]
}

export interface PermissionsMenuProps {
  rules: PermissionRule[]
  ruleCount?: number
  onChange(rules: PermissionRule[]): void
  onOpenPermissions?(): void
}

export function PermissionsMenu({ rules, ruleCount = rules.length, onChange, onOpenPermissions }: PermissionsMenuProps) {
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

  return (
    <span className="vc-composer__rules vc-no-drag" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="vc-chip"
        aria-label="Rules"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="shield" size={15} />
        <span className="vc-chip__label">Rules</span>
        <span className="vc-chip__value">{ruleCount > 0 ? `${ruleCount}` : 'None'}</span>
      </button>
      {open ? (
        <div id={popoverId} className="vc-rules-popover" data-testid="permissions-popover" role="dialog" aria-label="Basic permissions">
          <div className="vc-rules-popover__head">
            <span className="vc-rules-popover__title">Basic permissions</span>
            <span className="vc-rules-popover__sub">Whole-tool defaults for this project</span>
          </div>
          <div className="vc-rules-popover__list">
            {BASIC_GROUPS.map((group) => {
              const current = basicGroupState(rules, group)
              return (
                <div className="vc-rules-row" key={group.id}>
                  <span className="vc-rules-row__label">{group.label}</span>
                  <div className="vc-rules-seg" role="group" aria-label={group.label}>
                    {OPTIONS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className={`vc-rules-seg__btn vc-rules-seg__btn--${option.id}`}
                        aria-pressed={current === option.id}
                        data-testid={`rule-basic-${group.id}-${option.id}`}
                        onClick={() => onChange(setBasicGroup(rules, group, option.id))}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
          {onOpenPermissions ? (
            <div className="vc-rules-popover__foot">
              <button
                type="button"
                className="vc-rules-popover__link"
                data-testid="permissions-open-sheet"
                onClick={() => {
                  setOpen(false)
                  onOpenPermissions()
                }}
              >
                All rules &amp; blocked log…
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </span>
  )
}
