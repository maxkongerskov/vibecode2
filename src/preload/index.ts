import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { ServerMessage } from '@modules/protocol'
import type { EngineBridge, EngineExitInfo, McpTaskView, VibeBridge, WorkspaceBridge } from './api'

// The bridge surface. Nothing in the renderer spawns a process or touches the
// filesystem: everything goes through these channels, validated again in main.
const engine: EngineBridge = {
  chatKeyRouting: true,
  probe: (baseURL, kind) => ipcRenderer.invoke('engine:probe', { baseURL, kind }),
  start: (input) => ipcRenderer.invoke('engine:start', input),
  setKey: (kind, key) => ipcRenderer.invoke('engine:set-key', kind, key),
  keyKinds: () => ipcRenderer.invoke('engine:key-kinds'),
  command: (command) => ipcRenderer.invoke('engine:command', command),
  onEvent: (listener) => {
    const wrapped = (_event: IpcRendererEvent, payload: { chatKey?: string; message?: ServerMessage } | ServerMessage) => {
      if (payload && typeof payload === 'object' && 'chatKey' in payload && 'message' in payload) {
        const wrappedPayload = payload as { chatKey?: string; message?: ServerMessage }
        if (wrappedPayload.message) listener(wrappedPayload.message, wrappedPayload.chatKey)
      } else {
        // Older main builds sent the bare protocol message.
        listener(payload as ServerMessage)
      }
    }
    ipcRenderer.on('engine:event', wrapped)
    return () => {
      ipcRenderer.removeListener('engine:event', wrapped)
    }
  },
  onExit: (listener) => {
    const wrapped = (
      _event: IpcRendererEvent,
      payload: EngineExitInfo & { chatKey?: string }
    ) => {
      const { chatKey, ...info } = payload
      listener(info as EngineExitInfo, chatKey)
    }
    ipcRenderer.on('engine:exit', wrapped)
    return () => {
      ipcRenderer.removeListener('engine:exit', wrapped)
    }
  }
}

