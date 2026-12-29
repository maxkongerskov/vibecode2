#!/usr/bin/env node
// Verify a packaged VibeCode2 dist without network or Apple Developer credentials:
// app bundle/signature, bundled sidecar presence + executable bit, manifest schema,
// update-channel consistency and DMG size/sha256 against the real file.
// Usage: node scripts/verify-package.mjs [--dist <dir>] [--json] [--require-notarized]
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))

export const DEFAULT_DIST = join(repoRoot, 'dist')

/** Parse CLI arguments for the verifier. */
export function parseVerifyArgs(argv = []) {
  const result = { dist: null, json: false, requireNotarized: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--dist') {
      const next = argv[index + 1]
      if (!next || next.startsWith('--')) throw new Error('--dist requires a directory path')
      result.dist = next
      index += 1
    } else if (arg.startsWith('--dist=')) {
      const value = arg.slice('--dist='.length)
      if (!value) throw new Error('--dist requires a directory path')
      result.dist = value
    } else if (arg === '--json') {
      result.json = true
    } else if (arg === '--require-notarized') {
      result.requireNotarized = true
    } else if (arg === '--help' || arg === '-h') {
      result.help = true
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    } else if (!result.dist) {
      result.dist = arg
    } else {
      throw new Error(`Unexpected argument: ${arg}`)
    }
  }
  return result
}

/** Run a command synchronously, returning a structured result instead of throwing. */
export function defaultRun(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 120_000, ...options })
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ? String(result.error.message ?? result.error) : null
  }
}

/** Compute a lowercase hex sha256 of a file, streamed so large DMGs stay cheap. */
export function sha256File(file) {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(file)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

/** Classify `codesign -dv --verbose=4` output (which macOS prints on stderr). */
export function classifyCodesignInfo(text) {
  const combined = String(text ?? '')
  if (/^Authority=Developer ID Application:/m.test(combined) || /^Authority=Apple Development:/m.test(combined) || /^Authority=Mac Developer:/m.test(combined)) {
    return 'developer-id'
  }
  if (/^Signature=adhoc$/m.test(combined) || /^Signature=AdHoc$/m.test(combined)) return 'ad-hoc'
  if (/code object is not signed/i.test(combined) || /not signed at all/i.test(combined)) return 'unsigned'
  return 'unknown'
}

/** Validate latest-mac.json fields; returns a list of { field, message } problems. */
export function verifyManifest(manifest, options = {}) {
  const problems = []
  const problem = (field, message) => problems.push({ field, message })
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    problem('manifest', 'must be a JSON object')
    return problems
  }
  const requiredStrings = ['version', 'channel', 'releasedAt', 'minimumSystemVersion', 'url', 'file', 'signing']
  for (const field of requiredStrings) {
    if (typeof manifest[field] !== 'string' || !manifest[field].trim()) {
      problem(field, 'must be a non-empty string')
    }
  }
  if (typeof manifest.notes !== 'undefined' && typeof manifest.notes !== 'string') {
    problem('notes', 'must be a string when present')
  }
  if (typeof manifest.version === 'string' && options.expectedVersion && manifest.version !== options.expectedVersion) {
    problem('version', `expected ${options.expectedVersion} (repo package.json), got ${manifest.version}`)
  }
  if (typeof manifest.releasedAt === 'string' && manifest.releasedAt.trim()) {
    if (Number.isNaN(Date.parse(manifest.releasedAt))) problem('releasedAt', 'must be an ISO-8601 timestamp')
  }
  if (
    typeof manifest.minimumSystemVersion === 'string' &&
    manifest.minimumSystemVersion.trim() &&
    !/^\d+(\.\d+){1,2}$/.test(manifest.minimumSystemVersion)
  ) {
    problem('minimumSystemVersion', 'must look like 14.0 or 14.0.1')
  }
  if (typeof manifest.version === 'string' && manifest.version.trim() && typeof manifest.file === 'string') {
    const expectedFile = `VibeCode2-${manifest.version}.dmg`
    if (manifest.file !== expectedFile) problem('file', `expected ${expectedFile}, got ${manifest.file}`)
  }
  if (typeof manifest.file === 'string' && (manifest.file !== basename(manifest.file) || manifest.file.includes('\\'))) {
    problem('file', 'must be a plain filename without path separators')
  }
  if (typeof manifest.url === 'string' && manifest.url.trim()) {
    try {
      const parsed = new URL(manifest.url)
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') problem('url', 'must use http(s)')
      else if (typeof manifest.file === 'string' && !parsed.pathname.endsWith(`/${manifest.file}`)) {
        problem('url', `path must end with /${manifest.file}`)
      }
    } catch {
      problem('url', 'must be a valid URL')
    }
  }
  if (!Number.isInteger(manifest.size) || manifest.size <= 0) problem('size', 'must be a positive integer')
  if (typeof manifest.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.sha256)) {
    problem('sha256', 'must be 64 lowercase hex characters')
  }
  if (typeof manifest.signing === 'string' && manifest.signing.trim()) {
    if (manifest.signing !== 'ad-hoc' && !/^developer-id:.+/.test(manifest.signing)) {
      problem('signing', 'must be "ad-hoc" or "developer-id:<identity>"')
    }
  }
  if (typeof manifest.notarized !== 'boolean') problem('notarized', 'must be a boolean')
  if (manifest.notarized === true && typeof manifest.signing === 'string' && manifest.signing === 'ad-hoc') {
    problem('notarized', 'cannot be true with ad-hoc signing')
  }
  return problems
}

