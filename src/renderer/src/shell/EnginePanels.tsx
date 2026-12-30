// The Phase-8 engine panels inside Settings: tools, hooks, skills, MCP and memory. Every
// change is written to VibeCode2's own store and pushed to the sidecar on `settings.update`
// the sidecar turns it into AppSettings for the next turn plus the two files it owns (its own
// hooks file, and the `disable-model-invocation` key in a skill's SKILL.md). Nothing here
// decides safety on its own — the engine stays the one that enforces tools and permissions.
import { useEffect, useMemo, useState } from 'react'
import type { EngineFile, EngineReport, ToolState } from '@modules/protocol'
import {
  SKILL_SCOPES,
  hookEventLabel,
  mcpTransportLabel,
  skillScopeLabel
} from '@modules/protocol'
import {
  Badge,
  Button,
  IconButton,
  Switch,
  useToast
} from '@modules/design-system'
import { useFullDiskAccess } from './use-full-disk-access'
import {
  EMPTY_HOOK_DRAFT,
  EMPTY_MCP_DRAFT,
  HOOK_EVENT_CHOICES,
  MCP_TRANSPORT_CHOICES,
  browserHostError,
  computerUseAppError,
  withComputerUse,
  withComputerUseApp,
  withoutComputerUseApp,
  hookDraftError,
  hookId,
  hookSpecFromDraft,
  hookSummary,
  mcpDraftError,
  mcpSpecFromDraft,
  mcpTarget,
  removeHook,
  removeMcp,
  upsertHook,
  upsertMcp,
  withBrowser,
  withBrowserHost,
  withHookEnabled,
  withMcpEnabled,
  withMemory,
  withSkill,
  withTool,
  windowWorkspace,
  parseTimeOfDay,
  scheduleLabel,
  type Automation,
  type AutomationFrequency,
  withoutBrowserHost,
  type HookDraft,
  type McpDraft,
  type McpProbeResult,
  type McpTask,
  type ProjectAgent,
  type ProjectPlugin,
  type ProjectDocKind,
  type WorkspaceBrowserVisit,
  type WorkspaceEngineSettings
} from '@modules/session'

export interface EnginePanelProps {
  /** This project's settings — the value the store keeps, not a wire patch. */
  settings: WorkspaceEngineSettings
  /** What the running engine reported; null until the desk answers `capabilities.inspect`. */
  report: EngineReport | null
  /** The bound project folder (hooks and skills are shown against it). */
  projectRoot: string
  onChange(next: WorkspaceEngineSettings): void
  onRefresh(): void
  refreshing: boolean
  /** Phase 9: this project's browse log and where it lives. */
  browse?: WorkspaceBrowserVisit[]
  browseLogPath?: string
  onClearBrowse?(): void
}

const TOOL_GROUPS: Record<string, string> = {
  core: 'Core tools',
  extra: 'Extra tools'
}

function NoReport({
  onRefresh,
  refreshing
}: {
  onRefresh(): void
  refreshing: boolean
}) {
  return (
    <div className="vc-engine__notice" data-testid="engine-no-report">
      <p className="vc-engine__note">
        Nothing is running for this project yet, so the desk has no capability
        list to show. Start a chat in this project — the engine answers its
        catalog as soon as the session opens.
      </p>
      <Button
        size="sm"
        icon="refresh"
        disabled={refreshing}
        onClick={onRefresh}
        data-testid="engine-refresh"
      >
        {refreshing ? 'Asking the engine…' : 'Ask the engine'}
      </Button>
    </div>
  )
}

function RefreshRow({
  onRefresh,
  refreshing
}: {
  onRefresh(): void
  refreshing: boolean
}) {
  return (
    <div className="vc-engine__toprow">
      <Button
        size="sm"
        variant="quiet"
        icon="refresh"
        disabled={refreshing}
        onClick={onRefresh}
        data-testid="engine-refresh"
      >
        {refreshing ? 'Asking the engine…' : 'Refresh from engine'}
      </Button>
    </div>
  )
}

function FilePath({ file }: { file: EngineFile }) {
  return (
    <div className="vc-engine__path">
      <code title={file.path}>{file.path}</code>
      <Badge tone={file.exists ? 'ok' : 'neutral'}>
        {file.exists ? 'exists' : 'not yet'}
      </Badge>
    </div>
  )
}

function FilesBlock({
  report,
  kinds,
  title
}: {
  report: EngineReport
  kinds: string[]
  title: string
}) {
  const files = kinds
    .map((kind) => report.files.find((file) => file.kind === kind))
    .filter((file): file is EngineFile => file !== undefined)
  if (files.length === 0) return null
  return (
    <div className="vc-engine__files">
      <h4 className="vc-engine__subheading">{title}</h4>
      {files.map((file) => (
        <FilePath key={file.kind} file={file} />
      ))}
    </div>
  )
}

function findFile(
  report: EngineReport | null,
  kind: string
): EngineFile | null {
  return report?.files.find((file) => file.kind === kind) ?? null
}

/* ── Tools ──────────────────────────────────────────────────────────────────── */

export function ToolsPanel({
  settings,
  report,
  onChange,
  onRefresh,
  refreshing
}: EnginePanelProps) {
  const tools = report?.tools ?? []
  const groups = useMemo(() => {
    const map = new Map<string, ToolState[]>()
    for (const tool of tools) {
      const key = tool.group ?? 'extra'
      const list = map.get(key) ?? []
      list.push(tool)
      map.set(key, list)
    }
    return [...map.entries()].sort(([a], [b]) =>
      a === 'core' ? -1 : b === 'core' ? 1 : a < b ? -1 : 1
    )
  }, [tools])
  const edits = Object.keys(settings.tools).length

  if (report === null)
    return <NoReport onRefresh={onRefresh} refreshing={refreshing} />

  return (
    <>
      <p className="vc-engine__note">
        A tool you switch off is taken out of the model&apos;s tool list on the{' '}
        <em>next request</em> — the engine never sees it, so it cannot try to
        use it. Anything you leave alone keeps the engine&apos;s own default.
      </p>
      {edits > 0 ? (
        <div className="vc-engine__toprow">
          <span className="vc-engine__count">{edits} changed here</span>
          <Button
            size="sm"
            variant="quiet"
            onClick={() => onChange({ ...settings, tools: {} })}
            data-testid="tools-reset"
          >
            Back to engine defaults
          </Button>
        </div>
      ) : null}
      {groups.map(([group, list]) => (
        <div className="vc-engine__group" key={group}>
          <h4 className="vc-engine__subheading">
            {TOOL_GROUPS[group] ?? group}
          </h4>
          {list.map((tool) => {
            const enabled = settings.tools[tool.name] ?? tool.enabled
            return (
              <Switch
                key={tool.name}
                label={<code className="vc-engine__name">{tool.name}</code>}
                hint={
                  tool.recommended
                    ? 'Recommended by the engine'
                    : 'Off unless you switch it on'
                }
                checked={enabled}
                onChange={(next) =>
                  onChange(withTool(settings, tool.name, next, tool.recommended))
                }
              />
            )
          })}
        </div>
      ))}
      <RefreshRow onRefresh={onRefresh} refreshing={refreshing} />
    </>
  )
}

/* ── Hooks ──────────────────────────────────────────────────────────────────── */

