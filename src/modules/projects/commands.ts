// Project/user/plugin custom slash commands: Markdown files in `.vibecoder/commands/`,
// compatible `.claude/commands/` and `.opencode/commands/` folders, and declarative plugin
// bundles under `.vibecoder/plugins/<id>/commands/`. Main reads them defensively (bounded
// files, safe names, realpath containment) and the renderer expands their templates before
// sending a normal user turn.
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { isPathInside, pluginBundleDirs } from './plugins'

export type CustomCommandSource = 'project' | 'user' | 'plugin'

export interface CustomCommand {
  name: string
  description: string
  source: CustomCommandSource
  /** Bundle id when `source` is `plugin`. */
  plugin?: string
  template: string
}

const COMMAND_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MAX_COMMANDS = 100
const MAX_COMMAND_BYTES = 64 * 1024

function splitFrontmatter(raw: string): { front: Record<string, string>; body: string } {
  const text = raw.replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) return { front: {}, body: text }
  const end = text.indexOf('\n---', 4)
  if (end < 0) return { front: {}, body: text }
  const header = text.slice(4, end)
  let body = text.slice(end + 4)
  if (body.startsWith('\n')) body = body.slice(1)
  const front: Record<string, string> = {}
  for (const line of header.split('\n')) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim())
    if (!match) continue
    let value = match[2]!.trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    front[match[1]!.toLowerCase()] = value
  }
  return { front, body }
}

/** Parse one command Markdown file. Returns null for invalid names or empty templates. */
export function parseCommandFile(
  raw: string,
  fallbackName: string,
  source: CustomCommandSource,
  plugin?: string
): CustomCommand | null {
  const name = fallbackName.toLowerCase()
  if (!COMMAND_NAME.test(name)) return null
  const { front, body } = splitFrontmatter(raw)
  const template = body.trim()
  if (!template) return null
  return {
    name,
    description: front.description?.trim() || `Custom command /${name}`,
    source,
    ...(source === 'plugin' && plugin ? { plugin } : {}),
    template
  }
}

async function readCommandDir(
  dir: string,
  source: CustomCommandSource,
  containmentRoot: string,
  plugin?: string
): Promise<CustomCommand[]> {
  // The directory itself must resolve inside its owning root (rejects a symlinked commands/).
  if (!(await isPathInside(containmentRoot, dir))) return []
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return []
  }
  const commands: CustomCommand[] = []
  for (const entry of entries.sort()) {
    if (!entry.toLowerCase().endsWith('.md')) continue
    if (commands.length >= MAX_COMMANDS) break
    const path = join(dir, entry)
    try {
      const info = await stat(path)
      if (!info.isFile() || info.size > MAX_COMMAND_BYTES) continue
      if (!(await isPathInside(dir, path))) continue
      const raw = await readFile(path, 'utf8')
      const parsed = parseCommandFile(raw, entry.slice(0, -3), source, plugin)
      if (parsed) commands.push(parsed)
    } catch {
      // Unreadable command files are skipped rather than breaking the composer.
    }
  }
  return commands
}

/**
 * List commands for a project directory. Later local sources win on duplicate names:
 * plugin bundles (lowest) → `.opencode/commands` → `.claude/commands` → `.vibecoder/commands`
 * → user store (highest). Within plugins, alphabetical first bundle wins.
 */
export async function listProjectCommands(projectRoot: string, storeDir?: string): Promise<CustomCommand[]> {
  const byName = new Map<string, CustomCommand>()
  for (const pluginDir of await pluginBundleDirs(projectRoot)) {
    const pluginId = basename(pluginDir)
    for (const command of await readCommandDir(join(pluginDir, 'commands'), 'plugin', pluginDir, pluginId)) {
      if (!byName.has(command.name)) byName.set(command.name, command)
    }
  }
  const roots = [
    join(projectRoot, '.opencode', 'commands'),
    join(projectRoot, '.claude', 'commands'),
    join(projectRoot, '.vibecoder', 'commands')
  ]
  for (const dir of roots) {
    for (const command of await readCommandDir(dir, 'project', projectRoot)) byName.set(command.name, command)
  }
  if (storeDir) {
    for (const command of await readCommandDir(join(storeDir, 'commands'), 'user', storeDir)) byName.set(command.name, command)
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Resolve a renderer-supplied project directory against known bound project roots/workdirs. */
export function canonicalCommandRoot(candidate: string, allowedRoots: readonly string[]): string | null {
  const resolved = resolve(candidate)
  for (const root of allowedRoots) {
    const allowed = resolve(root)
    if (resolved === allowed || resolved.startsWith(`${allowed}${sep}`)) return resolved
  }
  return null
}
