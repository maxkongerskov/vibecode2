// Phase 6: the main-only projects module — defensive validation, the on-disk store,
// Markdown export and the git worktree operations (against real scratch repositories).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  API_KEY_MAX,
  WorkspaceStore,
  createWorktree,
  discardWorktree,
  exportFileName,
  inspectProject,
  isBackendKind,
  isInside,
  mergeWorktree,
  prepareWorktreeDependencies,
  renderConversationMarkdown,
  reviewWorktree,
  sanitizeApiKeysFile,
  sanitizeBackend,
  sanitizeConversation,
  sanitizeExportPath,
  sanitizeModesRaw,
  sanitizeProjectRoot,
  sanitizeSessionId,
  sanitizeSessionPut,
  sanitizeSettings,
  worktreeBranch,
  worktreeDir,
  type ProjectRecord,
  type SessionRecord,
  type WorktreeHandle
} from '@modules/projects'

const scratchDirs: string[] = []
const scratch = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  scratchDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  })
}

function makeRepo(): string {
  const root = scratch('vc2-repo-')
  git(root, ['init', '-q'])
  git(root, ['config', 'user.email', 'test@example.com'])
  git(root, ['config', 'user.name', 'Test User'])
  writeFileSync(join(root, 'README.md'), '# alpha\n\nfirst line\n')
  git(root, ['add', '-A'])
  git(root, ['commit', '-q', '-m', 'init'])
  return root
}

function sampleSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: 's-1',
    title: 'Fix the tests',
    projectId: 'p-1',
    projectRoot: '/Users/max/Projects/alpha',
    workdir: '/Users/max/Projects/alpha',
    worktree: null,
    backend: { kind: 'ollama', baseURL: 'http://127.0.0.1:11434/v1' },
    modelId: 'qwen3-8b',
    modes: { think: 'high', verbose: 'standard', focus: false, permission: 'build' },
    createdAt: 1000,
    updatedAt: 2000,
    preview: 'Fix the failing tests',
    turns: 1,
    ...overrides
  }
}

function sampleProject(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id: 'p-1',
    name: 'alpha',
    root: '/Users/max/Projects/alpha',
    gitRoot: '/Users/max/Projects/alpha',
    branch: 'main',
    isolateByDefault: true,
    createdAt: 1000,
    lastOpenedAt: 2000,
    ...overrides
  }
}

