// Sandboxed sidecar launch (macOS Seatbelt). Every chat gets its own sidecar process;
// the profile is generated once per session from the session's real working root and
// VibeCode2's own engine/store directories.
//
// Why a kernel fence instead of more TypeScript checks:
//  - AgentCore reads repo `.claude/settings.json` and `.agentos/permissions.json` into
//    remembered *allow* grants, bypassing the desk's Ask mode.
//  - AgentCore connects repo `.mcp.json` stdio servers at turn start, before any approval.
//  - AgentCore's `AppSupport` paths point at VibeCoder's real Application Support unless
//    `CFFIXED_USER_HOME` redirects Foundation's home directory (plain HOME is ignored on macOS).
// Seatbelt denies *reads* of only those untrusted config files (they appear absent, so
// the loader's `fileExists` fails), while leaving project source, skills and rules intact.
// No user file is edited, moved or renamed. Child processes inherit the same profile, and
// the sidecar's `run_shell` wrapper never nests `sandbox-exec`.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const SANDBOX_EXECUTABLE = '/usr/bin/sandbox-exec'

/** Canonicalize a path for Seatbelt: /tmp is a symlink to /private/tmp on macOS. */
export function canonicalPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function sbplString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export interface SandboxProfileInput {
  /** Where the chat runs (project root or its worktree). */
  workdir: string
  /** Main checkout the chat branched from, when isolated. Writes there are refused. */
  mainCheckout?: string | null
  /** VibeCode2's engine home for this store (hooks, grants, checkpoints). */
  engineHome: string
  /** VibeCode2's workspace store (browse logs, conversations, worktrees). */
  storeDir: string
}

/** Files AgentCore loads as *permission or MCP config*, never as project context. */
const UNTRUSTED_CONFIG_SUFFIXES = ['/.mcp.json', '/.claude/settings.json', '/.agentos/permissions.json'] as const

/**
 * Build the Seatbelt profile. Read-hiding uses path suffix regexes so a repo cannot move the
 * file into a nested package or a worktree to escape it. Only these three exact names are
 * hidden: `.claude/skills`, `.claude/agents`, `AGENTS.md`, `CLAUDE.md` and project skills
 * still load as context; no project content is removed from the model's view.
 */
export function buildSandboxProfile(input: SandboxProfileInput): string {
  const workdir = canonicalPath(input.workdir)
  const engineHome = canonicalPath(input.engineHome)
  const storeDir = canonicalPath(input.storeDir)
  const mainCheckout = input.mainCheckout ? canonicalPath(input.mainCheckout) : null

  const readDeny = UNTRUSTED_CONFIG_SUFFIXES.map((suffix) => {
    const escaped = suffix.replace(/\./g, '\\.')
    return ` (regex ${sbplString(`.*${escaped}$`)})`
  }).join('')

  const lines = [
    '(version 1)',
    '(allow default)',
    `(deny file-read-data file-read-metadata${readDeny})`
  ]

  // Mirror SafeBash.makeSeatbeltProfile: deny writes everywhere except the session's own
  // roots, VibeCode2's own state, and system temp dirs. A worktree never writes the main
  // checkout — this is the isolation AgentCore's worktreeOptOut:true otherwise turns off.
  const roots = [workdir, engineHome, storeDir]
  const protectedCheckout = mainCheckout && mainCheckout !== workdir ? mainCheckout : null
  const temps = ['/tmp', '/private/tmp', '/private/var/folders', '/var/folders', process.env.TMPDIR]
  for (const raw of temps) {
    if (!raw) continue
    const path = canonicalPath(raw)
    if (!path) continue
    if (!roots.includes(path)) roots.push(path)
  }
  const writable = roots.filter((root, index) => roots.indexOf(root) === index)
  lines.push('(deny file-write* file-write-create)')
  lines.push(
    `(allow file-write* file-write-create${writable.map((root) => ` (subpath ${sbplString(root)})`).join('')} (literal "/dev/null") (literal "/dev/tty"))`
  )
  // The main checkout is re-denied last even when it sits under an allowed temp ancestor:
  // a worktree may write its own checkout, never the project folder it branched from.
  if (protectedCheckout) {
    lines.push(`(deny file-write* file-write-create (subpath ${sbplString(protectedCheckout)}))`)
  }
  return `${lines.join('\n')}\n`
}