/** Compare update-channel.json against latest-mac.json. */
export function verifyUpdateChannel(channel, manifest) {
  const problems = []
  const problem = (field, message) => problems.push({ field, message })
  if (!channel || typeof channel !== 'object' || Array.isArray(channel)) {
    problem('update-channel', 'must be a JSON object')
    return problems
  }
  const fields = ['version', 'channel', 'file', 'size', 'sha256', 'signing', 'notarized']
  for (const field of fields) {
    if (manifest && channel[field] !== manifest[field]) {
      problem(`update-channel.${field}`, `expected ${JSON.stringify(manifest[field])}, got ${JSON.stringify(channel[field])}`)
    }
  }
  if (!Array.isArray(channel.history) || channel.history.length === 0) {
    problem('update-channel.history', 'must be a non-empty history array')
  } else if (
    manifest &&
    !channel.history.some(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        entry.version === manifest.version &&
        entry.sha256 === manifest.sha256
    )
  ) {
    problem('update-channel.history', 'must include an entry matching manifest version + sha256')
  }
  return problems
}

function excerpt(result) {
  const text = `${result?.stderr ?? ''}\n${result?.stdout ?? ''}\n${result?.error ?? ''}`.trim()
  return text.split('\n').slice(0, 4).join(' | ').slice(0, 600)
}

/**
 * Verify a dist directory. Pure enough for tests: pass `run` to stub codesign/xcrun.
 * Returns { ok, distDir, checks: [{ id, status: 'pass'|'fail'|'warn', detail }], summary }.
 */
