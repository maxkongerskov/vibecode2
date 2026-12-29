import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createWorktree,
  revertWorktreeFile,
  reviewWorktree,
  worktreeBranch,
  worktreeDir,
  type WorktreeHandle
} from '@modules/projects'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vibecode2-revert-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  })
}

describe('review file revert', () => {
  it('reverts a modified file and removes a new file in a worktree', async () => {
    const base = tempDir()
    const repo = join(base, 'repo')
    const store = join(base, 'store')
    execFileSync('git', ['init', '-q', repo], { encoding: 'utf8' })
    git(repo, ['config', 'user.email', 'test@example.com'])
    git(repo, ['config', 'user.name', 'Test User'])
    writeFileSync(join(repo, 'a.txt'), 'base\n')
    git(repo, ['add', '-A'])
    git(repo, ['commit', '-q', '-m', 'init'])

    const worktreesRoot = join(store, 'worktrees')
    const dir = worktreeDir(worktreesRoot, 'p-1', 's-1')
    const branch = worktreeBranch('s-1')
    const created = await createWorktree({ gitRoot: repo, dir, branch, worktreesRoot })
    if (!created.ok) throw new Error(created.error ?? 'create failed')
    const handle: WorktreeHandle = { gitRoot: repo, dir, branch, worktreesRoot, base: created.base ?? 'HEAD' }

    writeFileSync(join(dir, 'a.txt'), 'changed\n')
    writeFileSync(join(dir, 'new.txt'), 'new\n')
    const before = await reviewWorktree(handle)
    expect(before.ok).toBe(true)
    expect(before.files.map((file) => file.path)).toEqual(['a.txt', 'new.txt'])

    expect(await revertWorktreeFile(handle, 'a.txt')).toMatchObject({ ok: true })
    expect(git(dir, ['show', 'HEAD:a.txt']).trim()).toBe('base')
    expect(existsSync(join(dir, 'a.txt'))).toBe(true)
    expect(await revertWorktreeFile(handle, 'new.txt')).toMatchObject({ ok: true })
    expect(existsSync(join(dir, 'new.txt'))).toBe(false)
    expect(await revertWorktreeFile(handle, '../outside.txt')).toMatchObject({ ok: false })

    const after = await reviewWorktree(handle)
    expect(after.ok).toBe(true)
    expect(after.files).toEqual([])
  })
})
