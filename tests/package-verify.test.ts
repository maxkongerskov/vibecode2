import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  classifyCodesignInfo,
  parseVerifyArgs,
  verifyManifest,
  verifyPackage,
  verifyUpdateChannel,
  type RunResult,
  type VerifyReport
} from '../scripts/verify-package.mjs'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

interface FixtureOptions {
  version?: string
  dmgText?: string
  manifestPatch?: Record<string, unknown>
  channelPatch?: Record<string, unknown>
  omitChannel?: boolean
  sidecarMode?: number
  omitSidecar?: boolean
}

function makeFixture(options: FixtureOptions = {}) {
  const version = options.version ?? '9.9.9'
  const root = tempDir('vibecode2-verify-')
  const dist = join(root, 'dist')
  const app = join(dist, 'VibeCode2.app')
  const executable = join(app, 'Contents', 'MacOS', 'Electron')
  const appDir = join(app, 'Contents', 'Resources', 'app')
  const sidecar = join(app, 'Contents', 'Resources', 'sidecar', 'vibecode2-headless')
  mkdirSync(join(appDir, 'out', 'main'), { recursive: true })
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true })
  mkdirSync(join(app, 'Contents', 'Resources', 'sidecar'), { recursive: true })
  writeFileSync(executable, '#!/bin/sh\nexit 0\n')
  chmodSync(executable, 0o755)
  writeFileSync(
    join(appDir, 'package.json'),
    JSON.stringify({ name: 'vibecode2', productName: 'VibeCode2', version, main: './out/main/index.js' })
  )
  writeFileSync(join(appDir, 'out', 'main', 'index.js'), 'console.log("fake")\n')
  if (!options.omitSidecar) {
    writeFileSync(sidecar, 'fake sidecar binary\n')
    chmodSync(sidecar, options.sidecarMode ?? 0o755)
  }
  const dmg = join(dist, `VibeCode2-${version}.dmg`)
  const dmgText = options.dmgText ?? 'fake dmg bytes for verification\n'
  writeFileSync(dmg, dmgText)
  const sha256 = createHash('sha256').update(readFileSync(dmg)).digest('hex')
  const manifest: Record<string, unknown> = {
    version,
    channel: 'stable',
    releasedAt: '2026-12-29T21:46:01.394Z',
    minimumSystemVersion: '14.0',
    url: `https://example.invalid/vibecode2/releases/v${version}/VibeCode2-${version}.dmg`,
    file: `VibeCode2-${version}.dmg`,
    size: readFileSync(dmg).length,
    sha256,
    signing: 'ad-hoc',
    notarized: false,
    notes: 'unit fixture',
    ...options.manifestPatch
  }
  writeFileSync(join(dist, 'latest-mac.json'), JSON.stringify(manifest, null, 2))
  if (!options.omitChannel) {
    const channel = {
      ...manifest,
      history: [{ version: manifest.version, releasedAt: manifest.releasedAt, sha256: manifest.sha256 }],
      ...options.channelPatch
    }
    writeFileSync(join(dist, 'update-channel.json'), JSON.stringify(channel, null, 2))
  }
  return { root, dist, app, sidecar, dmg, manifest, sha256 }
}

function fakeRunner(options: {
  appVerify?: boolean
  dmgVerify?: boolean
  info?: string
  infoOk?: boolean
  stapleOk?: boolean
} = {}) {
  return (command: string, args: string[]): RunResult => {
    const result = (ok: boolean, stderr = '', stdout = ''): RunResult => ({ ok, stdout, stderr, error: null })
    if (command === '/usr/bin/codesign') {
      if (args.includes('--verify')) {
        const target = args[args.length - 1] ?? ''
        const ok = target.endsWith('.dmg') ? options.dmgVerify !== false : options.appVerify !== false
        return ok ? result(true) : result(false, 'code object is not signed at all\nIn subcomponent: fake')
      }
      if (args.includes('-dv')) {
        if (options.infoOk === false) return result(false, 'not a code object')
        return result(true, options.info ?? 'Signature=adhoc\nIdentifier=dev.max.vibecode2\n')
      }
    }
    if (command === '/usr/bin/xcrun') {
      return options.stapleOk === false
        ? result(false, 'does not have a ticket stapled to it')
        : result(true, '', 'The validate action worked!\n')
    }
    return result(false, `unexpected command ${command} ${args.join(' ')}`)
  }
}

