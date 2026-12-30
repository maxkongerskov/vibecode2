// session — renderer-only. The live session store (DeskController) and the gate desk
// view: one controller owns the state snapshot the desk renders (DIRECTION §7).

import './session.css'

export { buildCheckpointDiff, diffLines, type DiffLine } from './checkpoint-diff'
export {
  DeskController,
  activeModel,
  capabilityOf,
  enrichModels,
  initialDeskState,
  modelLabel,
  modelSpec,
  defaultDeskEngineState,
  deskEngineStateFrom,
  engineSettingsFrom,
  type DeskConnectInput,
  type DeskEngineState,
  type DeskConnection,
  type DeskControllerOptions,
  type DeskModel,
  type DeskSendResult,
  type DeskState,
  type DeskStatus
} from './controller'
export {
  BACKEND_CHOICES,
  BACKEND_KEY_HINT,
  CUSTOM_BASE_URL_DEFAULT,
  apiKeyKinds,
  backendBaseURL,
  backendChoice,
  backendLabel,
  defaultBaseURL,
  parseDeskQuery,
  probeBackend,
  saveApiKey,
  type BackendChoice,
  type DeskRouteConfig
} from './defaults'
export {
  windowBridge,
  type DeskBridge,
  type DeskCommand,
  type DeskCommandResult,
  type DeskExitInfo,
  type DeskModelProfile,
  type DeskProbe,
  type DeskProbedModel,
  type DeskStartInput,
  type DeskStartResult
} from './bridge'
export {
  SETTING_SEARCH_INDEX,
  SETTINGS_ASSISTANT_LABELS,
  SETTINGS_ADVANCED_GROUPS,
  SETTINGS_GROUP_LABELS,
  isAdvancedSettingsGroup,
  searchSettings,
  visibleSettingsGroups,
  type SettingSearchEntry,
  type SettingsSearchGroup
} from './settings-search'
export {
  discoverLocalProviderModels,
  localProviderTargets,
  providerKey,
  type LocalProviderInfo,
  type LocalProviderModel
} from './local-providers'
export { DeskView, type DeskRestore, type DeskViewProps, type DeskWorktreeView } from './DeskView'
export { titleMenuBindLabel } from './title-menu'
export { approvalDecisionFromRemote, patchDecisionFromRemote } from './remote-decision'
export { acpStopReasonForOutcome } from './remote-outcome'
export {
  EMPTY_HOOK_DRAFT,
  EMPTY_MCP_DRAFT,
  HOOK_EVENT_CHOICES,
  MCP_TRANSPORT_CHOICES,
  browserHostError,
  computerUseAppError,
  computerUseAppName,
  withoutComputerUseApp,
  withComputerUse,
  withComputerUseApp,
  MAX_COMPUTER_USE_APPS,
  engineSettingsEqual,
  engineSettingsSummary,
  envFromText,
  envToText,
  hookDraftError,
  hookId,
  hookSpecFromDraft,
  hookSummary,
  isServerName,
  mcpDraftError,
  mcpSpecFromDraft,
  mcpTarget,
  pruneSkillSwitches,
  removeHook,
  removeMcp,
  splitArgs,
  upsertHook,
  upsertMcp,
  withBrowser,
  withBrowserHost,
  withHookEnabled,
  withMcpEnabled,
  withMemory,
  withoutBrowserHost,
  withSkill,
  withSkillRetractions,
  withTool,
  type HookDraft,
  type McpDraft
} from './engine-edit'
export {
  WorkspaceController,
  UNBOUND_PROJECT_ID,
  applyFontScale,
  applyTheme,
  backendChoiceLabel,
  backendForKind,
  createWorkspaceModeStorage,
  filterProjects,
  filterSessions,
  previewFromBlocks,
  relativeTimeLabel,
  sameBackend,
  sessionTitleFor,
  sortSessions,
  type AddProjectResult,
  type NewSessionInput,
  type NewSessionResult,
  type SendToDeskNote,
  type ThemeChoice,
  type WorkspaceControllerOptions,
  type WorkspaceState
} from './workspace'
export {
  windowWorkspace,
  type FullDiskAccessStatus,
  type WorkspaceActionResult,
  type WorkspaceBridge,
  type WorkspaceBrowserVisit,
  type WorkspaceConversation,
  type WorkspaceExportResult,
  type WorkspaceFileChange,
  type WorkspaceProject,
  type WorkspaceProjectResult,
  type WorkspaceReview,
  type WorkspaceSession,
  type WorkspaceSettings,
  defaultEngineSettings,
  type WorkspaceEngineSettings,
  type WorkspaceFontScale,
  type WorkspaceSnapshot,
  type WorkspaceWorktree,
  type WorkspaceWorktreeResult,
  type DiagnosticsReport,
  type McpProbeResult,
  type McpTask,
  type McpTaskStartResult,
  type McpTaskStatus,
  type ProjectPlugin,
  type RemoteMessage,
  type RemoteStatus,
  type ProjectAgent,
  type ProjectDiagnostic,
  type ProjectDoc,
  type ProjectDocKind,
  type WorkspaceSearchResult
} from './workspace-bridge'

export {
  AUTOMATION_STORAGE_KEY,
  automationDue,
  formatAutomationTime,
  loadAutomations,
  parseTimeOfDay,
  sanitizeAutomation,
  sanitizeAutomationRun,
  sanitizeAutomations,
  saveAutomations,
  scheduleLabel,
  type Automation,
  type AutomationFrequency,
  type AutomationRun,
  type AutomationRunStatus
} from './automations'
