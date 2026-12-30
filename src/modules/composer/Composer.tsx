// Composer (DIRECTION §6–7): multiline input, Return send / Shift-Return newline,
// ⌘. stop, queue bar for a follow-up typed mid-turn, attachment + mention affordances,
// and the mode chips left of Send: Model, Think, Verbose, Focus, Permission.
// Verbose and Focus are presentation-only; Think and Permission reach the engine.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Chip, Icon, IconButton, type ChipItem, type IconName } from '@modules/design-system'
import type { PermissionRule } from '@modules/protocol'
import type { ContextView } from '@modules/instrument'
import { ContextButton } from './ContextButton'
import { PermissionsMenu } from './PermissionsMenu'
import { JobsButton, type BackgroundJobView } from './JobsButton'
import {
  BUILTIN_COMMANDS,
  expandCommandTemplate,
  findCommand,
  matchingCommands,
  parseSlashCommand,
  slashQuery,
  type SlashCommand
} from './commands'
import { applyMention, matchingFiles, mentionQuery } from './mentions'
import {
  PERMISSION_OPTIONS,
  THINK_CHIP_VALUES,
  THINK_LABELS,
  VERBOSE_OPTIONS,
  effortForModel,
  permissionLabel,
  setPermission,
  setThink,
  setVerbose,
  thinkOptionValues,
  toggleFocus,
  verboseLabel,
  type ModesState,
  type ThinkingCapability
} from '@modules/modes'

export interface ComposerModel {
  id: string
  displayName?: string
  contextLength?: number
  thinking: ThinkingCapability | null
}

export interface ConnectionView {
  state: 'probing' | 'ok' | 'error'
  latencyMs?: number
  error?: string
}

export interface ComposerAttachment {
  path: string
  name: string
}

export interface ComposerWorktree {
  /** Branch created for this session, e.g. "vibecode2/s-…". */
  branch: string
  base?: string
  onReview(): void
}

/** "vibecode2/s-1234" → "s-1234" for the narrow worktree chip. */
export function shortWorktreeBranch(branch: string): string {
  return branch.startsWith('vibecode2/') ? branch.slice('vibecode2/'.length) : branch
}

export interface ComposerProps {
  value: string
  onChange(value: string): void
  /** Send the draft (not called while busy — that path uses onQueue). */
  onSubmit(text: string): void
  /** Queue a follow-up while a turn is running. */
  onQueue?(text: string): void
  /** Steer the running turn at its next safe checkpoint (keeps live context). */
  onSteer?(text: string): void
  queued?: string | null
  /** A mid-turn steer the engine accepted and will drain at the next checkpoint. */
  pendingSteer?: string | null
  onClearQueue?(): void
  busy: boolean
  onStop?(): void
  modes: ModesState
  onModesChange(next: ModesState): void
  capability: ThinkingCapability | null
  models: ComposerModel[]
  activeModelId: string | null
  onPickModel?(id: string): void
  connection?: ConnectionView | null
  onTestConnection?(): void
  /** Session worktree chip (Phase 6): clicking it opens the review sheet. */
  worktree?: ComposerWorktree | null
  /** Permission-rules chip (Phase 7): basic popover; count from the store. */
  ruleCount?: number
  rules?: PermissionRule[]
  onRulesChange?(rules: PermissionRule[]): void
  onOpenPermissions?(): void
  /** Context usage inspector below the card; omit to hide the circular button. */
  context?: ContextView | null
  /** True while a manual "Compact now" request is in flight. */
  contextCompacting?: boolean
  onCompactContext?(): void
  /** Project/user custom slash commands (built-ins are always included). */
  commands?: SlashCommand[]
  /** Workspace-relative file paths for the `@` mention picker. */
  files?: string[]
  /** Image attachments queued for the next turn. */
  attachments?: ComposerAttachment[]
  onRemoveAttachment?(path: string): void
  /** A pasted/dropped image data URL. */
  onAttachImage?(dataUrl: string, name: string): void
  /** Running background jobs for the Activity popover. */
  jobs?: BackgroundJobView[]
  onKillJob?(id: string): void
  /** Run a built-in slash command; the composer clears the draft. */
  onCommand?(name: string, args: string): void
  onAttach?(): void
  onMention?(): void
  placeholder?: string
  disabled?: boolean
  /** Show the Model chip (fixture-only stages hide it). */
  showModel?: boolean
  className?: string
}

