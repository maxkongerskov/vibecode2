// Cross-provider local model discovery for the input-card model picker.
// The active chat still starts on one backend, but the picker should also show models
// already loaded on the machine by the other local providers (Ollama, Unsloth Studio,
// LM Studio, EXO, oMLX, or an explicit Custom URL when active).
import { isCloudBackendKind, type BackendConfig, type BackendKind } from '@modules/protocol'
import type { DeskProbedModel, DeskProbe } from './bridge'
import { BACKEND_CHOICES, backendLabel, defaultBaseURL } from './defaults'

export interface LocalProviderInfo {
  kind: BackendKind
  label: string
  baseURL?: string
}

export interface LocalProviderModel extends DeskProbedModel {
  provider: LocalProviderInfo
  loaded?: boolean
}

export function providerKey(provider: { kind: string; baseURL?: string }): string {
  return `${provider.kind}\0${(provider.baseURL ?? '').replace(/\/+$/, '').toLowerCase()}`
}

/** Local provider endpoints to probe: all default local providers, with the active one's URL taking precedence. */
export function localProviderTargets(activeBackend: BackendConfig | null): LocalProviderInfo[] {
  const targets = new Map<BackendKind, LocalProviderInfo>()
  for (const choice of BACKEND_CHOICES) {
    if (isCloudBackendKind(choice.kind)) continue
    if (choice.kind === 'custom' || !choice.baseURL) continue
    targets.set(choice.kind, { kind: choice.kind, label: choice.label, baseURL: choice.baseURL })
  }
  if (activeBackend && !isCloudBackendKind(activeBackend.kind)) {
    const base = activeBackend.baseURL ?? defaultBaseURL(activeBackend.kind)
    if (base) {
      targets.set(activeBackend.kind, {
        kind: activeBackend.kind,
        label: backendLabel(activeBackend.kind),
        baseURL: base
      })
    }
  }
  return [...targets.values()]
}

/**
 * Probe all reachable local providers and return the models they currently advertise as
 * loaded. Providers that report explicit `loaded` metadata (Unsloth Studio, LM Studio,
 * Ollama /api/ps) are filtered to loaded===true; providers without loaded metadata that
 * still serve /v1/models (EXO, oMLX, custom) are treated as serving their listed models.
 * Failed/unreachable providers are silently skipped so the picker stays fast and calm.
 */
export async function discoverLocalProviderModels(
  probe: (baseURL: string, kind?: BackendKind) => Promise<DeskProbe>,
  activeBackend: BackendConfig | null
): Promise<LocalProviderModel[]> {
  const targets = localProviderTargets(activeBackend)
  const lists = await Promise.all(
    targets.map(async (target): Promise<LocalProviderModel[]> => {
      if (!target.baseURL) return []
      try {
        const result = await probe(target.baseURL, target.kind)
        if (!result.ok) return []
        const reportsLoaded = result.models.some((model) => typeof model.loaded === 'boolean')
        const selected = reportsLoaded
          ? result.models.filter((model) => model.loaded === true)
          : result.models
        const baseURL = (result.baseURL || target.baseURL).replace(/\/+$/, '')
        const provider: LocalProviderInfo = { ...target, baseURL }
        return selected.map((model) => ({
          ...model,
          loaded: model.loaded ?? true,
          provider
        }))
      } catch {
        return []
      }
    })
  )
  const flat = lists.flat()
  const activeKey = activeBackend && !isCloudBackendKind(activeBackend.kind)
    ? providerKey({
        kind: activeBackend.kind,
        baseURL: activeBackend.baseURL ?? defaultBaseURL(activeBackend.kind) ?? ''
      })
    : null
  return flat.sort((a, b) => {
    const aActive = activeKey !== null && providerKey(a.provider) === activeKey
    const bActive = activeKey !== null && providerKey(b.provider) === activeKey
    if (aActive !== bActive) return aActive ? -1 : 1
    return a.provider.label.localeCompare(b.provider.label) || a.id.localeCompare(b.id)
  })
}
