// Mode state (DIRECTION §6): Think (engine-level effort), Verbose (presentation),
// Focus (workspace attention), Permission (safety control). Each a named mode with a
// fixed meaning — no hidden combinations. Verbose and Focus are presentation-only;
// Permission and Think map to the sidecar's mode.set / session.start fields.
import type { ThinkingCapability, ThinkEffort } from './capability'

export type Verbosity = 'quiet' | 'standard' | 'verbose'
export type PermissionMode = 'plan' | 'build' | 'edit' | 'yolo'

export interface ModesState {
  think: ThinkEffort
  verbose: Verbosity
  focus: boolean
  permission: PermissionMode
}

/**
 * Fresh-session defaults (DIRECTION §6): Think Standard, Verbose Standard, Focus off,
 * Permission Ask first. DIRECTION names the middle Think level "Standard"; the engine
 * ladder calls it Medium (and each model family clamps to its own levels).
 */
export const DEFAULT_MODES: ModesState = {
  think: 'medium',
  verbose: 'standard',
  focus: false,
  permission: 'build'
}

export interface ModeOption<T> {
  value: T
  label: string
  description?: string
}

export interface PermissionOption extends ModeOption<PermissionMode> {
  /** The AgentCore ExecutionMode this chip maps to (1:1, protocol/v0). */
  engine: PermissionMode
}

export const VERBOSE_OPTIONS: ModeOption<Verbosity>[] = [
  { value: 'quiet', label: 'Quiet', description: 'Prose + one-line tool receipts' },
  { value: 'standard', label: 'Standard', description: 'Prose + tool cards' },
  { value: 'verbose', label: 'Verbose', description: 'Everything inline + raw events' }
]

export const PERMISSION_OPTIONS: PermissionOption[] = [
  { value: 'plan', label: 'Plan only', description: 'Read-only — mutations refused at dispatch', engine: 'plan' },
  { value: 'build', label: 'Ask first', description: 'Mutations wait for approval', engine: 'build' },
  { value: 'edit', label: 'Auto-edit', description: 'File edits auto-accepted; shell still asks', engine: 'edit' },
  { value: 'yolo', label: 'Yolo', description: 'No gates — deliberate', engine: 'yolo' }
]

export function verboseLabel(verbosity: Verbosity): string {
  return VERBOSE_OPTIONS.find((option) => option.value === verbosity)?.label ?? verbosity
}

export function permissionLabel(permission: PermissionMode): string {
  return PERMISSION_OPTIONS.find((option) => option.value === permission)?.label ?? permission
}

export function permissionDescription(permission: PermissionMode): string {
  return PERMISSION_OPTIONS.find((option) => option.value === permission)?.description ?? ''
}

/** The effort values the Think chip may offer — empty when the model is not recognised. */
export function thinkOptionValues(capability: ThinkingCapability | null): ThinkEffort[] {
  return capability ? [...capability.levels] : []
}

/* ── Reducers (pure; the controller owns the state) ─────────────────────────── */

export function setThink(state: ModesState, think: ThinkEffort): ModesState {
  return state.think === think ? state : { ...state, think }
}

export function setVerbose(state: ModesState, verbose: Verbosity): ModesState {
  return state.verbose === verbose ? state : { ...state, verbose }
}

export function setPermission(state: ModesState, permission: PermissionMode): ModesState {
  return state.permission === permission ? state : { ...state, permission }
}

export function setFocus(state: ModesState, focus: boolean): ModesState {
  return state.focus === focus ? state : { ...state, focus }
}

export function toggleFocus(state: ModesState): ModesState {
  return { ...state, focus: !state.focus }
}

/* ── What reaches the engine ────────────────────────────────────────────────── */

/**
 * The effort actually sent for a model: clamped to the family's levels, or null when
 * the model is not a recognised thinking model (the chip is hidden; nothing is sent).
 */
export function effortForModel(think: ThinkEffort, capability: ThinkingCapability | null): ThinkEffort | null {
  if (!capability) return null
  if (capability.levels.includes(think)) return think
  if (capability.levels.includes(capability.defaultLevel)) return capability.defaultLevel
  return capability.levels[0] ?? null
}

