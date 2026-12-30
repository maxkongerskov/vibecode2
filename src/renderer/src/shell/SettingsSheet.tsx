// Settings (Phase 8): one sheet, ten groups, all local. Connection and Models talk to the
// backend on this Mac; Tools / Hooks / Skills / MCP / Memory edit what the sidecar hands the
// engine; Appearance and Shortcuts are the desk itself. Engine edits land in VibeCode2's own
// store and are pushed to the running session — the sheet never writes an engine file itself.
import { useEffect, useMemo, useState, type JSX } from 'react'
import {
  isCloudBackendKind,
  type BackendKind,
  type EngineReport,
  type ProviderCompatibility
} from '@modules/protocol'
import { Badge, Button, Sheet, Switch, useToast } from '@modules/design-system'
import {
  BACKEND_CHOICES,
  BACKEND_KEY_HINT,
  CUSTOM_BASE_URL_DEFAULT,
  apiKeyKinds,
  backendBaseURL,
  backendLabel,
  engineSettingsSummary,
  probeBackend,
  SETTINGS_ASSISTANT_LABELS,
  visibleSettingsGroups,
  saveApiKey,
  searchSettings,
  type DeskModelProfile,
  type DeskProbe,
  type ThemeChoice,
  type WorkspaceEngineSettings,
  type WorkspaceFontScale,
  type WorkspaceState
} from '@modules/session'
import {
  AgentsPanel,
  AutomationsPanel,
  BrowserPanel,
  ComputerUsePanel,
  HooksPanel,
  PluginsPanel,
  RemotePanel,
  McpPanel,
  MemoryPanel,
  SkillsPanel,
  ToolsPanel
} from './EnginePanels'

export type SettingsGroup =
  | 'connection'
  | 'models'
  | 'tools'
  | 'hooks'
  | 'skills'
  | 'mcp'
  | 'agents'
  | 'automations'
  | 'remote'
  | 'plugins'
  | 'memory'
  | 'browser'
  | 'computer'
  | 'permissions'
  | 'appearance'
  | 'shortcuts'

export interface SettingsSheetProps {
  open: boolean
  initialGroup?: SettingsGroup
  onClose(): void
  state: WorkspaceState
  projectName: string | null
  /** Bound project folder, or '' when nothing is bound (engine groups then explain why). */
  projectRoot: string
  engine: WorkspaceEngineSettings
  report: EngineReport | null
  refreshing: boolean
  onEngineChange(next: WorkspaceEngineSettings): void
  onRefreshCapabilities(): void
  onDefaultBackend(kind: BackendKind): void
  onBackendURL(url: string): void
  onTheme(theme: ThemeChoice): void
  onFontScale(scale: WorkspaceFontScale): void
  onSandbox(enabled: boolean): void
  onAllowCloudProviders(enabled: boolean): void
  onExperience?(experience: 'assistant' | 'developer'): void
  automations?: import('@modules/session').Automation[]
  onAutomationsChange?(tasks: import('@modules/session').Automation[]): void
  onRunAutomation?(task: import('@modules/session').Automation): void
  onModelContext(modelId: string, tokens: number | null): void
  /** Save or clear compatibility overrides for one model. */
  onModelCompatibility?(modelId: string, compatibility: ProviderCompatibility | null): void
  onOpenPermissions(): void
  onClearBrowse(projectRoot: string): void
}

const THEMES: { id: ThemeChoice; label: string; hint: string }[] = [
  { id: 'system', label: 'System', hint: 'Follow macOS' },
  { id: 'light', label: 'Light', hint: 'Paper' },
  { id: 'dark', label: 'Dark', hint: 'Lamplight' }
]

const FONT_SCALES: { id: WorkspaceFontScale; label: string; hint: string }[] = [
  { id: 'small', label: 'Compact', hint: '14.5 px prose' },
  { id: 'default', label: 'Default', hint: '15.5 px prose' },
  { id: 'large', label: 'Large', hint: '17 px prose' }
]

