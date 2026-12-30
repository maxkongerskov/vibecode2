// Git worktrees for project isolation (PLAN Phase 6 — Projects): a session gets its own
// checkout and branch under the store's worktrees directory, the review sheet shows its
// diff, and merge/discard settle it. Every command is execFile('git', args) — no shell,
// no interpolation — and every path handed to git is checked to live under the store's
// worktrees root, so a stale or forged record can never make main remove anything else.
import { execFile } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { WorktreeActionResult, WorktreeFileChange, WorktreeReview } from './types'

const GIT_TIMEOUT_MS = 20_000
const MAX_DIFF_CHARS = 300_000
const BRANCH_PREFIX = 'vibecode2/'
// The sidecar writes its checkpoint metadata into a `.vibecoder/` folder inside the
// working directory. That is engine bookkeeping, not the user's work: reviews, status
// checks and merges skip it (top-level only), so a merge never commits sidecar state
// into the project and the review sheet shows only what the model actually changed.
const SIDECAR_STATE_PATHSPEC = ':(exclude,top).vibecoder'
const SIDECAR_STATE_DIR = '.vibecoder'
const USER_CHANGES: string[] = ['--', '.', SIDECAR_STATE_PATHSPEC]

interface GitResult {
  ok: boolean
  stdout: string
  stderr: string
  missing?: boolean
}

function runGit(cwd: string, args: string[], extraEnv: Record<string, string> = {}): Promise<GitResult> {
  return new Promise((resolvePromise) => {
    execFile(
      'git',
      ['-C', cwd, ...args],
      {
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          LC_ALL: 'C',
          GIT_OPTIONAL_LOCKS: '0',
          GIT_EDITOR: 'true',
          GIT_MERGE_AUTOEDIT: 'no',
          ...extraEnv
        }
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({ ok: true, stdout: String(stdout), stderr: String(stderr) })
          return
        }
        const code = (error as NodeJS.ErrnoException).code
        resolvePromise({
          ok: false,
          stdout: String(stdout),
          stderr: String(stderr) || error.message,
          missing: code === 'ENOENT'
        })
      }
    )
  })
}

function detail(result: GitResult): string {
  const text = (result.stderr || result.stdout).trim()
  const firstLine = text.split('\n').find((line) => line.trim().length > 0) ?? 'git failed'
  return firstLine.trim().slice(0, 240)
}

export interface ProjectInspection {
  ok: boolean
  error?: string
  gitRoot: string | null
  branch: string | null
}

/** Is this folder a directory, and if so is it inside a git work tree (and on what branch)? */
export async function inspectProject(root: string): Promise<ProjectInspection> {
  let info
  try {
    info = await stat(root)
  } catch {
    return { ok: false, error: 'That folder does not exist.', gitRoot: null, branch: null }
  }
  if (!info.isDirectory()) return { ok: false, error: 'That path is not a folder.', gitRoot: null, branch: null }
  const top = await runGit(root, ['rev-parse', '--show-toplevel'])
  if (!top.ok) {
    // Not a work tree — a perfectly good plain folder.
    if (top.missing) return { ok: true, gitRoot: null, branch: null }
    return { ok: true, gitRoot: null, branch: null }
  }
  const gitRoot = top.stdout.trim()
  if (!gitRoot) return { ok: true, gitRoot: null, branch: null }
  const head = await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const raw = head.ok ? head.stdout.trim() : ''
  const branch = raw && raw !== 'HEAD' ? raw : null
  return { ok: true, gitRoot, branch }
}

/** True when `child` resolves inside `parent` (both normalised, no symlink games). */
export function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..')
}

/** A git-safe session slug: letters, digits, `_` and `-` only (no `..`, no trailing `.lock`). */
export function worktreeSlug(sessionId: string): string {
  const slug = sessionId.replace(/[^A-Za-z0-9_-]/g, '-').replace(/^-+/, '')
  return slug.length > 0 ? slug.slice(0, 100) : 'session'
}

export function worktreeBranch(sessionId: string): string {
  return `${BRANCH_PREFIX}${worktreeSlug(sessionId)}`
}

/** The checkout folder for a session's worktree: <worktreesRoot>/<projectId>/<sessionId>. */
export function worktreeDir(worktreesRoot: string, projectId: string, sessionId: string): string {
  return join(worktreesRoot, projectId, sessionId)
}

export interface CreateWorktreeInput {
  gitRoot: string
  dir: string
  branch: string
  worktreesRoot: string
}

export interface CreateWorktreeResult {
  ok: boolean
  error?: string
  base?: string
}

/**
 * Branch a session's worktree off the project's current HEAD:
 *   git worktree add -b vibecode2/<session> <dir> <base>
 */
