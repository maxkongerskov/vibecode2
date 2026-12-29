#!/usr/bin/env node
// Local-only harness/ops status report (no network, no secrets):
// repo/build artifacts, sidecar binary, dist package verification summary and store counts.
// Usage: node scripts/harness-status.mjs [--dist <dir>] [--store <dir>] [--json] [--no-verify]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { defaultRun, verifyPackage } from './verify-package.mjs'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))

export function parseStatusArgs(argv = []) {
  const result = { dist: null, store: null, json: false, verify: true, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = () => {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`)
      index += 1
      return value
    }
    if (arg === '--dist') result.dist = next()
    else if (arg.startsWith('--dist=')) result.dist = arg.slice('--dist='.length)
    else if (arg === '--store') result.store = next()
    else if (arg.startsWith('--store=')) result.store = arg.slice('--store='.length)
    else if (arg === '--json') result.json = true
    else if (arg === '--no-verify') result.verify = false
    else if (arg === '--help' || arg === '-h') result.help = true
    else throw new Error(`Unknown option: ${arg}`)
  }
  return result
}

/** Read-only store summary. Never reads api-keys.json or remote tokens, only counts. */
export function summarizeStoreDir(storeDir) {
  if (!existsSync(storeDir) || !statSync(storeDir).isDirectory()) {
    return { path: storeDir, exists: false }
  }
  const countCollection = (name, key) => {
    try {
      const parsed = JSON.parse(readFileSync(join(storeDir, name), 'utf8'))
      return Array.isArray(parsed?.[key]) ? parsed[key].length : null
    } catch {
      return null
    }
  }
  let conversations = null
  try {
    conversations = readdirSync(join(storeDir, 'conversations')).filter((name) => name.endsWith('.json')).length
  } catch {
    conversations = null
  }
  return {
    path: storeDir,
    exists: true,
    sessions: countCollection('sessions.json', 'sessions'),
    projects: countCollection('projects.json', 'projects'),
    conversations,
    hasApiKeys: existsSync(join(storeDir, 'api-keys.json')),
    hasRemoteConfig: existsSync(join(storeDir, 'remote.json')),
    hasEngineHome: existsSync(join(storeDir, 'engine'))
  }
}

export async function collectStatus(options = {}) {
  const root = resolve(options.repoRoot ?? repoRoot)
  const distDir = resolve(options.distDir ?? process.env.VIBECODE2_DIST ?? join(root, 'dist'))
  const storeDir = resolve(
    options.storeDir ?? process.env.VIBECODE2_STORE_DIR ?? join(homedir(), 'Library', 'Application Support', 'VibeCode2')
  )
  const run = options.run ?? defaultRun
  const shouldVerify = options.verify !== false

  let version = null
  try {
    version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version ?? null
  } catch {
    version = null
  }

  const git = { branch: null, commit: null, dirty: null }
  const branchResult = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root })
  if (branchResult.ok) git.branch = branchResult.stdout.trim() || null
  const commitResult = run('git', ['rev-parse', '--short', 'HEAD'], { cwd: root })
  if (commitResult.ok) git.commit = commitResult.stdout.trim() || null
  const statusResult = run('git', ['status', '--porcelain'], { cwd: root })
  if (statusResult.ok) git.dirty = statusResult.stdout.trim().length > 0

  const artifact = (file) => {
    if (!existsSync(file)) return { exists: false }
    const info = statSync(file)
    return { exists: true, bytes: info.size }
  }
  const sidecarDebug = join(root, 'sidecar', '.build', 'debug', 'vibecode2-headless')
  const sidecarRelease = join(root, 'sidecar', '.build', 'release', 'vibecode2-headless')
  const artifacts = {
    outMain: existsSync(join(root, 'out', 'main', 'index.js')),
    sidecarDebug: artifact(sidecarDebug),
    sidecarRelease: artifact(sidecarRelease),
    distApp: existsSync(join(distDir, 'VibeCode2.app')),
    distManifest: existsSync(join(distDir, 'latest-mac.json'))
  }

  let packageSummary = { skipped: true, reason: 'dist directory missing' }
  if (existsSync(distDir)) {
    if (shouldVerify) {
      const report = await verifyPackage({ distDir, run, expectedVersion: version })
      packageSummary = {
        skipped: false,
        ok: report.ok,
        summary: report.summary,
        failures: report.checks.filter((check) => check.status !== 'pass').map((check) => ({
          id: check.id,
          status: check.status,
          detail: check.detail
        }))
      }
    } else {
      packageSummary = { skipped: true, reason: '--no-verify' }
    }
  }

  return {
    app: 'VibeCode2',
    version,
    generatedAt: new Date().toISOString(),
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    repo: { path: root, git },
    artifacts,
    dist: { path: distDir, packageVerify: packageSummary },
    store: summarizeStoreDir(storeDir),
    localOnly: true
  }
}

export function formatStatus(status) {
  const lines = [`VIBECODE2_STATUS ${status.app} ${status.version ?? '?'} (${status.generatedAt})`]
  lines.push(`  runtime: node ${status.runtime.node} ${status.runtime.platform}/${status.runtime.arch}`)
  lines.push(
    `  repo: ${status.repo.path} branch=${status.repo.git.branch ?? '?'} commit=${status.repo.git.commit ?? '?'} dirty=${status.repo.git.dirty ?? '?'}`
  )
  lines.push(`  out/main: ${status.artifacts.outMain ? 'present' : 'missing'}`)
  lines.push(
    `  sidecar debug: ${status.artifacts.sidecarDebug.exists ? `${status.artifacts.sidecarDebug.bytes} bytes` : 'missing'}; release: ${
      status.artifacts.sidecarRelease.exists ? `${status.artifacts.sidecarRelease.bytes} bytes` : 'missing'
    }`
  )
  lines.push(`  dist: ${status.dist.path} app=${status.artifacts.distApp ? 'present' : 'missing'} manifest=${status.artifacts.distManifest ? 'present' : 'missing'}`)
  const pv = status.dist.packageVerify
  if (pv.skipped) lines.push(`  dist verify: skipped (${pv.reason})`)
  else {
    lines.push(
      `  dist verify: ${pv.ok ? 'PASS' : 'FAIL'} (${pv.summary.passed} passed, ${pv.summary.failed} failed, ${pv.summary.warnings} warnings)`
    )
    for (const failure of pv.failures) lines.push(`    ${failure.status.toUpperCase()} ${failure.id}: ${failure.detail}`)
  }
  const store = status.store
  if (!store.exists) lines.push(`  store: ${store.path} (not created yet)`)
  else {
    lines.push(
      `  store: ${store.path} sessions=${store.sessions ?? '?'} projects=${store.projects ?? '?'} conversations=${store.conversations ?? '?'} apiKeys=${store.hasApiKeys} remote=${store.hasRemoteConfig}`
    )
  }
  return lines.join('\n')
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) {
  try {
    const args = parseStatusArgs(process.argv.slice(2))
    if (args.help) {
      console.log(
        [
          'Usage: node scripts/harness-status.mjs [--dist <dir>] [--store <dir>] [--json] [--no-verify]',
          '',
          'Local-only status report: repo/build artifacts, sidecar binaries, dist verification summary and store counts.',
          'Read-only; no network; never prints tokens, API keys or chat content.'
        ].join('\n')
      )
      process.exit(0)
    }
    const status = await collectStatus({
      distDir: args.dist ?? undefined,
      storeDir: args.store ?? undefined,
      verify: args.verify
    })
    if (args.json) console.log(JSON.stringify(status, null, 2))
    else console.log(formatStatus(status))
    process.exit(0)
  } catch (error) {
    console.error(`VIBECODE2_STATUS FAIL — ${String(error?.message ?? error)}`)
    process.exit(2)
  }
}