const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['⌘K'], label: 'Command palette — chats, projects, actions' },
  { keys: ['↩'], label: 'Send the message' },
  { keys: ['⇧↩'], label: 'New line' },
  { keys: ['⌘.'], label: 'Stop the turn that is running' },
  { keys: ['⌘N'], label: 'New chat (macOS menu)' },
  { keys: ['esc'], label: 'Close a sheet, palette or approval' }
]

interface GroupMeta {
  id: SettingsGroup
  label: string
  icon:
    | 'cpu'
    | 'at'
    | 'settings'
    | 'terminal'
    | 'bolt'
    | 'external'
    | 'focus'
    | 'shield'
    | 'eye'
    | 'command'
  /** Engine groups need a bound project; the rest always work. */
  needsProject?: boolean
}

const GROUPS: GroupMeta[] = [
  { id: 'connection', label: 'Connection', icon: 'cpu' },
  { id: 'models', label: 'Models', icon: 'at' },
  { id: 'tools', label: 'Tools', icon: 'settings', needsProject: true },
  { id: 'hooks', label: 'Hooks', icon: 'terminal', needsProject: true },
  { id: 'skills', label: 'Skills', icon: 'bolt', needsProject: true },
  { id: 'mcp', label: 'MCP', icon: 'external', needsProject: true },
  { id: 'agents', label: 'Agents', icon: 'bolt', needsProject: true },
  { id: 'automations', label: 'Automations', icon: 'bolt' },
  { id: 'remote', label: 'Remote', icon: 'external' },
  { id: 'plugins', label: 'Plugins', icon: 'external', needsProject: true },
  { id: 'memory', label: 'Memory', icon: 'focus', needsProject: true },
  { id: 'browser', label: 'Browser', icon: 'external', needsProject: true },
  { id: 'computer', label: 'Computer', icon: 'eye', needsProject: true },
  {
    id: 'permissions',
    label: 'Permissions',
    icon: 'shield',
    needsProject: true
  },
  { id: 'appearance', label: 'Appearance', icon: 'eye' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'command' }
]

function isHttpURL(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false
  try {
    return new URL(value).host.length > 0
  } catch {
    return false
  }
}

function NoProject(): JSX.Element {
  return (
    <p className="vc-engine__empty" data-testid="settings-no-project">
      No project folder is bound, so there is nothing to configure yet. Bind a
      folder from the sidebar: tools, hooks, skills, MCP and memory belong to a
      project, not to the desk as a whole.
    </p>
  )
}