const SHARED_DEPENDENCY_DIRS = ['node_modules', '.venv', 'venv'] as const

/**
 * Make a fresh worktree runnable without asking the human or model to diagnose
 * ignored dependencies. Link dependency directories that the main checkout
 * already owns and git ignores in the worktree; never fail worktree creation
 * because a link could not be made.
 */
export async function prepareWorktreeDependencies(mainCheckout: string, dir: string): Promise<string[]> {
  if (resolve(mainCheckout) === resolve(dir) || !existsSync(dir)) return []
  const linked: string[] = []
  for (const name of SHARED_DEPENDENCY_DIRS) {
    const source = join(mainCheckout, name)
    const target = join(dir, name)
    if (existsSync(target) || !existsSync(source)) continue
    try {
      if (!statSync(source).isDirectory()) continue
      const ignored = await runGit(dir, ['check-ignore', '-q', `${name}/`])
      if (!ignored.ok) continue
      symlinkSync(source, target, 'dir')
      // A directory pattern like `node_modules/` does not match a symlink; tell this
      // worktree's local exclude file so the linked dependency never enters review/diff.
      const exclude = await runGit(dir, ['rev-parse', '--git-path', 'info/exclude'])
      if (exclude.ok) {
        const excludeFile = resolve(dir, exclude.stdout.trim())
        const existing = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf8') : ''
        if (!existing.split(/\r?\n/).some((line) => line.trim() === name)) {
          mkdirSync(dirname(excludeFile), { recursive: true })
          appendFileSync(excludeFile, `${existing && !existing.endsWith('\n') ? '\n' : ''}${name}\n`)
        }
      }
      linked.push(name)
    } catch {
      // Best effort: an uncopyable dependency directory must not block the worktree.
    }
  }
  return linked
}

