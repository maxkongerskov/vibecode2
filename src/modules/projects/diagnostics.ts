// Project diagnostics + verify loop (main): run the project's TypeScript compiler check
// and return structured problems for the Problems panel. Fast, local, bounded.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const TIMEOUT_MS = 20_000
const MAX_OUTPUT = 2 * 1024 * 1024
const MAX_DIAGNOSTICS = 200

export interface ProjectDiagnostic {
  file: string
  line: number
  column?: number
  severity: 'error' | 'warning' | 'info'
  message: string
  source: string
}

export interface DiagnosticsReport {
  ok: boolean
  command: string | null
  diagnostics: ProjectDiagnostic[]
  error?: string
  durationMs: number
  truncated?: boolean
}

const TSC_LINE = /^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.*)$/

/** Parse `tsc --pretty false` output into structured diagnostics (relative to projectRoot). */
export function parseTscOutput(output: string, projectRoot: string): ProjectDiagnostic[] {
  const root = resolve(projectRoot)
  const diagnostics: ProjectDiagnostic[] = []
  const seen = new Set<string>()
  for (const rawLine of output.split('\n')) {
    const line = rawLine.trimEnd()
    const match = TSC_LINE.exec(line)
    if (!match) continue
    const abs = resolve(match[1]!)
    const rel = relative(root, abs).split(sep).join('/')
    const diagnostic: ProjectDiagnostic = {
      file: rel && !rel.startsWith('..') ? rel : match[1]!,
      line: Number(match[2]),
      column: Number(match[3]),
      severity: match[4] === 'warning' ? 'warning' : 'error',
      message: match[6]!.trim(),
      source: match[5]!
    }
    const key = `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}:${diagnostic.message}`
    if (seen.has(key)) continue
    seen.add(key)
    diagnostics.push(diagnostic)
    if (diagnostics.length >= MAX_DIAGNOSTICS) break
  }
  return diagnostics
}

function localTsc(projectRoot: string): string | null {
  const bin = join(projectRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc')
  return existsSync(bin) ? bin : null
}

export async function runProjectDiagnostics(projectRoot: string): Promise<DiagnosticsReport> {
  const root = resolve(projectRoot)
  const started = Date.now()
  const tsconfig = join(root, 'tsconfig.json')
  const tsc = localTsc(root)
  if (!existsSync(tsconfig) || !tsc) {
    return {
      ok: true,
      command: null,
      diagnostics: [],
      durationMs: Date.now() - started,
      ...(existsSync(tsconfig) && !tsc
        ? { error: 'TypeScript is not installed in this project (node_modules/.bin/tsc).' }
        : {})
    }
  }
  try {
    await run(tsc, ['--noEmit', '--pretty', 'false', '--incremental', 'false'], {
      cwd: root,
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT,
      env: { ...process.env, FORCE_COLOR: '0' }
    })
    return { ok: true, command: 'tsc --noEmit', diagnostics: [], durationMs: Date.now() - started }
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; killed?: boolean; message?: string }
    const output = `${failure.stdout ?? ''}\n${failure.stderr ?? ''}`
    const diagnostics = parseTscOutput(output, root)
    if (diagnostics.length > 0) return { ok: true, command: 'tsc --noEmit', diagnostics, durationMs: Date.now() - started }
    if (failure.killed) {
      return { ok: false, command: 'tsc --noEmit', diagnostics: [], error: 'TypeScript check timed out.', durationMs: Date.now() - started }
    }
    return {
      ok: false,
      command: 'tsc --noEmit',
      diagnostics: [],
      error: (failure.message ?? 'TypeScript check failed').slice(0, 300),
      durationMs: Date.now() - started
    }
  }
}