describe('projects validation', () => {
  it('accepts safe session ids and rejects path-shaped ones', () => {
    expect(sanitizeSessionId('s-abc_1.2')).toBe('s-abc_1.2')
    expect(sanitizeSessionId('')).toBeNull()
    expect(sanitizeSessionId('../escape')).toBeNull()
    expect(sanitizeSessionId('a/b')).toBeNull()
    expect(sanitizeSessionId('x'.repeat(200))).toBeNull()
  })

  it('requires absolute normalised project roots without NUL bytes', () => {
    expect(sanitizeProjectRoot('/Users/max/Projects/alpha/')).toBe('/Users/max/Projects/alpha')
    expect(sanitizeProjectRoot('relative/folder')).toBeNull()
    expect(sanitizeProjectRoot('/tmp/a\0b')).toBeNull()
  })

  it('sanitizes modes strings only when they parse to the four known fields', () => {
    const good = JSON.stringify({ think: 'high', verbose: 'verbose', focus: true, permission: 'plan' })
    expect(sanitizeModesRaw(good)).toBe(good)
    expect(sanitizeModesRaw('{"think":"turbo"}')).toBeNull()
    expect(sanitizeModesRaw('not json')).toBeNull()
  })

  it('sanitizes settings and export paths', () => {
    expect(sanitizeSettings({ backend: { kind: 'ollama' }, theme: 'dark' })).toEqual({
      backend: { kind: 'ollama' },
      theme: 'dark',
      fontScale: 'default',
      modelContext: {},
      sandbox: true,
      allowCloudProviders: false
    })
    expect(sanitizeSettings({ backend: { kind: 'ollama' }, theme: 'dark', fontScale: 'large' })).toMatchObject({
      fontScale: 'large'
    })
    expect(sanitizeSettings({ backend: { kind: 'ollama' }, theme: 'dark', fontScale: 'huge' })).toBeNull()
    // A stated context window is kept; an absent or absurd one is not.
    expect(
      sanitizeSettings({ backend: { kind: 'ollama' }, theme: 'dark', modelContext: { 'glm-4.7': 200_000 } })
    ).toMatchObject({ modelContext: { 'glm-4.7': 200_000 } })
    expect(sanitizeSettings({ backend: { kind: 'ollama' }, theme: 'dark', modelContext: { 'glm-4.7': 7 } })).toBeNull()
    expect(sanitizeSettings({ backend: { kind: 'cloud' }, theme: 'dark' })).toBeNull()
    expect(sanitizeSettings({ backend: { kind: 'ollama' }, theme: 'sepia' })).toBeNull()
    expect(sanitizeExportPath(undefined)).toBeUndefined()
    expect(sanitizeExportPath('/tmp/out.md')).toBe('/tmp/out.md')
    expect(sanitizeExportPath('relative.md')).toBeNull()
  })

  it('keeps valid queued attachment cards and rejects malformed ones', () => {
    const folder = { kind: 'folder' as const, name: 'Notes', path: '/Users/max/Desktop/Notes' }
    const good = sampleSession({
      queued: [{ id: 'q-1', text: 'inspect', createdAt: 1, displayText: 'inspect', attachments: [folder] }]
    })
    expect(sanitizeSessionPut({ record: good })?.record.queued?.[0]?.attachments).toEqual([folder])
    const bad = sampleSession({
      queued: [{ id: 'q-1', text: 'inspect', createdAt: 1, attachments: [{ kind: 'folder' as never, name: '' }] }]
    })
    expect(sanitizeSessionPut({ record: bad })).toBeNull()
  })

  it('rejects conversations whose block shape or id does not match the session', () => {
    const base = { version: 1, id: 's-1', savedAt: 5, blocks: [{ id: 't1-u1', kind: 'user', turnId: 't1', content: 'hi' }] }
    expect(sanitizeConversation(base, 's-1')).not.toBeNull()
    expect(sanitizeConversation({ ...base, id: 's-2' }, 's-1')).toBeNull()
    expect(sanitizeConversation({ ...base, blocks: [{ id: 'x', kind: 'mystery', turnId: 't1' }] })).toBeNull()
    expect(sanitizeConversation({ ...base, blocks: [{ id: '', kind: 'user', turnId: 't1' }] })).toBeNull()
    const put = sanitizeSessionPut({ record: sampleSession(), conversation: base })
    expect(put?.conversation?.blocks.length).toBe(1)
    expect(sanitizeSessionPut({ record: sampleSession(), conversation: { ...base, id: 'other' } })).toBeNull()
    expect(sanitizeSessionPut({ record: { ...sampleSession(), turns: -1 } })).toBeNull()
  })
})