/** "8K context" / "128K context" / "Context unknown" — never invents a window. */
export function contextLabel(contextLength: number | undefined | null): string {
  if (contextLength === undefined || contextLength === null || contextLength <= 0) return 'Context unknown'
  if (contextLength % 1_048_576 === 0) return `${contextLength / 1_048_576}M context`
  if (contextLength % 1024 === 0) return `${contextLength / 1024}K context`
  return `${contextLength} context`
}

/** One-line capability summary for the model menu: context window + thinking. */
export function modelDescription(model: ComposerModel): string {
  const thinking = model.thinking ? model.thinking.label : 'No thinking'
  return `${contextLabel(model.contextLength)} · ${thinking}`
}

function connectionText(connection: ConnectionView | null | undefined, modelCount: number): string {
  if (!connection || connection.state === 'probing') return 'Connecting…'
  if (connection.state === 'error') return `Unreachable${connection.error ? ` · ${connection.error}` : ''}`
  const models = `${modelCount} ${modelCount === 1 ? 'model' : 'models'}`
  return connection.latencyMs !== undefined ? `Connected · ${models} · ${connection.latencyMs} ms` : `Connected · ${models}`
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onQueue,
  onSteer,
  queued = null,
  pendingSteer = null,
  onClearQueue,
  busy,
  onStop,
  modes,
  onModesChange,
  capability,
  models,
  activeModelId,
  onPickModel,
  connection = null,
  onTestConnection,
  worktree = null,
  ruleCount = 0,
  rules = [],
  onRulesChange,
  onOpenPermissions,
  context = null,
  contextCompacting = false,
  onCompactContext,
  commands = [],
  files = [],
  attachments = [],
  onRemoveAttachment,
  onAttachImage,
  jobs = [],
  onKillJob,
  onCommand,
  onAttach,
  onMention,
  placeholder = 'Message VibeCode2…',
  disabled = false,
  showModel = true,
  className
}: ComposerProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [moreOpen, setMoreOpen] = useState(false)
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null)
  const trimmed = value.trim()
  const activeModel = models.find((model) => model.id === activeModelId) ?? null
  const allCommands = [...BUILTIN_COMMANDS, ...commands]
  const query = disabled ? null : slashQuery(value)
  const slashItems = query !== null && slashDismissed !== value ? matchingCommands(allCommands, query) : []
  const activeSlashIndex = slashItems.length > 0 ? Math.min(slashIndex, slashItems.length - 1) : 0
  const mention = disabled ? null : mentionQuery(value)
  const mentionItems = mention !== null && mentionDismissed !== value ? matchingFiles(files, mention.query) : []
  const activeMentionIndex = mentionItems.length > 0 ? Math.min(mentionIndex, mentionItems.length - 1) : 0

  useEffect(() => {
    if (slashDismissed !== null && slashDismissed !== value) setSlashDismissed(null)
    if (mentionDismissed !== null && mentionDismissed !== value) setMentionDismissed(null)
  }, [value, slashDismissed, mentionDismissed])

  // One-line card by default; grows only once the draft exceeds the single-line height.
  const [multiline, setMultiline] = useState(false)
  useEffect(() => {
    const node = inputRef.current
    if (!node) return
    node.style.height = 'auto'
    const next = Math.min(node.scrollHeight, 168)
    node.style.height = `${next}px`
    node.style.overflowY = node.scrollHeight > 168 ? 'auto' : 'hidden'
    setMultiline(node.scrollHeight > 32)
  }, [value])

  // ⌘. stops the active turn from anywhere in the window (DIRECTION §6 / Phase 5).
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey && event.key === '.' && busy && onStop) {
        event.preventDefault()
        onStop()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onStop])

  const chooseSlash = (command: SlashCommand) => {
    onChange(`/${command.name}${command.args ? ' ' : ''}`)
    setSlashIndex(0)
    inputRef.current?.focus()
  }

  const chooseMention = (path: string) => {
    if (!mention) return
    onChange(applyMention(value, mention, path))
    setMentionIndex(0)
    inputRef.current?.focus()
  }

  const submitDraft = () => {
    if (disabled || !trimmed) return
    const parsed = parseSlashCommand(trimmed)
    if (parsed) {
      const command = findCommand(allCommands, parsed.name)
      if (command?.template !== undefined) {
        const expanded = expandCommandTemplate(command.template, parsed.args)
        if (busy) {
          if (onSteer) onSteer(expanded)
          else onQueue?.(expanded)
        } else {
          onSubmit(expanded)
        }
        return
      }
      if (command?.source === 'builtin' && onCommand) {
        onCommand(command.name, parsed.args)
        onChange('')
        return
      }
    }
    if (busy) {
      if (onSteer) onSteer(trimmed)
      else onQueue?.(trimmed)
      return
    }
    onSubmit(trimmed)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashItems.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setSlashIndex((activeSlashIndex + 1) % slashItems.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setSlashIndex((activeSlashIndex - 1 + slashItems.length) % slashItems.length)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setSlashDismissed(value)
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        chooseSlash(slashItems[activeSlashIndex]!)
        return
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        const exact = query !== null && slashItems.length === 1 && slashItems[0]!.name === query
        if (!exact) {
          event.preventDefault()
          chooseSlash(slashItems[activeSlashIndex]!)
          return
        }
      }
    }
    if (mentionItems.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMentionIndex((activeMentionIndex + 1) % mentionItems.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMentionIndex((activeMentionIndex - 1 + mentionItems.length) % mentionItems.length)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setMentionDismissed(value)
        return
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing)) {
        event.preventDefault()
        chooseMention(mentionItems[activeMentionIndex]!)
        return
      }
    }
    // Return sends, or steers while a turn runs; Shift-Return inserts a newline.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submitDraft()
    }
  }

  const thinkLevels = thinkOptionValues(capability)
  const effectiveThink = effortForModel(modes.think, capability) ?? modes.think

  const modelItems: ChipItem[] = models.map((model) => ({
    id: model.id,
    label: model.displayName ?? model.id,
    description: modelDescription(model),
    selected: model.id === activeModelId,
    onSelect: () => onPickModel?.(model.id)
  }))
  const thinkItems: ChipItem[] = thinkLevels.map((level) => ({
    id: level,
    label: THINK_LABELS[level],
    selected: level === effectiveThink,
    onSelect: () => onModesChange(setThink(modes, level))
  }))
  const verboseItems: ChipItem[] = VERBOSE_OPTIONS.map((option) => ({
    id: option.value,
    label: option.label,
    description: option.description,
    selected: option.value === modes.verbose,
    onSelect: () => onModesChange(setVerbose(modes, option.value))
  }))
  const permissionItems: ChipItem[] = PERMISSION_OPTIONS.map((option) => ({
    id: option.value,
    label: option.label,
    description: option.description,
    selected: option.value === modes.permission,
    onSelect: () => onModesChange(setPermission(modes, option.value))
  }))

  const attachAffordance: IconName = 'paperclip'

  const readImageFile = (file: File): void => {
    if (!onAttachImage || !file.type.startsWith('image/')) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') onAttachImage(reader.result, file.name || 'pasted-image')
    }
    reader.readAsDataURL(file)
  }

  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    if (!onAttachImage) return
    const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith('image/'))
    if (files.length === 0) return
    event.preventDefault()
    for (const file of files.slice(0, 4)) readImageFile(file)
  }

  const onDrop = (event: React.DragEvent<HTMLDivElement>): void => {
    if (!onAttachImage) return
    const files = Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith('image/'))
    if (files.length === 0) return
    event.preventDefault()
    for (const file of files.slice(0, 4)) readImageFile(file)
  }

  return (
    <div className={className ? `vc-composer-wrap ${className}` : 'vc-composer-wrap'}>
      {busy && pendingSteer !== null ? (
        <div
          className="vc-queue vc-queue--steer"
          data-testid="steer-bar"
          role="status"
          title="Steered — applies at the next safe checkpoint"
        >
          <span className="vc-queue__label">Steered</span>
          <span className="vc-queue__text" title={pendingSteer}>
            {pendingSteer}
          </span>
        </div>
      ) : null}
      {queued !== null ? (
        <div className="vc-queue" data-testid="queue-bar">
          <span className="vc-queue__label">Queued</span>
          <span className="vc-queue__text" title={queued}>
            {queued}
          </span>
          {onClearQueue ? <IconButton icon="close" label="Remove queued message" size="sm" onClick={onClearQueue} /> : null}
        </div>
      ) : null}
      <div
        className="vc-composer"
        data-testid="composer"
        data-busy={busy ? 'true' : 'false'}
        data-multiline={multiline ? 'true' : 'false'}
        onDragOver={(event) => event.preventDefault()}
        onDrop={onDrop}
      >
        {attachments.length > 0 ? (
          <div className="vc-attachments" data-testid="composer-attachments">
            {attachments.map((attachment) => (
              <span className="vc-attachment" key={attachment.path} title={attachment.path}>
                <Icon name="paperclip" size={12} />
                <span className="vc-attachment__name">{attachment.name}</span>
                {onRemoveAttachment ? (
                  <button
                    type="button"
                    className="vc-attachment__remove"
                    aria-label={`Remove ${attachment.name}`}
                    onClick={() => onRemoveAttachment(attachment.path)}
                  >
                    <Icon name="close" size={11} />
                  </button>
                ) : null}
              </span>
            ))}
          </div>
        ) : null}
        {slashItems.length > 0 ? (
          <div className="vc-slash" data-testid="slash-menu" role="listbox" aria-label="Slash commands">
            {slashItems.map((command, index) => (
              <button
                key={`${command.source}:${command.plugin ?? ''}:${command.name}`}
                type="button"
                role="option"
                aria-selected={index === activeSlashIndex}
                className={`vc-slash__item${index === activeSlashIndex ? ' is-active' : ''}`}
                data-testid="slash-item"
                data-command={command.name}
                data-source={command.source}
                data-plugin={command.plugin ?? undefined}
                onMouseDown={(event) => {
                  event.preventDefault()
                  chooseSlash(command)
                }}
                onMouseEnter={() => setSlashIndex(index)}
              >
                <span className="vc-slash__name">/{command.name}</span>
                {command.args ? <span className="vc-slash__args">{command.args}</span> : null}
                <span className="vc-slash__desc">{command.description}</span>
              </button>
            ))}
          </div>
        ) : mentionItems.length > 0 ? (
          <div className="vc-slash vc-mention" data-testid="mention-menu" role="listbox" aria-label="Mention a file">
            {mentionItems.map((path, index) => (
              <button
                key={path}
                type="button"
                role="option"
                aria-selected={index === activeMentionIndex}
                className={`vc-slash__item${index === activeMentionIndex ? ' is-active' : ''}`}
                data-testid="mention-item"
                data-path={path}
                onMouseDown={(event) => {
                  event.preventDefault()
                  chooseMention(path)
                }}
                onMouseEnter={() => setMentionIndex(index)}
              >
                <span className="vc-slash__name">@{path}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="vc-composer__entry">
          <textarea
            ref={inputRef}
            className="vc-composer__input"
            data-testid="composer-input"
            rows={1}
            value={value}
            disabled={disabled}
            placeholder={placeholder}
            aria-label="Message"
            onChange={(event) => {
              setSlashIndex(0)
              setMentionIndex(0)
              onChange(event.target.value)
            }}
            onPaste={onPaste}
            onKeyDown={onKeyDown}
          />
          <div className="vc-composer__actions">
            {onAttach ? <IconButton icon={attachAffordance} label="Attach a file" size="sm" onClick={onAttach} /> : null}
            {onMention ? <IconButton icon="at" label="Mention a file" size="sm" onClick={onMention} /> : null}
            {busy ? (
              <>
                {onSteer ? (
                  <button
                    type="button"
                    className="vc-composer__steer"
                    onClick={submitDraft}
                    disabled={disabled || trimmed.length === 0}
                    title="Steer the running turn at the next safe checkpoint (keeps context)"
                    data-testid="composer-steer"
                  >
                    Steer
                  </button>
                ) : null}
                <button
                  type="button"
                  className="vc-composer__send vc-composer__send--stop"
                  aria-label="Stop"
                  title="Stop"
                  onClick={onStop}
                  disabled={!onStop}
                  data-testid="composer-stop"
                >
                  <Icon name="stop" size={15} />
                </button>
              </>
            ) : (
              <button
                type="button"
                className="vc-composer__send"
                aria-label="Send"
                title="Send"
                onClick={submitDraft}
                disabled={disabled || trimmed.length === 0}
                data-testid="composer-send"
              >
                <Icon name="arrow-up" size={18} />
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="vc-composer__meta">
        <div className="vc-composer__meta-main">
          {worktree ? (
            <Chip
              icon="git-branch"
              label="Worktree"
              value={shortWorktreeBranch(worktree.branch)}
              onClick={worktree.onReview}
              ariaLabel="Worktree"
            />
          ) : null}
          {showModel ? (
            <Chip
              icon="cpu"
              label="Model"
              value={activeModel ? activeModel.displayName ?? activeModel.id : 'None'}
              items={modelItems}
              menuTitle="Models from the active provider"
              ariaLabel="Model"
              searchable
              searchPlaceholder="Search models…"
              searchLabel="Search models"
              className="vc-chip--model"
              up
              disabled={models.length === 0}
            />
          ) : null}
          <button
            type="button"
            className="vc-composer__more-toggle"
            data-testid="composer-more"
            aria-label="More controls"
            aria-expanded={moreOpen}
            title="More controls"
            onClick={() => setMoreOpen((value) => !value)}
          >
            <Icon name="more" size={15} />
          </button>
          <JobsButton jobs={jobs} {...(onKillJob ? { onKill: onKillJob } : {})} />
        </div>
        <div className="vc-composer__more" hidden={!moreOpen}>
          {capability && thinkLevels.length > 0 ? (
            <Chip
              label="Think"
              value={THINK_CHIP_VALUES[effectiveThink]}
              items={thinkItems}
              menuTitle={`${capability.label} effort`}
              ariaLabel="Think"
              up
              tone={effectiveThink === 'off' ? 'default' : 'accent'}
            />
          ) : null}
          <Chip
            label="Verbose"
            value={verboseLabel(modes.verbose)}
            items={verboseItems}
            menuTitle="What the transcript shows"
            ariaLabel="Verbose"
            up
          />
          <Chip icon="focus" label="Focus" active={modes.focus} onClick={() => onModesChange(toggleFocus(modes))} ariaLabel="Focus" />
          {onRulesChange ? (
            <PermissionsMenu
              rules={rules}
              ruleCount={ruleCount}
              onChange={onRulesChange}
              {...(onOpenPermissions ? { onOpenPermissions } : {})}
            />
          ) : onOpenPermissions ? (
            <Chip
              icon="shield"
              label="Rules"
              value={ruleCount > 0 ? `${ruleCount}` : 'None'}
              onClick={onOpenPermissions}
              ariaLabel="Rules"
            />
          ) : null}
        </div>
        <div className="vc-composer__meta-permission">
          {context ? (
            <ContextButton view={context} compacting={contextCompacting} onCompact={onCompactContext} />
          ) : null}
          <Chip
            label="Permission"
            value={permissionLabel(modes.permission)}
            items={permissionItems}
            menuTitle="What the agent may do without asking"
            ariaLabel="Permission"
            up
            tone={modes.permission === 'yolo' ? 'warn' : 'default'}
          />
        </div>
      </div>
      {showModel && connection ? (
        <div className="vc-composer__conn" data-testid="connection-status" data-state={connection.state} role="status">
          <span className="vc-composer__conn-dot" aria-hidden="true" />
          <span className="vc-composer__conn-text">{connectionText(connection, models.length)}</span>
          {onTestConnection ? (
            <button
              type="button"
              className="vc-composer__conn-test"
              data-testid="connection-test"
              onClick={onTestConnection}
              disabled={connection.state === 'probing'}
              aria-label="Test connection"
            >
              <Icon name="refresh" size={12} />
              <span>Test connection</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