export async function verifyPackage(options = {}) {
  const distDir = resolve(options.distDir ?? DEFAULT_DIST)
  const run = options.run ?? defaultRun
  const expectedVersion = options.expectedVersion ?? null
  const requireNotarized = options.requireNotarized === true
  const checks = []
  const add = (id, status, detail) => checks.push({ id, status, detail })

  const finish = () => {
    const summary = {
      passed: checks.filter((check) => check.status === 'pass').length,
      failed: checks.filter((check) => check.status === 'fail').length,
      warnings: checks.filter((check) => check.status === 'warn').length
    }
    return { ok: summary.failed === 0, distDir, checks, summary }
  }

  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    add('dist', 'fail', `dist directory not found at ${distDir}; run npm run package first or pass --dist <path>`)
    return finish()
  }
  add('dist', 'pass', distDir)

  const appPath = join(distDir, 'VibeCode2.app')
  const executable = join(appPath, 'Contents', 'MacOS', 'Electron')
  const appResources = join(appPath, 'Contents', 'Resources')
  const appDir = join(appResources, 'app')
  const appPackageFile = join(appDir, 'package.json')
  const appMain = join(appDir, 'out', 'main', 'index.js')
  const sidecar = join(appResources, 'sidecar', 'vibecode2-headless')

  const appExists = existsSync(appPath) && statSync(appPath).isDirectory()
  add('app-bundle', appExists ? 'pass' : 'fail', appExists ? appPath : `missing app bundle: ${appPath}`)
  const executableOk = existsSync(executable) && statSync(executable).isFile() && (statSync(executable).mode & 0o111) !== 0
  add(
    'app-executable',
    executableOk ? 'pass' : 'fail',
    executableOk ? 'Contents/MacOS/Electron present and executable' : `missing or non-executable: ${executable}`
  )

  let appPkg = null
  if (existsSync(appPackageFile)) {
    try {
      appPkg = JSON.parse(readFileSync(appPackageFile, 'utf8'))
      const mainOk = appPkg?.main === './out/main/index.js' && existsSync(appMain)
      const nameOk = appPkg?.name === 'vibecode2'
      if (mainOk && nameOk) {
        add('app-package', 'pass', `name=vibecode2 version=${String(appPkg.version ?? '?')} main=./out/main/index.js`)
      } else {
        add('app-package', 'fail', `unexpected app package.json (name=${String(appPkg?.name)}, main=${String(appPkg?.main)}, out/main/index.js ${existsSync(appMain) ? 'present' : 'missing'})`)
      }
    } catch (error) {
      add('app-package', 'fail', `invalid app package.json: ${String(error?.message ?? error)}`)
    }
  } else {
    add('app-package', 'fail', `missing: ${appPackageFile}`)
  }

  if (!existsSync(sidecar)) {
    add('sidecar', 'fail', `missing bundled sidecar: ${sidecar}`)
  } else {
    const info = statSync(sidecar)
    const executableBit = info.isFile() && (info.mode & 0o111) !== 0
    if (!info.isFile()) add('sidecar', 'fail', `not a regular file: ${sidecar}`)
    else if (info.size === 0) add('sidecar', 'fail', `empty bundled sidecar: ${sidecar}`)
    else if (!executableBit) add('sidecar', 'fail', `bundled sidecar is not executable (mode ${(info.mode & 0o777).toString(8)}): ${sidecar}`)
    else add('sidecar', 'pass', `${info.size} bytes, executable mode ${(info.mode & 0o777).toString(8)}`)
  }

  // Manifest.
  const manifestFile = join(distDir, 'latest-mac.json')
  let manifest = null
  if (!existsSync(manifestFile)) {
    add('manifest', 'fail', `missing update manifest: ${manifestFile}`)
  } else {
    try {
      manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
      add('manifest', 'pass', manifestFile)
    } catch (error) {
      add('manifest', 'fail', `invalid JSON in ${manifestFile}: ${String(error?.message ?? error)}`)
    }
  }
  if (manifest) {
    const problems = verifyManifest(manifest, { expectedVersion })
    if (problems.length === 0) {
      add('manifest-fields', 'pass', 'version, channel, releasedAt, url, file, size, sha256, signing, notarized valid')
    } else {
      add('manifest-fields', 'fail', problems.map((entry) => `${entry.field}: ${entry.message}`).join('; '))
    }
    if (appPkg && typeof appPkg.version === 'string' && typeof manifest.version === 'string') {
      add(
        'app-package-version',
        appPkg.version === manifest.version ? 'pass' : 'fail',
        appPkg.version === manifest.version
          ? `app package.json version matches manifest (${manifest.version})`
          : `app package.json version ${appPkg.version} != manifest ${manifest.version}`
      )
    }
  }

  // DMG + sha256/size consistency.
  const expectedFile =
    manifest && typeof manifest.version === 'string' && manifest.version.trim()
      ? `VibeCode2-${manifest.version}.dmg`
      : expectedVersion
        ? `VibeCode2-${expectedVersion}.dmg`
        : null
  const manifestFileField = manifest && typeof manifest.file === 'string' ? manifest.file : null
  const dmgFile = manifestFileField && manifestFileField === basename(manifestFileField)
    ? join(distDir, manifestFileField)
    : expectedFile
      ? join(distDir, expectedFile)
      : null
  let dmgExists = false
  if (!dmgFile) {
    add('dmg', 'fail', 'cannot determine DMG filename from manifest or repo version')
  } else if (!existsSync(dmgFile) || !statSync(dmgFile).isFile()) {
    add('dmg', 'fail', `missing DMG: ${dmgFile}`)
  } else {
    dmgExists = true
    const dmgStat = statSync(dmgFile)
    add('dmg', 'pass', `${dmgFile} (${dmgStat.size} bytes)`)
    if (manifest) {
      if (Number.isInteger(manifest.size)) {
        const sizeOk = dmgStat.size === manifest.size
        add(
          'dmg-size',
          sizeOk ? 'pass' : 'fail',
          sizeOk ? `size matches manifest (${dmgStat.size} bytes)` : `manifest size ${manifest.size} != actual ${dmgStat.size} bytes`
        )
      }
      if (typeof manifest.sha256 === 'string' && /^[0-9a-f]{64}$/.test(manifest.sha256)) {
        try {
          const actualSha = await sha256File(dmgFile)
          const shaOk = actualSha === manifest.sha256
          add(
            'dmg-sha256',
            shaOk ? 'pass' : 'fail',
            shaOk ? `sha256 matches manifest (${actualSha})` : `manifest sha256 ${manifest.sha256} != actual ${actualSha}`
          )
        } catch (error) {
          add('dmg-sha256', 'fail', `could not hash ${dmgFile}: ${String(error?.message ?? error)}`)
        }
      }
    }
  }

  // App signature + identity consistency.
  if (appExists) {
    const verify = run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])
    add(
      'app-signature',
      verify.ok ? 'pass' : 'fail',
      verify.ok ? 'codesign --verify --deep --strict passed' : `codesign verify failed: ${excerpt(verify)}`
    )
    const info = run('/usr/bin/codesign', ['-dv', '--verbose=4', appPath])
    const actualKind = classifyCodesignInfo(`${info.stdout ?? ''}\n${info.stderr ?? ''}`)
    add(
      'app-signing-identity',
      actualKind === 'unknown' ? 'warn' : 'pass',
      actualKind === 'unknown' ? `could not classify signature: ${excerpt(info)}` : actualKind
    )
    if (manifest && typeof manifest.signing === 'string') {
      const expectedKind = manifest.signing === 'ad-hoc' ? 'ad-hoc' : manifest.signing.startsWith('developer-id:') ? 'developer-id' : 'unknown'
      if (expectedKind !== 'unknown' && actualKind !== 'unknown') {
        const consistent = expectedKind === actualKind
        add(
          'signing-consistency',
          consistent ? 'pass' : 'fail',
          consistent
            ? `manifest signing (${manifest.signing}) matches actual signature (${actualKind})`
            : `manifest claims ${manifest.signing} but app signature is ${actualKind}`
        )
      }
      if (manifest.signing.startsWith('developer-id:')) {
        const identity = manifest.signing.slice('developer-id:'.length)
        const combined = `${info.stdout ?? ''}\n${info.stderr ?? ''}`
        const identitySeen = actualKind === 'developer-id' && combined.includes(identity)
        add(
          'signing-identity',
          identitySeen ? 'pass' : 'fail',
          identitySeen ? `codesign authority matches ${identity}` : `manifest identity ${identity} not found in codesign authority (${excerpt(info)})`
        )
      }
    }
  } else {
    add('app-signature', 'fail', 'app bundle missing; cannot verify signature')
  }

  // DMG signature (package.mjs signs the DMG too).
  if (dmgExists && dmgFile) {
    const verify = run('/usr/bin/codesign', ['--verify', dmgFile])
    add(
      'dmg-signature',
      verify.ok ? 'pass' : 'fail',
      verify.ok ? 'codesign --verify passed for DMG' : `DMG codesign verify failed: ${excerpt(verify)}`
    )
  }

  // Notarization is opt-in; never required unless explicitly asked.
  if (manifest && typeof manifest.notarized === 'boolean') {
    if (manifest.notarized) {
      const staple = run('/usr/bin/xcrun', ['stapler', 'validate', appPath])
      add(
        'notarization',
        staple.ok ? 'pass' : 'fail',
        staple.ok ? 'notarized and stapler ticket valid' : `manifest claims notarized but stapler validate failed: ${excerpt(staple)}`
      )
    } else if (requireNotarized) {
      add('notarization', 'fail', 'manifest says notarized=false and --require-notarized was requested')
    } else {
      add('notarization', 'pass', 'not notarized (opt-in; set VIBECODE2_NOTARIZE=1 with Developer ID credentials)')
    }
  }

  // Update channel manifest (optional older builds warn, inconsistent current builds fail).
  const channelFile = join(distDir, 'update-channel.json')
  if (!existsSync(channelFile)) {
    add('update-channel', 'warn', `missing optional ${channelFile}`)
  } else if (manifest) {
    try {
      const channel = JSON.parse(readFileSync(channelFile, 'utf8'))
      const problems = verifyUpdateChannel(channel, manifest)
      if (problems.length === 0) add('update-channel', 'pass', 'matches latest-mac.json and history')
      else add('update-channel', 'fail', problems.map((entry) => `${entry.field}: ${entry.message}`).join('; '))
    } catch (error) {
      add('update-channel', 'fail', `invalid JSON in ${channelFile}: ${String(error?.message ?? error)}`)
    }
  }

  return finish()
}