describe('WorkspaceStore', () => {
  it('removes only the deleted chat’s private recovery data', () => {
    const root = scratch('vc2-recovery-')
    const store = new WorkspaceStore(root)
    const recovery = (id: string) => join(root, `recovery-${createHash('sha256').update(id).digest('hex')}`, 'turns')
    for (const id of ['a', 'b']) {
      mkdirSync(recovery(id), { recursive: true })
      writeFileSync(join(recovery(id), 'turn.snapshot.json'), '{}')
    }
    store.deleteConversation('a')
    expect(existsSync(recovery('a'))).toBe(false)
    expect(existsSync(recovery('b'))).toBe(true)
  })
  it('persists the queued attachment input independently of the visible cards', () => {
    const dir = scratch('vc2-queued-files-')
    const item = {
      id: 'follow-up', createdAt: 45, text: 'Review\n\nFILE_DATA_321', displayText: 'Review',
      attachments: [{ kind: 'file' as const, name: 'design.md' }, { kind: 'image' as const, name: 'design.png' }],
      images: [join(dir, 'design.png')]
    }
    new WorkspaceStore(dir).writeSessions([sampleSession({ queued: [item] })])
    const queued = new WorkspaceStore(dir).load().sessions[0]?.queued
    expect(queued).toEqual([item])
    expect(JSON.stringify(queued?.[0]?.attachments)).not.toContain('FILE_DATA_321')
  })

  it('round-trips projects, sessions, modes, settings and conversations', () => {
    const dir = scratch('vc2-store-')
    const store = new WorkspaceStore(dir)
    store.writeProjects([sampleProject()])
    store.writeSessions([sampleSession()])
    store.writeModes({ '/Users/max/Projects/alpha': '{"think":"low"}' })
    store.writeSettings({ backend: { kind: 'lmStudio', baseURL: 'http://127.0.0.1:1234/v1' }, theme: 'light', fontScale: 'large', modelContext: { 'glm-4.7': 200_000 }, sandbox: true, allowCloudProviders: false })
    store.writeConversation({
      version: 1,
      id: 's-1',
      savedAt: 42,
      blocks: [{ id: 't1-u1', kind: 'user', turnId: 't1', content: 'hello' }]
    })

    const reopened = new WorkspaceStore(dir)
    const snapshot = reopened.load()
    expect(snapshot.ok).toBe(true)
    expect(snapshot.storePath).toBe(dir)
    expect(snapshot.projects).toHaveLength(1)
    expect(snapshot.sessions[0]?.title).toBe('Fix the tests')
    expect(snapshot.modes).toEqual({ '/Users/max/Projects/alpha': '{"think":"low"}' })
    expect(snapshot.settings.theme).toBe('light')
    expect(reopened.readConversation('s-1')?.blocks).toHaveLength(1)
    expect(reopened.conversationFile('../bad')).toBeNull()
  })

  it('loads archived v1 files with safe defaults and tolerates malformed optional rows', () => {
    const dir = scratch('vc2-store-upgrade-')
    const projectRoot = join(dir, 'project')
    mkdirSync(projectRoot, { recursive: true })
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ version: 1, settings: { backend: { kind: 'lmStudio' }, theme: 'light', legacyKey: true } })
    )
    writeFileSync(
      join(dir, 'sessions.json'),
      JSON.stringify({
        version: 1,
        sessions: [
          {
            id: 's-legacy',
            title: 'Legacy chat',
            projectId: 'p-legacy',
            projectRoot,
            workdir: projectRoot,
            worktree: null,
            backend: { kind: 'ollama' },
            modelId: 'old-model',
            modes: { think: 'low', verbose: 'standard', focus: false, permission: 'build' },
            createdAt: 1,
            updatedAt: 2,
            legacyField: 'kept-out',
            preview: 'legacy',
            turns: 1
          }
        ]
      })
    )
    writeFileSync(
      join(dir, 'permissions.json'),
      JSON.stringify({ version: 1, projects: { [projectRoot]: [{ kind: 'ask', tool: 'run_shell' }] } })
    )
    writeFileSync(
      join(dir, 'blocked.json'),
      JSON.stringify({
        version: 1,
        entries: [
          {
            id: 'ok', timestamp: '2026-01-02T03:04:05Z', tool: 'run_shell', subject: 'touch x',
            reason: 'plan', outcome: 'denied', projectRoot
          },
          { broken: true }
        ]
      })
    )
    const store = new WorkspaceStore(dir)
    const snapshot = store.load()
    expect(snapshot.ok).toBe(true)
    expect(snapshot.settings).toMatchObject({ backend: { kind: 'lmStudio' }, theme: 'light', sandbox: true, allowCloudProviders: false })
    expect(snapshot.sessions).toHaveLength(1)
    expect(snapshot.sessions[0]).toMatchObject({ id: 's-legacy', title: 'Legacy chat', turns: 1 })
    expect(snapshot.permissionRules[projectRoot]).toEqual([{ kind: 'ask', tool: 'run_shell' }])
    expect(snapshot.blocked).toHaveLength(1)
    // Loading never mutates archived input files.
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).settings.legacyKey).toBe(true)
  })

  it('keeps JSON valid across interleaved store writers and leaves no temp files', () => {
    const dir = scratch('vc2-store-concurrent-')
    const first = new WorkspaceStore(dir)
    const second = new WorkspaceStore(dir)
    for (let index = 0; index < 12; index += 1) {
      const target = index % 2 === 0 ? first : second
      target.writeSettings({
        backend: { kind: 'ollama' },
        theme: index % 3 === 0 ? 'dark' : 'light',
        fontScale: 'default',
        modelContext: {},
        sandbox: true,
        allowCloudProviders: false
      })
    }
    const reopened = new WorkspaceStore(dir)
    expect(['light', 'dark']).toContain(reopened.readSettings().theme)
    const parsed = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { version: number }
    expect(parsed.version).toBe(1)
    const leftovers = readdirSync(dir).filter((name) => name.endsWith('.tmp'))
    expect(leftovers).toEqual([])
  })

  it('copies and deletes conversations and survives corrupt files', () => {
    const dir = scratch('vc2-store-')
    const store = new WorkspaceStore(dir)
    store.writeConversation({ version: 1, id: 's-1', savedAt: 1, blocks: [{ id: 'b1', kind: 'user', turnId: 't1', content: 'x' }] })
    expect(store.copyConversation('s-1', 's-2')).toBe(true)
    expect(store.copyConversation('s-1', 's-1')).toBe(false)
    expect(store.readConversation('s-2')?.blocks).toHaveLength(1)
    store.deleteConversation('s-2')
    expect(store.readConversation('s-2')).toBeNull()

    writeFileSync(join(dir, 'sessions.json'), '{ not json')
    writeFileSync(join(dir, 'projects.json'), JSON.stringify({ version: 1, projects: [{ bad: true }] }))
    const after = new WorkspaceStore(dir).load()
    expect(after.sessions).toEqual([])
    expect(after.projects).toEqual([])
    expect(after.settings).toEqual({ backend: { kind: 'ollama' }, theme: 'system', fontScale: 'default', modelContext: {}, sandbox: true, allowCloudProviders: false })
  })
})

