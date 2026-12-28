import { contextBridge } from 'electron'

// The bridge surface. Phase 0 proves the boundary works; engine, session and approval
// channels arrive in Phase 1 through src/modules/engine-bridge.
const vibe = Object.freeze({ platform: process.platform })

contextBridge.exposeInMainWorld('vibe', vibe)