const workspace: WorkspaceBridge = {
  load: () => ipcRenderer.invoke('workspace:load'),
  pickFolder: () => ipcRenderer.invoke('workspace:pick-folder'),
  addProject: (root) => ipcRenderer.invoke('workspace:project:add', root),
  updateProject: (id, patch) => ipcRenderer.invoke('workspace:project:update', id, patch),
  removeProject: (id) => ipcRenderer.invoke('workspace:project:remove', id),
  moveSession: (sessionId, projectId) => ipcRenderer.invoke('workspace:session:move', { sessionId, projectId }),
  putSession: (record, conversation) => ipcRenderer.invoke('workspace:session:put', { record, conversation }),
  putSessionSync: (record, conversation) => ipcRenderer.sendSync('workspace:session:put-sync', { record, conversation }) === true,
  deleteSession: (id) => ipcRenderer.invoke('workspace:session:delete', id),
  getConversation: (id) => ipcRenderer.invoke('workspace:conversation:get', id),
  copyConversation: (fromId, toId) => ipcRenderer.invoke('workspace:session:copy', fromId, toId),
  exportSession: (id, path) => ipcRenderer.invoke('workspace:session:export', id, path),
  copySessionText: (id) => ipcRenderer.invoke('workspace:session:clipboard', id),
  setModes: (projectRoot, serialized) => ipcRenderer.invoke('workspace:modes:set', projectRoot, serialized),
  putSettings: (settings) => ipcRenderer.invoke('workspace:settings:put', settings),
  createWorktree: (projectId, sessionId) => ipcRenderer.invoke('workspace:worktree:create', { projectId, sessionId }),
  reviewWorktree: (sessionId) => ipcRenderer.invoke('workspace:worktree:review', sessionId),
  mergeWorktree: (sessionId, message) => ipcRenderer.invoke('workspace:worktree:merge', sessionId, message),
  discardWorktree: (sessionId) => ipcRenderer.invoke('workspace:worktree:discard', sessionId),
  revertWorktreeFile: (sessionId, path) => ipcRenderer.invoke('workspace:worktree:revert-file', sessionId, path),
  setPermissionRules: (projectRoot, rules) => ipcRenderer.invoke('workspace:permissions:set', projectRoot, rules),
  recordBlocked: (entry) => ipcRenderer.invoke('workspace:blocked:record', entry),
  clearBlocked: () => ipcRenderer.invoke('workspace:blocked:clear'),
  setEngineSettings: (projectRoot, settings) => ipcRenderer.invoke('workspace:engine:set', projectRoot, settings),
  recordBrowse: (entry) => ipcRenderer.invoke('workspace:browse:record', entry),
  clearBrowse: (projectRoot) => ipcRenderer.invoke('workspace:browse:clear', projectRoot),
  listCommands: (root) => ipcRenderer.invoke('workspace:commands', root),
  listFiles: (root) => ipcRenderer.invoke('workspace:files', root),
  expandContext: (root, ref) => ipcRenderer.invoke('workspace:context', root, ref),
  expandDroppedFolder: (path) => ipcRenderer.invoke('workspace:folder-context', path),
  pickAttachments: (root) => ipcRenderer.invoke('workspace:pick-attachments', root),
  readDoc: (root, kind) => ipcRenderer.invoke('workspace:doc:read', root, kind),
  writeDoc: (root, kind, content) => ipcRenderer.invoke('workspace:doc:write', root, kind, content),
  search: (query) => ipcRenderer.invoke('workspace:search', query),
  listAutomations: () => ipcRenderer.invoke('workspace:automations:list'),
  saveAutomations: (automations) => ipcRenderer.invoke('workspace:automations:save', automations),
  runAutomationNow: (id) => ipcRenderer.invoke('workspace:automations:run-now', id),
  completeAutomation: (payload) => ipcRenderer.invoke('workspace:automations:complete', payload),
  onAutomationDue: (listener) => {
    const wrapped = (_event: IpcRendererEvent, payload: { automation: import('@modules/protocol').Automation; runId: string; sessionId: string }) => listener(payload)
    ipcRenderer.on('workspace:automation:due', wrapped)
    return () => ipcRenderer.removeListener('workspace:automation:due', wrapped)
  },
  listAgents: (root) => ipcRenderer.invoke('workspace:agents:list', root),
  writeAgent: (root, name, content) => ipcRenderer.invoke('workspace:agent:write', root, name, content),
  saveAttachment: (root, dataUrl, name) => ipcRenderer.invoke('workspace:save-attachment', root, dataUrl, name),
  createSkill: (root, name, description) => ipcRenderer.invoke('workspace:skill:create', root, name, description),
  terminalStart: (cwd) => ipcRenderer.invoke('workspace:terminal:start', cwd),
  terminalInput: (id, data) => ipcRenderer.invoke('workspace:terminal:input', id, data),
  terminalResize: (id, cols, rows) => ipcRenderer.invoke('workspace:terminal:resize', id, cols, rows),
  terminalStop: (id) => ipcRenderer.invoke('workspace:terminal:stop', id),
  onTerminalData: (listener) => {
    const wrapped = (_event: IpcRendererEvent, payload: { id: string; data: string }) => listener(payload.id, payload.data)
    ipcRenderer.on('workspace:terminal:data', wrapped)
    return () => ipcRenderer.removeListener('workspace:terminal:data', wrapped)
  },
  computerUseProbe: () => ipcRenderer.invoke('workspace:computer-use:probe'),
  computerUseOpen: () => ipcRenderer.invoke('workspace:computer-use:open'),
  runDiagnostics: (root) => ipcRenderer.invoke('workspace:diagnostics', root),
  probeMcp: (server) => ipcRenderer.invoke('workspace:mcp:probe', server),
  mcpOAuthStatus: (id, url) => ipcRenderer.invoke('mcp:oauth:status', id, url),
  mcpOAuthBegin: (id, url) => ipcRenderer.invoke('mcp:oauth:begin', id, url),
  startMcpTask: (server, tool, args) => ipcRenderer.invoke('mcp:task:start', server, tool, args),
  cancelMcpTask: (id) => ipcRenderer.invoke('mcp:task:cancel', id),
  listMcpTasks: () => ipcRenderer.invoke('mcp:task:list'),
  clearMcpTasks: () => ipcRenderer.invoke('mcp:task:clear'),
  onMcpTaskUpdate: (listener) => {
    const wrapped = (_event: IpcRendererEvent, task: McpTaskView) => listener(task)
    ipcRenderer.on('mcp:task:update', wrapped)
    return () => ipcRenderer.removeListener('mcp:task:update', wrapped)
  },
  remoteStatus: () => ipcRenderer.invoke('remote:status'),
  listPlugins: (root) => ipcRenderer.invoke('workspace:plugins:list', root),
  remoteConfigure: (patch) => ipcRenderer.invoke('remote:configure', patch),
  remoteReply: (id, text, stopReason) => ipcRenderer.invoke('remote:reply', id, text, stopReason),
  remoteEvent: (id, event) => ipcRenderer.invoke('remote:event', id, event),
  remoteControlReply: (requestId, result) => ipcRenderer.invoke('remote:control-reply', requestId, result),
  onRemoteMessage: (listener) => {
    const wrapped = (_event: IpcRendererEvent, message: { id: string; chatId: string | null; text: string; sessionId: string | null; stream?: boolean }) => listener(message)
    ipcRenderer.on('workspace:remote:message', wrapped)
    return () => ipcRenderer.removeListener('workspace:remote:message', wrapped)
  },
  onRemoteCancel: (listener) => {
    const wrapped = (_event: IpcRendererEvent, payload: { id: string }) => listener(payload.id)
    ipcRenderer.on('workspace:remote:cancel', wrapped)
    return () => ipcRenderer.removeListener('workspace:remote:cancel', wrapped)
  },
  onRemoteSelect: (listener) => {
    const wrapped = (_event: IpcRendererEvent, payload: { requestId: string; sessionId: string }) => listener(payload)
    ipcRenderer.on('workspace:remote:select', wrapped)
    return () => ipcRenderer.removeListener('workspace:remote:select', wrapped)
  },
  onRemoteNew: (listener) => {
    const wrapped = (_event: IpcRendererEvent, payload: { requestId: string }) => listener(payload)
    ipcRenderer.on('workspace:remote:new', wrapped)
    return () => ipcRenderer.removeListener('workspace:remote:new', wrapped)
  },
  onRemoteClose: (listener) => {
    const wrapped = (_event: IpcRendererEvent, payload: { requestId: string; sessionId?: string | null }) => listener(payload)
    ipcRenderer.on('workspace:remote:close', wrapped)
    return () => ipcRenderer.removeListener('workspace:remote:close', wrapped)
  },
  onRemoteDecision: (listener) => {
    const wrapped = (
      _event: IpcRendererEvent,
      payload: { requestId: string; approvalRequestId?: string; decision: string }
    ) => listener(payload)
    ipcRenderer.on('workspace:remote:decision', wrapped)
    return () => ipcRenderer.removeListener('workspace:remote:decision', wrapped)
  },
  onTerminalExit: (listener) => {
    const wrapped = (_event: IpcRendererEvent, payload: { id: string; code: number | null }) => listener(payload.id, payload.code)
    ipcRenderer.on('workspace:terminal:exit', wrapped)
    return () => ipcRenderer.removeListener('workspace:terminal:exit', wrapped)
  }
}

const vibe: VibeBridge = Object.freeze({
  platform: process.platform,
  engine,
  workspace,
  pathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  }
})

contextBridge.exposeInMainWorld('vibe', vibe)
