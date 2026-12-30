// IPC surface for VibeCode2's own workspace store and git worktrees (exposed as
// `window.vibe.workspace` in preload). Every payload is validated here; worktree
// operations only ever act on the session record's own checkout under the store's
// worktrees directory — the renderer passes ids, never paths, for anything git touches.
import { createHash, randomUUID } from 'node:crypto'
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { clipboard, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import {
  WorkspaceStore,
  createWorktree,
  discardWorktree,
  exportFileName,
  inspectProject,
  mergeWorktree,
  renderConversationMarkdown,
  reviewWorktree,
  revertWorktreeFile,
  sanitizeBlockedEntry,
  sanitizeBrowserVisitEntry,
  sanitizeExportPath,
  sanitizeIdPair,
  sanitizeIsolatePatch,
  sanitizeMergeMessage,
  sanitizeModesRaw,
  sanitizeEngineSettings,
  sanitizeMcpServer,
  probeMcpServer,
  sanitizePermissionRules,
  sanitizeProjectId,
  sanitizeProjectRoot,
  sanitizeSessionId,
  canonicalCommandRoot,
  createProjectSkill,
  defaultAgentTemplate,
  expandContextRef,
  expandDroppedFolder,
  listProjectAgents,
  writeProjectAgent,
  isProjectDocKind,
  readProjectDoc,
  listProjectPlugins,
  runProjectDiagnostics,
  saveImageAttachment,
  searchConversations,
  writeProjectDoc,
  listProjectCommands,
  listProjectFiles,
  sanitizeSessionPut,
  sanitizeSettings,
  worktreeBranch,
  worktreeDir,
  type ProjectRecord,
  type SessionRecord,
  type WorktreeHandle
} from '@modules/projects'
import { apiKeyStore, type ApiKeyStore } from './api-keys'
import { AcpEvents } from './acp-events'

export interface WorkspaceIpcOptions {
  /** Store directory: Electron userData (…/Application Support/VibeCode2) or a smoke temp dir. */
  storeDir: string
  getWindow(): BrowserWindow | null
  /** Default folder for the export save dialog. */
  defaultExportDir?: string
  /** Smoke hook: answer the folder picker without a native dialog (never set in the app). */
  pickFolder?: () => string | null | Promise<string | null>
}

export interface WorkspaceIpc {
  /** The same store's key file, for the engine IPC. Presence and set/clear only; never a read-back. */
  apiKeys: ApiKeyStore
  /** Whether new engine sessions should be sandboxed (default true). */
  sandboxEnabled(): boolean
  /** Whether cloud providers are opted in (default false). */
  allowCloudProviders(): boolean
  dispose(): void
}

const CHANNELS = [
  'workspace:load',
  'workspace:pick-folder',
  'workspace:project:add',
  'workspace:project:update',
  'workspace:project:remove',
  'workspace:session:put',
  'workspace:session:delete',
  'workspace:conversation:get',
  'workspace:session:copy',
  'workspace:session:export',
  'workspace:session:clipboard',
  'workspace:modes:set',
  'workspace:settings:put',
  'workspace:worktree:create',
  'workspace:worktree:review',
  'workspace:worktree:merge',
  'workspace:worktree:discard',
  'workspace:worktree:revert-file',
  'workspace:permissions:set',
  'workspace:blocked:record',
  'workspace:blocked:clear',
  'workspace:engine:set',
  'workspace:browse:record',
  'workspace:browse:clear',
  'workspace:commands',
  'workspace:files',
  'workspace:context',
  'workspace:folder-context',
  'workspace:pick-attachments',
  'workspace:doc:read',
  'workspace:doc:write',
  'workspace:search',
  'workspace:agents:list',
  'workspace:agent:write',
  'workspace:save-attachment',
  'workspace:skill:create',
  'workspace:terminal:start',
  'workspace:terminal:input',
  'workspace:terminal:stop',
  'workspace:computer-use:probe',
  'workspace:diagnostics',
  'workspace:mcp:probe',
  'workspace:computer-use:open',
  'workspace:plugins:list'
] as const

const SYNC_CHANNELS = ['workspace:session:put-sync'] as const

function projectIdFor(root: string): string {
  return `p-${createHash('sha1').update(root).digest('hex').slice(0, 12)}`
}

export function registerWorkspaceIpc(options: WorkspaceIpcOptions): WorkspaceIpc {
  const store = new WorkspaceStore(options.storeDir)
  mkdirSync(join(store.storePath, 'scratch'), { recursive: true })
  const terminals = new Map<string, ChildProcessWithoutNullStreams>()
  const attempt = (write: () => void): boolean => {
    try {
      write()
      return true
    } catch {
      return false
    }
  }

  const sessionFor = (raw: unknown): SessionRecord | null => {
    const id = sanitizeSessionId(raw)
    return id ? store.readSessions().find((session) => session.id === id) ?? null : null
  }

  /** The validated handle for a session's own worktree (path must be exactly ours). */
  const worktreeHandle = (rawSessionId: unknown): { handle: WorktreeHandle } | { error: string } => {
    const session = sessionFor(rawSessionId)
    if (!session) return { error: 'No such session.' }
    const worktree = session.worktree
    if (!worktree) return { error: 'This session has no worktree.' }
    const project = store.readProjects().find((entry) => entry.id === session.projectId)
    if (!project?.gitRoot) return { error: 'The project is not a git repository.' }
    const expectedDir = worktreeDir(store.worktreesRoot, project.id, session.id)
    if (resolve(worktree.path) !== resolve(expectedDir) || worktree.branch !== worktreeBranch(session.id)) {
      return { error: 'The worktree record does not match this session.' }
    }
    return {
      handle: {
        gitRoot: project.gitRoot,
        dir: worktree.path,
        branch: worktree.branch,
        worktreesRoot: store.worktreesRoot,
        base: worktree.base
      }
    }
  }

  ipcMain.handle('workspace:load', () => store.load())

  ipcMain.handle('workspace:pick-folder', async () => {
    if (options.pickFolder) return options.pickFolder()
    const win = options.getWindow()
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Bind a project folder',
          buttonLabel: 'Bind folder',
          properties: ['openDirectory', 'createDirectory']
        })
      : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0] ?? null
  })

  ipcMain.handle('workspace:project:add', async (_event, rawRoot: unknown) => {
    const root = sanitizeProjectRoot(rawRoot)
    if (!root) return { ok: false, error: 'Choose an absolute folder path.' }
    const inspection = await inspectProject(root)
    if (!inspection.ok) return { ok: false, error: inspection.error ?? 'That folder cannot be bound.' }
    const projects = store.readProjects()
    const id = projectIdFor(root)
    const now = Date.now()
    const existing = projects.find((project) => project.id === id)
    const record: ProjectRecord = existing
      ? {
          ...existing,
          root,
          gitRoot: inspection.gitRoot,
          branch: inspection.branch,
          lastOpenedAt: now
        }
      : {
          id,
          name: basename(root) || root,
          root,
          gitRoot: inspection.gitRoot,
          branch: inspection.branch,
          isolateByDefault: inspection.gitRoot !== null,
          createdAt: now,
          lastOpenedAt: now
        }
    const saved = attempt(() =>
      store.writeProjects(
        existing ? projects.map((project) => (project.id === id ? record : project)) : [...projects, record]
      )
    )
    return saved ? { ok: true, project: record } : { ok: false, error: 'Could not save the project.' }
  })

  ipcMain.handle('workspace:project:update', (_event, rawId: unknown, rawPatch: unknown) => {
    const id = sanitizeProjectId(rawId)
    const patch = sanitizeIsolatePatch(rawPatch)
    if (!id || !patch || patch.isolateByDefault === undefined) return { ok: false, error: 'Invalid project update.' }
    const projects = store.readProjects()
    const existing = projects.find((project) => project.id === id)
    if (!existing) return { ok: false, error: 'No such project.' }
    if (patch.isolateByDefault && !existing.gitRoot) {
      return { ok: false, error: 'Worktree isolation needs a git project.' }
    }
    const record: ProjectRecord = { ...existing, isolateByDefault: patch.isolateByDefault, lastOpenedAt: Date.now() }
    const saved = attempt(() =>
      store.writeProjects(projects.map((project) => (project.id === id ? record : project)))
    )
    return saved ? { ok: true, project: record } : { ok: false, error: 'Could not save the project.' }
  })

  ipcMain.handle('workspace:project:remove', (_event, rawId: unknown) => {
    const id = sanitizeProjectId(rawId)
    if (!id) return false
    const projects = store.readProjects()
    const removed = projects.find((project) => project.id === id)
    if (!attempt(() => store.writeProjects(projects.filter((project) => project.id !== id)))) return false
    if (removed) store.removeProjectData(removed.root)
    return true
  })

  /** Validate that a session belongs to a known project and its workdir matches its record. */
  const sessionPutValid = (input: { record: SessionRecord; conversation?: { id: string } } | null): boolean => {
    if (!input) return false
    const { record } = input
    if (record.projectId === 'unbound') {
      const scratch = resolve(join(store.storePath, 'scratch'))
      const projectRoot = resolve(record.projectRoot)
      const workdir = resolve(record.workdir)
      const legacyScratch = projectRoot === scratch && workdir === scratch
      // New unbound chats get a private folder: <store>/scratch/<sessionId>.
      const privateScratch =
        projectRoot === workdir && dirname(projectRoot) === scratch && basename(projectRoot) === record.id
      if (record.worktree !== null || (!legacyScratch && !privateScratch)) return false
      if (input.conversation && input.conversation.id !== record.id) return false
      return true
    }
    const project = store.readProjects().find((entry) => entry.id === record.projectId)
    if (!project) return false
    if (record.projectRoot !== project.root) return false
    if (record.worktree) {
      const expectedDir = worktreeDir(store.worktreesRoot, project.id, record.id)
      if (resolve(record.worktree.path) !== resolve(expectedDir)) return false
      if (record.worktree.branch !== worktreeBranch(record.id)) return false
      if (record.workdir !== record.worktree.path) return false
    } else if (record.workdir !== record.projectRoot) {
      return false
    }
    if (input.conversation && input.conversation.id !== record.id) return false
    return true
  }

  const writeSessionPut = (input: ReturnType<typeof sanitizeSessionPut>): boolean => {
    if (!input) return false
    const sessions = store.readSessions()
    const exists = sessions.some((session) => session.id === input.record.id)
    return attempt(() => {
      if (input.record.projectId === 'unbound') {
        const scratch = resolve(join(store.storePath, 'scratch'))
        const root = resolve(input.record.projectRoot)
        if (root !== scratch && dirname(root) === scratch && basename(root) === input.record.id) {
          mkdirSync(root, { recursive: true })
        }
      }
      if (input.conversation) {
        const conversation = input.conversation
        store.writeConversation(conversation as Parameters<WorkspaceStore['writeConversation']>[0])
      }
      store.writeSessions(
        exists
          ? sessions.map((session) => (session.id === input.record.id ? input.record : session))
          : [...sessions, input.record]
      )
    })
  }

  ipcMain.handle('workspace:session:put', (_event, raw: unknown) => {
    const input = sanitizeSessionPut(raw)
    if (!input || !sessionPutValid(input)) return false
    return writeSessionPut(input)
  })

  // Synchronous final checkpoint for the renderer's beforeunload: the main process writes the
  // last live snapshot before the window goes away, instead of losing an IPC promise on quit.
  ipcMain.on('workspace:session:put-sync', (event, raw: unknown) => {
    const input = sanitizeSessionPut(raw)
    event.returnValue = Boolean(input && sessionPutValid(input) && writeSessionPut(input))
  })

  ipcMain.handle('workspace:session:delete', (_event, rawId: unknown) => {
    const id = sanitizeSessionId(rawId)
    if (!id) return false
    const record = store.readSessions().find((session) => session.id === id)
    return attempt(() => {
      store.writeSessions(store.readSessions().filter((session) => session.id !== id))
      store.deleteConversation(id)
      if (record?.projectId === 'unbound') {
        const scratch = resolve(join(store.storePath, 'scratch'))
        const root = resolve(record.projectRoot)
        if (root !== scratch && dirname(root) === scratch && basename(root) === id) {
          try {
            rmSync(root, { recursive: true, force: true })
          } catch {
            // The chat record is gone; a locked scratch file must not make deletion fail.
          }
        }
      }
      const journal = new AcpEvents(options.storeDir)
      try {
        journal.deleteSession(id)
      } finally {
        journal.close()
      }
    })
  })

  ipcMain.handle('workspace:conversation:get', (_event, rawId: unknown) => {
    const id = sanitizeSessionId(rawId)
    return id ? store.readConversation(id) : null
  })

  ipcMain.handle('workspace:session:copy', (_event, rawFrom: unknown, rawTo: unknown) => {
    const from = sanitizeSessionId(rawFrom)
    const to = sanitizeSessionId(rawTo)
    if (!from || !to || from === to) return false
    return store.copyConversation(from, to)
  })

  ipcMain.handle('workspace:session:clipboard', (_event, rawId: unknown) => {
    const id = sanitizeSessionId(rawId)
    if (!id) return { ok: false, error: 'No such session.' }
    const session = store.readSessions().find((entry) => entry.id === id)
    if (!session) return { ok: false, error: 'No such session.' }
    const conversation = store.readConversation(id)
    const project = store.readProjects().find((entry) => entry.id === session.projectId)
    const markdown = renderConversationMarkdown(session, conversation?.blocks ?? [], {
      exportedAt: Date.now(),
      ...(project ? { projectName: project.name } : {})
    })
    clipboard.writeText(markdown)
    return { ok: true, chars: markdown.length }
  })

  ipcMain.handle('workspace:session:export', async (_event, rawId: unknown, rawPath: unknown) => {
    const id = sanitizeSessionId(rawId)
    if (!id) return { ok: false, error: 'No such session.' }
    const session = store.readSessions().find((entry) => entry.id === id)
    if (!session) return { ok: false, error: 'No such session.' }
    const conversation = store.readConversation(id)
    const blocks = conversation?.blocks ?? []
    const project = store.readProjects().find((entry) => entry.id === session.projectId)
    const markdown = renderConversationMarkdown(session, blocks, {
      exportedAt: Date.now(),
      ...(project ? { projectName: project.name } : {})
    })
    let path = sanitizeExportPath(rawPath)
    if (path === null) return { ok: false, error: 'Export path must be absolute.' }
    if (path === undefined) {
      const win = options.getWindow()
      const defaultDir = options.defaultExportDir ?? process.env.HOME ?? store.storePath
      const result = win
        ? await dialog.showSaveDialog(win, {
            title: 'Export session',
            defaultPath: join(defaultDir, exportFileName(session.title)),
            filters: [{ name: 'Markdown', extensions: ['md'] }]
          })
        : await dialog.showSaveDialog({
            defaultPath: join(defaultDir, exportFileName(session.title)),
            filters: [{ name: 'Markdown', extensions: ['md'] }]
          })
      if (result.canceled || !result.filePath) return { ok: false, error: 'cancelled' }
      path = sanitizeExportPath(result.filePath) ?? undefined
      if (path === undefined) return { ok: false, error: 'Invalid export path.' }
    }
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, markdown, 'utf8')
    return { ok: true, path }
  })

  ipcMain.handle('workspace:modes:set', (_event, rawRoot: unknown, rawModes: unknown) => {
    const root = sanitizeProjectRoot(rawRoot)
    const raw = sanitizeModesRaw(rawModes)
    if (!root || !raw) return false
    const modes = store.readModes()
    return attempt(() => store.writeModes({ ...modes, [root]: raw }))
  })

  ipcMain.handle('workspace:settings:put', (_event, raw: unknown) => {
    const settings = sanitizeSettings(raw)
    if (!settings) return false
    return attempt(() => store.writeSettings(settings))
  })

  ipcMain.handle('workspace:worktree:create', async (_event, raw: unknown) => {
    const pair = sanitizeIdPair(raw)
    if (!pair) return { ok: false, error: 'Invalid worktree request.' }
    const project = store.readProjects().find((entry) => entry.id === pair.projectId)
    if (!project) return { ok: false, error: 'No such project.' }
    if (!project.gitRoot) return { ok: false, error: 'The project is not a git repository.' }
    const dir = worktreeDir(store.worktreesRoot, project.id, pair.sessionId)
    const branch = worktreeBranch(pair.sessionId)
    const result = await createWorktree({ gitRoot: project.gitRoot, dir, branch, worktreesRoot: store.worktreesRoot })
    if (!result.ok) return { ok: false, error: result.error ?? 'Could not create the worktree.' }
    return {
      ok: true,
      worktree: { path: dir, branch, base: result.base ?? 'HEAD', createdAt: Date.now() }
    }
  })

  ipcMain.handle('workspace:worktree:review', async (_event, rawSessionId: unknown) => {
    const resolved = worktreeHandle(rawSessionId)
    if ('error' in resolved) return { ok: false, error: resolved.error, files: [], additions: 0, deletions: 0, diff: '' }
    return reviewWorktree(resolved.handle)
  })

  ipcMain.handle('workspace:worktree:merge', async (_event, rawSessionId: unknown, rawMessage: unknown) => {
    const message = sanitizeMergeMessage(rawMessage)
    if (message === null) return { ok: false, error: 'Invalid merge message.' }
    const resolved = worktreeHandle(rawSessionId)
    if ('error' in resolved) return { ok: false, error: resolved.error }
    const session = sessionFor(rawSessionId)
    return mergeWorktree(resolved.handle, message ?? `Merge VibeCode2 session: ${session?.title ?? 'session'}`)
  })

  ipcMain.handle('workspace:worktree:revert-file', async (_event, rawSessionId: unknown, rawPath: unknown) => {
    const resolved = worktreeHandle(rawSessionId)
    if ('error' in resolved) return { ok: false, error: resolved.error }
    if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.length > 1000) {
      return { ok: false, error: 'Invalid worktree file path.' }
    }
    return revertWorktreeFile(resolved.handle, rawPath)
  })

  ipcMain.handle('workspace:worktree:discard', async (_event, rawSessionId: unknown) => {
    const resolved = worktreeHandle(rawSessionId)
    if ('error' in resolved) return { ok: false, error: resolved.error }
    return discardWorktree(resolved.handle)
  })

  ipcMain.handle('workspace:permissions:set', (_event, rawRoot: unknown, rawRules: unknown) => {
    const root = sanitizeProjectRoot(rawRoot)
    const rules = sanitizePermissionRules(rawRules)
    if (!root || !rules) return false
    return store.setPermissionRules(root, rules)
  })

  ipcMain.handle('workspace:engine:set', (_event, rawRoot: unknown, rawSettings: unknown) => {
    const root = sanitizeProjectRoot(rawRoot)
    const settings = sanitizeEngineSettings(rawSettings)
    if (!root || !settings) return false
    return store.setEngineSettings(root, settings)
  })

  ipcMain.handle('workspace:blocked:record', (_event, rawEntry: unknown) => {
    const entry = sanitizeBlockedEntry(rawEntry)
    if (!entry) return false
    return store.recordBlocked(entry)
  })

  ipcMain.handle('workspace:blocked:clear', () => store.clearBlocked())

  ipcMain.handle('workspace:browse:record', (_event, rawEntry: unknown) => {
    const entry = sanitizeBrowserVisitEntry(rawEntry)
    if (!entry) return false
    return store.recordBrowse(entry)
  })

  const commandRoot = (rawRoot: unknown): string | null => {
    const root = sanitizeProjectRoot(rawRoot)
    if (!root) return null
    const allowed = [
      ...store.readProjects().map((project) => project.root),
      ...store.readSessions().map((session) => session.workdir)
    ]
    return canonicalCommandRoot(root, allowed)
  }

  const runCua = promisify(execFile)
  const findCuaDriver = (): string | null => {
    const candidates = [
      process.env.CUA_DRIVER_PATH,
      join(homedir(), '.local/bin/cua-driver'),
      '/opt/homebrew/bin/cua-driver',
      '/usr/local/bin/cua-driver',
      '/Applications/CuaDriver.app/Contents/MacOS/cua-driver'
    ].filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate
    }
    return null
  }

  ipcMain.handle('workspace:mcp:probe', async (_event, rawServer: unknown) => {
    const server = sanitizeMcpServer(rawServer)
    if (!server) return { ok: false, serverId: '', tools: [], error: 'Invalid MCP server config.', durationMs: 0 }
    return probeMcpServer(server)
  })

  ipcMain.handle('workspace:diagnostics', async (_event, rawRoot: unknown) => {
    const root = commandRoot(rawRoot)
    if (!root) return { ok: false, command: null, diagnostics: [], error: 'No project is bound.', durationMs: 0 }
    return runProjectDiagnostics(root)
  })

  ipcMain.handle('workspace:plugins:list', async (_event, rawRoot: unknown) => {
    const root = commandRoot(rawRoot)
    return root ? listProjectPlugins(root) : []
  })

  ipcMain.handle('workspace:computer-use:open', async () => {
    const path = findCuaDriver()
    if (!path) return { ok: false, error: 'cua-driver is not installed.' }
    const appPath = process.platform === 'darwin' ? '/Applications/CuaDriver.app' : path
    const error = await shell.openPath(existsSync(appPath) ? appPath : path)
    return error ? { ok: false, error } : { ok: true }
  })

  ipcMain.handle('workspace:computer-use:probe', async () => {
    const path = findCuaDriver()
    if (!path) return { installed: false, path: null, version: null, permissions: null }
    let version: string | null
    let permissions: string | null
    try {
      const result = await runCua(path, ['--version'], { timeout: 4000 })
      version = String(result.stdout).trim().split('\n')[0] ?? null
    } catch {
      version = null
    }
    try {
      const result = await runCua(path, ['permissions', 'status'], { timeout: 4000 })
      permissions = `${result.stdout}${result.stderr}`.trim() || null
    } catch (error) {
      permissions = error instanceof Error ? error.message : null
    }
    return { installed: true, path, version, permissions }
  })

  ipcMain.handle('workspace:terminal:start', (event, rawCwd: unknown) => {
    const cwd = commandRoot(rawCwd)
    if (!cwd) return { ok: false, error: 'No project is bound.' }
    try {
      // Use macOS `script` to allocate a pseudo-terminal so interactive tools,
      // prompts and line editing behave like a real terminal without native deps.
      const usePty = process.platform === 'darwin' && existsSync('/usr/bin/script')
      const child = spawn(
        usePty ? '/usr/bin/script' : '/bin/zsh',
        usePty ? ['-q', '/dev/null', '/bin/zsh', '-f'] : ['-f'],
        {
          cwd,
          env: { ...process.env, TERM: 'xterm-256color', PS1: '', PROMPT: '' },
          stdio: ['pipe', 'pipe', 'pipe']
        }
      )
      const id = randomUUID()
      terminals.set(id, child)
      const send = (data: string): void => {
        if (!event.sender.isDestroyed()) event.sender.send('workspace:terminal:data', { id, data })
      }
      child.stdout.on('data', (chunk: Buffer) => send(chunk.toString('utf8')))
      child.stderr.on('data', (chunk: Buffer) => send(chunk.toString('utf8')))
      child.on('exit', (code) => {
        terminals.delete(id)
        if (!event.sender.isDestroyed()) event.sender.send('workspace:terminal:exit', { id, code })
      })
      child.on('error', (error) => send(`${error.message}\n`))
      return { ok: true, id }
    } catch {
      return { ok: false, error: 'Could not start a shell.' }
    }
  })

  ipcMain.handle('workspace:terminal:input', (_event, rawId: unknown, rawData: unknown) => {
    const id = typeof rawId === 'string' ? rawId : ''
    const child = terminals.get(id)
    if (!child || !child.stdin.writable || typeof rawData !== 'string' || rawData.length > 20_000) return false
    child.stdin.write(rawData)
    return true
  })

  ipcMain.handle('workspace:terminal:stop', (_event, rawId: unknown) => {
    const id = typeof rawId === 'string' ? rawId : ''
    const child = terminals.get(id)
    if (!child) return false
    terminals.delete(id)
    child.kill()
    return true
  })

  ipcMain.handle('workspace:skill:create', async (_event, rawRoot: unknown, rawName: unknown, rawDescription: unknown) => {
    const root = commandRoot(rawRoot)
    if (!root || typeof rawName !== 'string') return { ok: false, error: 'Invalid skill request.' }
    return createProjectSkill(root, rawName, typeof rawDescription === 'string' ? rawDescription : undefined)
  })

  ipcMain.handle('workspace:save-attachment', async (_event, rawRoot: unknown, rawDataUrl: unknown, rawName: unknown) => {
    const root = commandRoot(rawRoot)
    if (!root) return { ok: false, error: 'No project is bound.' }
    const dataUrl = typeof rawDataUrl === 'string' ? rawDataUrl : ''
    const name = typeof rawName === 'string' ? rawName : undefined
    return saveImageAttachment(store.storePath, dataUrl, name)
  })

  ipcMain.handle('workspace:agents:list', async (_event, rawRoot: unknown) => {
    const root = commandRoot(rawRoot)
    return root ? listProjectAgents(root, store.storePath) : []
  })

  ipcMain.handle('workspace:agent:write', async (_event, rawRoot: unknown, rawName: unknown, rawContent: unknown) => {
    const root = commandRoot(rawRoot)
    const name = typeof rawName === 'string' ? rawName : ''
    if (!root || typeof rawContent !== 'string') return { ok: false, error: 'Invalid agent write.' }
    if (rawContent === '' && name) {
      return writeProjectAgent(root, name, defaultAgentTemplate(name.trim().toLowerCase()))
    }
    return writeProjectAgent(root, name, rawContent)
  })

  ipcMain.handle('workspace:search', (_event, rawQuery: unknown) => {
    const query = typeof rawQuery === 'string' ? rawQuery : ''
    return searchConversations(store, query)
  })

  ipcMain.handle('workspace:doc:read', async (_event, rawRoot: unknown, rawKind: unknown) => {
    const root = commandRoot(rawRoot)
    if (!root || !isProjectDocKind(rawKind)) return { ok: false, error: 'Unknown project document.' }
    return readProjectDoc(root, rawKind)
  })

  ipcMain.handle('workspace:doc:write', async (_event, rawRoot: unknown, rawKind: unknown, rawContent: unknown) => {
    const root = commandRoot(rawRoot)
    if (!root || !isProjectDocKind(rawKind) || typeof rawContent !== 'string') {
      return { ok: false, error: 'Invalid project document write.' }
    }
    return writeProjectDoc(root, rawKind, rawContent)
  })

  ipcMain.handle('workspace:pick-attachments', async (_event, rawRoot: unknown) => {
    if (commandRoot(rawRoot) === null) return []
    const win = options.getWindow()
    const dialogOptions = {
      title: 'Attach images',
      buttonLabel: 'Attach',
      properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>,
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff'] }]
    }
    const result = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
    if (result.canceled || result.filePaths.length === 0) return []
    return result.filePaths.slice(0, 4).map((path) => ({ path, name: basename(path) }))
  })

  ipcMain.handle('workspace:folder-context', async (_event, rawPath: unknown) => {
    if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.length > 1200) {
      return { ok: false, label: '@folder', error: 'Invalid folder path.' }
    }
    return expandDroppedFolder(rawPath)
  })

  ipcMain.handle('workspace:files', async (_event, rawRoot: unknown) => {
    const root = commandRoot(rawRoot)
    return root ? listProjectFiles(root) : []
  })

  ipcMain.handle('workspace:context', async (_event, rawRoot: unknown, rawRef: unknown) => {
    const root = commandRoot(rawRoot)
    const ref = typeof rawRef === 'string' ? rawRef.trim() : ''
    if (!root || !ref || ref.length > 400) return { ok: false, label: '@', error: 'Invalid context reference.' }
    return expandContextRef(root, ref)
  })

  ipcMain.handle('workspace:commands', async (_event, rawRoot: unknown) => {
    const resolved = commandRoot(rawRoot)
    return resolved ? listProjectCommands(resolved, store.storePath) : []
  })

  ipcMain.handle('workspace:browse:clear', (_event, rawRoot: unknown) => {
    const root = sanitizeProjectRoot(rawRoot)
    if (!root) return false
    return store.clearBrowse(root)
  })

  return {
    apiKeys: apiKeyStore(store),
    sandboxEnabled() {
      return store.readSettings().sandbox !== false
    },
    allowCloudProviders() {
      return store.readSettings().allowCloudProviders === true
    },
    dispose() {
      for (const child of terminals.values()) child.kill()
      terminals.clear()
      for (const channel of CHANNELS) ipcMain.removeHandler(channel)
      for (const channel of SYNC_CHANNELS) ipcMain.removeAllListeners(channel)
    }
  }
}

// Kept for callers that want to pre-create the store directory (main does this at launch).
export async function ensureStoreDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  if (!existsSync(join(dir, 'conversations'))) await mkdir(join(dir, 'conversations'), { recursive: true })
  if (!existsSync(join(dir, 'scratch'))) await mkdir(join(dir, 'scratch'), { recursive: true })
}