function check(report: VerifyReport, id: string) {
  const found = report.checks.find((entry) => entry.id === id)
  expect(found, `missing check ${id}`).toBeDefined()
  return found!
}

describe('package verification', () => {
  it('passes a consistent fixture and verifies DMG sha256/sidecar/signature', async () => {
    const fixture = makeFixture()
    const report = await verifyPackage({ distDir: fixture.dist, run: fakeRunner(), expectedVersion: '9.9.9' })
    expect(report.ok).toBe(true)
    expect(report.summary.failed).toBe(0)
    expect(report.summary.warnings).toBe(0)
    expect(check(report, 'dist').status).toBe('pass')
    expect(check(report, 'app-bundle').status).toBe('pass')
    expect(check(report, 'app-executable').status).toBe('pass')
    expect(check(report, 'app-package').status).toBe('pass')
    expect(check(report, 'sidecar').status).toBe('pass')
    expect(check(report, 'manifest-fields').status).toBe('pass')
    expect(check(report, 'dmg-sha256').detail).toContain(fixture.sha256)
    expect(check(report, 'signing-consistency').status).toBe('pass')
    expect(check(report, 'update-channel').status).toBe('pass')
    expect(check(report, 'notarization').status).toBe('pass')
  })

  it('reports DMG size and sha256 mismatches clearly', async () => {
    const fixture = makeFixture()
    appendFileSync(fixture.dmg, 'tamper')
    const report = await verifyPackage({ distDir: fixture.dist, run: fakeRunner() })
    expect(report.ok).toBe(false)
    expect(check(report, 'dmg-size').status).toBe('fail')
    expect(check(report, 'dmg-size').detail).toContain(String(fixture.manifest.size))
    expect(check(report, 'dmg-sha256').status).toBe('fail')
    expect(check(report, 'dmg-sha256').detail).toContain(String(fixture.manifest.sha256))
    expect(check(report, 'dmg-sha256').detail).toContain('actual')
  })

  it('fails a missing or non-executable sidecar and missing app executable', async () => {
    const nonExec = makeFixture({ sidecarMode: 0o644 })
    const nonExecReport = await verifyPackage({ distDir: nonExec.dist, run: fakeRunner() })
    expect(nonExecReport.ok).toBe(false)
    expect(check(nonExecReport, 'sidecar').status).toBe('fail')
    expect(check(nonExecReport, 'sidecar').detail).toContain('not executable')

    const missing = makeFixture({ omitSidecar: true })
    const missingReport = await verifyPackage({ distDir: missing.dist, run: fakeRunner() })
    expect(missingReport.ok).toBe(false)
    expect(check(missingReport, 'sidecar').status).toBe('fail')
    expect(check(missingReport, 'sidecar').detail).toContain('missing bundled sidecar')

    rmSync(join(nonExec.app, 'Contents', 'MacOS', 'Electron'))
    const noExec = await verifyPackage({ distDir: nonExec.dist, run: fakeRunner() })
    expect(check(noExec, 'app-executable').status).toBe('fail')
  })

  it('validates manifest fields and update-channel consistency', () => {
    const fixture = makeFixture()
    const problems = verifyManifest({
      ...fixture.manifest,
      version: '9.9.9',
      sha256: 'NOTHEX',
      url: 'ftp://example.invalid/file.dmg',
      file: '../VibeCode2-9.9.9.dmg',
      size: 0,
      notarized: 'no'
    }, { expectedVersion: '1.0.0' })
    const fields = problems.map((problem) => problem.field)
    expect(fields).toEqual(expect.arrayContaining(['version', 'file', 'url', 'size', 'sha256', 'notarized']))

    const channelProblems = verifyUpdateChannel(
      { ...fixture.manifest, sha256: '0'.repeat(64), history: [] },
      fixture.manifest as Record<string, unknown>
    )
    expect(channelProblems.map((problem) => problem.field)).toEqual(
      expect.arrayContaining(['update-channel.sha256', 'update-channel.history'])
    )
  })

  it('fails inconsistent update-channel, warns when optional channel is missing, and rejects bad JSON', async () => {
    const fixture = makeFixture({ channelPatch: { sha256: 'f'.repeat(64) } })
    const report = await verifyPackage({ distDir: fixture.dist, run: fakeRunner() })
    expect(report.ok).toBe(false)
    expect(check(report, 'update-channel').status).toBe('fail')
    expect(check(report, 'update-channel').detail).toContain('update-channel.sha256')

    const noChannel = makeFixture({ omitChannel: true })
    const warnReport = await verifyPackage({ distDir: noChannel.dist, run: fakeRunner() })
    expect(warnReport.ok).toBe(true)
    expect(warnReport.summary.warnings).toBe(1)
    expect(check(warnReport, 'update-channel').status).toBe('warn')

    writeFileSync(join(noChannel.dist, 'latest-mac.json'), '{not json')
    const badJson = await verifyPackage({ distDir: noChannel.dist, run: fakeRunner() })
    expect(badJson.ok).toBe(false)
    expect(check(badJson, 'manifest').status).toBe('fail')
    expect(check(badJson, 'manifest').detail).toContain('invalid JSON')
  })

  it('propagates signature failures and signing/notarization consistency problems', async () => {
    const fixture = makeFixture({ manifestPatch: { signing: 'developer-id:ABC123', notarized: true } })
    const mismatch = await verifyPackage({
      distDir: fixture.dist,
      run: fakeRunner({ appVerify: false, info: 'Signature=adhoc\n' })
    })
    expect(mismatch.ok).toBe(false)
    expect(check(mismatch, 'app-signature').status).toBe('fail')
    expect(check(mismatch, 'app-signature').detail).toContain('codesign verify failed')
    expect(check(mismatch, 'signing-consistency').status).toBe('fail')
    expect(check(mismatch, 'signing-identity').status).toBe('fail')

    const devIdInfo = 'Authority=Developer ID Application: Example Corp (TEAM123)\nSignature=Developer ID\n'
    const devId = makeFixture({ manifestPatch: { signing: 'developer-id:TEAM123', notarized: true } })
    const notarized = await verifyPackage({
      distDir: devId.dist,
      run: fakeRunner({ info: devIdInfo, stapleOk: true })
    })
    expect(check(notarized, 'signing-consistency').status).toBe('pass')
    expect(check(notarized, 'signing-identity').status).toBe('pass')
    expect(check(notarized, 'notarization').status).toBe('pass')
    const badStaple = await verifyPackage({
      distDir: devId.dist,
      run: fakeRunner({ info: devIdInfo, stapleOk: false })
    })
    expect(check(badStaple, 'notarization').status).toBe('fail')

    const adhoc = makeFixture()
    const strictNotarized = await verifyPackage({ distDir: adhoc.dist, run: fakeRunner(), requireNotarized: true })
    expect(strictNotarized.ok).toBe(false)
    expect(check(strictNotarized, 'notarization').status).toBe('fail')
  })

  it('classifies codesign output and parses CLI arguments', () => {
    expect(classifyCodesignInfo('Signature=adhoc\nIdentifier=dev.max.vibecode2')).toBe('ad-hoc')
    expect(classifyCodesignInfo('Authority=Developer ID Application: Max (ABC)\nSignature=Developer ID')).toBe('developer-id')
    expect(classifyCodesignInfo('code object is not signed at all')).toBe('unsigned')
    expect(classifyCodesignInfo('????')).toBe('unknown')
    expect(parseVerifyArgs(['--dist', '/tmp/dist', '--json', '--require-notarized'])).toEqual({
      dist: '/tmp/dist',
      json: true,
      requireNotarized: true,
      help: false
    })
    expect(parseVerifyArgs(['--dist=/tmp/other'])).toMatchObject({ dist: '/tmp/other' })
    expect(() => parseVerifyArgs(['--bogus'])).toThrow(/Unknown option/)
    expect(() => parseVerifyArgs(['--dist'])).toThrow(/requires/)
  })

  it('CLI exits nonzero with clear diagnostics for a missing dist path', () => {
    const script = fileURLToPath(new URL('../scripts/verify-package.mjs', import.meta.url))
    const missing = join(tempDir('vibecode2-verify-cli-'), 'does-not-exist')
    const result = spawnSync(process.execPath, [script, '--dist', missing], { encoding: 'utf8' })
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('VIBECODE2_VERIFY FAIL')
    expect(result.stdout).toContain('dist directory not found')
    const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' })
    expect(help.status).toBe(0)
    expect(help.stdout).toContain('Usage: node scripts/verify-package.mjs')
  })
})
