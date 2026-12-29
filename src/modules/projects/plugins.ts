// Declarative plugin bundles under `.vibecoder/plugins/<id>/`: plugin.json metadata plus
// commands/ and agents/ Markdown definitions, which the existing discovery paths load.
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

export interface ProjectPlugin {
  id: string
  name: string
  description: string
  path: string
  commands: number
  agents: number
  skills: number
  hooks: number
  mcp: number
}

const PLUGIN_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MAX_PLUGINS = 50

async function countMd(dir: string): Promise<number> {
  try {
    const entries = await readdir(dir)
    let count = 0
    for (const entry of entries) {
      if (!entry.toLowerCase().endsWith('.md')) continue
      try {
        if ((await stat(join(dir, entry))).isFile()) count += 1
      } catch {
        // skip unreadable
      }
    }
    return count
  } catch {
    return 0
  }
}

export async function pluginBundleDirs(projectRoot: string): Promise<string[]> {
  const root = join(projectRoot, '.vibecoder', 'plugins')
  try {
    const entries = await readdir(root, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && PLUGIN_ID.test(entry.name))
      .map((entry) => join(root, entry.name))
      .sort()
      .slice(0, MAX_PLUGINS)
  } catch {
    return []
  }
}

export async function listProjectPlugins(projectRoot: string): Promise<ProjectPlugin[]> {
  const dirs = await pluginBundleDirs(projectRoot)
  const out: ProjectPlugin[] = []
  for (const dir of dirs) {
    let meta: Record<string, unknown> = {}
    try {
      meta = JSON.parse(await readFile(join(dir, 'plugin.json'), 'utf8')) as Record<string, unknown>
    } catch {
      // A bare folder with commands/agents still works as an unnamed bundle.
    }
    const id = typeof meta.id === 'string' && PLUGIN_ID.test(meta.id) ? meta.id : dir.split('/').pop() ?? 'plugin'
    const skillCount = await countMd(join(dir, 'skills'))
    out.push({
      id,
      name: typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : id,
      description: typeof meta.description === 'string' ? meta.description.trim() : '',
      path: dir,
      commands: await countMd(join(dir, 'commands')),
      agents: await countMd(join(dir, 'agents')),
      skills: skillCount,
      hooks: Array.isArray(meta.hooks) ? meta.hooks.length : 0,
      mcp: Array.isArray(meta.mcp) ? meta.mcp.length : 0
    })
  }
  return out
}
