// session — renderer-only. The live session store (DeskController) and the gate desk
// view: one controller owns the state snapshot the desk renders (DIRECTION §7).

import './session.css'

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
  CUSTOM_BASE_URL_DEFAULT,
  backendBaseURL,
  backendChoice,
  backendLabel,
  defaultBaseURL,
  parseDeskQuery,
  probeBackend,
  type BackendChoice,
  type DeskRouteConfig
} from './defaults'
export {
  windowBridge,
  type DeskBridge,
  type DeskCommand,
  type DeskCommandResult,
  type DeskExitInfo,
  type DeskProbe,
  type DeskProbedModel,
  type DeskStartInput,
  type DeskStartResult
} from './bridge'
export { DeskView, type DeskRestore, type DeskViewProps, type DeskWorktreeView } from './DeskView'
export {
  EMPTY_HOOK_DRAFT,
  EMPTY_MCP_DRAFT,
  HOOK_EVENT_CHOICES,
  MCP_TRANSPORT_CHOICES,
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
  withHookEnabled,
  withMcpEnabled,
  withMemory,
  withSkill,
  withSkillRetractions,
  withTool,
  type HookDraft,
  type McpDraft
} from './engine-edit'
export {
  WorkspaceController,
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
  type WorkspaceActionResult,
  type WorkspaceBridge,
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
  type WorkspaceWorktreeResult
} from './workspace-bridge'
