#!/usr/bin/env node
// Phase-11 packaging: assemble a self-contained VibeCode2.app from the repository's own
// Electron template, out/ build and release sidecar binary; ad-hoc sign locally, or sign
// with a Developer ID SHA-1 identity when VIBECODE2_SIGN_IDENTITY is supplied; notarize
// only when credentials exist; build the DMG and an update manifest (no electron-updater
// dependency). Prints exactly what it did and what needs credentials.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'
import { formatVerifyReport, verifyPackage } from './verify-package.mjs'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
const version = pkg.version
const dist = join(repoRoot, 'dist')
const appPath = join(dist, 'VibeCode2.app')
const build = join(repoRoot, 'build')
const log = (message) => console.log(`[package] ${message}`)
const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: repoRoot, encoding: 'utf8', stdio: options.quiet ? 'pipe' : 'inherit', ...options })

// 1. Build main/preload/renderer.
log('electron-vite build')
run('npx', ['electron-vite', 'build'])

// 2. Release sidecar binary.
log('swift build -c release --package-path sidecar')
run('swift', ['build', '-c', 'release', '--package-path', 'sidecar'])
const sidecarRelease = join(repoRoot, 'sidecar', '.build', 'release', 'vibecode2-headless')
if (!existsSync(sidecarRelease)) throw new Error(`release sidecar missing: ${sidecarRelease}`)