describe('backend keys (api-keys.json)', () => {
  it('stores one key per backend in a user-only file, reports presence only, and forgets on null', () => {
    const dir = scratch('vc2-store-')
    const store = new WorkspaceStore(dir)
    expect(store.apiKeyKinds()).toEqual([])
    expect(store.setApiKey('unslothStudio', '  studio-key  ')).toBe(true)
    expect(store.setApiKey('lmStudio', 'lm-key')).toBe(true)

    const reopened = new WorkspaceStore(dir)
    expect(reopened.readApiKeys()).toEqual({ unslothStudio: 'studio-key', lmStudio: 'lm-key' })
    expect(reopened.apiKeyKinds().sort()).toEqual(['lmStudio', 'unslothStudio'])
    expect(statSync(reopened.apiKeysFile).mode & 0o777).toBe(0o600)
    expect(JSON.parse(readFileSync(reopened.apiKeysFile, 'utf8'))).toEqual({ unslothStudio: 'studio-key', lmStudio: 'lm-key' })

    expect(reopened.setApiKey('unslothStudio', null)).toBe(true)
    expect(new WorkspaceStore(dir).readApiKeys()).toEqual({ lmStudio: 'lm-key' })

    // The snapshot that reaches the renderer never carries a key.
    expect(JSON.stringify(reopened.load())).not.toContain('lm-key')
    // Keys are not a kind of setting: a backend record that carries one is rejected outright.
    expect(sanitizeBackend({ kind: 'unslothStudio', baseURL: 'http://127.0.0.1:8888/v1', apiKey: 'x' })).toBeNull()
    expect(sanitizeBackend({ kind: 'unslothStudio', baseURL: 'http://127.0.0.1:8888/v1' })).toEqual({
      kind: 'unslothStudio',
      baseURL: 'http://127.0.0.1:8888/v1'
    })
  })

  it('refuses blank, oversized and unknown-kind keys, and skips junk rows instead of the whole file', () => {
    const store = new WorkspaceStore(scratch('vc2-store-'))
    expect(store.setApiKey('custom', '   ')).toBe(false)
    expect(store.setApiKey('custom', 'x'.repeat(API_KEY_MAX + 1))).toBe(false)
    expect(store.setApiKey('nope' as never, 'key')).toBe(false)
    expect(existsSync(store.apiKeysFile)).toBe(false)

    expect(isBackendKind('omlx')).toBe(true)
    expect(isBackendKind('nope')).toBe(false)
    expect(
      sanitizeApiKeysFile({ custom: ' ok ', omlx: '', exo: 42, ollama: 'x'.repeat(API_KEY_MAX + 1), nope: 'key' })
    ).toEqual({ custom: 'ok' })
    expect(sanitizeApiKeysFile(null)).toEqual({})

    // A hand-mangled file degrades to "no keys", never to a crash.
    writeFileSync(store.apiKeysFile, '{ not json')
    expect(store.readApiKeys()).toEqual({})
    expect(store.apiKeyKinds()).toEqual([])
  })
})

