// Declarative plugin bundles under `.vibecoder/plugins/<id>/`: optional plugin.json metadata
// plus commands/agents/skills Markdown definitions. The bundle id is the folder name. Main
// reads these defensively (realpath confinement, bounded sizes, no executable loading) and
// the existing command/agent discovery paths merge them below local project definitions.
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'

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
  tools: number
}

export const PLUGIN_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/
export const MAX_PLUGINS = 50
const MAX_MANIFEST_BYTES = 128 * 1024
const MAX_SKILL_BYTES = 1024 * 1024

/** True only when both paths exist and `candidate` resolves inside `root`. */
export async function isPathInside(root: string, candidate: string): Promise<boolean> {
  try {
    const realRoot = await realpath(root)
    const realCandidate = await realpath(candidate)
    return realCandidate === realRoot || realCandidate.startsWith(`${realRoot}${sep}`)
  } catch {
    return false
  }
}

async function readManifest(dir: string): Promise<Record<string, unknown>> {
  const manifest = join(dir, 'plugin.json')
  try {
    if (!(await isPathInside(dir, manifest))) return {}
    const info = await stat(manifest)
    if (!info.isFile() || info.size > MAX_MANIFEST_BYTES) return {}
    const parsed: unknown = JSON.parse(await readFile(manifest, 'utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    // A bare folder with commands/agents still works as an unnamed bundle.
    return {}
  }
}

async function countMd(dir: string, containmentRoot: string): Promise<number> {
  try {
    if (!(await isPathInside(containmentRoot, dir))) return 0
    const entries = await readdir(dir, { withFileTypes: true })
    let count = 0
    for (const entry of entries) {
      if (!entry.name.toLowerCase().endsWith('.md')) continue
      const path = join(dir, entry.name)
      try {
        if (!(await isPathInside(dir, path))) continue
        if ((await stat(path)).isFile()) count += 1
      } catch {
        // skip unreadable
      }
    }
    return count
  } catch {
    return 0
  }
}

/** Sidecar skill discovery reads `.vibecoder/plugins/<id>/skills/<name>/SKILL.md`. */
async function countSkills(dir: string, containmentRoot: string): Promise<number> {
  try {
    if (!(await isPathInside(containmentRoot, dir))) return 0
    const entries = await readdir(dir, { withFileTypes: true })
    let count = 0
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const skillDir = join(dir, entry.name)
      if (!(await isPathInside(dir, skillDir))) continue
      const file = join(skillDir, 'SKILL.md')
      try {
        if (!(await isPathInside(skillDir, file))) continue
        const info = await stat(file)
        if (info.isFile() && info.size <= MAX_SKILL_BYTES) count += 1
      } catch {
        // not a skill folder
      }
    }
    return count
  } catch {
    return 0
  }
}

export async function pluginBundleDirs(projectRoot: string): Promise<string[]> {
  const root = join(projectRoot, '.vibecoder', 'plugins')
  // Reject a symlinked plugins root that escapes the bound project.
  if (!(await isPathInside(projectRoot, root))) return []
  try {
    const entries = await readdir(root, { withFileTypes: true })
    const dirs: string[] = []
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || !PLUGIN_ID.test(entry.name)) continue
      const dir = join(root, entry.name)
      if (!(await isPathInside(projectRoot, dir))) continue
      dirs.push(dir)
      if (dirs.length >= MAX_PLUGINS) break
    }
    return dirs
  } catch {
    return []
  }
}

export async function listProjectPlugins(projectRoot: string): Promise<ProjectPlugin[]> {
  const dirs = await pluginBundleDirs(projectRoot)
  const out: ProjectPlugin[] = []
  for (const dir of dirs) {
    const meta = await readManifest(dir)
    const id = basename(dir)
    out.push({
      id,
      name: typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : id,
      description: typeof meta.description === 'string' ? meta.description.trim() : '',
      path: dir,
      commands: await countMd(join(dir, 'commands'), dir),
      agents: await countMd(join(dir, 'agents'), dir),
      skills: await countSkills(join(dir, 'skills'), dir),
      hooks: Array.isArray(meta.hooks) ? meta.hooks.length : 0,
      mcp: Array.isArray(meta.mcp) ? meta.mcp.length : 0,
      tools: Array.isArray(meta.tools) ? meta.tools.length : 0
    })
  }
  return out
}
