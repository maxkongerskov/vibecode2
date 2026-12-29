// Create a project skill in `.vibecoder/skills/<name>/SKILL.md`. AgentCore discovers it
// on the next turn (progressive-disclosure skills, agentskills.io compatible).
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/
const MAX_SKILL_BYTES = 64 * 1024

export function defaultSkillContent(name: string, description: string): string {
  const desc = description.trim() || `Reusable workflow for ${name}`
  return `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\nDescribe when to use this skill and the exact steps to follow.\n`
}

export async function createProjectSkill(
  projectRoot: string,
  rawName: string,
  rawDescription?: string
): Promise<{ ok: boolean; path?: string; name?: string; error?: string }> {
  const name = rawName.trim().toLowerCase()
  if (!SKILL_NAME.test(name) || name.length > 64) {
    return { ok: false, error: 'Skill name must be lowercase letters/digits separated by single hyphens.' }
  }
  const content = defaultSkillContent(name, rawDescription ?? '')
  if (Buffer.byteLength(content, 'utf8') > MAX_SKILL_BYTES) return { ok: false, error: 'Skill is too large.' }
  const dir = join(projectRoot, '.vibecoder', 'skills', name)
  const path = join(dir, 'SKILL.md')
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(path, content, { encoding: 'utf8', flag: 'wx' })
    return { ok: true, path, name }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return { ok: false, error: code === 'EEXIST' ? 'A skill with that name already exists.' : 'Could not create the skill.' }
  }
}
