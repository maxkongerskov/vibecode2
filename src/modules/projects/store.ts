// VibeCode2's own store (PLAN Phase 6): conversations, projects, per-project mode
// memory and settings live under one directory — in the app that is
// ~/Library/Application Support/VibeCode2 (Electron's userData; smokes pass a temp
// dir). Every file is written atomically (temp + rename) and read defensively: a
// corrupt or hand-edited file degrades to its empty default instead of breaking launch.
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { sanitizeAutomations, type Automation, type BackendKind } from '@modules/protocol'
import {
  DEFAULT_SETTINGS,
  isDefaultEngineSettings,
  type AppSettings,
  type BlockedEntry,
  type BrowserVisitEntry,
  type ConversationFile,
  type PermissionRule,
  type ProjectEngineSettings,
  type ProjectRecord,
  type SessionRecord,
  type WorkspaceSnapshot
} from './types'
import {
  API_KEY_MAX,
  isBackendKind,
  sanitizeApiKeysFile,
  sanitizeBlockedEntry,
  sanitizeBlockedLog,
  sanitizeBrowserLog,
  sanitizeBrowserVisitEntry,
  sanitizeConversation,
  sanitizeEngineSettingsMap,
  sanitizeModesMap,
  sanitizePermissionRulesMap,
  sanitizeProjectRecord,
  sanitizeSessionId,
  sanitizeSessionRecord,
  sanitizeSettings
} from './validate'

const STORE_VERSION = 1