/** session.start fields for a fresh session. */
export function sessionModeFields(
  modes: ModesState,
  capability: ThinkingCapability | null
): { permission: PermissionMode; effort?: ThinkEffort } {
  const effort = effortForModel(modes.think, capability)
  return effort === null ? { permission: modes.permission } : { permission: modes.permission, effort }
}

/** What the engine last acknowledged (mode.set replies are acks, so the caller tracks). */
export interface AppliedModes {
  permission: PermissionMode
  effort: ThinkEffort | null
}

export interface ModePatch {
  permission?: PermissionMode
  effort?: ThinkEffort
}

/**
 * The mode.set patch needed to bring the engine from `applied` to `next`. Returns null
 * when the engine already agrees (or nothing engine-level changed — Verbose/Focus never
 * produce a patch: they are rendering only).
 */
export function modePatch(applied: AppliedModes, next: ModesState, capability: ThinkingCapability | null): ModePatch | null {
  const patch: ModePatch = {}
  if (next.permission !== applied.permission) patch.permission = next.permission
  const effort = effortForModel(next.think, capability)
  if (effort !== null && effort !== applied.effort) patch.effort = effort
  return patch.permission === undefined && patch.effort === undefined ? null : patch
}

/** Applied state after the engine acks `patch`. */
export function applyModePatch(applied: AppliedModes, patch: ModePatch): AppliedModes {
  return {
    permission: patch.permission ?? applied.permission,
    effort: patch.effort ?? applied.effort
  }
}

/* ── Per-project memory ─────────────────────────────────────────────────────── */

const STORAGE_PREFIX = 'vibecode2.modes:'

/**
 * Every choice is remembered per project (DIRECTION §6). Phase 5 stores this in the
 * renderer's web storage keyed by the project root; Phase 6 moves it into VibeCode2's
 * own store alongside sessions.
 */
export function modesStorageKey(projectRoot: string): string {
  return `${STORAGE_PREFIX}${projectRoot}`
}

/** The project root a storage key belongs to (Phase 6 moves the map into the workspace store). */
export function modesProjectFromKey(key: string): string | null {
  return key.startsWith(STORAGE_PREFIX) ? key.slice(STORAGE_PREFIX.length) : null
}

export function serializeModes(state: ModesState): string {
  return JSON.stringify({ think: state.think, verbose: state.verbose, focus: state.focus, permission: state.permission })
}

/** Parse stored modes defensively: unknown values fall back to the fresh defaults. */
export function parseModes(raw: unknown): ModesState {
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return { ...DEFAULT_MODES }
    }
  }
  if (!value || typeof value !== 'object') return { ...DEFAULT_MODES }
  const record = value as Record<string, unknown>
  const think = record.think
  const verbose = record.verbose
  const permission = record.permission
  return {
    think:
      think === 'off' || think === 'low' || think === 'medium' || think === 'high' || think === 'max'
        ? think
        : DEFAULT_MODES.think,
    verbose: verbose === 'quiet' || verbose === 'standard' || verbose === 'verbose' ? verbose : DEFAULT_MODES.verbose,
    focus: typeof record.focus === 'boolean' ? record.focus : DEFAULT_MODES.focus,
    permission:
      permission === 'plan' || permission === 'build' || permission === 'edit' || permission === 'yolo'
        ? permission
        : DEFAULT_MODES.permission
  }
}

export interface ModeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function loadModes(storage: ModeStorage | null | undefined, projectRoot: string): ModesState {
  if (!storage) return { ...DEFAULT_MODES }
  try {
    return parseModes(storage.getItem(modesStorageKey(projectRoot)))
  } catch {
    return { ...DEFAULT_MODES }
  }
}

export function saveModes(storage: ModeStorage | null | undefined, projectRoot: string, state: ModesState): void {
  if (!storage) return
  try {
    storage.setItem(modesStorageKey(projectRoot), serializeModes(state))
  } catch {
    // Storage full or unavailable: modes still live in memory for this session.
  }
}

/** The rendering view for the transcript: Focus overrides Verbose to Quiet (via effectiveVerbosity). */
export function viewOptions(modes: ModesState): { verbose: Verbosity; focus: boolean } {
  return { verbose: modes.verbose, focus: modes.focus }
}
