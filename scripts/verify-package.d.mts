export interface RunResult {
  ok: boolean
  stdout: string
  stderr: string
  error: string | null
}

export interface VerifyArgs {
  dist: string | null
  json: boolean
  requireNotarized: boolean
  help: boolean
}

export interface ManifestProblem {
  field: string
  message: string
}

export interface VerifyCheck {
  id: string
  status: 'pass' | 'fail' | 'warn'
  detail: string
}

export interface VerifyReport {
  ok: boolean
  distDir: string
  checks: VerifyCheck[]
  summary: { passed: number; failed: number; warnings: number }
}

export const DEFAULT_DIST: string
export function parseVerifyArgs(argv?: string[]): VerifyArgs
export function defaultRun(command: string, args: string[], options?: Record<string, unknown>): RunResult
export function sha256File(file: string): Promise<string>
export function classifyCodesignInfo(text: string): 'ad-hoc' | 'developer-id' | 'unsigned' | 'unknown'
export function verifyManifest(manifest: unknown, options?: { expectedVersion?: string | null }): ManifestProblem[]
export function verifyUpdateChannel(channel: unknown, manifest: Record<string, unknown>): ManifestProblem[]
export function verifyPackage(options?: {
  distDir?: string
  run?: (command: string, args: string[]) => RunResult
  expectedVersion?: string | null
  requireNotarized?: boolean
}): Promise<VerifyReport>
export function formatVerifyReport(report: VerifyReport): string
