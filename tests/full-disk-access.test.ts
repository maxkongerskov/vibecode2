import { describe, expect, it } from 'vitest'
import { fullDiskAccessProbePaths, probeFullDiskAccess } from '../src/main/full-disk-access'

const denied = (): never => {
  throw Object.assign(new Error('Operation not permitted'), { code: 'EPERM' })
}
const missing = (): never => {
  throw Object.assign(new Error('No such file'), { code: 'ENOENT' })
}

describe('macOS Full Disk Access probe', () => {
  it('reports granted when a TCC-protected path opens read-only', () => {
    const status = probeFullDiskAccess({
      platform: 'darwin',
      home: '/Users/tester',
      openFile: () => undefined,
      now: () => 42
    })
    expect(status).toEqual({ platform: 'darwin', supported: true, granted: true, checkedAt: 42 })
  })

  it('reports denied on EPERM/EACCES without prompting or reading data', () => {
    const status = probeFullDiskAccess({
      platform: 'darwin',
      home: '/Users/tester',
      openFile: (path) => {
        expect(path).toBe(fullDiskAccessProbePaths('/Users/tester')[0])
        denied()
      },
      now: () => 7
    })
    expect(status).toMatchObject({ supported: true, granted: false, reason: 'denied', checkedAt: 7 })
  })

  it('falls through missing TCC paths and tries the next protected location', () => {
    const paths: string[] = []
    const status = probeFullDiskAccess({
      platform: 'darwin',
      home: '/Users/tester',
      openFile: (path) => {
        paths.push(path)
        if (paths.length === 1) missing()
      }
    })
    expect(status.granted).toBe(true)
    expect(paths).toHaveLength(2)
    expect(paths[1]).toContain('Library/Safari/Bookmarks.plist')
  })

  it('reports unverified when every probe path is absent', () => {
    expect(
      probeFullDiskAccess({ platform: 'darwin', home: '/Users/tester', openFile: () => missing() })
    ).toMatchObject({ supported: true, granted: false, reason: 'unverified' })
  })

  it('treats non-macOS platforms as not applicable', () => {
    expect(probeFullDiskAccess({ platform: 'linux' })).toMatchObject({ supported: false, granted: true })
  })
})