export function SettingsSheet({
  open,
  initialGroup,
  onClose,
  state,
  projectName,
  projectRoot,
  engine,
  report,
  refreshing,
  onEngineChange,
  onRefreshCapabilities,
  onDefaultBackend,
  onBackendURL,
  onTheme,
  onFontScale,
  onSandbox,
  onAllowCloudProviders,
  onExperience,
  automations,
  onAutomationsChange,
  onRunAutomation,
  onModelContext,
  onModelCompatibility,
  onOpenPermissions,
  onClearBrowse
}: SettingsSheetProps) {
  const toast = useToast()
  const [group, setGroup] = useState<SettingsGroup>('connection')
  const [probe, setProbe] = useState<DeskProbe | null>(null)
  const [probing, setProbing] = useState(false)
  const settings = state.settings
  const backend = settings.backend
  const baseURL = backendBaseURL(backend)
  const [urlDraft, setUrlDraft] = useState(baseURL)
  // The key itself never comes back from main: this end only knows which kinds have one.
  const [keyKinds, setKeyKinds] = useState<BackendKind[]>([])
  const [keyDraft, setKeyDraft] = useState('')
  const [keyBusy, setKeyBusy] = useState(false)
  const [settingQuery, setSettingQuery] = useState('')
  const developer = settings.experience === 'developer'
  const visibleGroupIds = useMemo(() => new Set(visibleSettingsGroups(developer ? 'developer' : 'assistant')), [developer])
  const visibleGroups = GROUPS.filter((entry) => visibleGroupIds.has(entry.id))
  const groupLabel = (entry: GroupMeta): string =>
    developer ? entry.label : (SETTINGS_ASSISTANT_LABELS[entry.id as keyof typeof SETTINGS_ASSISTANT_LABELS] ?? entry.label)
  const hasKey = keyKinds.includes(backend.kind)
  const panelProps = {
    settings: engine,
    report,
    projectRoot,
    onChange: onEngineChange,
    onRefresh: onRefreshCapabilities,
    refreshing,
    browse: state.browse[projectRoot] ?? [],
    ...(state.browseLogPath[projectRoot] ? { browseLogPath: state.browseLogPath[projectRoot] } : {}),
    onClearBrowse: () => onClearBrowse(projectRoot)
  }

  useEffect(() => {
    if (open && initialGroup) setGroup(initialGroup)
  }, [open, initialGroup])

  useEffect(() => {
    if (open && !visibleGroupIds.has(group)) setGroup('connection')
  }, [open, group, visibleGroupIds])

  // The endpoint field follows the stored choice; a probe result belongs to the endpoint it ran on.
  useEffect(() => {
    setUrlDraft(baseURL)
    setProbe(null)
    setKeyDraft('')
  }, [baseURL, open])

  // Which backends hold a key in main — presence only; the value never crosses that line.
  useEffect(() => {
    if (!open) return
    let live = true
    void apiKeyKinds().then((kinds) => {
      if (live && kinds) setKeyKinds(kinds)
    })
    return () => {
      live = false
    }
  }, [open, backend.kind])

  const storeKey = async (key: string | null): Promise<void> => {
    setKeyBusy(true)
    const stored = await saveApiKey(backend.kind, key)
    setKeyBusy(false)
    if (!stored) {
      toast.push('That key was not stored — it must be one line of at most 4096 characters.', 'err')
      return
    }
    const kinds = await apiKeyKinds()
    setKeyKinds(
      kinds ?? (key === null ? keyKinds.filter((kind) => kind !== backend.kind) : [...keyKinds, backend.kind])
    )
    setKeyDraft('')
    setProbe(null)
    toast.push(
      key === null
        ? `Key forgotten for ${backendLabel(backend.kind)}.`
        : `Key stored for ${backendLabel(backend.kind)}. Check the connection to use it now.`,
      'ok'
    )
  }

  const runProbe = async (): Promise<void> => {
    if (!isHttpURL(baseURL)) {
      setProbe({
        ok: false,
        baseURL,
        models: [],
        latencyMs: 0,
        probedAt: Date.now(),
        error: 'Not a http(s) URL'
      })
      return
    }
    setProbing(true)
    const result = await probeBackend(baseURL, backend.kind)
    setProbing(false)
    if (result) setProbe(result)
    else
      setProbe({
        ok: false,
        baseURL,
        models: [],
        latencyMs: 0,
        probedAt: Date.now(),
        error: 'The desk could not reach the probe service'
      })
  }

  const models = useMemo(() => {
    const seen = new Map<
      string,
      {
        id: string
        label: string
        contextLength?: number
        parameterCountB?: number
        supportsTools?: boolean
        supportsThinking?: boolean
        supportsVision?: boolean
        family?: string
        quantization?: string
        runtime?: string
        profile?: DeskModelProfile
      }
    >()
    for (const model of probe?.models ?? []) {
      seen.set(model.id, {
        id: model.id,
        label: model.displayName ?? model.id,
        contextLength: model.contextLength,
        parameterCountB: model.parameterCountB,
        supportsTools: model.supportsTools,
        supportsThinking: model.supportsThinking,
        supportsVision: model.supportsVision,
        family: model.family,
        quantization: model.quantization,
        runtime: model.runtime,
        profile: model.profile
      })
    }
    // Models you already vouched for a window for stay listed even before a probe.
    for (const id of Object.keys(settings.modelContext)) {
      if (!seen.has(id)) seen.set(id, { id, label: id })
    }
    return [...seen.values()].sort((a, b) => (a.label < b.label ? -1 : 1))
  }, [probe, settings.modelContext])

  const searchHits = useMemo(
    () => searchSettings(settingQuery).filter((hit) => visibleGroupIds.has(hit.group)),
    [settingQuery, visibleGroupIds]
  )

  const meta = GROUPS.find((entry) => entry.id === group)
  const scoped = meta?.needsProject === true && projectRoot !== ''
  const engineSummary = scoped ? engineSettingsSummary(engine) : ''
  const localBackends = BACKEND_CHOICES.filter((choice) => !isCloudBackendKind(choice.kind))
  const allowCloud = settings.allowCloudProviders === true
  const cloudBackends = allowCloud ? BACKEND_CHOICES.filter((choice) => isCloudBackendKind(choice.kind)) : []
  const backendButton = (choice: (typeof BACKEND_CHOICES)[number]) => {
    const active = backend.kind === choice.kind
    const url = choice.baseURL ?? (active ? baseURL : CUSTOM_BASE_URL_DEFAULT)
    return (
      <li key={choice.kind}>
        <button
          type="button"
          className={`vc-settings__backend${active ? ' is-active' : ''}`}
          aria-pressed={active}
          data-testid="settings-backend"
          data-backend={choice.kind}
          onClick={() => onDefaultBackend(choice.kind)}
        >
          <span className="vc-settings__backend-label">{choice.label}</span>
          <span className="vc-settings__backend-url">{url}</span>
        </button>
      </li>
    )
  }

  const panel = (): JSX.Element => {
    if (meta?.needsProject && projectRoot === '') return <NoProject />
    switch (group) {
      case 'connection':
        return (
          <>
            <p className="vc-engine__note">
              Picking a provider switches the open chat to it and starts new chats on it.
              Local servers run on this Mac or your LAN; cloud providers use an API
              key stored below and send requests only to the provider you choose.
            </p>
            <div className="vc-settings__provider-group">
              <h3 className="vc-settings__heading">Local servers</h3>
              <ul
                className="vc-settings__backends"
                role="group"
                aria-label="Local servers"
              >
                {localBackends.map(backendButton)}
              </ul>
            </div>
            <div className="vc-settings__provider-group">
              <h3 className="vc-settings__heading">Cloud providers</h3>
              <Switch
                label="Allow cloud providers"
                hint="Off by default: VibeCode2 uses local models until you enable cloud providers. Enabling reveals remote provider endpoints; keys are stored locally."
                checked={allowCloud}
                onChange={onAllowCloudProviders}
              />
              {allowCloud ? (
                <>
                  <p className="vc-settings__note vc-settings__note--tight">
                    Save an API key below, then Check now to load the provider&apos;s models.
                  </p>
                  <ul className="vc-settings__backends" role="group" aria-label="Cloud providers">
                    {cloudBackends.map(backendButton)}
                  </ul>
                </>
              ) : null}
            </div>
            <div className="vc-settings__probe" data-testid="connection-probe">
              <label className="vc-engine__field vc-engine__field--wide">
                <span>Endpoint</span>
                <input
                  value={urlDraft}
                  spellCheck={false}
                  onChange={(event) => setUrlDraft(event.target.value)}
                  onBlur={() => {
                    const next = urlDraft.trim()
                    if (next === baseURL) return
                    if (!isHttpURL(next)) {
                      toast.push('That is not a http(s) endpoint URL.', 'err')
                      setUrlDraft(baseURL)
                      return
                    }
                    onBackendURL(next)
                  }}
                />
              </label>
              <div className="vc-engine__form-actions">
                <Button
                  size="sm"
                  icon="refresh"
                  disabled={probing}
                  onClick={() => void runProbe()}
                  data-testid="connection-probe-run"
                >
                  {probing ? 'Checking…' : 'Check now'}
                </Button>
              </div>
              {probe ? (
                <div
                  className={`vc-settings__probe-result ${probe.ok ? 'is-ok' : 'is-err'}`}
                  data-testid="probe-result"
                  data-ok={String(probe.ok)}
                >
                  {probe.ok ? (
                    <>
                      <Badge tone="ok">Answering</Badge>
                      <span>
                        {probe.models.length}{' '}
                        {probe.models.length === 1 ? 'model' : 'models'} ·{' '}
                        {probe.latencyMs} ms
                      </span>
                    </>
                  ) : (
                    <>
                      <Badge tone="err">No answer</Badge>
                      <span>
                        {probe.error ?? 'The endpoint did not reply to /models'}
                      </span>
                    </>
                  )}
                </div>
              ) : null}
            </div>
            <div className="vc-settings__sandbox" data-testid="settings-sandbox">
              <Switch
                label="Sandbox engine sidecar"
                hint="Seatbelt fences writes to the chat worktree and hides repo MCP/Claude permission files. Turning it off runs tools with your user permissions; new chats use the change."
                checked={settings.sandbox !== false}
                onChange={onSandbox}
              />
            </div>
            {/* The key goes one way: down to main. It never comes back, so this row can only
                say whether one is stored. */}
            <div className="vc-settings__key" data-testid="settings-api-key">
              <label className="vc-engine__field vc-engine__field--wide">
                <span>API key for {backendLabel(backend.kind)}</span>
                <input
                  type="password"
                  value={keyDraft}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={hasKey ? 'Stored — type to replace' : 'Leave empty if the backend asks for none'}
                  onChange={(event) => setKeyDraft(event.target.value)}
                  data-testid="settings-api-key-input"
                />
              </label>
              <div className="vc-engine__form-actions">
                <Button
                  size="sm"
                  disabled={keyBusy || keyDraft.trim() === ''}
                  onClick={() => void storeKey(keyDraft)}
                  data-testid="settings-api-key-save"
                >
                  Save key
                </Button>
                {hasKey ? (
                  <Button
                    size="sm"
                    variant="quiet"
                    disabled={keyBusy}
                    onClick={() => void storeKey(null)}
                    data-testid="settings-api-key-forget"
                  >
                    Forget key
                  </Button>
                ) : null}
              </div>
              <p
                className="vc-settings__note"
                data-testid="settings-api-key-state"
                data-set={String(hasKey)}
              >
                {hasKey ? 'A key is stored for this backend.' : 'No key is stored for this backend.'}{' '}
                {BACKEND_KEY_HINT[backend.kind]}
              </p>
              <p className="vc-settings__note">
                Stored in <code>api-keys.json</code> beside your settings, readable only by
                your user. Main sends it to this endpoint as a Bearer header; it is never
                shown again here and never written to a log.
              </p>
            </div>
            <p className="vc-settings__note">
              Other existing chats keep the backend they were started on.
            </p>
            <p className="vc-settings__note">
              Chats, settings and per-project engine settings live in{' '}
              <code
                className="vc-settings__path"
                data-testid="settings-store-path"
              >
                {state.storePath || 'Unavailable'}
              </code>
              .
            </p>
          </>
        )
      case 'models':
        return (
          <>
            <p className="vc-engine__note">
              The instrument only shows a context window you have vouched for.
              Fill one in when you know what the model was trained with — the
              desk never guesses a window to make a number appear.
            </p>
            {probe?.stale ? (
              <p className="vc-settings__note" data-testid="probe-stale">
                The endpoint is unreachable; showing the last good model list from{' '}
                {new Date(probe.cachedAt ?? probe.probedAt).toLocaleString()}.
              </p>
            ) : null}
            {models.length === 0 ? (
              <p className="vc-engine__empty">
                No models listed yet. Run a check on the Connection group and
                the endpoint&apos;s models appear here.
              </p>
            ) : (
              models.map((model) => {
                const profile = model.profile
                const compat = settings.modelCompatibility?.[model.id] ?? {}
                const saveCompat = (patch: Partial<ProviderCompatibility>): void => {
                  if (!onModelCompatibility) return
                  const next: ProviderCompatibility = { ...compat, ...patch }
                  for (const [key, value] of Object.entries(next)) {
                    if (value === undefined || value === '') {
                      delete (next as Record<string, unknown>)[key]
                    }
                  }
                  onModelCompatibility(
                    model.id,
                    Object.keys(next).length > 0 ? next : null
                  )
                }
                const hasCompat = Object.keys(compat).length > 0
                return (
                  <div className="vc-engine__modelcard" key={model.id} data-testid="model-row">
                    <div className="vc-engine__row">
                      <div className="vc-engine__rowtext">
                        <span className="vc-engine__rowlabel">{model.label}</span>
                        <span className="vc-engine__rowsub">
                          <code>{model.id}</code>
                          {model.parameterCountB
                            ? ` · ${model.parameterCountB}B`
                            : ''}
                          {model.quantization ? ` · ${model.quantization}` : ''}
                          {model.family ? ` · ${model.family}` : ''}
                          {model.runtime ? ` · ${model.runtime}` : ''}
                          {model.supportsThinking ? ' · reasoning' : ''}
                          {model.supportsVision ? ' · vision' : ''}
                          {model.supportsTools === false
                            ? ' · no tool calling'
                            : ''}
                        </span>
                        {profile ? (
                          <span className="vc-engine__rowsub vc-settings__profilestats">
                            {profile.contextLength
                              ? `window ${profile.contextLength.toLocaleString()}`
                              : ''}
                            {profile.maxOutputTokens
                              ? ` · max out ${profile.maxOutputTokens.toLocaleString()}`
                              : ''}
                            {profile.reasoning
                              ? ` · effort ${profile.reasoning.levels.join('/')} (default ${profile.reasoning.defaultLevel})`
                              : ''}
                            {profile.promptStrategy
                              ? ` · strategy ${profile.promptStrategy}`
                              : ''}
                            {profile.source ? ` · source ${profile.source}` : ''}
                          </span>
                        ) : null}
                      </div>
                      <input
                        className="vc-engine__number"
                        inputMode="numeric"
                        aria-label={`Context window for ${model.label}`}
                        placeholder={
                          model.contextLength
                            ? String(model.contextLength)
                            : 'tokens'
                        }
                        value={settings.modelContext[model.id] ?? ''}
                        onChange={(event) => {
                          const raw = event.target.value.replace(/[^0-9]/g, '')
                          onModelContext(
                            model.id,
                            raw.length === 0 ? null : Number(raw)
                          )
                        }}
                      />
                    </div>
                    <details className="vc-settings__compat" data-testid="model-compatibility">
                      <summary>
                        Compatibility overrides
                        {hasCompat ? ' · custom' : ' · automatic'}
                      </summary>
                      <div className="vc-settings__compatgrid">
                        <label className="vc-settings__compatfield">
                          <span>Max tokens field</span>
                          <select
                            value={compat.maxTokensField ?? ''}
                            onChange={(event) =>
                              saveCompat({
                                maxTokensField:
                                  event.target.value === ''
                                    ? undefined
                                    : (event.target.value as 'max_tokens' | 'max_completion_tokens')
                              })
                            }
                          >
                            <option value="">Automatic</option>
                            <option value="max_tokens">max_tokens</option>
                            <option value="max_completion_tokens">max_completion_tokens</option>
                          </select>
                        </label>
                        <label className="vc-settings__compatfield">
                          <span>Reasoning replay field</span>
                          <input
                            value={compat.reasoningField ?? ''}
                            placeholder="Automatic"
                            spellCheck={false}
                            onChange={(event) => {
                              const cleaned = event.target.value.replace(/[^A-Za-z0-9_]/g, '')
                              saveCompat({ reasoningField: cleaned || undefined })
                            }}
                          />
                        </label>
                        <label className="vc-settings__compatfield">
                          <span>Prompt cache format</span>
                          <select
                            value={compat.cacheFormat ?? ''}
                            onChange={(event) =>
                              saveCompat({
                                cacheFormat:
                                  event.target.value === ''
                                    ? undefined
                                    : (event.target.value as 'anthropic' | 'alibaba')
                              })
                            }
                          >
                            <option value="">Automatic</option>
                            <option value="anthropic">anthropic</option>
                            <option value="alibaba">alibaba</option>
                          </select>
                        </label>
                        <label className="vc-settings__compatfield">
                          <span>Media input</span>
                          <select
                            value={compat.mediaInput ?? ''}
                            onChange={(event) =>
                              saveCompat({
                                mediaInput:
                                  event.target.value === ''
                                    ? undefined
                                    : (event.target.value as 'assets' | 'state' | 'root')
                              })
                            }
                          >
                            <option value="">Automatic</option>
                            <option value="assets">assets</option>
                            <option value="state">state</option>
                            <option value="root">root</option>
                          </select>
                        </label>
                      </div>
                      <div className="vc-settings__compatflags">
                        {([
                          ['streamUsage', 'Stream usage'],
                          ['requireReasoning', 'Require reasoning'],
                          ['requireAssistantAfterTool', 'Assistant after tool'],
                          ['requireFinishReason', 'Require finish reason'],
                          ['supportsPromptCacheKey', 'Prompt cache key'],
                          ['requireSignature', 'Require signature'],
                          ['supportsEffortUpdates', 'Effort updates'],
                          ['supportsSystemUpdates', 'System updates']
                        ] as const).map(([key, label]) => (
                          <label key={key} className="vc-settings__compatflag">
                            <input
                              type="checkbox"
                              checked={compat[key] === true}
                              onChange={(event) =>
                                saveCompat({ [key]: event.target.checked || undefined })
                              }
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                      {hasCompat && onModelCompatibility ? (
                        <Button
                          size="sm"
                          variant="quiet"
                          onClick={() => onModelCompatibility(model.id, null)}
                          data-testid="model-compatibility-reset"
                        >
                          Reset to automatic
                        </Button>
                      ) : null}
                      <p className="vc-settings__note">
                        Automatic defaults are detected from the provider and model family.
                        Overrides apply the next time this chat connects.
                      </p>
                    </details>
                  </div>
                )
              })
            )}
          </>
        )
      case 'tools':
        return <ToolsPanel {...panelProps} />
      case 'hooks':
        return <HooksPanel {...panelProps} />
      case 'skills':
        return <SkillsPanel {...panelProps} />
      case 'mcp':
        return <McpPanel {...panelProps} />
      case 'agents':
        return <AgentsPanel projectRoot={projectRoot} />
      case 'automations':
        return (
          <AutomationsPanel
            automations={automations}
            onChange={onAutomationsChange}
            onRun={onRunAutomation}
          />
        )
      case 'remote':
        return <RemotePanel />
      case 'plugins':
        return <PluginsPanel projectRoot={projectRoot} />
      case 'memory':
        return <MemoryPanel {...panelProps} />
      case 'browser':
        return <BrowserPanel {...panelProps} />
      case 'computer':
        return <ComputerUsePanel {...panelProps} />
      case 'permissions':
        return (
          <>
            <p className="vc-engine__note">
              Permission rules decide what the engine may do without asking.
              They are written in AgentCore&apos;s own grammar, in this
              project&apos;s <code>.vibecoder/permissions.json</code>, and the
              engine enforces them — this desk only writes them.
            </p>
            <div className="vc-engine__toprow">
              <Button
                size="sm"
                icon="shield"
                onClick={onOpenPermissions}
                data-testid="open-permissions"
              >
                Rules and recently blocked
              </Button>
              {report ? (
                <span className="vc-engine__count">
                  {report.files.find((file) => file.kind === 'permissions')
                    ?.path ?? 'Not written yet'}
                </span>
              ) : null}
            </div>
          </>
        )
      case 'appearance':
        return (
          <>
            <h3 className="vc-settings__heading">Theme</h3>
            <div
              className="vc-settings__themes"
              role="group"
              aria-label="Theme"
            >
              {THEMES.map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  className={`vc-settings__theme${settings.theme === theme.id ? ' is-active' : ''}`}
                  aria-pressed={settings.theme === theme.id}
                  data-testid={`theme-${theme.id}`}
                  onClick={() => onTheme(theme.id)}
                >
                  <span className="vc-settings__theme-label">
                    {theme.label}
                  </span>
                  <span className="vc-settings__theme-hint">{theme.hint}</span>
                </button>
              ))}
            </div>
            <h3 className="vc-settings__heading">Text size</h3>
            <div
              className="vc-settings__themes"
              role="group"
              aria-label="Text size"
            >
              {FONT_SCALES.map((scale) => (
                <button
                  key={scale.id}
                  type="button"
                  className={`vc-settings__theme${(settings.fontScale ?? 'default') === scale.id ? ' is-active' : ''}`}
                  aria-pressed={(settings.fontScale ?? 'default') === scale.id}
                  data-testid={`font-scale-${scale.id}`}
                  onClick={() => onFontScale(scale.id)}
                >
                  <span className="vc-settings__theme-label">
                    {scale.label}
                  </span>
                  <span className="vc-settings__theme-hint">{scale.hint}</span>
                </button>
              ))}
            </div>
            <p className="vc-settings__note">
              Both apply as soon as you choose them, to every chat on this Mac.
            </p>
          </>
        )
      case 'shortcuts':
        return (
          <>
            <p className="vc-engine__note">
              Everything else is one keystroke away in the palette.
            </p>
            <ul className="vc-settings__shortcuts">
              {SHORTCUTS.map((shortcut) => (
                <li key={shortcut.label}>
                  <span className="vc-settings__shortcut-keys">
                    {shortcut.keys.map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </span>
                  <span>{shortcut.label}</span>
                </li>
              ))}
            </ul>
          </>
        )
      default:
        return <NoProject />
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Settings"
      subtitle="Everything here stays on this Mac — no cloud, no telemetry"
      width={720}
      footer={
        <Button variant="primary" onClick={onClose} data-testid="settings-done">
          Done
        </Button>
      }
    >
      <div
        className="vc-settings"
        data-testid="settings-sheet"
        data-group={group}
      >
        <nav className="vc-settings__rail" aria-label="Settings groups">
          <div className="vc-settings__searchwrap">
            <input
              className="vc-settings__search"
              type="search"
              value={settingQuery}
              placeholder="Search settings"
              aria-label="Search settings"
              data-testid="settings-search"
              onChange={(event) => setSettingQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && searchHits.length > 0) {
                  event.preventDefault()
                  setGroup(searchHits[0].group as SettingsGroup)
                  setSettingQuery('')
                } else if (event.key === 'Escape' && settingQuery) {
                  event.stopPropagation()
                  setSettingQuery('')
                }
              }}
            />
            {settingQuery.trim() ? (
              <div
                className="vc-settings__searchresults"
                role="listbox"
                aria-label="Matching settings"
                data-testid="settings-search-results"
              >
                {searchHits.length === 0 ? (
                  <p className="vc-settings__searchempty">No matching settings</p>
                ) : (
                  searchHits.map((hit) => (
                    <button
                      key={`${hit.group}:${hit.label}`}
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="vc-settings__searchresult"
                      data-testid="settings-search-result"
                      data-group={hit.group}
                      onClick={() => {
                        setGroup(hit.group as SettingsGroup)
                        setSettingQuery('')
                      }}
                    >
                      <span className="vc-settings__searchresult-label">{hit.label}</span>
                      <span className="vc-settings__searchresult-group">
                        {(() => {
                          const match = GROUPS.find((entry) => entry.id === hit.group)
                          return match ? groupLabel(match) : hit.group
                        })()}
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>
          {(settingQuery.trim()
            ? visibleGroups.filter((entry) => searchHits.some((hit) => hit.group === entry.id))
            : visibleGroups
          ).map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`vc-settings__railitem${group === entry.id ? ' is-active' : ''}`}
              aria-current={group === entry.id ? 'page' : undefined}
              data-testid="settings-group"
              data-group={entry.id}
              onClick={() => setGroup(entry.id)}
            >
              {groupLabel(entry)}
            </button>
          ))}
          {onExperience ? (
            <div className="vc-settings__advanced" data-testid="settings-developer-mode">
              <Switch
                label="Developer tools"
                hint="Show advanced engine tools, hooks, MCP, plugins, rules and remote control."
                checked={developer}
                onChange={(checked) => onExperience(checked ? 'developer' : 'assistant')}
              />
            </div>
          ) : null}
        </nav>
        <section className="vc-settings__panel">
          {scoped ? (
            <p className="vc-settings__scope" data-testid="settings-scope">
              for <strong>{projectName ?? projectRoot.split('/').pop()}</strong>
              {engineSummary ? <span>{engineSummary}</span> : null}
              <code title={projectRoot}>{projectRoot}</code>
            </p>
          ) : null}
          {panel()}
        </section>
      </div>
    </Sheet>
  )
}
