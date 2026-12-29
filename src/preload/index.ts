import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ServerMessage } from '@modules/protocol'
import type { EngineBridge, EngineExitInfo, VibeBridge, WorkspaceBridge } from './api'

// The bridge surface. Nothing in the renderer spawns a process or touches the
// filesystem: everything goes through these channels, validated again in main.
const engine: EngineBridge = {
  probe: (baseURL, kind) => ipcRenderer.invoke('engine:probe', { baseURL, kind }),
  start: (input) => ipcRenderer.invoke('engine:start', input),
  setKey: (kind, key) => ipcRenderer.invoke('engine:set-key', kind, key),
  keyKinds: () => ipcRenderer.invoke('engine:key-kinds'),
  command: (command) => ipcRenderer.invoke('engine:command', command),
  onEvent: (listener) => {
    const wrapped = (_event: IpcRendererEvent, message: ServerMessage) => listener(message)
    ipcRenderer.on('engine:event', wrapped)
    return () => {
      ipcRenderer.removeListener('engine:event', wrapped)
    }
  },
  onExit: (listener) => {
    const wrapped = (_event: IpcRendererEvent, info: EngineExitInfo) => listener(info)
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
  putSession: (record, conversation) => ipcRenderer.invoke('workspace:session:put', { record, conversation }),
  deleteSession: (id) => ipcRenderer.invoke('workspace:session:delete', id),
  getConversation: (id) => ipcRenderer.invoke('workspace:conversation:get', id),
  copyConversation: (fromId, toId) => ipcRenderer.invoke('workspace:session:copy', fromId, toId),
  exportSession: (id, path) => ipcRenderer.invoke('workspace:session:export', id, path),
  setModes: (projectRoot, serialized) => ipcRenderer.invoke('workspace:modes:set', projectRoot, serialized),
  putSettings: (settings) => ipcRenderer.invoke('workspace:settings:put', settings),
  createWorktree: (projectId, sessionId) => ipcRenderer.invoke('workspace:worktree:create', { projectId, sessionId }),
  reviewWorktree: (sessionId) => ipcRenderer.invoke('workspace:worktree:review', sessionId),
  mergeWorktree: (sessionId, message) => ipcRenderer.invoke('workspace:worktree:merge', sessionId, message),
  discardWorktree: (sessionId) => ipcRenderer.invoke('workspace:worktree:discard', sessionId),
  setPermissionRules: (projectRoot, rules) => ipcRenderer.invoke('workspace:permissions:set', projectRoot, rules),
  recordBlocked: (entry) => ipcRenderer.invoke('workspace:blocked:record', entry),
  clearBlocked: () => ipcRenderer.invoke('workspace:blocked:clear'),
  setEngineSettings: (projectRoot, settings) => ipcRenderer.invoke('workspace:engine:set', projectRoot, settings)
}

const vibe: VibeBridge = Object.freeze({ platform: process.platform, engine, workspace })

contextBridge.exposeInMainWorld('vibe', vibe)