/** Human-readable report lines. */
export function formatVerifyReport(report) {
  const lines = [`VIBECODE2_VERIFY ${report.distDir}`]
  for (const check of report.checks) {
    const label = check.status === 'pass' ? 'PASS' : check.status === 'fail' ? 'FAIL' : 'WARN'
    lines.push(`  ${label} ${check.id}: ${check.detail}`)
  }
  const { passed, failed, warnings } = report.summary
  lines.push(`VIBECODE2_VERIFY ${report.ok ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed, ${warnings} warnings)`)
  return lines.join('\n')
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) {
  let args
  try {
    args = parseVerifyArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`VIBECODE2_VERIFY FAIL — ${String(error?.message ?? error)}`)
    process.exit(2)
  }
  if (args.help) {
    console.log(
      [
        'Usage: node scripts/verify-package.mjs [--dist <dir>] [--json] [--require-notarized]',
        '',
        'Checks dist/VibeCode2.app signature, bundled sidecar, latest-mac.json fields,',
        'update-channel.json consistency and the DMG size/sha256 against the actual file.',
        'No network or Apple Developer credentials required; notarization is opt-in.'
      ].join('\n')
    )
    process.exit(0)
  }
  let expectedVersion = null
  try {
    expectedVersion = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).version ?? null
  } catch {
    // Verification still works without a readable repo package.json.
  }
  const report = await verifyPackage({
    distDir: args.dist ?? process.env.VIBECODE2_DIST ?? DEFAULT_DIST,
    expectedVersion,
    requireNotarized: args.requireNotarized
  })
  if (args.json) console.log(JSON.stringify(report, null, 2))
  else console.log(formatVerifyReport(report))
  process.exit(report.ok ? 0 : 1)
}
