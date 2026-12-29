// Custom subagent definitions: Markdown files in `.vibecoder/agents/*.md`, compatible
// `.claude/agents/*.md`, declarative plugin bundles under `.vibecoder/plugins/<id>/agents/`,
// and the store's global `agents/` folder. Main surfaces them for Settings and the task tool.
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isPathInside, pluginBundleDirs } from './plugins'

export type ProjectAgentSource = 'project' | 'claude' | 'user' | 'plugin'

export interface ProjectAgent {
  name: string
  description: string
  source: ProjectAgentSource
  /** Bundle id when `source` is `plugin`. */
  plugin?: string
  path: string
  content: string
}

const AGENT_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MAX_AGENTS = 60
const MAX_AGENT_BYTES = 64 * 1024

function parseFrontmatter(text: string): Record<string, string> {
  const normalized = text.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return {}
  const end = normalized.indexOf('\n---', 4)
  if (end < 0) return {}
  const front: Record<string, string> = {}
  for (const line of normalized.slice(4, end).split('\n')) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim())
    if (!match) continue
    let value = match[2]!.trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    front[match[1]!.toLowerCase()] = value
  }
  return front
}

async function readAgentDir(
  dir: string,
  source: ProjectAgentSource,
  max: number,
  containmentRoot: string,
  plugin?: string
): Promise<ProjectAgent[]> {
  // The directory itself must resolve inside its owning root (rejects a symlinked agents/).
  if (!(await isPathInside(containmentRoot, dir))) return []
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return []
  }
  const out: ProjectAgent[] = []
  for (const entry of entries.sort()) {
    if (!entry.toLowerCase().endsWith('.md') || out.length >= max) continue
    const path = join(dir, entry)
    try {
      const info = await stat(path)
      if (!info.isFile() || info.size > MAX_AGENT_BYTES) continue
      if (!(await isPathInside(dir, path))) continue
      const content = await readFile(path, 'utf8')
      const front = parseFrontmatter(content)
      const fallback = entry.slice(0, -3).toLowerCase()
      const name = (front.name || fallback).trim().toLowerCase()
      if (!AGENT_NAME.test(name)) continue
      out.push({
        name,
        description: front.description?.trim() || 'Custom subagent',
        source,
        ...(source === 'plugin' && plugin ? { plugin } : {}),
        path,
        content
      })
    } catch {
      // ignore unreadable agent definition
    }
  }
  return out
}

/**
 * List custom agents; precedence (later wins): plugin bundles (lowest) < user store
 * < `.claude/agents` < `.vibecoder/agents` (local project highest). Within plugins,
 * alphabetical first bundle wins.
 */
export async function listProjectAgents(projectRoot: string, storeDir?: string): Promise<ProjectAgent[]> {
  const byName = new Map<string, ProjectAgent>()
  for (const pluginDir of await pluginBundleDirs(projectRoot)) {
    const pluginId = basename(pluginDir)
    for (const agent of await readAgentDir(join(pluginDir, 'agents'), 'plugin', MAX_AGENTS, pluginDir, pluginId)) {
      if (!byName.has(agent.name)) byName.set(agent.name, agent)
    }
  }
  if (storeDir) {
    for (const agent of await readAgentDir(join(storeDir, 'agents'), 'user', MAX_AGENTS, storeDir)) {
      byName.set(agent.name, agent)
    }
  }
  for (const agent of await readAgentDir(join(projectRoot, '.claude', 'agents'), 'claude', MAX_AGENTS, projectRoot)) {
    byName.set(agent.name, agent)
  }
  for (const agent of await readAgentDir(join(projectRoot, '.vibecoder', 'agents'), 'project', MAX_AGENTS, projectRoot)) {
    byName.set(agent.name, agent)
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export function defaultAgentTemplate(name: string): string {
  return `---\nname: ${name}\ndescription: Focused subagent for ${name}\ntools: read_file, list_directory, glob_files, grep_code, find_symbol\n---\nYou are a focused subagent. Work only on the task you are given and return a concise report.\n`
}

export async function writeProjectAgent(
  projectRoot: string,
  rawName: string,
  content: string
): Promise<{ ok: boolean; agent?: ProjectAgent; error?: string }> {
  const name = rawName.trim().toLowerCase()
  if (!AGENT_NAME.test(name)) return { ok: false, error: 'Agent name must match ^[a-z0-9][a-z0-9_-]{0,63}$.' }
  if (Buffer.byteLength(content, 'utf8') > MAX_AGENT_BYTES) return { ok: false, error: 'Agent file is larger than 64 KB.' }
  const path = join(projectRoot, '.vibecoder', 'agents', `${name}.md`)
  try {
    await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    await writeFile(tmp, content, 'utf8')
    await rename(tmp, path)
    const front = parseFrontmatter(content)
    return {
      ok: true,
      agent: {
        name,
        description: front.description?.trim() || 'Custom subagent',
        source: 'project',
        path,
        content
      }
    }
  } catch {
    return { ok: false, error: 'Could not save the agent definition.' }
  }
}
