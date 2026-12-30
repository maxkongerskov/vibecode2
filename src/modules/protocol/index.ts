// protocol — shared by main and renderer. Public surface: this index only.
// protocol/v0 is the NDJSON contract between Electron main and the vibecode2-headless
// sidecar. Types in generated.ts and structs in sidecar/Sources/VibeCode2Protocol are
// both generated from protocol/v0/protocol.json (scripts/codegen-protocol.mjs).

export * from './generated'
export {
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_IMAGES,
  MAX_ATTACHMENT_CHARS,
  MAX_CLIPBOARD_BYTES,
  MAX_USER_ATTACHMENTS,
  attachmentLocationLabel,
  composerAttachmentLocation,
  sanitizeUserAttachments,
  shortenHomePath,
  type AttachmentResult,
  type WorkspaceAttachment
} from './attachments'
export {
  HOOK_EVENTS,
  HOOK_EVENT_LABELS,
  MCP_TRANSPORTS,
  MCP_TRANSPORT_LABELS,
  SKILL_SCOPES,
  SKILL_SCOPE_LABELS,
  MAX_BROWSER_HOSTS,
  CLOUD_PROVIDERS,
  cloudProvider,
  hookEventLabel,
  isCloudBackendKind,
  isCloudModelHost,
  isLocalBackendHost,
  isLocalBrowserHost,
  mcpTransportLabel,
  normalizedBrowserHost,
  skillScopeLabel,
  validateBackendURL,
  validateLocalBackendURL,
  type BackendEndpointVerdict,
  type CloudProvider
} from './engine'
export { containsSecret, redactSecrets } from './redact'
export {
  encodeClientMessage,
  kindOf,
  NdjsonDecoder,
  parseClientLine,
  parseServerLine,
  ProtocolError,
  validateMessage,
  type MessageKind
} from './validate'

export {
  automationDue,
  formatAutomationTime,
  parseTimeOfDay,
  sanitizeAutomation,
  sanitizeAutomationRun,
  sanitizeAutomations,
  scheduleLabel,
  type Automation,
  type AutomationFrequency,
  type AutomationRun,
  type AutomationRunStatus
} from './automations'

export type { QueuedMessage } from './queue'

export type { ExperienceMode } from './experience'
