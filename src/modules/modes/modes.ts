// Mode state (DIRECTION §6): Think (engine-level effort), Verbose (presentation),
// Focus (workspace attention), Permission (safety control). Each a named mode with a
// fixed meaning — no hidden combinations. Verbose and Focus are presentation-only;
// Permission and Think map to the sidecar's mode.set / session.start fields.
import type { ThinkingCapability, ThinkEffort } from './capability'

export type Verbosity = 'quiet' | 'standard' | 'verbose'

/**
 * Input-card permission modes (Unsloth Studio parity):
 *   ask     — Ask for approval (ask before using tools or the internet)
 *   approve — Approve for me (only ask for risky actions)
 *   auto    — Run automatically (never ask; sandbox setting applies)
 *   full    — Bypass permissions (never ask; sandbox off; full computer access)
 * `plan` stays as an extra read-only mode. Legacy stored values migrate on load.
 */
export type PermissionMode = 'plan' | 'ask' | 'approve' | 'auto' | 'full'

export interface ModesState {
  think: ThinkEffort
  verbose: Verbosity
  focus: boolean
  permission: PermissionMode
}

/**
 * Fresh-session defaults: Think Standard, Verbose Standard, Focus off, Permission
 * Approve for me (Unsloth's safe default). Modes are described in PERMISSION_OPTIONS.
 */
export const DEFAULT_MODES: ModesState = {
  think: 'medium',
  verbose: 'standard',
  focus: false,
  permission: 'approve'
}

export interface ModeOption<T> {
  value: T
  label: string
  description?: string
}

export interface PermissionOption extends ModeOption<PermissionMode> {
  /** The protocol ExecutionMode this chip maps to (1:1 across the sidecar). */
  engine: PermissionMode
}

export const VERBOSE_OPTIONS: ModeOption<Verbosity>[] = [
  { value: 'quiet', label: 'Quiet', description: 'Prose + one-line tool receipts' },
  { value: 'standard', label: 'Standard', description: 'Prose + tool cards' },
  { value: 'verbose', label: 'Verbose', description: 'Everything inline + raw events' }
]

/** Primary rows match Unsloth Studio's permission menu; Plan stays as a read-only extra. */
export const PERMISSION_OPTIONS: PermissionOption[] = [
  {
    value: 'ask',
    label: 'Ask for approval',
    description: 'Ask before using tools or the internet',
    engine: 'ask'
  },
  {
    value: 'approve',
    label: 'Approve for me',
    description: 'Only ask for actions that look risky',
    engine: 'approve'
  },
  {
    value: 'auto',
    label: 'Run automatically',
    description: 'Never ask. MCP runs outside the sandbox',
    engine: 'auto'
  },
  {
    value: 'full',
    label: 'Bypass permissions',
    description: 'Skip approvals and turn the sandbox off',
    engine: 'full'
  },
  {
    value: 'plan',
    label: 'Plan only',
    description: 'Read-only — mutations refused at dispatch',
    engine: 'plan'
  }
]

export const PRIMARY_PERMISSION_OPTIONS: PermissionOption[] = PERMISSION_OPTIONS.filter(
  (option) => option.value !== 'plan'
)

export function verboseLabel(verbosity: Verbosity): string {
  return VERBOSE_OPTIONS.find((option) => option.value === verbosity)?.label ?? verbosity
}

export function permissionLabel(permission: PermissionMode): string {
  return PERMISSION_OPTIONS.find((option) => option.value === permission)?.label ?? permission
}

export function permissionDescription(permission: PermissionMode): string {
  return PERMISSION_OPTIONS.find((option) => option.value === permission)?.description ?? ''
}

export function isPermissionMode(value: unknown): value is PermissionMode {
  return value === 'plan' || value === 'ask' || value === 'approve' || value === 'auto' || value === 'full'
}

/** Migrate legacy stored permission values (build/edit/yolo) to the Unsloth-style set. */
export function migratePermission(value: unknown): PermissionMode {
  if (isPermissionMode(value)) return value
  if (value === 'build') return 'ask'
  if (value === 'edit') return 'approve'
  if (value === 'yolo') return 'full'
  return DEFAULT_MODES.permission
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

/** What changed between what the engine has applied and the desired modes. */
export interface ModePatch {
  permission?: PermissionMode
  effort?: ThinkEffort
}

/**
 * Compute the minimal mode.set patch. Think is clamped/dropped for models that cannot
 * encode it; Permission is always forwarded when it differs.
 */
export function modePatch(
  applied: AppliedModes,
  next: ModesState,
  capability: ThinkingCapability | null
): ModePatch | null {
  const patch: ModePatch = {}
  const effort = effortForModel(next.think, capability)
  if (effort !== null && effort !== applied.effort) patch.effort = effort
  if (next.permission !== applied.permission) patch.permission = next.permission
  return patch.permission === undefined && patch.effort === undefined ? null : patch
}

/** Merge a successful mode.set patch into the applied baseline. */
export function applyModePatch(applied: AppliedModes, patch: ModePatch): AppliedModes {
  return {
    permission: patch.permission ?? applied.permission,
    effort: patch.effort ?? applied.effort
  }
}

/** Alias kept for callers that name the session fields by what they carry. */
export function setModes(state: ModesState, next: ModesState): ModesState {
  return state.think === next.think &&
    state.verbose === next.verbose &&
    state.focus === next.focus &&
    state.permission === next.permission
    ? state
    : { ...next }
}

/* ── Per-project storage ────────────────────────────────────────────────────── */

export function modesStorageKey(projectRoot: string): string {
  return `vibecode2.modes:${projectRoot}`
}

export function modesProjectFromKey(key: string): string | null {
  const prefix = 'vibecode2.modes:'
  return key.startsWith(prefix) && key.length > prefix.length ? key.slice(prefix.length) : null
}

export function serializeModes(state: ModesState): string {
  return JSON.stringify({ think: state.think, verbose: state.verbose, focus: state.focus, permission: state.permission })
}

/** Parse stored modes defensively: bad fields fall back independently, never break the desk. */
export function parseModes(raw: string | null | undefined): ModesState {
  if (!raw) return { ...DEFAULT_MODES }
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
    permission: migratePermission(permission)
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
