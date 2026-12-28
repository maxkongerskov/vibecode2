// PermissionsSheet (Phase 7): the project's permission rules and its recently-blocked log.
// Rules are written in AgentCore's own permissions.json grammar and reach the engine through
// the sidecar, which materialises them into the session workdir; VibeCode2 never evaluates
// permissions itself. The blocked list is VibeCode2's own record of refusals — engine
// dispatch denials and decisions taken at an approval row.
import { useMemo, useState } from 'react'
import type { PermissionRule } from '@modules/protocol'
import { Badge, Button, IconButton, Sheet, useToast } from '@modules/design-system'
import {
  EMPTY_RULE_DRAFT,
  RULE_KINDS,
  RULE_MATCH_MODES,
  RULE_TOOLS,
  buildRule,
  describeRule,
  removeRuleAt,
  ruleKindLabel,
  upsertRule,
  type BlockedEntry,
  type RuleDraft,
  type RuleMatchMode
} from '@modules/permissions'
import { relativeTimeLabel } from '@modules/session'

export interface PermissionsSheetProps {
  open: boolean
  onClose(): void
  projectName: string
  projectRoot: string
  rules: PermissionRule[]
  blocked: BlockedEntry[]
  onSaveRules(rules: PermissionRule[]): void
  onClearBlocked(): void
}

type SheetTab = 'rules' | 'blocked'

function blockedLabel(outcome: BlockedEntry['outcome']): string {
  return outcome === 'denied' ? 'refused' : 'denied by you'
}

