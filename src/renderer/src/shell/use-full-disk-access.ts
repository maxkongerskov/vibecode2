import { useCallback, useEffect, useState } from 'react'
import { windowWorkspace, type FullDiskAccessStatus } from '@modules/session'

export interface FullDiskAccessControls {
  status: FullDiskAccessStatus | null
  checking: boolean
  refresh(): void
  openSettings(): Promise<{ ok: boolean; error?: string }>
  relaunch(): Promise<void>
}

/** Live macOS FDA status: probes on mount, refreshes whenever the app regains focus. */
export function useFullDiskAccess(): FullDiskAccessControls {
  const [status, setStatus] = useState<FullDiskAccessStatus | null>(null)
  const [checking, setChecking] = useState(false)

  const refresh = useCallback(() => {
    const workspace = windowWorkspace()
    if (!workspace?.fullDiskAccessStatus) return
    setChecking(true)
    void workspace
      .fullDiskAccessStatus()
      .then((next) => setStatus(next))
      .catch(() => undefined)
      .finally(() => setChecking(false))
  }, [])

  useEffect(() => {
    refresh()
    const onFocus = (): void => refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  const openSettings = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    const workspace = windowWorkspace()
    if (!workspace?.fullDiskAccessOpen) return { ok: false, error: 'Not available in this build.' }
    try {
      return await workspace.fullDiskAccessOpen()
    } catch {
      return { ok: false, error: 'Could not open System Settings.' }
    }
  }, [])

  const relaunch = useCallback(async (): Promise<void> => {
    await windowWorkspace()?.relaunchApp?.()
  }, [])

  return { status, checking, refresh, openSettings, relaunch }
}
