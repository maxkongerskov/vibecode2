// modes — renderer-only. The composer's mode state (DIRECTION §6): Think effort,
// Verbose level, Focus workspace mode, Permission safety control; thinking capability
// detection ported from AgentCore; mode.set patch math; per-project persistence.

export {
  THINK_CHIP_VALUES,
  THINK_EFFORTS,
  THINK_LABELS,
  clampEffort,
  detectThinking,
  detectThinkingForModel,
  type ThinkEffort,
  type ThinkingCapability,
  type ThinkingStyle
} from './capability'
export {
  DEFAULT_MODES,
  PERMISSION_OPTIONS,
  VERBOSE_OPTIONS,
  applyModePatch,
  effortForModel,
  loadModes,
  modePatch,
  modesProjectFromKey,
  modesStorageKey,
  parseModes,
  permissionDescription,
  permissionLabel,
  saveModes,
  serializeModes,
  sessionModeFields,
  setFocus,
  setPermission,
  setThink,
  setVerbose,
  thinkOptionValues,
  toggleFocus,
  verboseLabel,
  viewOptions,
  type AppliedModes,
  type ModeOption,
  type ModePatch,
  type ModeStorage,
  type ModesState,
  type PermissionMode,
  type PermissionOption,
  type Verbosity
} from './modes'