describe('conversation export', () => {
  it('names files safely and renders every block kind to Markdown', () => {
    expect(exportFileName('Fix the bug!')).toBe('Fix-the-bug.md')
    expect(exportFileName('///')).toBe('session.md')
    const markdown = renderConversationMarkdown(
      sampleSession({
        worktree: {
          path: '/tmp/wt',
          branch: 'vibecode2/s-1',
          base: 'main',
          createdAt: 1
        }
      }),
      [
        { id: 'u1', kind: 'user', turnId: 't1', content: 'Please fix README' },
        { id: 'a1', kind: 'assistant', turnId: 't1', content: 'Done — edited README.' },
        { id: 'th1', kind: 'thinking', turnId: 't1', content: 'Check the heading', durationSeconds: 4 },
        { id: 'tl1', kind: 'tool', turnId: 't1', name: 'edit_file', state: 'ok', durationMs: 1200, resultContent: 'wrote README.md' },
        { id: 'f1', kind: 'footer', turnId: 't1', durationMs: 5200, promptTokens: 120, completionTokens: 30, tokPerSecond: 5.8, model: 'qwen3-8b' }
      ],
      { exportedAt: Date.UTC(2026, 11, 28, 9, 30), projectName: 'alpha' }
    )
    expect(markdown.startsWith('# Fix the tests')).toBe(true)
    expect(markdown).toContain('_alpha · qwen3-8b · 2026-12-28 09:30 UTC_')
    expect(markdown).toContain('_Worktree branch: `vibecode2/s-1` from `main`_')
    expect(markdown).toContain('## You')
    expect(markdown).toContain('Done — edited README.')
    expect(markdown).toContain('<summary>Thinking · 4s</summary>')
    expect(markdown).toContain('> Tool `edit_file` · ok · 1.2 s')
    expect(markdown).toContain('> wrote README.md')
    expect(markdown).toContain('_5.2 s · 120↑ 30↓ · 5.8 tok/s · qwen3-8b_')
    expect(markdown.endsWith('\n')).toBe(true)
    expect(markdown).not.toContain('undefined')
  })
})

describe('browse log store', () => {
  it('uses a hashed per-project filename, records newest first and clears', () => {
    const dir = scratch('vc2-browse-')
    const store = new WorkspaceStore(dir)
    const rootA = '/tmp/project a'
    const rootB = '/tmp/project-a'
    expect(store.browseLogPath(rootA)).not.toBe(store.browseLogPath(rootB))
    expect(store.browseLogPath(rootA)).toMatch(/p-[0-9a-f]{12}\.json$/)
    const base = {
      timestamp: new Date().toISOString(),
      projectRoot: rootA,
      url: 'https://example.org/page',
      host: 'example.org',
      title: 'Example',
      ok: true
    }
    expect(store.recordBrowse({ ...base, id: 'one' })).toBe(true)
    expect(store.recordBrowse({ ...base, id: 'two', ok: false, url: 'https://other.org/x', host: 'other.org', title: '' })).toBe(true)
    expect(store.readBrowse(rootA).map((entry) => entry.id)).toEqual(['two', 'one'])
    expect(store.clearBrowse(rootA)).toBe(true)
    expect(store.readBrowse(rootA)).toEqual([])
    expect(store.recordBrowse({ ...base, id: 'bad', url: 'javascript:alert(1)' })).toBe(false)
  })
})