export function PermissionsSheet({
  open,
  onClose,
  projectName,
  projectRoot,
  rules,
  blocked,
  onSaveRules,
  onClearBlocked
}: PermissionsSheetProps) {
  const toast = useToast()
  const [tab, setTab] = useState<SheetTab>('rules')
  const [draft, setDraft] = useState<RuleDraft>(EMPTY_RULE_DRAFT)
  const now = Date.now()
  const projectBlocked = useMemo(
    () => blocked.filter((entry) => entry.projectRoot === projectRoot),
    [blocked, projectRoot]
  )
  const otherBlocked = blocked.length - projectBlocked.length
  const built = buildRule(draft)
  const modeSpec = RULE_MATCH_MODES.find((mode) => mode.id === draft.mode) ?? RULE_MATCH_MODES[0]!

  const saveDraft = (): void => {
    if (!built.ok) {
      toast.push(built.error, 'err')
      return
    }
    onSaveRules(upsertRule(rules, built.rule))
    setDraft(EMPTY_RULE_DRAFT)
    toast.push(`Saved rule · ${ruleKindLabel(built.rule.kind)}`, 'ok')
  }

  const remove = (index: number): void => {
    const next = removeRuleAt(rules, index)
    onSaveRules(next)
    toast.push('Removed rule.', 'ok')
  }

  return (
    <Sheet open={open} onClose={onClose} title="Permissions" subtitle={projectName} width={560}>
      <div className="vc-perm" data-testid="permissions-sheet" data-rules={rules.length} data-blocked={projectBlocked.length}>
        <div className="vc-perm__tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'rules'}
            className="vc-perm__tab"
            data-testid="permissions-tab-rules"
            onClick={() => setTab('rules')}
          >
            Rules · {rules.length}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'blocked'}
            className="vc-perm__tab"
            data-testid="permissions-tab-blocked"
            onClick={() => setTab('blocked')}
          >
            Recently blocked · {projectBlocked.length}
          </button>
        </div>

        {tab === 'rules' ? (
          <>
            <p className="vc-perm__note">
              Rules are written to this project&apos;s <code>.vibecoder/permissions.json</code> for the engine to read. deny wins over
              ask, ask wins over allow. Your local model still evaluates every tool call — rules only say what it may do without
              asking.
            </p>

            <div className="vc-perm__composer" data-testid="rule-composer">
              <div className="vc-perm__row">
                <label className="vc-perm__field">
                  <span>Behaviour</span>
                  <select
                    value={draft.kind}
                    onChange={(event) => setDraft({ ...draft, kind: event.target.value as RuleDraft['kind'] })}
                    data-testid="rule-kind"
                  >
                    {RULE_KINDS.map((kind) => (
                      <option key={kind.id} value={kind.id}>
                        {kind.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="vc-perm__field">
                  <span>Tool</span>
                  <select value={draft.tool} onChange={(event) => setDraft({ ...draft, tool: event.target.value })} data-testid="rule-tool">
                    {RULE_TOOLS.map((tool) => (
                      <option key={tool} value={tool}>
                        {tool}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="vc-perm__row">
                <label className="vc-perm__field">
                  <span>Match</span>
                  <select
                    value={draft.mode}
                    onChange={(event) => setDraft({ ...draft, mode: event.target.value as RuleMatchMode })}
                    data-testid="rule-mode"
                  >
                    {RULE_MATCH_MODES.map((mode) => (
                      <option key={mode.id} value={mode.id}>
                        {mode.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="vc-perm__field" style={{ flex: '2 1 220px' }}>
                  <span>Value</span>
                  <input
                    value={draft.value}
                    placeholder={modeSpec.placeholder}
                    onChange={(event) => setDraft({ ...draft, value: event.target.value })}
                    data-testid="rule-value"
                  />
                </label>
              </div>
              <p className={`vc-perm__hint${built.ok ? '' : ' vc-perm__hint--err'}`} data-testid="rule-hint">
                {built.ok ? modeSpec.hint : built.error}
              </p>
              <div className="vc-perm__actions">
                <Button
                  size="sm"
                  variant="primary"
                  icon="plus"
                  onClick={saveDraft}
                  disabled={!built.ok}
                  data-testid="rule-save"
                >
                  Add rule
                </Button>
              </div>
              <ul className="vc-perm__kind-hints">
                {RULE_KINDS.map((kind) => (
                  <li key={kind.id} className={`vc-perm__kind-hint vc-perm__kind-hint--${kind.id}`}>
                    <strong>{kind.label}</strong>
                    <span>{kind.hint}</span>
                  </li>
                ))}
              </ul>
            </div>

            {rules.length === 0 ? (
              <p className="vc-perm__empty" data-testid="rules-empty">
                No rules yet — the engine&apos;s own defaults apply.
              </p>
            ) : (
              <ul className="vc-perm__list" data-testid="rule-list">
                {rules.map((rule, index) => (
                  <li className="vc-perm__rule" key={`${rule.kind}:${describeRule(rule)}:${index}`} data-testid={`permissions-rule-${index}`}>
                    <span className={`vc-perm__rule-kind vc-perm__rule-kind--${rule.kind}`}>{ruleKindLabel(rule.kind)}</span>
                    <span className="vc-perm__rule-text">
                      <span className="vc-perm__rule-main">{describeRule(rule)}</span>
                      <span className="vc-perm__rule-desc">
                        written to {projectRoot}
                      </span>
                    </span>
                    <IconButton icon="close" label="Remove rule" size="sm" onClick={() => remove(index)} />
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <div className="vc-perm__blocked-head">
              <p className="vc-perm__note">
                Refusals this project recorded — rules and plan-mode gates at dispatch, plus decisions you took at an approval row.
                {otherBlocked > 0 ? ` ${otherBlocked} more from other projects.` : ''}
              </p>
              {blocked.length > 0 ? (
                <Button size="sm" variant="ghost" onClick={onClearBlocked} data-testid="blocked-clear">
                  Clear log
                </Button>
              ) : null}
            </div>
            {projectBlocked.length === 0 ? (
              <p className="vc-perm__empty" data-testid="blocked-empty">
                Nothing blocked here.
              </p>
            ) : (
              <ul className="vc-perm__blocked-list" data-testid="blocked-list">
                {projectBlocked.map((entry) => (
                  <li
                    key={entry.id}
                    className={`vc-perm__blocked-row vc-perm__blocked-row--${entry.outcome}`}
                    data-testid={`blocked-${entry.id}`}
                  >
                    <span className="vc-perm__blocked-top">
                      <span className="vc-perm__blocked-tool">{entry.tool}</span>
                      <span className="vc-perm__blocked-time" title={entry.timestamp}>
                        {relativeTimeLabel(Date.parse(entry.timestamp), now)}
                      </span>
                    </span>
                    <span className="vc-perm__blocked-subject">{entry.subject}</span>
                    <span className="vc-perm__blocked-reason">
                      <Badge tone={entry.outcome === 'denied' ? 'err' : 'warn'}>{blockedLabel(entry.outcome)}</Badge> {entry.reason}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Sheet>
  )
}
