// VibeCode2's own store (PLAN Phase 6): conversations, projects, per-project mode
// memory and settings live under one directory — in the app that is
// ~/Library/Application Support/VibeCode2 (Electron's userData; smokes pass a temp
// dir). Every file is written atomically (temp + rename) and read defensively: a
// corrupt or hand-edited file degrades to its empty default instead of breaking launch.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type ConversationFile,
  type ProjectRecord,
  type SessionRecord,
  type WorkspaceSnapshot
} from './types'
import {
  sanitizeConversation,
  sanitizeModesMap,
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
  }

  copyConversation(fromId: string, toId: string): boolean {
    if (fromId === toId) return false
    const source = this.readConversation(fromId)
    const target = this.conversationFile(toId)
    if (!source || !target) return false
    writeJson(target, { ...source, id: toId, savedAt: Date.now() })
    return true
  }

  load(): WorkspaceSnapshot {
    return {
      ok: true,
      storePath: this.dir,
      projects: this.readProjects(),
      sessions: this.readSessions(),
      modes: this.readModes(),
      settings: this.readSettings()
    }
  }
}