describe('git worktrees', () => {
  it('inspects a git repo and a plain folder', async () => {
    const repo = makeRepo()
    const inspected = await inspectProject(repo)
    expect(inspected.ok).toBe(true)
    expect(inspected.gitRoot).toBe(realpathSync(repo))
    expect(inspected.branch).not.toBeNull()
    const plain = scratch('vc2-plain-')
    expect(await inspectProject(plain)).toEqual({ ok: true, gitRoot: null, branch: null })
    expect((await inspectProject(join(plain, 'missing'))).ok).toBe(false)
  })

  it('creates a worktree, reviews its diff and merges it back', async () => {
    const repo = makeRepo()
    const storeDir = scratch('vc2-store-')
    const worktreesRoot = join(storeDir, 'worktrees')
    const dir = worktreeDir(worktreesRoot, 'p-1', 's-1')
    const branch = worktreeBranch('s-1')
    expect(branch).toBe('vibecode2/s-1')
    expect(isInside(worktreesRoot, dir)).toBe(true)

    const created = await createWorktree({ gitRoot: repo, dir, branch, worktreesRoot })
    expect(created.ok).toBe(true)
    expect(existsSync(dir)).toBe(true)

    writeFileSync(join(dir, 'README.md'), '# alpha\n\nfirst line\nsecond line\n')
    writeFileSync(join(dir, 'notes.txt'), 'session notes\n')
    const handle: WorktreeHandle = { gitRoot: repo, dir, branch, worktreesRoot, base: created.base ?? 'HEAD' }

    const review = await reviewWorktree(handle)
    expect(review.ok).toBe(true)
    expect(review.files.map((file) => file.path)).toEqual(['README.md', 'notes.txt'])
    expect(review.files.find((file) => file.path === 'notes.txt')?.status).toBe('A')
    expect(review.additions).toBeGreaterThanOrEqual(2)
    expect(review.diff).toContain('diff --git a/notes.txt b/notes.txt')
    expect(review.diff).toContain('+session notes')
    expect(review.branch).toBe(branch)

    const merged = await mergeWorktree(handle, 'Merge VibeCode2 session: s-1')
    expect(merged.ok).toBe(true)
    expect(readFileSync(join(repo, 'notes.txt'), 'utf8')).toBe('session notes\n')
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toContain('second line')
    expect(existsSync(dir)).toBe(false)
    expect(git(repo, ['branch', '--list', branch]).trim()).toBe('')
    expect(git(repo, ['log', '-1', '--format=%s']).trim()).toBe('Merge VibeCode2 session: s-1')
    expect((await reviewWorktree(handle)).ok).toBe(false)
  })

  it('links ignored dependency directories from the main checkout into a worktree', async () => {
    const repo = makeRepo()
    mkdirSync(join(repo, 'node_modules', 'fixture-pkg'), { recursive: true })
    writeFileSync(join(repo, 'node_modules', 'fixture-pkg', 'index.js'), 'module.exports = 1\n')
    writeFileSync(join(repo, '.gitignore'), 'node_modules/\n')
    git(repo, ['add', '.gitignore'])
    git(repo, ['commit', '-q', '-m', 'ignore deps'])
    const worktreesRoot = join(scratch('vc2-store-'), 'worktrees')
    const dir = worktreeDir(worktreesRoot, 'p-1', 's-deps')
    const branch = worktreeBranch('s-deps')
    expect(await prepareWorktreeDependencies(repo, dir)).toEqual([])
    const created = await createWorktree({ gitRoot: repo, dir, branch, worktreesRoot })
    expect(created.ok).toBe(true)
    expect(lstatSync(join(dir, 'node_modules')).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(dir, 'node_modules', 'fixture-pkg', 'index.js'), 'utf8')).toBe('module.exports = 1\n')
    expect(git(dir, ['status', '--porcelain']).trim()).toBe('')
    expect(await prepareWorktreeDependencies(repo, dir)).toEqual([])
  })

  it('keeps sidecar checkpoint state out of the review and the merge', async () => {
    const repo = makeRepo()
    const worktreesRoot = join(scratch('vc2-store-'), 'worktrees')
    const dir = worktreeDir(worktreesRoot, 'p-1', 's-sidecar')
    const branch = worktreeBranch('s-sidecar')
    const created = await createWorktree({ gitRoot: repo, dir, branch, worktreesRoot })
    expect(created.ok).toBe(true)
    writeFileSync(join(dir, 'notes.txt'), 'session notes\n')
    mkdirSync(join(dir, '.vibecoder', 'checkpoints'), { recursive: true })
    writeFileSync(join(dir, '.vibecoder', 'checkpoints', 'one.json'), '{"files":[]}\n')
    const handle: WorktreeHandle = { gitRoot: repo, dir, branch, worktreesRoot, base: created.base ?? 'HEAD' }

    const review = await reviewWorktree(handle)
    expect(review.ok).toBe(true)
    expect(review.files.map((file) => file.path)).toEqual(['notes.txt'])
    expect(review.diff).not.toContain('.vibecoder')

    // An older review (before the exclusion) may have marked the folder intent-to-add.
    git(dir, ['add', '--intent-to-add', '--all'])
    const merged = await mergeWorktree(handle, 'Merge sidecar session')
    expect(merged.ok).toBe(true)
    expect(existsSync(join(repo, 'notes.txt'))).toBe(true)
    expect(existsSync(join(repo, '.vibecoder'))).toBe(false)
    expect(git(repo, ['ls-files', 'HEAD'])).not.toContain('.vibecoder')
  })

  it('discards a worktree without touching the project folder', async () => {
    const repo = makeRepo()
    const worktreesRoot = join(scratch('vc2-store-'), 'worktrees')
    const dir = worktreeDir(worktreesRoot, 'p-1', 's-2')
    const branch = worktreeBranch('s-2')
    const created = await createWorktree({ gitRoot: repo, dir, branch, worktreesRoot })
    expect(created.ok).toBe(true)
    writeFileSync(join(dir, 'scratch.txt'), 'throw me away\n')
    const discarded = await discardWorktree({ gitRoot: repo, dir, branch, worktreesRoot, base: created.base ?? 'HEAD' })
    expect(discarded.ok).toBe(true)
    expect(existsSync(dir)).toBe(false)
    expect(existsSync(join(repo, 'scratch.txt'))).toBe(false)
    expect(git(repo, ['branch', '--list', branch]).trim()).toBe('')
  })

  it('refuses paths outside the store, bad branches and duplicate worktrees', async () => {
    const repo = makeRepo()
    const worktreesRoot = join(scratch('vc2-store-'), 'worktrees')
    expect((await createWorktree({ gitRoot: repo, dir: repo, branch: 'vibecode2/s-1', worktreesRoot })).ok).toBe(false)
    const dir = worktreeDir(worktreesRoot, 'p-1', 's-1')
    expect((await createWorktree({ gitRoot: repo, dir, branch: 'main', worktreesRoot })).ok).toBe(false)
    expect((await createWorktree({ gitRoot: repo, dir, branch: 'vibecode2/s-1', worktreesRoot })).ok).toBe(true)
    expect((await createWorktree({ gitRoot: repo, dir, branch: 'vibecode2/s-1', worktreesRoot })).ok).toBe(false)
    // A forged handle pointing at the project itself must never be reviewed or removed.
    const forged: WorktreeHandle = { gitRoot: repo, dir: repo, branch: 'vibecode2/s-1', worktreesRoot, base: 'main' }
    expect((await reviewWorktree(forged)).ok).toBe(false)
    expect((await discardWorktree(forged)).ok).toBe(false)
    expect(existsSync(repo)).toBe(true)
  })

  it('aborts a conflicting merge and leaves the project folder as it was', async () => {
    const repo = makeRepo()
    const worktreesRoot = join(scratch('vc2-store-'), 'worktrees')
    const dir = worktreeDir(worktreesRoot, 'p-1', 's-3')
    const branch = worktreeBranch('s-3')
    const created = await createWorktree({ gitRoot: repo, dir, branch, worktreesRoot })
    expect(created.ok).toBe(true)
    writeFileSync(join(dir, 'README.md'), '# alpha\n\nCHANGED IN WORKTREE\n')
    writeFileSync(join(repo, 'README.md'), '# alpha\n\nCHANGED ON MAIN\n')
    git(repo, ['add', '-A'])
    git(repo, ['commit', '-q', '-m', 'conflicting main change'])

    const merged = await mergeWorktree(
      { gitRoot: repo, dir, branch, worktreesRoot, base: created.base ?? 'HEAD' },
      'Merge VibeCode2 session: s-3'
    )
    expect(merged.ok).toBe(false)
    expect(merged.error).toContain('Merge stopped')
    expect(existsSync(join(repo, '.git', 'MERGE_HEAD'))).toBe(false)
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toContain('CHANGED ON MAIN')
    expect(git(repo, ['status', '--porcelain']).trim()).toBe('')
    expect(existsSync(dir)).toBe(true)
    expect(git(repo, ['branch', '--list', branch]).trim()).not.toBe('')
  })
})


describe('experience setting', () => {
  it('defaults to assistant and preserves explicit developer mode', () => {
    const base = {
      backend: { kind: 'ollama' as const },
      theme: 'system' as const,
      modelContext: {},
      sandbox: true,
      allowCloudProviders: false
    }
    expect(sanitizeSettings(base)).not.toHaveProperty('experience')
    expect(sanitizeSettings({ ...base, experience: 'assistant' })).not.toHaveProperty('experience')
    expect(sanitizeSettings({ ...base, experience: 'developer' })).toMatchObject({ experience: 'developer' })
    expect(sanitizeSettings({ ...base, experience: 'hacker' })).toBeNull()
  })
})