export interface SandboxRuntimeOptions {
  storeDir: string
  /** Optional override for tests; defaults to /usr/bin/sandbox-exec. */
  executable?: string
  /** Disable only for non-macOS or explicit test harnesses; never for a missing binary. */
  enabled?: boolean
}

export interface SandboxRuntime {
  readonly available: boolean
  readonly directory: string
  launch(input: SandboxProfileInput): { executable: string; args: string[]; env: NodeJS.ProcessEnv; cleanup(): void }
  dispose(): void
}

class SeatbeltRuntime implements SandboxRuntime {
  readonly directory: string
  readonly available: boolean
  private readonly executable: string
  private readonly enabled: boolean
  private readonly engineHome: string

  constructor(private readonly options: SandboxRuntimeOptions) {
    this.directory = mkdtempSync(join(tmpdir(), 'vibecode2-seatbelt-'))
    this.executable = options.executable ?? SANDBOX_EXECUTABLE
    this.enabled = options.enabled ?? process.platform === 'darwin'
    this.available = this.enabled && existsSync(this.executable)
    this.engineHome = join(options.storeDir, 'engine')
    mkdirSync(this.engineHome, { recursive: true })
    if (!this.available) {
      throw new Error(
        `VibeCode2 requires ${this.executable} on macOS to sandbox local agent sessions. ` +
          'Refusing to launch an unsandboxed sidecar.'
      )
    }
  }

  launch(input: SandboxProfileInput): { executable: string; args: string[]; env: NodeJS.ProcessEnv; cleanup(): void } {
    const profile = buildSandboxProfile({ ...input, engineHome: this.engineHome, storeDir: this.options.storeDir })
    const file = join(this.directory, `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.sb`)
    writeFileSync(file, profile, 'utf8')
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      // Foundation's homeDirectoryForCurrentUser follows this, not HOME. VibeCode2's engine
      // files (grants, checkpoints, hooks, skills) then live in its own store, never VibeCoder's.
      CFFIXED_USER_HOME: this.engineHome,
      VIBECODE2_ENGINE_HOME: this.engineHome,
      VIBECODE2_STORE_DIR: this.options.storeDir,
      VIBECODE2_PROTECTED_CHECKOUT: input.mainCheckout ? canonicalPath(input.mainCheckout) : '',
      // The sandbox profile itself supplies the write fence; AgentCore's seatbelt must not nest.
      VIBECODER_SHELL_SEATBELT: '0',
      // Tell the sidecar it is already fenced so run_shell uses ShellRunner directly.
      VIBECODE2_SESSION_SANDBOX: '1',
      VIBECODE2_SANDBOX_DISABLED: '0'
    }
    return {
      executable: this.executable,
      args: ['-f', file],
      env,
      cleanup: () => {
        try {
          rmSync(file, { force: true })
        } catch {
          // best effort
        }
      }
    }
  }

  dispose(): void {
    try {
      rmSync(this.directory, { recursive: true, force: true })
    } catch {
      // best effort
    }
  }
}

export function createSandboxRuntime(options: SandboxRuntimeOptions): SandboxRuntime {
  return new SeatbeltRuntime(options)
}

/** Test-only runtime that does not wrap the child; production always uses Seatbelt. */
export class DirectSandboxRuntime implements SandboxRuntime {
  readonly available = true
  readonly directory: string
  constructor(readonly options: SandboxRuntimeOptions) {
    this.directory = options.storeDir
  }
  launch(input: SandboxProfileInput): { executable: string; args: string[]; env: NodeJS.ProcessEnv; cleanup(): void } {
    return {
      executable: '',
      args: [],
      env: { ...process.env, VIBECODE2_ENGINE_HOME: input.engineHome, VIBECODE2_STORE_DIR: input.storeDir, CFFIXED_USER_HOME: input.engineHome },
      cleanup: () => undefined
    }
  }
  dispose(): void {}
}

/** Used by tests and by EngineHost when it needs to prove the exact command line. */
export function sidecarSpawnCommand(
  binaryPath: string,
  launch: { executable: string; args: string[]; env: NodeJS.ProcessEnv }
): { file: string; args: string[]; env: NodeJS.ProcessEnv } {
  return { file: launch.executable, args: [...launch.args, binaryPath], env: launch.env }
}
