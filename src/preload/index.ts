import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ServerMessage } from '@modules/protocol'
import type { EngineBridge, EngineExitInfo, VibeBridge } from './api'

// The bridge surface. Nothing in the renderer spawns a process or touches the
// filesystem: everything goes through these channels, validated again in main.
const engine: EngineBridge = {
  probe: (baseURL) => ipcRenderer.invoke('engine:probe', baseURL),
  start: (input) => ipcRenderer.invoke('engine:start', input),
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

const vibe: VibeBridge = Object.freeze({ platform: process.platform, engine })

contextBridge.exposeInMainWorld('vibe', vibe)