function readJson(file: string): unknown {
  try {
    if (!existsSync(file)) return undefined
    return JSON.parse(readFileSync(file, 'utf8')) as unknown
  } catch {
    return undefined
  }
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  renameSync(tmp, file)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export class WorkspaceStore {
  constructor(private readonly dir: string) {}

  get storePath(): string {
    return this.dir
  }

  /** Every worktree checkout lives under this directory; nothing outside it is touched. */
  get worktreesRoot(): string {
    return join(this.dir, 'worktrees')
  }

  get projectsFile(): string {
    return join(this.dir, 'projects.json')
  }

  get sessionsFile(): string {
    return join(this.dir, 'sessions.json')
  }

  get modesFile(): string {
    return join(this.dir, 'modes.json')
  }

  get settingsFile(): string {
    return join(this.dir, 'settings.json')
  }

  get permissionsFile(): string {
    return join(this.dir, 'permissions.json')
  }

  get blockedFile(): string {
    return join(this.dir, 'blocked.json')
  }

  get engineFile(): string {
    return join(this.dir, 'engine.json')
  }

  get automationsFile(): string {
    return join(this.dir, 'automations.json')
  }

  readAutomations(): Automation[] {
    const file = asRecord(readJson(this.automationsFile))
    return sanitizeAutomations(file?.automations) ?? []
  }

  writeAutomations(automations: Automation[]): void {
    writeJson(this.automationsFile, { version: STORE_VERSION, automations })
  }

  /**
   * Bearer keys for local backends that demand one on loopback (Unsloth Studio, a keyed LM Studio).
   * Its own file, mode 0600, and deliberately *not* part of `load()` — nothing that builds a
   * snapshot for the renderer can carry a key by accident. The renderer sets and clears keys; it
   * never reads one back.
   */
  get apiKeysFile(): string {
    return join(this.dir, 'api-keys.json')
  }

  readApiKeys(): Partial<Record<BackendKind, string>> {
    return sanitizeApiKeysFile(readJson(this.apiKeysFile))
  }

  /** Which kinds have a key stored — the only fact about keys the surface is allowed to know. */
  apiKeyKinds(): BackendKind[] {
    return Object.keys(this.readApiKeys()) as BackendKind[]
  }

  /** Store (`key`) or forget (`null`) one backend's key. Returns false when the key was unusable. */
  setApiKey(kind: BackendKind, key: string | null): boolean {
    // The kind arrives from IPC, so it is checked again here: an unknown one has no endpoint.
    if (!isBackendKind(kind)) return false
    const keys = this.readApiKeys()
    if (key === null) {
      delete keys[kind]
    } else {
      const trimmed = key.trim()
      if (!trimmed || trimmed.length > API_KEY_MAX) return false
      keys[kind] = trimmed
    }
    try {
      writeJson(this.apiKeysFile, keys)
      chmodSync(this.apiKeysFile, 0o600)
    } catch {
      return false
    }
    return true
  }

  conversationFile(id: string): string | null {
    const safe = sanitizeSessionId(id)
    return safe ? join(this.dir, 'conversations', `${safe}.json`) : null
  }

  readProjects(): ProjectRecord[] {
    const file = asRecord(readJson(this.projectsFile))
    const raw = Array.isArray(file?.projects) ? file.projects : []
    const seen = new Set<string>()
    const out: ProjectRecord[] = []
    for (const entry of raw) {
      const record = sanitizeProjectRecord(entry)
      if (record && !seen.has(record.id)) {
        seen.add(record.id)
        out.push(record)
      }
    }
    return out
  }

  writeProjects(projects: ProjectRecord[]): void {
    writeJson(this.projectsFile, { version: STORE_VERSION, projects })
  }

  readSessions(): SessionRecord[] {
    const file = asRecord(readJson(this.sessionsFile))
    const raw = Array.isArray(file?.sessions) ? file.sessions : []
    const seen = new Set<string>()
    const out: SessionRecord[] = []
    for (const entry of raw) {
      const record = sanitizeSessionRecord(entry)
      if (record && !seen.has(record.id)) {
        seen.add(record.id)
        out.push(record)
      }
    }
    return out
  }

  writeSessions(sessions: SessionRecord[]): void {
    writeJson(this.sessionsFile, { version: STORE_VERSION, sessions })
  }

  readModes(): Record<string, string> {
    const file = asRecord(readJson(this.modesFile))
    return sanitizeModesMap(file?.modes) ?? {}
  }

  writeModes(modes: Record<string, string>): void {
    writeJson(this.modesFile, { version: STORE_VERSION, modes })
  }

  readSettings(): AppSettings {
    const file = asRecord(readJson(this.settingsFile))
    return sanitizeSettings(file?.settings) ?? { ...DEFAULT_SETTINGS, backend: { ...DEFAULT_SETTINGS.backend } }
  }

  writeSettings(settings: AppSettings): void {
    writeJson(this.settingsFile, { version: STORE_VERSION, settings })
  }

  readConversation(id: string): ConversationFile | null {
    const file = this.conversationFile(id)
    if (!file) return null
    return sanitizeConversation(readJson(file), id)
  }

  writeConversation(conversation: ConversationFile): void {
    const file = this.conversationFile(conversation.id)
    if (!file) return
    writeJson(file, conversation)
  }

  deleteConversation(id: string): void {
    const file = this.conversationFile(id)
    if (!file) return
    rmSync(file, { force: true })
    // TurnJournal.swift keeps recovery snapshots under the same chat identity.
    rmSync(join(this.dir, `recovery-${createHash('sha256').update(id).digest('hex')}`), { recursive: true, force: true })
  }

  copyConversation(fromId: string, toId: string): boolean {
    if (fromId === toId) return false
    const source = this.readConversation(fromId)
    const target = this.conversationFile(toId)
    if (!source || !target) return false
    try {
      writeJson(target, { ...source, id: toId, savedAt: Date.now() })
      return true
    } catch {
      return false
    }
  }

  readPermissionRules(): Record<string, PermissionRule[]> {
    const file = asRecord(readJson(this.permissionsFile))
    return sanitizePermissionRulesMap(file?.projects)
  }

  writePermissionRules(projects: Record<string, PermissionRule[]>): void {
    writeJson(this.permissionsFile, { version: STORE_VERSION, projects })
  }

  /** Replace one project's rules (empty removes the key). Rules are already sanitised by IPC. */
  setPermissionRules(projectRoot: string, rules: PermissionRule[]): boolean {
    const map = this.readPermissionRules()
    if (rules.length === 0) delete map[projectRoot]
    else map[projectRoot] = rules
    try {
      this.writePermissionRules(map)
      return true
    } catch {
      return false
    }
  }

  readEngineSettings(): Record<string, ProjectEngineSettings> {
    const file = asRecord(readJson(this.engineFile))
    return sanitizeEngineSettingsMap(file?.projects)
  }

  writeEngineSettings(projects: Record<string, ProjectEngineSettings>): void {
    writeJson(this.engineFile, { version: STORE_VERSION, projects })
  }

  /** Replace one project's engine settings (defaults remove the key). Already sanitised by IPC. */
  setEngineSettings(projectRoot: string, settings: ProjectEngineSettings): boolean {
    const map = this.readEngineSettings()
    if (isDefaultEngineSettings(settings)) delete map[projectRoot]
    else map[projectRoot] = settings
    try {
      this.writeEngineSettings(map)
      return true
    } catch {
      return false
    }
  }

  readBlocked(): BlockedEntry[] {
    const file = asRecord(readJson(this.blockedFile))
    return sanitizeBlockedLog(file?.entries)
  }

  writeBlocked(entries: BlockedEntry[]): void {
    writeJson(this.blockedFile, { version: STORE_VERSION, entries })
  }

  /** Prepend one blocked entry (newest first, capped at 200). */
  recordBlocked(entry: BlockedEntry): boolean {
    const safe = sanitizeBlockedEntry(entry)
    if (!safe) return false
    const next = [safe, ...this.readBlocked().filter((existing) => existing.id !== safe.id)].slice(0, 200)
    try {
      this.writeBlocked(next)
      return true
    } catch {
      return false
    }
  }

  clearBlocked(): boolean {
    try {
      this.writeBlocked([])
      return true
    } catch {
      return false
    }
  }

  /** Directory holding per-project browse logs. */
  private get browseDir(): string {
    return join(this.dir, 'browse')
  }

  /** Path to one project's browse log file (hash keeps distinct roots apart). */
  browseLogPath(projectRoot: string): string {
    const safe = `p-${createHash('sha1').update(projectRoot).digest('hex').slice(0, 12)}`
    return join(this.browseDir, `${safe}.json`)
  }

  readBrowse(projectRoot: string): BrowserVisitEntry[] {
    const file = asRecord(readJson(this.browseLogPath(projectRoot)))
    return sanitizeBrowserLog(file?.entries)
  }

  writeBrowse(projectRoot: string, entries: BrowserVisitEntry[]): void {
    writeJson(this.browseLogPath(projectRoot), { version: STORE_VERSION, entries })
  }

  /** Prepend one browse entry (newest first, capped at 500). */
  recordBrowse(entry: BrowserVisitEntry): boolean {
    const safe = sanitizeBrowserVisitEntry(entry)
    if (!safe) return false
    const existing = this.readBrowse(safe.projectRoot)
    const next = [safe, ...existing.filter((e) => e.id !== safe.id)].slice(0, 500)
    try {
      this.writeBrowse(safe.projectRoot, next)
      return true
    } catch {
      return false
    }
  }

  clearBrowse(projectRoot: string): boolean {
    try {
      this.writeBrowse(projectRoot, [])
      return true
    } catch {
      return false
    }
  }

  /** Drop every piece of per-project state when a project is removed from the sidebar. */
  removeProjectData(projectRoot: string): void {
    const rules = this.readPermissionRules()
    if (rules[projectRoot] !== undefined) {
      delete rules[projectRoot]
      this.writePermissionRules(rules)
    }
    const engine = this.readEngineSettings()
    if (engine[projectRoot] !== undefined) {
      delete engine[projectRoot]
      this.writeEngineSettings(engine)
    }
    const modes = this.readModes()
    if (modes[projectRoot] !== undefined) {
      delete modes[projectRoot]
      this.writeModes(modes)
    }
    rmSync(this.browseLogPath(projectRoot), { force: true })
  }

  load(): WorkspaceSnapshot {
    const projects = this.readProjects()
    const browse: Record<string, BrowserVisitEntry[]> = {}
    const browseLogPath: Record<string, string> = {}
    for (const project of projects) {
      browse[project.root] = this.readBrowse(project.root)
      browseLogPath[project.root] = this.browseLogPath(project.root)
    }
    return {
      ok: true,
      storePath: this.dir,
      projects,
      sessions: this.readSessions(),
      modes: this.readModes(),
      settings: this.readSettings(),
      permissionRules: this.readPermissionRules(),
      blocked: this.readBlocked(),
      engineSettings: this.readEngineSettings(),
      browse,
      browseLogPath
    }
  }
}