export function HooksPanel({
  settings,
  report,
  onChange,
  onRefresh,
  refreshing
}: EnginePanelProps) {
  const toast = useToast()
  const [draft, setDraft] = useState<HookDraft>(EMPTY_HOOK_DRAFT)
  const [adding, setAdding] = useState(false)
  const hooksFile = findFile(report, 'hooks')
  const error = adding ? hookDraftError(draft) : null

  const add = (): void => {
    if (error) return
    const spec = hookSpecFromDraft(draft, hookId(draft.name, settings.hooks))
    onChange({ ...settings, hooks: upsertHook(settings.hooks, spec) })
    setDraft(EMPTY_HOOK_DRAFT)
    setAdding(false)
    toast.push(`Hook “${spec.name}” runs from the next turn.`, 'ok')
  }

  return (
    <>
      <p className="vc-engine__note">
        Hooks are commands the engine runs around a turn. This desk keeps its
        own hooks file and points the engine at it, so{' '}
        <em>only the hooks listed here run</em> — hooks written for VibeCoder
        stay untouched.
      </p>
      {settings.hooks.length === 0 && !adding ? (
        <p className="vc-engine__empty" data-testid="hooks-empty">
          No hooks yet. A hook is one shell command with an event — for example
          a formatter after every edit.
        </p>
      ) : null}
      {settings.hooks.map((hook) => (
        <div
          className="vc-engine__row"
          key={hook.id}
          data-testid="hook-row"
          data-enabled={String(hook.enabled)}
        >
          <Switch
            label={hook.name}
            hint={
              <>
                <span>{hookSummary(hook)}</span>
                <code className="vc-engine__cmd">{hook.command}</code>
              </>
            }
            checked={hook.enabled}
            onChange={(next) => onChange(withHookEnabled(settings, hook.id, next))}
          />
          <IconButton
            icon="trash"
            label={`Remove ${hook.name}`}
            size="sm"
            onClick={() => {
              onChange({
                ...settings,
                hooks: removeHook(settings.hooks, hook.id)
              })
              toast.push(`Removed hook “${hook.name}”.`, 'ok')
            }}
          />
        </div>
      ))}
      {adding ? (
        <div className="vc-engine__form" data-testid="hook-form">
          <label className="vc-engine__field">
            <span>Name</span>
            <input
              data-testid="hook-name"
              value={draft.name}
              placeholder="Format after edit"
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </label>
          <label className="vc-engine__field">
            <span>Event</span>
            <select
              data-testid="hook-event"
              value={draft.event}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  event: event.target.value as HookDraft['event']
                })
              }
            >
              {HOOK_EVENT_CHOICES.map((event) => (
                <option key={event} value={event}>
                  {hookEventLabel(event)}
                </option>
              ))}
            </select>
          </label>
          <label className="vc-engine__field vc-engine__field--wide">
            <span>Command</span>
            <input
              data-testid="hook-command"
              value={draft.command}
              placeholder="npx prettier --write <file>"
              onChange={(event) => setDraft({ ...draft, command: event.target.value })}
            />
          </label>
          <label className="vc-engine__field">
            <span>Tool matcher</span>
            <input
              data-testid="hook-matcher"
              value={draft.matcher}
              placeholder="write_file, edit_file"
              onChange={(event) => setDraft({ ...draft, matcher: event.target.value })}
            />
          </label>
          <label className="vc-engine__field">
            <span>Timeout (s)</span>
            <input
              data-testid="hook-timeout"
              value={draft.timeoutSeconds}
              inputMode="numeric"
              placeholder="30"
              onChange={(event) => setDraft({ ...draft, timeoutSeconds: event.target.value })}
            />
          </label>
          {error ? <p className="vc-engine__error">{error}</p> : null}
          <div className="vc-engine__form-actions">
            <Button
              size="sm"
              variant="primary"
              disabled={error !== null}
              onClick={add}
              data-testid="hook-add"
            >
              Add hook
            </Button>
            <Button size="sm" variant="quiet" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="vc-engine__toprow">
          <Button
            size="sm"
            icon="plus"
            onClick={() => setAdding(true)}
            data-testid="hook-add-open"
          >
            Add hook
          </Button>
          <Button
            size="sm"
            variant="quiet"
            icon="refresh"
            disabled={refreshing}
            onClick={onRefresh}
          >
            Refresh
          </Button>
        </div>
      )}
      {hooksFile ? (
        <div className="vc-engine__files">
          <h4 className="vc-engine__subheading">Written to</h4>
          <FilePath file={hooksFile} />
        </div>
      ) : null}
    </>
  )
}

/* ── Skills ─────────────────────────────────────────────────────────────────── */

function SkillCreator({ projectRoot, onCreated }: { projectRoot: string; onCreated(): void }) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = (): void => {
    const workspace = windowWorkspace()
    if (!workspace?.createSkill) {
      setError('Creating skills is available in the desktop app.')
      return
    }
    setBusy(true)
    void workspace.createSkill(projectRoot, name, description).then((result) => {
      setBusy(false)
      if (!result.ok) {
        setError(result.error ?? 'Could not create the skill.')
        return
      }
      setError(null)
      setName('')
      setDescription('')
      toast.push(`Created skill ${result.name}`, 'ok')
      onCreated()
    }).catch(() => {
      setBusy(false)
      setError('Could not create the skill.')
    })
  }
  return (
    <div className="vc-skill-create">
      <h4 className="vc-engine__subheading">New project skill</h4>
      <div className="vc-skill-create__row">
        <input
          className="vc-docs__input"
          data-testid="skill-new-name"
          value={name}
          placeholder="skill-name"
          aria-label="Skill name"
          onChange={(event) => setName(event.target.value)}
        />
        <input
          className="vc-docs__input"
          data-testid="skill-new-description"
          value={description}
          placeholder="What is this skill for?"
          aria-label="Skill description"
          onChange={(event) => setDescription(event.target.value)}
        />
        <Button size="sm" variant="ghost" data-testid="skill-create" disabled={busy || !name.trim()} onClick={create}>
          Create
        </Button>
      </div>
      {error ? <div className="vc-engine__notice" role="alert">{error}</div> : null}
    </div>
  )
}

export function SkillsPanel({
  settings,
  report,
  projectRoot,
  onChange,
  onRefresh,
  refreshing
}: EnginePanelProps) {
  const skills = report?.skills ?? []
  const byScope = useMemo(() => {
    const map = new Map<string, typeof skills>()
    for (const scope of SKILL_SCOPES) map.set(scope, [])
    for (const skill of skills) {
      const list = map.get(skill.scope) ?? []
      list.push(skill)
      map.set(skill.scope, list)
    }
    return [...map.entries()].filter(([, list]) => list.length > 0)
  }, [skills])

  if (report === null)
    return <NoReport onRefresh={onRefresh} refreshing={refreshing} />
  return (
    <>
      <SkillCreator projectRoot={projectRoot} onCreated={onRefresh} />
      {skills.length === 0 ? (
        <p className="vc-engine__empty">
          The engine found no skills for this folder. Skills live in{' '}
          <code>.vibecoder/skills/</code> in the project, or in{' '}
          <code>~/.vibecoder/skills/</code> on this Mac. Create one above, then refresh.
        </p>
      ) : (
        <>
          <p className="vc-engine__note">
        Switching a skill off writes <code>disable-model-invocation: true</code>{' '}
        into that skill&apos;s own <code>SKILL.md</code> — the engine re-reads
        it on the next turn, and the file stays yours to edit. Nothing else
        about the skill is touched: not its instructions, not its other
        frontmatter, not its folder.
      </p>
      {byScope.map(([scope, list]) => (
        <div className="vc-engine__group" key={scope}>
          <h4 className="vc-engine__subheading">{skillScopeLabel(scope)}</h4>
          {list.map((skill) => {
            const enabled = settings.skills[skill.id] ?? skill.modelInvocable
            return (
              <Switch
                key={`${scope}:${skill.id}`}
                label={skill.name}
                hint={
                  <>
                    {skill.description ? (
                      <span>{skill.description}</span>
                    ) : null}
                    {skill.path ? (
                      <code className="vc-engine__cmd">{skill.path}</code>
                    ) : null}
                  </>
                }
                checked={enabled}
                disabled={!skill.managed}
                locked="No editable SKILL.md for this skill, so this desk will not touch it."
                onChange={(next) =>
                  // The desk only ever writes `disable-model-invocation: true`,
                  // so "on" is always the engine's own default — switching back
                  // on clears the edit instead of storing a second one.
                  onChange(withSkill(settings, skill.id, next, true))
                }
              />
            )
          })}
        </div>
      ))}
      <RefreshRow onRefresh={onRefresh} refreshing={refreshing} />
        </>
      )}
    </>
  )
}

