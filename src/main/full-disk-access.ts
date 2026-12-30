// macOS Full Disk Access probe. TCC protects ~/Library/Application Support/com.apple.TCC/TCC.db
// (and Mail/Safari/Desktop/Documents/Downloads). Opening the database read-only is the
// standard non-prompting probe: FDA lets it succeed, without FDA macOS fails closed with
// EPERM/EACCES. We never read the file — open then close immediately.
import { closeSync, openSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface FullDiskAccessStatus {
  platform: NodeJS.Platform
  supported: boolean
  granted: boolean
  checkedAt: number
  reason?: 'denied' | 'unverified'
}

/** System Settings deep links: Ventura+ first, legacy fallback. */
export function fullDiskAccessSettingsURLs(): string[] {
  return [
    'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles',
    'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'
  ]
}

export function fullDiskAccessProbePaths(home: string = homedir()): string[] {
  return [
    join(home, 'Library', 'Application Support', 'com.apple.TCC', 'TCC.db'),
    join(home, 'Library', 'Safari', 'Bookmarks.plist'),
    join(home, 'Library', 'Mail')
  ]
}

export interface ProbeFullDiskAccessOptions {
  platform?: NodeJS.Platform
  home?: string
  now?: () => number
  /** Test hook: throw with an errno `code` to simulate a missing/denied path. */
  openFile?: (path: string) => void
}

export function probeFullDiskAccess(options: ProbeFullDiskAccessOptions = {}): FullDiskAccessStatus {
  const platform = options.platform ?? process.platform
  const now = options.now ?? (() => Date.now())
  if (platform !== 'darwin') {
    return { platform, supported: false, granted: true, checkedAt: now() }
  }
  const home = options.home ?? homedir()
  const openFile =
    options.openFile ??
    ((path: string) => {
      const fd = openSync(path, 'r')
      closeSync(fd)
    })
  let unexpected = false
  for (const path of fullDiskAccessProbePaths(home)) {
    try {
      openFile(path)
      return { platform, supported: true, granted: true, checkedAt: now() }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EACCES' || code === 'EPERM') {
        return { platform, supported: true, granted: false, reason: 'denied', checkedAt: now() }
      }
      if (code === 'ENOENT' || code === 'ENOTDIR') continue
      unexpected = true
    }
  }
  return {
    platform,
    supported: true,
    granted: false,
    reason: unexpected ? 'denied' : 'unverified',
    checkedAt: now()
  }
}
