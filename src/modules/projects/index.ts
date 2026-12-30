// projects — main-only. VibeCode2's own workspace store (projects, sessions, per-project
// mode memory, settings) and the git worktree operations behind project isolation
// (PLAN Phase 6). Electron-free: IPC registration lives in src/main/workspace-ipc.ts.

export {
  DEFAULT_ENGINE_BROWSER,
  DEFAULT_ENGINE_MEMORY,
  DEFAULT_SETTINGS,
  ENGINE_HOOK_EVENTS,
  type EngineBrowserSettings,
  type EngineComputerUseSettings,
  type EngineHookEvent,
  MCP_TRANSPORTS,
  type EngineMcpTransport,
  PERMISSION_RULE_KINDS,
  FONT_SCALES,
  defaultEngineSettings,
  isDefaultEngineSettings,
  type FontScale,
  WORKSPACE_MODES_PERMISSION,
  WORKSPACE_MODES_THINK,
  WORKSPACE_MODES_VERBOSE,
  type AppSettings,
  type BlockedEntry,
  type BrowserVisitEntry,
  type ConversationFile,
  type EngineHookSpec,
  type EngineMcpServer,
  type EngineMemorySettings,
  type PermissionRule,
  type PermissionRuleKind,
  type ProjectEngineSettings,
  type ProjectRecord,
  type SessionRecord,
  type QueuedMessage,
  type WorktreeActionResult,
  type WorktreeFileChange,
  type WorktreeRef,
  type WorktreeReview,
  type WorkspaceModes,
  type WorkspaceSnapshot
} from './types'
export { WorkspaceStore } from './store'
export { listProjectPlugins, pluginBundleDirs, type ProjectPlugin } from './plugins'
export { probeMcpServer, type McpProbeResult, type McpProbeServer } from './mcp-probe'
export {
  parseTscOutput,
  runProjectDiagnostics,
  type ProjectDiagnostic,
  type DiagnosticsReport
} from './diagnostics'
export { createProjectSkill, defaultSkillContent } from './skills'
export {
  defaultAgentTemplate,
  listProjectAgents,
  writeProjectAgent,
  type ProjectAgent,
  type ProjectAgentSource
} from './agents'
export { searchConversations, type SessionSearchResult } from './search'
export {
  PROJECT_DOC_KINDS,
  PROJECT_DOC_PATHS,
  isProjectDocKind,
  readProjectDoc,
  writeProjectDoc,
  type ProjectDoc,
  type ProjectDocKind
} from './docs'
export {
  MAX_CONTEXT_CHARS,
  MAX_INDEX_FILES,
  expandContextRef,
  expandDroppedFolder,
  listProjectFiles,
  saveImageAttachment,
  type ContextExpansion
} from './files'
export { prepareAttachment } from './attachments'
export { exportFileName, renderConversationMarkdown } from './export'
export {
  canonicalCommandRoot,
  listProjectCommands,
  parseCommandFile,
  type CustomCommand,
  type CustomCommandSource
} from './commands'
export {
  createWorktree,
  discardWorktree,
  inspectProject,
  isInside,
  mergeWorktree,
  prepareWorktreeDependencies,
  reviewWorktree,
  revertWorktreeFile,
  worktreeBranch,
  worktreeDir,
  type CreateWorktreeInput,
  type CreateWorktreeResult,
  type ProjectInspection,
  type WorktreeHandle
} from './worktree'
export {
  API_KEY_MAX,
  isBackendKind,
  sanitizeAbsolutePath,
  sanitizeApiKeysFile,
  sanitizeBackend,
  sanitizeBlockedEntry,
  sanitizeBlockedLog,
  sanitizeBrowserLog,
  sanitizeBrowserSettings,
  sanitizeComputerUseSettings,
  MAX_COMPUTER_USE_APPS,
  sanitizeBrowserVisitEntry,
  sanitizeConversation,
  sanitizeEngineHook,
  sanitizeEngineMemory,
  sanitizeEngineSettings,
  sanitizeEngineSettingsMap,
  sanitizeExportPath,
  sanitizeMcpServer,
  sanitizeIdPair,
  sanitizeIsolatePatch,
  sanitizeMergeMessage,
  sanitizeModes,
  sanitizeModesMap,
  sanitizeModesRaw,
  sanitizeModelContext,
  sanitizePermissionRule,
  sanitizePermissionRules,
  sanitizePermissionRulesMap,
  sanitizeProjectId,
  sanitizeProjectRecord,
  sanitizeProjectRoot,
  sanitizeSessionId,
  sanitizeSessionPut,
  sanitizeSessionRecord,
  sanitizeSettings,
  sanitizeTheme,
  sanitizeWorktreeRef
} from './validate'
