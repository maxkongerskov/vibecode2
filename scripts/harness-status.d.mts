import type { VerifyReport, RunResult } from './verify-package.mjs'

export interface StatusArgs {
  dist: string | null
  store: string | null
  json: boolean
  verify: boolean
  help: boolean
}

export interface StoreSummary {
  path: string
  exists: boolean
  sessions?: number | null
  projects?: number | null
  conversations?: number | null
  hasApiKeys?: boolean
  hasRemoteConfig?: boolean
  hasEngineHome?: boolean
}

export interface HarnessStatus {
  app: string
  version: string | null
  generatedAt: string
  runtime: { node: string; platform: string; arch: string }
  repo: { path: string; git: { branch: string | null; commit: string | null; dirty: boolean | null } }
  artifacts: {
    outMain: boolean
    sidecarDebug: { exists: boolean; bytes?: number }
    sidecarRelease: { exists: boolean; bytes?: number }
    distApp: boolean
    distManifest: boolean
  }
  dist: {
    path: string
    packageVerify:
      | { skipped: true; reason: string }
      | {
          skipped: false
          ok: boolean
          summary: VerifyReport['summary']
          failures: Array<{ id: string; status: string; detail: string }>
        }
  }
  store: StoreSummary
  localOnly: boolean
}

export function parseStatusArgs(argv?: string[]): StatusArgs
export function summarizeStoreDir(storeDir: string): StoreSummary
export function collectStatus(options?: {
  repoRoot?: string
  distDir?: string
  storeDir?: string
  verify?: boolean
  run?: (command: string, args: string[], options?: Record<string, unknown>) => RunResult
}): Promise<HarnessStatus>
export function formatStatus(status: HarnessStatus): string
