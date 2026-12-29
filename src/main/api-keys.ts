// Backend bearer keys live in main and nowhere else. The store keeps them in `api-keys.json`
// (0600); the engine IPC resolves one when it probes or starts a session; the renderer can
// set or clear a key but can never read one back. Nothing in this file logs or echoes a value.
import type { BackendKind } from '@modules/protocol'
import type { WorkspaceStore } from '@modules/projects'

/** The view the engine IPC holds: resolve a key by backend kind, list kinds, set or forget. */
export interface ApiKeyStore {
  read(kind: BackendKind): string | undefined
  /** Which kinds have a key — presence only. */
  kinds(): BackendKind[]
  set(kind: BackendKind, key: string | null): boolean
}

/** The workspace store's key file, seen through the engine IPC's narrow interface. */
export function apiKeyStore(store: WorkspaceStore): ApiKeyStore {
  return {
    read: (kind) => store.readApiKeys()[kind],
    kinds: () => store.apiKeyKinds(),
    set: (kind, key) => store.setApiKey(kind, key)
  }
}