export async function createWorktree(input: CreateWorktreeInput): Promise<CreateWorktreeResult> {
  if (!isInside(input.worktreesRoot, input.dir)) return { ok: false, error: 'Worktree path is outside the store.' }
  if (!input.branch.startsWith(BRANCH_PREFIX)) return { ok: false, error: 'Worktree branch must start with vibecode2/.' }
  const validRef = await runGit(input.gitRoot, ['check-ref-format', '--branch', input.branch])
  if (!validRef.ok) return { ok: false, error: 'That branch name is not valid for git.' }
  if (existsSync(input.dir)) return { ok: false, error: 'A worktree for this session already exists.' }

  const hasHead = await runGit(input.gitRoot, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  if (!hasHead.ok) return { ok: false, error: 'The project has no commits yet — make an initial commit first.' }

  const existingBranch = await runGit(input.gitRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${input.branch}`])
  if (existingBranch.ok) return { ok: false, error: `Branch ${input.branch} already exists.` }

  const baseRef = await runGit(input.gitRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const base = baseRef.ok && baseRef.stdout.trim() && baseRef.stdout.trim() !== 'HEAD' ? baseRef.stdout.trim() : null
  const startPoint = base ?? 'HEAD'

  mkdirSync(join(input.dir, '..'), { recursive: true })
  const added = await runGit(input.gitRoot, ['worktree', 'add', '-b', input.branch, input.dir, startPoint])
  if (!added.ok) return { ok: false, error: `Could not create the worktree — ${detail(added)}` }
  await prepareWorktreeDependencies(input.gitRoot, input.dir)
  const resolvedBase = await runGit(input.dir, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const baseName = base ?? (resolvedBase.ok ? resolvedBase.stdout.trim() : startPoint)
  return { ok: true, base: baseName || startPoint }
}

export interface WorktreeHandle {
  gitRoot: string
  dir: string
  branch: string
  worktreesRoot: string
  base: string
}

function validateHandle(handle: WorktreeHandle): string | null {
  if (!isInside(handle.worktreesRoot, handle.dir)) return 'Worktree path is outside the store.'
  if (!handle.branch.startsWith(BRANCH_PREFIX)) return 'Worktree branch must start with vibecode2/.'
  if (!existsSync(handle.dir)) return 'The worktree folder is missing.'
  return null
}

function numstatLines(text: string): Map<string, { additions: number; deletions: number }> {
  const out = new Map<string, { additions: number; deletions: number }>()
  for (const record of text.split('\0')) {
    if (!record) continue
    const firstTab = record.indexOf('\t')
    const secondTab = firstTab === -1 ? -1 : record.indexOf('\t', firstTab + 1)
    if (firstTab === -1 || secondTab === -1) continue
    const added = record.slice(0, firstTab)
    const deleted = record.slice(firstTab + 1, secondTab)
    const path = record.slice(secondTab + 1)
    if (!path) continue
    out.set(path, {
      additions: added === '-' ? 0 : Number.parseInt(added, 10) || 0,
      deletions: deleted === '-' ? 0 : Number.parseInt(deleted, 10) || 0
    })
  }
  return out
}

function nameStatusLines(text: string): Map<string, string> {
  const out = new Map<string, string>()
  const tokens = text.split('\0')
  for (let index = 0; index + 1 < tokens.length; index += 2) {
    const status = tokens[index] ?? ''
    const path = tokens[index + 1] ?? ''
    if (!path) continue
    // Renames/copies carry both old and new path (status, old, new) in -z output.
    if (status.startsWith('R') || status.startsWith('C')) {
      const next = tokens[index + 2] ?? ''
      if (next) {
        out.set(next, status.trim() || 'M')
        index += 1
      } else {
        out.set(path, status.trim() || 'M')
      }
    } else {
      out.set(path, status.trim() || 'M')
    }
  }
  return out
}

/** What changed in the worktree since its base: files, +/- totals and the unified diff. */
export async function reviewWorktree(handle: WorktreeHandle): Promise<WorktreeReview> {
  const problem = validateHandle(handle)
  if (problem) return { ok: false, error: problem, files: [], additions: 0, deletions: 0, diff: '' }

  // Read the diff through a disposable copy of the index so viewing changes never
  // touches the user's real index. Intent-to-add only on that copy makes new files visible.
  const indexPathResult = await runGit(handle.dir, ['rev-parse', '--git-path', 'index'])
  const indexRelative = indexPathResult.ok ? indexPathResult.stdout.trim() : ''
  const realIndex = indexRelative ? resolve(handle.dir, indexRelative) : resolve(handle.dir, '.git/index')
  const tempIndexDir = mkdtempSync(join(tmpdir(), 'vibecode2-review-index-'))
  const tempIndex = join(tempIndexDir, 'index')
  const env: Record<string, string> = { GIT_INDEX_FILE: tempIndex }
  try {
    if (existsSync(realIndex)) copyFileSync(realIndex, tempIndex)
    const intent = await runGit(handle.dir, ['add', '--intent-to-add', '--all', ...USER_CHANGES], env)
    if (!intent.ok) {
      return { ok: false, error: `Could not inspect the worktree — ${detail(intent)}`, files: [], additions: 0, deletions: 0, diff: '' }
    }
    const [diff, numstat, nameStatus, head] = await Promise.all([
      runGit(handle.dir, ['diff', 'HEAD', '--no-color', '--no-ext-diff', '--unified=3', ...USER_CHANGES], env),
      runGit(handle.dir, ['diff', 'HEAD', '--numstat', '-z', ...USER_CHANGES], env),
      runGit(handle.dir, ['diff', 'HEAD', '--name-status', '-z', ...USER_CHANGES], env),
      runGit(handle.dir, ['rev-parse', '--short', 'HEAD'])
    ])
    if (!diff.ok) {
      return { ok: false, error: `Could not read the diff — ${detail(diff)}`, files: [], additions: 0, deletions: 0, diff: '' }
    }
    const stats = numstatLines(numstat.ok ? numstat.stdout : '')
    const statuses = nameStatusLines(nameStatus.ok ? nameStatus.stdout : '')
    const paths = new Set<string>([...stats.keys(), ...statuses.keys()])
    const files: WorktreeFileChange[] = []
    let additions = 0
    let deletions = 0
    for (const path of [...paths].sort()) {
      const stat = stats.get(path) ?? { additions: 0, deletions: 0 }
      files.push({ path, status: statuses.get(path) ?? 'M', additions: stat.additions, deletions: stat.deletions })
      additions += stat.additions
      deletions += stat.deletions
    }
    const text = diff.stdout
    const truncated = text.length > MAX_DIFF_CHARS
    return {
      ok: true,
      branch: handle.branch,
      base: handle.base,
      head: head.ok ? head.stdout.trim() : undefined,
      files,
      additions,
      deletions,
      diff: truncated ? text.slice(0, MAX_DIFF_CHARS) : text,
      ...(truncated ? { truncated: true } : {})
    }
  } finally {
    rmSync(tempIndexDir, { recursive: true, force: true })
  }
}

/** Commit identity flags only when git has no user configured (fresh machines, smokes). */
async function identityArgs(dir: string): Promise<string[]> {
  const email = await runGit(dir, ['config', 'user.email'])
  if (email.ok && email.stdout.trim().length > 0) return []
  return ['-c', 'user.name=VibeCode2', '-c', 'user.email=vibecode2@localhost']
}

/**
 * Merge the worktree branch into the project's current branch (DIRECTION/PLAN: review
 * sheet → merge). Uncommitted worktree changes are committed on the session branch first;
 * a conflicting merge is aborted so the project folder is left exactly as it was.
 */
export async function mergeWorktree(handle: WorktreeHandle, message: string): Promise<WorktreeActionResult> {
  const problem = validateHandle(handle)
  if (problem) return { ok: false, error: problem }

  const status = await runGit(handle.dir, ['status', '--porcelain', ...USER_CHANGES])
  if (!status.ok) return { ok: false, error: `Could not read the worktree status — ${detail(status)}` }
  const dirty = status.stdout.trim().length > 0
  let committed = false
  if (dirty) {
    const add = await runGit(handle.dir, ['add', '--all', ...USER_CHANGES])
    if (!add.ok) return { ok: false, error: `Could not stage the worktree changes — ${detail(add)}` }
    // Earlier reviews may have marked sidecar files intent-to-add; drop them from the
    // index unless the project itself already tracks that folder.
    const tracked = await runGit(handle.dir, ['ls-tree', '-r', '--name-only', 'HEAD', '--', SIDECAR_STATE_DIR])
    if (tracked.ok && tracked.stdout.trim().length === 0) {
      await runGit(handle.dir, ['reset', '-q', 'HEAD', '--', SIDECAR_STATE_DIR])
    }
    const identity = await identityArgs(handle.dir)
    const commit = await runGit(handle.dir, [...identity, 'commit', '--no-verify', '-m', message])
    if (!commit.ok) return { ok: false, error: `Could not commit the worktree changes — ${detail(commit)}` }
    committed = true
  }

  const identity = await identityArgs(handle.gitRoot)
  const merge = await runGit(handle.gitRoot, [...identity, 'merge', '--no-ff', '--no-edit', '--no-verify', '-m', message, handle.branch])
  if (!merge.ok) {
    await runGit(handle.gitRoot, ['merge', '--abort'])
    return { ok: false, error: `Merge stopped — ${detail(merge)}` }
  }

  const removed = await runGit(handle.gitRoot, ['worktree', 'remove', '--force', handle.dir])
  if (!removed.ok) return { ok: false, error: `Merged, but could not remove the worktree — ${detail(removed)}` }
  const deleted = await runGit(handle.gitRoot, ['branch', '-d', handle.branch])
  if (!deleted.ok) return { ok: false, error: `Merged, but could not delete the session branch — ${detail(deleted)}` }
  return { ok: true, detail: committed ? 'Committed the session branch and merged it.' : 'Merged the session branch.' }
}

/** Throw the worktree away: remove the checkout and force-delete the session branch. */
export async function discardWorktree(handle: WorktreeHandle): Promise<WorktreeActionResult> {
  const problem = validateHandle(handle)
  if (problem) return { ok: false, error: problem }
  const removed = await runGit(handle.gitRoot, ['worktree', 'remove', '--force', handle.dir])
  if (!removed.ok) return { ok: false, error: `Could not remove the worktree — ${detail(removed)}` }
  await runGit(handle.gitRoot, ['branch', '-D', handle.branch])
  await runGit(handle.gitRoot, ['worktree', 'prune'])
  return { ok: true, detail: 'Worktree discarded.' }
}


/** Revert one file in the worktree to its base HEAD state (new files are removed). */
export async function revertWorktreeFile(handle: WorktreeHandle, relativePath: string): Promise<WorktreeActionResult> {
  const problem = validateHandle(handle)
  if (problem) return { ok: false, error: problem }
  if (!relativePath || isAbsolute(relativePath) || relativePath.split(/[\\/]/).some((part) => part === '..' || part === '.vibecoder')) {
    return { ok: false, error: 'Invalid worktree file path.' }
  }
  const resolved = resolve(handle.dir, relativePath)
  if (!isInside(handle.dir, resolved)) return { ok: false, error: 'File is outside the worktree.' }
  const tracked = await runGit(handle.dir, ['cat-file', '-e', `HEAD:${relativePath}`])
  if (!tracked.ok) {
    // New untracked file: drop it from the index (if staged) and remove it from disk.
    await runGit(handle.dir, ['reset', '-q', 'HEAD', '--', relativePath])
    try {
      rmSync(resolved, { force: true })
    } catch {
      return { ok: false, error: 'Could not remove the new file.' }
    }
    return { ok: true, detail: `Reverted ${relativePath}.` }
  }
  const checkout = await runGit(handle.dir, ['checkout', 'HEAD', '--', relativePath])
  if (!checkout.ok) return { ok: false, error: `Could not revert ${relativePath} — ${detail(checkout)}` }
  return { ok: true, detail: `Reverted ${relativePath}.` }
}
/** Absolute real path for a bound folder (falls back to the lexical path). */
export function realDirectory(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
