// Composer (DIRECTION §6–7): multiline input, Return send / Shift-Return newline,
// ⌘. stop, queue bar for a follow-up typed mid-turn, attachment + mention affordances,
// and the mode chips left of Send: Model, Think, Verbose, Focus, Permission.
// Verbose and Focus are presentation-only; Think and Permission reach the engine.
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { Chip, Icon, IconButton, type ChipItem, type IconName } from '@modules/design-system'
import type { ContextView } from '@modules/instrument'
import { ContextButton } from './ContextButton'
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
  queued?: string | null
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
  /** Permission-rules chip (Phase 7): opens the permissions sheet; count from the store. */
  ruleCount?: number
  onOpenPermissions?(): void
  /** Context usage inspector below the card; omit to hide the circular button. */
  context?: ContextView | null
  /** True while a manual "Compact now" request is in flight. */
  contextCompacting?: boolean
  onCompactContext?(): void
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
  queued = null,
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
  onOpenPermissions,
  context = null,
  contextCompacting = false,
  onCompactContext,
  onAttach,
  onMention,
  placeholder = 'Message your model — plan, edit, or paste a diff…',
  disabled = false,
  showModel = true,
  className
}: ComposerProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const trimmed = value.trim()
  const activeModel = models.find((model) => model.id === activeModelId) ?? null

  // Auto-grow the textarea up to six lines (layout effect-free: runs after each edit).
  useEffect(() => {
    const node = inputRef.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${Math.min(node.scrollHeight, 168)}px`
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

  const submitDraft = () => {
    if (disabled || !trimmed) return
    if (busy) {
      onQueue?.(trimmed)
      return
    }
    onSubmit(trimmed)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Return sends (or queues while a turn runs); Shift-Return inserts a newline.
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

  return (
    <div className={className ? `vc-composer-wrap ${className}` : 'vc-composer-wrap'}>
      {queued !== null ? (
        <div className="vc-queue" data-testid="queue-bar">
          <span className="vc-queue__label">Queued</span>
          <span className="vc-queue__text" title={queued}>
            {queued}
          </span>
          {onClearQueue ? <IconButton icon="close" label="Remove queued message" size="sm" onClick={onClearQueue} /> : null}
        </div>
      ) : null}
      <div className="vc-composer" data-testid="composer" data-busy={busy ? 'true' : 'false'}>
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
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className="vc-composer__actions">
            {onAttach ? <IconButton icon={attachAffordance} label="Attach a file" size="sm" onClick={onAttach} /> : null}
            {onMention ? <IconButton icon="at" label="Mention a file" size="sm" onClick={onMention} /> : null}
            {busy ? (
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
              menuTitle="Models from the local backend"
              ariaLabel="Model"
              up
              disabled={models.length === 0}
            />
          ) : null}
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
          {onOpenPermissions ? (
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