// 3. Assemble .app from the locally installed Electron template.
const templateApp = dirname(dirname(dirname(electronPath))) // …/Electron.app
if (!existsSync(templateApp)) throw new Error(`Electron template app not found: ${templateApp}`)
rmSync(appPath, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
cpSync(templateApp, appPath, { recursive: true, verbatimSymlinks: true })
const resources = join(appPath, 'Contents', 'Resources')
for (const leftover of ['default_app.asar']) rmSync(join(resources, leftover), { force: true })
const appDir = join(resources, 'app')
mkdirSync(appDir, { recursive: true })
cpSync(join(repoRoot, 'out'), join(appDir, 'out'), { recursive: true })
writeFileSync(
  join(appDir, 'package.json'),
  `${JSON.stringify(
    {
      name: 'vibecode2',
      productName: 'VibeCode2',
      version,
      description: pkg.description,
      private: true,
      main: './out/main/index.js',
      author: pkg.author,
      license: pkg.license
    },
    null,
    2
  )}\n`
)
// Background colour probe reads the design tokens from the app path when available.
const tokensDir = join(appDir, 'src', 'modules', 'design-system')
mkdirSync(tokensDir, { recursive: true })
cpSync(join(repoRoot, 'src', 'modules', 'design-system', 'tokens.css'), join(tokensDir, 'tokens.css'))
// Release sidecar next to app resources.
mkdirSync(join(resources, 'sidecar'), { recursive: true })
cpSync(sidecarRelease, join(resources, 'sidecar', 'vibecode2-headless'))
chmodSync(join(resources, 'sidecar', 'vibecode2-headless'), 0o755)
cpSync(join(repoRoot, 'LICENSE'), join(appDir, 'LICENSE'))

// 4. Info.plist identity.
const plist = join(appPath, 'Contents', 'Info.plist')
const plutil = (key, value) => {
  try {
    run('/usr/bin/plutil', ['-replace', key, '-string', String(value), plist], { quiet: true })
  } catch {
    run('/usr/bin/plutil', ['-insert', key, '-string', String(value), plist], { quiet: true })
  }
}
plutil('CFBundleIdentifier', 'dev.max.vibecode2')
plutil('CFBundleName', 'VibeCode2')
plutil('CFBundleDisplayName', 'VibeCode2')
plutil('CFBundleShortVersionString', version)
plutil('CFBundleVersion', '1')
plutil('LSApplicationCategoryType', 'public.app-category.developer-tools')
plutil('LSMinimumSystemVersion', '14.0')

// 5. Entitlements + signing.
mkdirSync(build, { recursive: true })
const entitlements = join(build, 'entitlements.plist')
writeFileSync(
  entitlements,
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
  <key>com.apple.security.cs.allow-dyld-environment-variables</key><true/>
  <key>com.apple.security.cs.disable-library-validation</key><true/>
</dict></plist>
`
)
try {
  run('/usr/bin/xattr', ['-cr', appPath], { quiet: true })
} catch {
  // best effort
}
const requestedIdentity = process.env.VIBECODE2_SIGN_IDENTITY?.trim() ?? ''
let signing = 'ad-hoc'
if (requestedIdentity) {
  const identities = run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { quiet: true })
  if (!identities.toLowerCase().includes(requestedIdentity.toLowerCase())) {
    throw new Error(
      `VIBECODE2_SIGN_IDENTITY ${requestedIdentity} was not found in the keychain (security find-identity -v -p codesigning).`
    )
  }
  log(`codesign with Developer ID identity ${requestedIdentity}`)
  run('/usr/bin/codesign', [
    '--force',
    '--deep',
    '--options',
    'runtime',
    '--timestamp',
    '--entitlements',
    entitlements,
    '--sign',
    requestedIdentity,
    appPath
  ])
  signing = `developer-id:${requestedIdentity}`
} else {
  log('codesign ad-hoc (no Developer ID identity supplied; local verification only)')
  run('/usr/bin/codesign', ['--force', '--deep', '--entitlements', entitlements, '--sign', '-', appPath])
}
run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])

// 6. Notarization only with explicit credentials.
let notarized = false
const credentialsReady = Boolean(process.env.APPLE_ID && process.env.APPLE_TEAM_ID && process.env.APPLE_APP_PASSWORD)
if (process.env.VIBECODE2_NOTARIZE === '1' && credentialsReady && signing.startsWith('developer-id:')) {
  log('notarytool submit --wait')
  const zip = join(dist, `VibeCode2-${version}-notarize.zip`)
  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', appPath, zip])
  run('/usr/bin/xcrun', [
    'notarytool',
    'submit',
    zip,
    '--wait',
    '--apple-id',
    process.env.APPLE_ID,
    '--team-id',
    process.env.APPLE_TEAM_ID,
    '--password',
    process.env.APPLE_APP_PASSWORD
  ])
  run('/usr/bin/xcrun', ['stapler', 'staple', appPath])
  notarized = true
} else if (process.env.VIBECODE2_NOTARIZE === '1') {
  log(
    'notarization skipped: needs VIBECODE2_SIGN_IDENTITY (Developer ID) plus APPLE_ID, APPLE_TEAM_ID and APPLE_APP_PASSWORD'
  )
} else {
  log('notarization not requested (set VIBECODE2_NOTARIZE=1 with Developer ID + Apple credentials to submit)')
}

// 7. DMG.
const dmg = join(dist, `VibeCode2-${version}.dmg`)
const staging = join(build, 'dmg-staging')
rmSync(staging, { recursive: true, force: true })
mkdirSync(staging, { recursive: true })
cpSync(appPath, join(staging, 'VibeCode2.app'), { recursive: true, verbatimSymlinks: true })
symlinkSync('/Applications', join(staging, 'Applications'))
rmSync(dmg, { force: true })
log('hdiutil create DMG')
run('/usr/bin/hdiutil', ['create', '-volname', 'VibeCode2', '-srcfolder', staging, '-ov', '-format', 'UDZO', dmg])
run('/usr/bin/codesign', ['--force', '--sign', signing.startsWith('developer-id:') ? signing.slice('developer-id:'.length) : '-', dmg])

// 8. Update manifest/channel (native; no electron-updater dependency).
const dmgBytes = readFileSync(dmg)
const manifest = {
  version,
  channel: 'stable',
  releasedAt: new Date().toISOString(),
  minimumSystemVersion: '14.0',
  url: `https://example.invalid/vibecode2/releases/v${version}/VibeCode2-${version}.dmg`,
  file: `VibeCode2-${version}.dmg`,
  size: statSync(dmg).size,
  sha256: createHash('sha256').update(dmgBytes).digest('hex'),
  signing,
  notarized,
  notes: 'Phase 11 packaging build: sidecar release bundled, metadata, DMG and update manifest.'
}
writeFileSync(join(dist, 'latest-mac.json'), `${JSON.stringify(manifest, null, 2)}\n`)
writeFileSync(join(dist, 'update-channel.json'), `${JSON.stringify({ ...manifest, history: [{ version, releasedAt: manifest.releasedAt, sha256: manifest.sha256 }] }, null, 2)}\n`)

const report = {
  app: appPath,
  sidecar: join(resources, 'sidecar', 'vibecode2-headless'),
  sidecarBytes: statSync(join(resources, 'sidecar', 'vibecode2-headless')).size,
  version,
  signing,
  notarized,
  dmg,
  dmgBytes: statSync(dmg).size,
  sha256: manifest.sha256,
  manifest: join(dist, 'latest-mac.json'),
  updateChannel: join(dist, 'update-channel.json'),
  builtAt: manifest.releasedAt
}
writeFileSync(join(dist, 'package-report.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log(`VIBECODE2_PACKAGE ${JSON.stringify(report)}`)

// Optional post-package verification: `npm run package -- --verify` (or VIBECODE2_VERIFY_PACKAGE=1).
const verifyAfter =
  process.argv.includes('--verify') || process.env.VIBECODE2_VERIFY_PACKAGE === '1'
if (verifyAfter) {
  const result = await verifyPackage({ distDir: dist, expectedVersion: version, requireNotarized: notarized })
  console.log(formatVerifyReport(result))
  if (!result.ok) {
    console.error('[package] verification failed; see VIBECODE2_VERIFY report above')
    process.exit(1)
  }
}