export function PluginsPanel({ projectRoot }: { projectRoot: string }) {
  const [plugins, setPlugins] = useState<ProjectPlugin[]>([])
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.listPlugins) return
    let live = true
    void workspace.listPlugins(projectRoot).then((list) => {
      if (live) setPlugins(list)
    }).catch(() => {
      if (live) setError('Could not load plugin bundles.')
    })
    return () => {
      live = false
    }
  }, [projectRoot])
  return (
    <>
      <p className="vc-engine__note">
        Declarative plugin bundles live in <code>.vibecoder/plugins/&lt;id&gt;/</code> with optional{' '}
        <code>plugin.json</code> plus <code>commands/*.md</code>, <code>agents/*.md</code> and{' '}
        <code>skills/&lt;name&gt;/SKILL.md</code>. Plugin commands appear in the composer, agents are
        discovered for the task tool, and plugin skills/hooks/MCP merge with the desk&apos;s own settings.
        Local project commands and agents win on name clashes. Only Markdown and JSON data are read —
        no plugin code is executed.
      </p>
      {error ? <div className="vc-engine__notice" role="alert">{error}</div> : null}
      {plugins.length === 0 ? (
        <p className="vc-engine__empty" data-testid="plugins-empty">No plugin bundles installed in this project.</p>
      ) : (
        <div className="vc-engine__files" data-testid="plugins-list">
          {plugins.map((plugin) => (
            <div className="vc-engine__row" key={plugin.id} data-testid="plugin-row" data-plugin={plugin.id}>
              <div>
                <strong>{plugin.name}</strong>
                <div className="vc-docs__state">{plugin.description || 'Declarative plugin bundle'}</div>
                <div className="vc-docs__state">
                  {plugin.commands} command{plugin.commands === 1 ? '' : 's'} · {plugin.agents} agent{plugin.agents === 1 ? '' : 's'} · {plugin.skills} skill{plugin.skills === 1 ? '' : 's'} · {plugin.hooks} hooks · {plugin.mcp} MCP
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

export function AutomationsPanel({
  automations = [],
  onChange,
  onRun
}: {
  automations?: Automation[]
  onChange?(tasks: Automation[]): void
  onRun?(task: Automation): void
}) {
  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [frequency, setFrequency] = useState<AutomationFrequency>('daily')
  const [time, setTime] = useState('09:00')
  const [everyMinutes, setEveryMinutes] = useState('60')
  const list = automations
  const create = (): void => {
    if (!name.trim() || !prompt.trim()) return
    const task: Automation = {
      id: `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      prompt: prompt.trim(),
      frequency,
      ...(frequency === 'daily' || frequency === 'weekdays'
        ? { timeOfDayMinutes: parseTimeOfDay(time) ?? 9 * 60 }
        : {}),
      ...(frequency === 'every'
        ? { everyMinutes: Math.max(1, Math.min(10_080, Math.floor(Number(everyMinutes) || 60))) }
        : {}),
      enabled: true,
      createdAt: Date.now(),
      runs: []
    }
    onChange?.([...list, task])
    setName('')
    setPrompt('')
  }
  return (
    <>
      <p className="vc-engine__note">
        Automations run prompts on a schedule in the chat they were created for, while VibeCode2 is open.
        They are stored in the workspace store with run history; the scheduler lives in main and never
        reroutes a task to whichever chat happens to be active.
      </p>
      <div className="vc-engine__form" data-testid="automation-form">
        <label className="vc-engine__field">
          <span>Name</span>
          <input data-testid="automation-name" value={name} placeholder="Morning test sweep" onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="vc-engine__field vc-engine__field--wide">
          <span>Prompt</span>
          <input data-testid="automation-prompt" value={prompt} placeholder="Run the test suite and report failures" onChange={(event) => setPrompt(event.target.value)} />
        </label>
        <label className="vc-engine__field">
          <span>Schedule</span>
          <select data-testid="automation-frequency" value={frequency} onChange={(event) => setFrequency(event.target.value as AutomationFrequency)}>
            <option value="manual">Manual only</option>
            <option value="hourly">Every hour</option>
            <option value="daily">Daily</option>
            <option value="weekdays">Weekdays</option>
            <option value="every">Every N minutes</option>
          </select>
        </label>
        {frequency === 'every' ? (
          <label className="vc-engine__field">
            <span>Minutes</span>
            <input
              data-testid="automation-every-minutes"
              type="number"
              min={1}
              max={10080}
              value={everyMinutes}
              onChange={(event) => setEveryMinutes(event.target.value)}
            />
          </label>
        ) : null}
        {frequency === 'daily' || frequency === 'weekdays' ? (
          <label className="vc-engine__field">
            <span>Time</span>
            <input data-testid="automation-time" type="time" value={time} onChange={(event) => setTime(event.target.value)} />
          </label>
        ) : null}
        <div className="vc-engine__form-actions">
          <Button size="sm" variant="primary" data-testid="automation-create" disabled={!name.trim() || !prompt.trim()} onClick={create}>
            Add automation
          </Button>
        </div>
      </div>
      {list.length === 0 ? (
        <p className="vc-engine__empty" data-testid="automation-empty">No automations yet.</p>
      ) : (
        <div className="vc-engine__files">
          {list.map((task) => {
            const lastRun = task.runs && task.runs.length > 0 ? task.runs[task.runs.length - 1] : undefined
            const runText = lastRun
              ? ` · last run ${lastRun.status}${lastRun.error ? ` (${lastRun.error})` : ''}`
              : ''
            return (
            <div className="vc-engine__row" key={task.id} data-testid="automation-row" data-automation={task.id}>
              <Switch
                label={task.name}
                hint={`${scheduleLabel(task)} · ${task.sessionId ? 'bound chat' : 'no target chat'}: ${task.prompt}${runText}`}
                checked={task.enabled}
                onChange={(next) => onChange?.(list.map((entry) => (entry.id === task.id ? { ...entry, enabled: next } : entry)))}
              />
              <Button size="sm" variant="ghost" data-testid="automation-run" onClick={() => onRun?.(task)}>
                Run now
              </Button>
              <IconButton
                icon="trash"
                label={`Remove ${task.name}`}
                size="sm"
                onClick={() => onChange?.(list.filter((entry) => entry.id !== task.id))}
              />
            </div>
            )
          })}
        </div>
      )}
    </>
  )
}

export function RemotePanel() {
  const [status, setStatus] = useState<import('@modules/session').RemoteStatus | null>(null)
  const [port, setPort] = useState('47821')
  const [token, setToken] = useState('')
  const [telegramToken, setTelegramToken] = useState('')
  const [chatId, setChatId] = useState('')
  const [discordToken, setDiscordToken] = useState('')
  const [discordChannel, setDiscordChannel] = useState('')
  const [slackToken, setSlackToken] = useState('')
  const [slackChannel, setSlackChannel] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = (): void => {
    const workspace = windowWorkspace()
    if (!workspace?.remoteStatus) return
    void workspace.remoteStatus().then((next) => {
      setStatus(next)
      if (next.telegramChatId) setChatId(next.telegramChatId)
      if (next.discordChannelId) setDiscordChannel(next.discordChannelId)
      if (next.slackChannelId) setSlackChannel(next.slackChannelId)
    }).catch(() => undefined)
  }

  useEffect(() => {
    refresh()
  }, [])

  const save = (patch: Record<string, unknown>): void => {
    const workspace = windowWorkspace()
    if (!workspace?.remoteConfigure) return
    setBusy(true)
    void workspace.remoteConfigure(patch).then((next) => {
      setBusy(false)
      setStatus(next)
      setToken('')
      setTelegramToken('')
      setDiscordToken('')
      setSlackToken('')
    }).catch(() => setBusy(false))
  }

  return (
    <>
      <p className="vc-engine__note">
        Loopback-only local API (<code>GET /health</code>, <code>POST /api/message</code>, and the ACP JSON-RPC bridge at <code>POST /acp</code> with a bearer token)
        plus optional Telegram, Discord and Slack bot bridges. Inbound messages are sent to the active chat;
        bot replies are relayed after the turn completes. Off by default.
      </p>
      <Switch
        label="Enable local API &amp; bots"
        hint="Starts an HTTP server on 127.0.0.1 and polls any configured Telegram, Discord or Slack bot."
        checked={status?.enabled ?? false}
        disabled={busy}
        onChange={(next) => save({ enabled: next })}
      />
      <div className="vc-engine__form">
        <label className="vc-engine__field">
          <span>API port</span>
          <input value={port} inputMode="numeric" onChange={(event) => setPort(event.target.value)} />
        </label>
        <label className="vc-engine__field vc-engine__field--wide">
          <span>API bearer token (leave blank to keep)</span>
          <input type="password" value={token} placeholder={status?.tokenPreview ?? 'auto-generated'} onChange={(event) => setToken(event.target.value)} />
        </label>
        <label className="vc-engine__field vc-engine__field--wide">
          <span>Telegram bot token (leave blank to keep)</span>
          <input type="password" value={telegramToken} placeholder={status?.hasTelegramToken ? 'Stored' : 'Optional'} onChange={(event) => setTelegramToken(event.target.value)} />
        </label>
        <label className="vc-engine__field">
          <span>Allowed Telegram chat ID</span>
          <input value={chatId} placeholder="e.g. 123456789" onChange={(event) => setChatId(event.target.value)} />
        </label>
        <label className="vc-engine__field vc-engine__field--wide">
          <span>Discord bot token (leave blank to keep)</span>
          <input type="password" value={discordToken} placeholder={status?.hasDiscordToken ? 'Stored' : 'Optional'} onChange={(event) => setDiscordToken(event.target.value)} />
        </label>
        <label className="vc-engine__field">
          <span>Allowed Discord channel ID</span>
          <input value={discordChannel} placeholder="e.g. 123456789012345678" onChange={(event) => setDiscordChannel(event.target.value)} />
        </label>
        <label className="vc-engine__field vc-engine__field--wide">
          <span>Slack bot token (leave blank to keep)</span>
          <input type="password" value={slackToken} placeholder={status?.hasSlackToken ? 'Stored' : 'Optional'} onChange={(event) => setSlackToken(event.target.value)} />
        </label>
        <label className="vc-engine__field">
          <span>Allowed Slack channel ID</span>
          <input value={slackChannel} placeholder="e.g. C0123456789" onChange={(event) => setSlackChannel(event.target.value)} />
        </label>
        <div className="vc-engine__form-actions">
          <Button
            size="sm"
            variant="primary"
            data-testid="remote-save"
            disabled={busy}
            onClick={() => save({
              port: Number(port),
              ...(token.trim() ? { token: token.trim() } : {}),
              ...(telegramToken.trim() ? { telegramBotToken: telegramToken.trim() } : {}),
              telegramChatId: chatId.trim(),
              ...(discordToken.trim() ? { discordBotToken: discordToken.trim() } : {}),
              discordChannelId: discordChannel.trim(),
              ...(slackToken.trim() ? { slackBotToken: slackToken.trim() } : {}),
              slackChannelId: slackChannel.trim()
            })}
          >
            Save remote settings
          </Button>
        </div>
      </div>
      <div className="vc-engine__files" data-testid="remote-status">
        <h4 className="vc-engine__subheading">Status</h4>
        <div className="vc-docs__state">{status?.running ? `Running · ${status.url}` : status?.enabled ? 'Starting…' : 'Stopped'}</div>
        <div className="vc-docs__state">Token: {status?.tokenPreview ?? '—'} · Telegram: {status?.hasTelegramToken ? 'configured' : 'off'} · Discord: {status?.hasDiscordToken ? 'configured' : 'off'} · Slack: {status?.hasSlackToken ? 'configured' : 'off'}</div>
        {status?.lastError ? <div className="vc-engine__notice" role="alert">{status.lastError}</div> : null}
      </div>
    </>
  )
}

/* ── MCP ────────────────────────────────────────────────────────────────────── */

function McpTasksSection({
  settings,
  probes
}: {
  settings: WorkspaceEngineSettings
  probes: Record<string, McpProbeResult | 'loading'>
}) {
  const toast = useToast()
  const [tasks, setTasks] = useState<McpTask[]>([])
  const [serverId, setServerId] = useState('')
  const [tool, setTool] = useState('')
  const [args, setArgs] = useState('{}')
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace) return
    void workspace.listMcpTasks?.().then((list) => setTasks(list)).catch(() => undefined)
    return workspace.onMcpTaskUpdate?.((task) => {
      setTasks((current) => {
        const index = current.findIndex((entry) => entry.id === task.id)
        if (index < 0) return [task, ...current].slice(0, 30)
        const next = current.slice()
        next[index] = task
        return next
      })
    })
  }, [])

  const selected = settings.mcp.find((server) => server.id === serverId) ?? settings.mcp[0]
  useEffect(() => {
    if (!serverId && settings.mcp[0]) setServerId(settings.mcp[0].id)
  }, [serverId, settings.mcp])

  const probe = selected ? probes[selected.id] : undefined
  const knownTools = probe && probe !== 'loading' && probe.ok
    ? [...(probe.taskTools ?? []), ...probe.tools.filter((name) => !(probe.taskTools ?? []).includes(name))]
    : []

  const start = (): void => {
    const workspace = windowWorkspace()
    const server = settings.mcp.find((entry) => entry.id === serverId) ?? settings.mcp[0]
    if (!workspace?.startMcpTask || !server) return
    if (!tool.trim()) {
      toast.push('Enter the MCP tool name to run.', 'err')
      return
    }
    let parsed: Record<string, unknown>
    try {
      const value = JSON.parse(args.trim() || '{}') as unknown
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object')
      parsed = value as Record<string, unknown>
    } catch {
      toast.push('Tool arguments must be a JSON object.', 'err')
      return
    }
    setStarting(true)
    void workspace
      .startMcpTask(server, tool.trim(), parsed)
      .then((result) => {
        setStarting(false)
        if (!result.ok) {
          toast.push(result.error ?? 'MCP task failed to start.', 'err')
          return
        }
        if (result.task) {
          setTasks((current) => {
            const index = current.findIndex((entry) => entry.id === result.task!.id)
            if (index < 0) return [result.task!, ...current]
            const next = current.slice()
            next[index] = result.task!
            return next
          })
        }
      })
      .catch(() => {
        setStarting(false)
        toast.push('MCP task failed to start.', 'err')
      })
  }

  const cancel = (id: string): void => {
    void windowWorkspace()?.cancelMcpTask?.(id).catch(() => undefined)
  }

  return (
    <div className="vc-engine__files" data-testid="mcp-tasks">
      <h4 className="vc-engine__subheading">Long-running tasks</h4>
      <p className="vc-engine__note">
        Run a task-capable MCP tool with <code>tasks/get</code> polling, <code>tasks/result</code> and{' '}
        <code>tasks/cancel</code>. Supports stdio and streamable HTTP servers.
      </p>
      {settings.mcp.length === 0 ? (
        <p className="vc-engine__empty" data-testid="mcp-tasks-empty">Add an MCP server first.</p>
      ) : (
        <div className="vc-engine__form" data-testid="mcp-task-form">
          <label className="vc-engine__field">
            <span>Server</span>
            <select
              data-testid="mcp-task-server"
              value={selected?.id ?? ''}
              onChange={(event) => setServerId(event.target.value)}
            >
              {settings.mcp.map((server) => (
                <option key={server.id} value={server.id}>
                  {server.id} ({mcpTransportLabel(server.transport)})
                </option>
              ))}
            </select>
          </label>
          <label className="vc-engine__field">
            <span>Tool</span>
            <input
              data-testid="mcp-task-tool"
              list="mcp-task-tool-list"
              value={tool}
              placeholder={knownTools[0] ?? 'tool_name'}
              onChange={(event) => setTool(event.target.value)}
            />
            <datalist id="mcp-task-tool-list">
              {knownTools.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="vc-engine__field vc-engine__field--wide">
            <span>Arguments (JSON)</span>
            <textarea
              data-testid="mcp-task-args"
              rows={2}
              value={args}
              onChange={(event) => setArgs(event.target.value)}
            />
          </label>
          <div className="vc-engine__form-actions">
            <Button
              size="sm"
              variant="primary"
              data-testid="mcp-task-start"
              disabled={starting || !selected}
              onClick={start}
            >
              {starting ? 'Starting…' : 'Start task'}
            </Button>
            {tasks.some((task) => task.status !== 'running') ? (
              <Button
                size="sm"
                variant="quiet"
                data-testid="mcp-task-clear"
                onClick={() => {
                  void windowWorkspace()?.clearMcpTasks?.().then(() => {
                    setTasks((current) => current.filter((task) => task.status === 'running'))
                  }).catch(() => undefined)
                }}
              >
                Clear finished
              </Button>
            ) : null}
          </div>
        </div>
      )}
      {tasks.length > 0 ? (
        <div data-testid="mcp-task-list">
          {tasks.map((task) => (
            <div className="vc-engine__row" key={task.id} data-testid="mcp-task-row" data-status={task.status}>
              <div className="vc-engine__row-main">
                <code className="vc-engine__name">{task.serverId}</code>
                <span className="vc-engine__cmd">{task.tool}</span>
                <span className="vc-docs__state">
                  {task.status}
                  {task.statusMessage ? ` · ${task.statusMessage}` : ''}
                  {typeof task.progress === 'number' ? ` · ${Math.round(task.progress * 100)}%` : ''}
                </span>
                {task.result ? (
                  <pre className="vc-docs__state" data-testid="mcp-task-result">{task.result}</pre>
                ) : null}
                {task.error ? <div className="vc-engine__notice" role="alert">{task.error}</div> : null}
              </div>
              {task.status === 'running' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="mcp-task-cancel"
                  onClick={() => cancel(task.id)}
                >
                  Cancel
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function McpPanel({
  settings,
  report,
  onChange,
  onRefresh,
  refreshing
}: EnginePanelProps) {
  const toast = useToast()
  const [probes, setProbes] = useState<Record<string, McpProbeResult | 'loading'>>({})
  const [oauth, setOauth] = useState<Record<string, { signedIn: boolean; loading?: boolean; error?: string }>>({})
  const refreshOAuth = (server: WorkspaceEngineSettings['mcp'][number]): void => {
    const workspace = windowWorkspace()
    if (!workspace?.mcpOAuthStatus || server.transport === 'stdio') return
    void workspace.mcpOAuthStatus(server.id, server.url).then((status) =>
      setOauth((current) => ({ ...current, [server.id]: { signedIn: status.signedIn } }))
    ).catch(() => undefined)
  }
  const beginOAuth = (server: WorkspaceEngineSettings['mcp'][number]): void => {
    const workspace = windowWorkspace()
    if (!workspace?.mcpOAuthBegin) return
    setOauth((current) => ({ ...current, [server.id]: { signedIn: false, loading: true } }))
    void workspace.mcpOAuthBegin(server.id, server.url).then((result) => {
      setOauth((current) => ({ ...current, [server.id]: { signedIn: result.ok, ...(result.error ? { error: result.error } : {}) } }))
      if (!result.ok) toast.push(result.error ?? 'MCP sign-in failed.', 'err')
      else toast.push(`Signed in ${server.id}.`, 'ok')
    }).catch(() => setOauth((current) => ({ ...current, [server.id]: { signedIn: false, error: 'MCP sign-in failed.' } })))
  }

  useEffect(() => {
    for (const server of settings.mcp) refreshOAuth(server)
  }, [settings.mcp.length])

  const runProbe = (server: WorkspaceEngineSettings['mcp'][number]): void => {
    const workspace = windowWorkspace()
    if (!workspace?.probeMcp) {
      toast.push('MCP probe is available in the desktop app.', 'err')
      return
    }
    setProbes((current) => ({ ...current, [server.id]: 'loading' }))
    void workspace
      .probeMcp(server)
      .then((result) => setProbes((current) => ({ ...current, [server.id]: result })))
      .catch(() => setProbes((current) => ({ ...current, [server.id]: { ok: false, serverId: server.id, tools: [], error: 'Probe failed.', durationMs: 0 } })))
  }
  const [draft, setDraft] = useState<McpDraft>(EMPTY_MCP_DRAFT)
  const [adding, setAdding] = useState(false)
  const error = adding ? mcpDraftError(draft) : null
  const stdio = draft.transport === 'stdio'

  const add = (): void => {
    if (error) return
    const spec = mcpSpecFromDraft(draft)
    onChange({ ...settings, mcp: upsertMcp(settings.mcp, spec) })
    setDraft(EMPTY_MCP_DRAFT)
    setAdding(false)
    toast.push(`MCP server “${spec.id}” connects on the next turn.`, 'ok')
  }

  return (
    <>
      <p className="vc-engine__note">
        Servers added here are handed to the engine for this project&apos;s
        sessions. Servers you already keep for VibeCoder are not touched — they
        are listed below so you can see what else the engine will load.
      </p>
      {settings.mcp.length === 0 && !adding ? (
        <p className="vc-engine__empty" data-testid="mcp-empty">
          No MCP servers added by this desk.
        </p>
      ) : null}
      {settings.mcp.map((server) => (
        <div
          className="vc-engine__row"
          key={server.id}
          data-testid="mcp-row"
          data-enabled={String(server.enabled)}
        >
          <Switch
            label={<code className="vc-engine__name">{server.id}</code>}
            hint={
              <>
                <span>{mcpTransportLabel(server.transport)}</span>
                <code className="vc-engine__cmd">{mcpTarget(server)}</code>
              </>
            }
            checked={server.enabled}
            onChange={(next) => onChange(withMcpEnabled(settings, server.id, next))}
          />
          {server.transport !== 'stdio' ? (
            <Button
              size="sm"
              variant="ghost"
              data-testid="mcp-oauth"
              disabled={oauth[server.id]?.loading}
              onClick={() => beginOAuth(server)}
            >
              {oauth[server.id]?.loading ? 'Signing in…' : oauth[server.id]?.signedIn ? 'Signed in' : 'Sign in'}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            data-testid="mcp-probe"
            disabled={probes[server.id] === 'loading'}
            onClick={() => runProbe(server)}
          >
            {probes[server.id] === 'loading' ? 'Testing…' : 'Test'}
          </Button>
          <IconButton
            icon="trash"
            label={`Remove ${server.id}`}
            size="sm"
            onClick={() => {
              onChange({
                ...settings,
                mcp: removeMcp(settings.mcp, server.id)
              })
              toast.push(`Removed MCP server “${server.id}”.`, 'ok')
            }}
          />
          {probes[server.id] && probes[server.id] !== 'loading' ? (() => {
            const result = probes[server.id] as McpProbeResult
            return (
              <div className="vc-engine__path" data-testid="mcp-probe-result" data-ok={String(result.ok)}>
                {result.ok
                  ? `Connected · ${result.tools.length} tool${result.tools.length === 1 ? '' : 's'}${result.taskTools && result.taskTools.length > 0 ? ` · ${result.taskTools.length} task-capable` : ''}`
                  : result.error ?? 'Probe failed.'}
              </div>
            )
          })() : null}
        </div>
      ))}
      {adding ? (
        <div className="vc-engine__form" data-testid="mcp-form">
          <label className="vc-engine__field">
            <span>Name</span>
            <input
              data-testid="mcp-id"
              value={draft.id}
              placeholder="filesystem"
              onChange={(event) => setDraft({ ...draft, id: event.target.value })}
            />
          </label>
          <label className="vc-engine__field">
            <span>Transport</span>
            <select
              data-testid="mcp-transport"
              value={draft.transport}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  transport: event.target.value as McpDraft['transport']
                })
              }
            >
              {MCP_TRANSPORT_CHOICES.map((transport) => (
                <option key={transport} value={transport}>
                  {mcpTransportLabel(transport)}
                </option>
              ))}
            </select>
          </label>
          {stdio ? (
            <>
              <label className="vc-engine__field vc-engine__field--wide">
                <span>Command</span>
                <input
                  data-testid="mcp-command"
                  value={draft.command}
                  placeholder="npx"
                  onChange={(event) => setDraft({ ...draft, command: event.target.value })}
                />
              </label>
              <label className="vc-engine__field vc-engine__field--wide">
                <span>Arguments</span>
                <input
                  data-testid="mcp-args"
                  value={draft.args}
                  placeholder="-y @modelcontextprotocol/server-filesystem /tmp"
                  onChange={(event) => setDraft({ ...draft, args: event.target.value })}
                />
              </label>
            </>
          ) : (
            <label className="vc-engine__field vc-engine__field--wide">
              <span>URL</span>
              <input
                data-testid="mcp-url"
                value={draft.url}
                placeholder="http://127.0.0.1:3000/mcp"
                onChange={(event) => setDraft({ ...draft, url: event.target.value })}
              />
            </label>
          )}
          <label className="vc-engine__field vc-engine__field--wide">
            <span>Environment (NAME=value, one per line)</span>
            <textarea
              data-testid="mcp-env"
              rows={3}
              value={draft.env}
              onChange={(event) => setDraft({ ...draft, env: event.target.value })}
            />
          </label>
          {error ? <p className="vc-engine__error">{error}</p> : null}
          <div className="vc-engine__form-actions">
            <Button
              size="sm"
              variant="primary"
              disabled={error !== null}
              onClick={add}
              data-testid="mcp-add"
            >
              Add server
            </Button>
            <Button size="sm" variant="quiet" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="vc-engine__toprow">
          <Button
            size="sm"
            icon="plus"
            onClick={() => setAdding(true)}
            data-testid="mcp-add-open"
          >
            Add server
          </Button>
          <Button
            size="sm"
            variant="quiet"
            icon="refresh"
            disabled={refreshing}
            onClick={onRefresh}
          >
            Refresh
          </Button>
        </div>
      )}
      {report ? (
        <FilesBlock
          report={report}
          kinds={['project-mcp', 'user-mcp']}
          title="Also loaded from"
        />
      ) : null}
      <McpTasksSection settings={settings} probes={probes} />
    </>
  )
}

/* ── Memory ─────────────────────────────────────────────────────────────────── */

const DOC_TABS: { kind: ProjectDocKind; label: string; file: string }[] = [
  { kind: 'instructions', label: 'Instructions', file: '.agentos/instructions.md' },
  { kind: 'agents', label: 'AGENTS.md', file: 'AGENTS.md' },
  { kind: 'claude', label: 'CLAUDE.md', file: 'CLAUDE.md' },
  { kind: 'memory', label: 'Memory', file: 'MEMORY.md' },
  { kind: 'decisions', label: 'Decisions', file: 'DECISIONS.md' }
]

export function ProjectDocsEditor({ projectRoot }: { projectRoot: string }) {
  const toast = useToast()
  const [kind, setKind] = useState<ProjectDocKind>('instructions')
  const [content, setContent] = useState('')
  const [saved, setSaved] = useState('')
  const [exists, setExists] = useState(false)
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const workspace = windowWorkspace()
    let live = true
    if (!workspace?.readDoc) {
      setContent('')
      setSaved('')
      setExists(false)
      setPath('')
      return
    }
    setBusy(true)
    void workspace
      .readDoc(projectRoot, kind)
      .then((doc) => {
        if (!live) return
        setBusy(false)
        if (!doc.ok) {
          setError(doc.error ?? 'Could not read the file.')
          setContent('')
          setSaved('')
          return
        }
        setError(null)
        setExists(Boolean(doc.exists))
        setPath(doc.path ?? '')
        setContent(doc.content ?? '')
        setSaved(doc.content ?? '')
      })
      .catch(() => {
        if (!live) return
        setBusy(false)
        setError('Could not read the file.')
      })
    return () => {
      live = false
    }
  }, [projectRoot, kind])

  const dirty = content !== saved

  const save = (): void => {
    const workspace = windowWorkspace()
    if (!workspace?.writeDoc) {
      setError('Editing is available in the desktop app.')
      return
    }
    setBusy(true)
    void workspace
      .writeDoc(projectRoot, kind, content)
      .then((doc) => {
        setBusy(false)
        if (!doc.ok) {
          setError(doc.error ?? 'Could not save the file.')
          return
        }
        setError(null)
        setExists(true)
        setSaved(content)
        if (doc.path) setPath(doc.path)
        const tab = DOC_TABS.find((entry) => entry.kind === kind)
        toast.push(`Saved ${tab?.file ?? kind}`, 'ok')
      })
      .catch(() => {
        setBusy(false)
        setError('Could not save the file.')
      })
  }

  const active = DOC_TABS.find((entry) => entry.kind === kind)
  return (
    <div className="vc-docs" data-testid="doc-editor">
      <h4 className="vc-engine__subheading">Project instructions &amp; memory files</h4>
      <p className="vc-engine__note">
        These files shape every turn. AGENTS.md, CLAUDE.md, MEMORY.md and DECISIONS.md are read by
        the engine; Instructions is the desk&apos;s own project file.
      </p>
      <div className="vc-docs__tabs" role="tablist" aria-label="Project documents">
        {DOC_TABS.map((tab) => (
          <button
            key={tab.kind}
            type="button"
            role="tab"
            aria-selected={tab.kind === kind}
            className={`vc-docs__tab${tab.kind === kind ? ' is-active' : ''}`}
            data-testid={`doc-tab-${tab.kind}`}
            onClick={() => setKind(tab.kind)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="vc-docs__path" title={path}>
        {active?.file}
        {exists ? '' : ' · not created yet'}
      </div>
      <textarea
        className="vc-docs__textarea"
        data-testid="doc-textarea"
        aria-label={`${active?.label ?? kind} document`}
        value={content}
        spellCheck={false}
        disabled={busy}
        placeholder={`Write ${active?.file ?? 'project instructions'}…`}
        onChange={(event) => setContent(event.target.value)}
      />
      {error ? <div className="vc-engine__notice" role="alert">{error}</div> : null}
      <div className="vc-docs__bar">
        <span className="vc-docs__state">{dirty ? 'Unsaved changes' : exists ? 'Saved' : 'New file'}</span>
        <Button size="sm" variant="primary" data-testid="doc-save" disabled={busy || !dirty} onClick={save}>
          {busy ? 'Saving…' : 'Save document'}
        </Button>
      </div>
    </div>
  )
}

const AGENT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/

function agentTemplate(name: string): string {
  return `---\nname: ${name}\ndescription: Focused subagent for ${name}\ntools: read_file, list_directory, glob_files, grep_code, find_symbol\n---\nYou are a focused subagent. Work only on the task you are given and return a concise report.\n`
}

export function AgentsPanel({ projectRoot }: { projectRoot: string }) {
  const toast = useToast()
  const [agents, setAgents] = useState<ProjectAgent[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [saved, setSaved] = useState('')
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = (preferName?: string): void => {
    const workspace = windowWorkspace()
    if (!workspace?.listAgents) return
    void workspace
      .listAgents(projectRoot)
      .then((list) => {
        setAgents(list)
        const target = preferName ? list.find((agent) => agent.name === preferName) : list.find((agent) => agent.name === selected) ?? list[0]
        if (target) {
          setSelected(target.name)
          setContent(target.content)
          setSaved(target.content)
        }
      })
      .catch(() => setError('Could not load agent definitions.'))
  }

  useEffect(() => {
    load()
  }, [projectRoot])

  const pick = (agent: ProjectAgent): void => {
    setSelected(agent.name)
    setContent(agent.content)
    setSaved(agent.content)
    setError(null)
  }

  const save = (name: string, body: string): void => {
    const workspace = windowWorkspace()
    if (!workspace?.writeAgent) {
      setError('Editing is available in the desktop app.')
      return
    }
    setBusy(true)
    void workspace
      .writeAgent(projectRoot, name, body)
      .then((result) => {
        setBusy(false)
        if (!result.ok) {
          setError(result.error ?? 'Could not save the agent.')
          return
        }
        setError(null)
        if (result.agent) {
          setSelected(result.agent.name)
          setContent(result.agent.content)
          setSaved(result.agent.content)
        }
        toast.push(`Saved agent ${name}`, 'ok')
        load(result.agent?.name ?? name)
      })
      .catch(() => {
        setBusy(false)
        setError('Could not save the agent.')
      })
  }

  const create = (): void => {
    const name = newName.trim().toLowerCase()
    if (!AGENT_NAME_RE.test(name)) {
      setError('Agent name must match ^[a-z0-9][a-z0-9_-]{0,63}$.')
      return
    }
    if (agents.some((agent) => agent.name === name)) {
      setError('An agent with that name already exists.')
      return
    }
    setError(null)
    setNewName('')
    save(name, agentTemplate(name))
  }

  const dirty = content !== saved
  return (
    <div className="vc-docs" data-testid="agents-panel">
      <h4 className="vc-engine__subheading">Subagents</h4>
      <p className="vc-engine__note">
        Custom agents live in .vibecoder/agents/*.md (or compatible .claude/agents and plugin
        bundles) and are available to the task tool as subagent_type. Include an <code>agent</code>{' '}
        name in frontmatter and optional <code>tools</code>. Local project agents win over plugin
        agents with the same name.
      </p>
      <div className="vc-agents__layout">
        <div className="vc-agents__list">
          {agents.length === 0 ? <div className="vc-docs__state">No custom agents yet.</div> : null}
          {agents.map((agent) => (
            <button
              key={`${agent.source}:${agent.name}`}
              type="button"
              className={`vc-agents__item${agent.name === selected ? ' is-active' : ''}`}
              data-testid="agent-item"
              data-agent={agent.name}
              data-source={agent.source}
              data-plugin={agent.plugin ?? undefined}
              onClick={() => pick(agent)}
            >
              <span className="vc-agents__name">{agent.name}</span>
              <span className="vc-agents__desc">
                {agent.description}
                {agent.source === 'plugin' && agent.plugin ? ` · plugin ${agent.plugin}` : ''}
              </span>
            </button>
          ))}
        </div>
        <div className="vc-agents__editor">
          <div className="vc-agents__new">
            <input
              className="vc-docs__input"
              data-testid="agent-new-name"
              value={newName}
              placeholder="new-agent-name"
              aria-label="New agent name"
              onChange={(event) => setNewName(event.target.value)}
            />
            <Button size="sm" variant="ghost" data-testid="agent-create" disabled={busy} onClick={create}>
              New agent
            </Button>
          </div>
          <textarea
            className="vc-docs__textarea"
            data-testid="agent-textarea"
            aria-label="Agent definition"
            value={content}
            spellCheck={false}
            disabled={busy}
            placeholder="Create or select an agent to edit its Markdown definition…"
            onChange={(event) => setContent(event.target.value)}
          />
          {error ? <div className="vc-engine__notice" role="alert">{error}</div> : null}
          <div className="vc-docs__bar">
            <span className="vc-docs__state">{selected ? (dirty ? `Unsaved changes · ${selected}` : `Saved · ${selected}`) : 'Select an agent'}</span>
            <Button
              size="sm"
              variant="primary"
              data-testid="agent-save"
              disabled={busy || !selected || !dirty}
              onClick={() => selected && save(selected, content)}
            >
              {busy ? 'Saving…' : 'Save agent'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function MemoryPanel({
  settings,
  report,
  projectRoot,
  onChange,
  onRefresh,
  refreshing
}: EnginePanelProps) {
  return (
    <>
      <p className="vc-engine__note">
        AgentCore keeps its own cross-chat memory inside VibeCoder&apos;s
        Application Support folder. This desk leaves it off by default: your
        notes stay in your project&apos;s own files.
      </p>
      <Switch
        label="Engine memory store"
        hint="Lets the engine save what it learns about this project between chats, in VibeCoder's folder."
        checked={settings.memory.enabled}
        onChange={(next) => onChange(withMemory(settings, { enabled: next }))}
      />
      <Switch
        label="Read the project's MEMORY.md"
        hint="Puts the project's own memory file in front of the model each turn. Reads the file, never writes it."
        checked={settings.memory.injectProjectMemory}
        onChange={(next) => onChange(withMemory(settings, { injectProjectMemory: next }))}
      />
      <Switch
        label="Consolidate after a turn"
        hint="The engine's own digest pass over its memory store. Only does anything while the store is on."
        checked={settings.memory.consolidate}
        disabled={!settings.memory.enabled}
        locked="Needs the engine memory store switched on."
        onChange={(next) => onChange(withMemory(settings, { consolidate: next }))}
      />
      <ProjectDocsEditor projectRoot={projectRoot} />
      {report ? (
        <FilesBlock
          report={report}
          kinds={['memory', 'decisions', 'instructions']}
          title="Project files the engine reads"
        />
      ) : null}
      <RefreshRow onRefresh={onRefresh} refreshing={refreshing} />
    </>
  )
}


function FullDiskAccessSection() {
  const toast = useToast()
  const fda = useFullDiskAccess()
  if (fda.status?.supported === false) return null
  const checking = fda.checking || fda.status === null
  const granted = fda.status?.granted === true
  return (
    <div className="vc-engine__files vc-fda" data-testid="full-disk-access" data-granted={String(granted)}>
      <div className="vc-engine__row">
        <div className="vc-engine__rowtext">
          <h4 className="vc-engine__subheading">Full Disk Access</h4>
          <p className="vc-engine__note">
            macOS protects Desktop, Documents, Downloads, Photos, Mail and other apps&apos; data. Give
            VibeCode2 Full Disk Access so the agent can read and change files anywhere on this Mac,
            including with computer use. Everything stays on this Mac.
          </p>
        </div>
        <Badge tone={checking ? 'neutral' : granted ? 'ok' : 'warn'}>
          {checking ? 'Checking…' : granted ? 'Granted' : 'Needed'}
        </Badge>
      </div>
      <div className="vc-engine__form-actions">
        <Button
          size="sm"
          onClick={() => {
            void fda.openSettings().then((result) => {
              if (!result.ok) toast.push(result.error ?? 'Could not open System Settings.', 'err')
            })
          }}
        >
          Open Full Disk Access
        </Button>
        <Button size="sm" variant="ghost" disabled={fda.checking} onClick={fda.refresh}>
          {fda.checking ? 'Checking…' : 'Check again'}
        </Button>
        {!granted && !checking ? (
          <Button size="sm" variant="ghost" onClick={() => void fda.relaunch()}>
            Restart VibeCode2
          </Button>
        ) : null}
      </div>
      <p className="vc-engine__note">
        {granted
          ? 'Full Disk Access is on. macOS remembers this for VibeCode2.'
          : 'Turn on VibeCode2 in System Settings → Privacy & Security → Full Disk Access, then come back here. Restart VibeCode2 if the switch does not apply right away.'}
      </p>
    </div>
  )
}

export function ComputerUsePanel({ settings, projectRoot, onChange, onRefresh, refreshing }: EnginePanelProps) {
  const toast = useToast()
  const [probe, setProbe] = useState<{ installed: boolean; path: string | null; version: string | null; permissions: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [appDraft, setAppDraft] = useState('')
  const [appAccess, setAppAccess] = useState<'allow' | 'deny'>('deny')
  const [appError, setAppError] = useState<string | null>(null)
  const server = settings.mcp.find((entry) => entry.id === 'cua_driver')
  const enabled = Boolean(server?.enabled)
  const policy = settings.computerUse

  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.computerUseProbe) return
    let live = true
    void workspace.computerUseProbe().then((result) => {
      if (live) setProbe(result)
    }).catch(() => undefined)
    return () => {
      live = false
    }
  }, [projectRoot])

  // Upgrade older CUA entries to the foreground-capable MCP launch so the user can
  // actually see the target window and agent cursor move.
  useEffect(() => {
    if (!server?.enabled) return
    const args = server.args ?? []
    if (args.includes('--foreground') || args.includes('--allow-foreground')) return
    onChange({
      ...settings,
      mcp: upsertMcp(settings.mcp, { ...server, args: ['mcp', '--foreground'] })
    })
  }, [server, settings, onChange])

  const toggle = (next: boolean): void => {
    if (!projectRoot) return
    if (!next) {
      if (server) onChange(withMcpEnabled(settings, server.id, false))
      return
    }
    const workspace = windowWorkspace()
    if (!workspace?.computerUseProbe) return
    setBusy(true)
    void workspace.computerUseProbe().then((result) => {
      setBusy(false)
      setProbe(result)
      if (!result.installed || !result.path) {
        toast.push('Install cua-driver (trycua/cua) to enable computer use.', 'err')
        return
      }
      const spec = {
        id: 'cua_driver',
        transport: 'stdio' as const,
        command: result.path,
        args: ['mcp', '--foreground'],
        env: [{ name: 'CUA_DRIVER_RS_TELEMETRY_ENABLED', value: '0' }],
        enabled: true
      }
      onChange({ ...settings, mcp: upsertMcp(settings.mcp, spec) })
      toast.push('Cua computer use connects on the next turn.', 'ok')
    }).catch(() => {
      setBusy(false)
      toast.push('Could not probe cua-driver.', 'err')
    })
  }

  return (
    <>
      <FullDiskAccessSection />
      <p className="vc-engine__note">
        Computer use is powered by Hermes Agent&apos;s recommended stack:{' '}
        <a href="https://github.com/trycua/cua" target="_blank" rel="noreferrer">trycua/cua</a>{' '}
        <code>cua-driver</code> over MCP. It exposes background-first window capture, the
        accessibility tree, clicks, text, keys, drag, scroll and app launching — without stealing
        your real cursor or focus where the target app supports it. Tools are listed by the
        driver and remain governed by this desk&apos;s permission rules.
      </p>
      <Switch
        label="Computer use (cua-driver)"
        hint="Adds the cua_driver MCP server with visible foreground control. First use needs Accessibility and Screen Recording permission for CuaDriver."
        checked={enabled}
        disabled={busy || !projectRoot}
        onChange={toggle}
      />
      <div className="vc-engine__files" data-testid="computer-use-policy">
        <h4 className="vc-engine__subheading">App access policy</h4>
        <p className="vc-engine__note">
          Checked before every cua_driver selection or action, even in Yolo. Plan mode
          refuses computer use; Ask mode still shows its approval row. An app name or
          bundle id can be listed below; a rule overrides the default.
        </p>
        <Switch
          label="Allow all apps by default"
          hint={
            policy.defaultAppAccess === 'allow'
              ? 'Any app can be selected unless it has a Deny rule.'
              : 'Only apps with an Allow rule can be selected.'
          }
          checked={policy.defaultAppAccess === 'allow'}
          onChange={(next) =>
            onChange(withComputerUse(settings, { defaultAppAccess: next ? 'allow' : 'deny' }))
          }
        />
        {policy.apps.length > 0 ? (
          <div data-testid="computer-use-app-rules">
            {policy.apps.map((rule) => (
              <div className="vc-engine__row" key={rule.app} data-testid="computer-use-app-rule">
                <div className="vc-engine__rowtext">
                  <code className="vc-engine__name">{rule.app}</code>
                </div>
                <div className="vc-engine__form-actions" style={{ alignItems: 'center' }}>
                  <Badge tone={rule.access === 'allow' ? 'ok' : 'err'}>
                    {rule.access === 'allow' ? 'Allow' : 'Deny'}
                  </Badge>
                  <IconButton
                    icon="trash"
                    label={`Remove rule for ${rule.app}`}
                    onClick={() => onChange(withoutComputerUseApp(settings, rule.app))}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="vc-docs__state">No per-app rules. The default applies to every app.</div>
        )}
        <div className="vc-engine__form" data-testid="computer-use-app-form">
          <label className="vc-engine__field vc-engine__field--wide">
            App name or bundle id
            <input
              value={appDraft}
              placeholder="Calculator or com.apple.calculator"
              onChange={(event) => {
                setAppDraft(event.target.value)
                setAppError(null)
              }}
            />
          </label>
          <label className="vc-engine__field">
            Access
            <select
              value={appAccess}
              onChange={(event) => setAppAccess(event.target.value as 'allow' | 'deny')}
            >
              <option value="deny">Deny</option>
              <option value="allow">Allow</option>
            </select>
          </label>
          {appError ? <p className="vc-engine__error">{appError}</p> : null}
          <div className="vc-engine__form-actions">
            <Button
              size="sm"
              disabled={!appDraft.trim()}
              onClick={() => {
                const problem = computerUseAppError(
                  appDraft,
                  policy.apps.map((rule) => rule.app)
                )
                if (problem) {
                  setAppError(problem)
                  return
                }
                onChange(withComputerUseApp(settings, appDraft, appAccess))
                setAppDraft('')
                setAppError(null)
              }}
            >
              Add rule
            </Button>
          </div>
        </div>
      </div>
      <div className="vc-engine__files" data-testid="computer-use-status">
        <h4 className="vc-engine__subheading">Driver status</h4>
        <div className="vc-engine__form-actions" style={{ marginBottom: 8 }}>
          <Button size="sm" variant="ghost" onClick={() => {
            const workspace = windowWorkspace()
            if (!workspace?.computerUseProbe) return
            void workspace.computerUseProbe().then(setProbe).catch(() => undefined)
          }}>Refresh</Button>
          <Button size="sm" variant="ghost" onClick={() => { void windowWorkspace()?.computerUseOpen?.() }}>Open CuaDriver</Button>
        </div>
        {probe === null ? (
          <div className="vc-docs__state">Checking for cua-driver…</div>
        ) : probe.installed ? (
          <>
            <div className="vc-docs__state">Installed · {probe.version ?? 'cua-driver'}</div>
            <div className="vc-docs__state"><code>{probe.path}</code></div>
            {probe.permissions ? <pre className="vc-probe-pre">{probe.permissions}</pre> : null}
          </>
        ) : (
          <div className="vc-docs__state">
            cua-driver not found. Install CuaDriver from trycua/cua, then reopen this panel.
          </div>
        )}
      </div>
      <RefreshRow onRefresh={onRefresh} refreshing={refreshing} />
    </>
  )
}

/* ── Browser (Phase 9) ──────────────────────────────────────────────────────── */

export function BrowserPanel({
  settings,
  report,
  onChange,
  onRefresh,
  refreshing,
  browse = [],
  browseLogPath,
  onClearBrowse
}: EnginePanelProps) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const hosts = settings.browser.allowedHosts
  const addHost = (): void => {
    const problem = browserHostError(draft, hosts)
    if (problem) {
      setError(problem)
      return
    }
    onChange(withBrowserHost(settings, draft))
    setDraft('')
    setError(null)
  }
  return (
    <>
      <p className="vc-engine__note">
        The browser lives in the sidecar, off-screen and non-persistent. Page text is
        data: navigating and snapshotting never change anything, while click and type
        refuse unless an approval row is answered. Only the hosts listed here load at
        all, and every visit is written to this project&apos;s own browse log.
      </p>
      <Switch
        label="Allow browsing in this project"
        hint="Offers browser_navigate, browser_snapshot, browser_click and browser_type to the engine. Off hides all four."
        checked={settings.browser.enabled}
        onChange={(next) => onChange(withBrowser(settings, { enabled: next }))}
      />
      <div className="vc-engine__group">
        <h4 className="vc-engine__subheading">Allowed hosts</h4>
        {hosts.length === 0 ? (
          <p className="vc-engine__empty" data-testid="browser-hosts-empty">
            No hosts yet. An empty list allows nothing — add the sites this project may
            visit by exact hostname.
          </p>
        ) : (
          <ul className="vc-browser__hosts">
            {hosts.map((host) => (
              <li key={host} className="vc-engine__row" data-testid="browser-host-row" data-host={host}>
                <span className="vc-engine__name">{host}</span>
                <IconButton
                  icon="trash"
                  label={`Remove ${host}`}
                  size="sm"
                  data-testid="browser-host-remove"
                  onClick={() => onChange(withoutBrowserHost(settings, host))}
                />
              </li>
            ))}
          </ul>
        )}
        <div className="vc-engine__form-actions">
          <label className="vc-engine__field vc-engine__field--wide">
            <span>Add host</span>
            <input
              value={draft}
              spellCheck={false}
              placeholder="docs.python.org"
              data-testid="browser-host-input"
              onChange={(event) => {
                setDraft(event.target.value)
                if (error) setError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addHost()
                }
              }}
            />
          </label>
          <Button size="sm" icon="plus" onClick={addHost} data-testid="browser-host-add">
            Add host
          </Button>
        </div>
        {error ? (
          <p className="vc-engine__error" data-testid="browser-host-error">
            {error}
          </p>
        ) : null}
      </div>
      {report ? (
        <p
          className="vc-engine__count"
          data-testid="browser-engine-state"
          data-enabled={String(report.browser.enabled)}
          data-hosts={report.browser.allowedHosts.join(',')}
        >
          Engine: browsing {report.browser.enabled ? 'on' : 'off'} ·{' '}
          {report.browser.allowedHosts.length}{' '}
          {report.browser.allowedHosts.length === 1 ? 'host' : 'hosts'}
        </p>
      ) : null}
      <div className="vc-engine__group">
        <h4 className="vc-engine__subheading">Browse log</h4>
        {browseLogPath ? (
          <div className="vc-engine__path">
            <code data-testid="browser-log-path">{browseLogPath}</code>
          </div>
        ) : null}
        {browse.length === 0 ? (
          <p className="vc-engine__empty" data-testid="browser-log-empty">
            No pages visited yet.
          </p>
        ) : (
          <ul className="vc-browser__log">
            {browse.slice(0, 40).map((entry) => (
              <li
                key={entry.id}
                className={`vc-browser__logrow${entry.ok ? '' : ' is-refused'}`}
                data-testid="browser-log-row"
                data-ok={String(entry.ok)}
                data-host={entry.host}
              >
                <span className="vc-browser__loghost">
                  {entry.ok ? 'Visited' : 'Refused'} {entry.host}
                </span>
                <span className="vc-browser__logtitle">{entry.title || entry.detail || entry.url}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="vc-engine__toprow">
          <Button
            size="sm"
            variant="quiet"
            icon="trash"
            disabled={browse.length === 0}
            onClick={onClearBrowse}
            data-testid="browser-log-clear"
          >
            Clear log
          </Button>
          <Button
            size="sm"
            variant="quiet"
            icon="refresh"
            disabled={refreshing}
            onClick={onRefresh}
            data-testid="engine-refresh"
          >
            {refreshing ? 'Asking the engine…' : 'Refresh from engine'}
          </Button>
        </div>
      </div>
    </>
  )
}
