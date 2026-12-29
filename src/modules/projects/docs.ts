// Project instruction and memory documents the desk edits from Settings → Memory.
// Main validates the project root and the known kind; content is bounded and written
// atomically inside the bound project folder.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export type ProjectDocKind = 'instructions' | 'agents' | 'claude' | 'memory' | 'decisions'

export const PROJECT_DOC_KINDS: readonly ProjectDocKind[] = [
  'instructions',
  'agents',
  'claude',
  'memory',
  'decisions'
]

const MAX_DOC_BYTES = 64 * 1024

export const PROJECT_DOC_PATHS: Record<ProjectDocKind, string> = {
  instructions: '.agentos/instructions.md',
  agents: 'AGENTS.md',
  claude: 'CLAUDE.md',
  memory: 'MEMORY.md',
  decisions: 'DECISIONS.md'
}

export function isProjectDocKind(raw: unknown): raw is ProjectDocKind {
  return typeof raw === 'string' && (PROJECT_DOC_KINDS as readonly string[]).includes(raw)
}

export interface ProjectDoc {
  ok: boolean
  kind?: ProjectDocKind
  path?: string
  exists?: boolean
  content?: string
  error?: string
}

export async function readProjectDoc(projectRoot: string, kind: ProjectDocKind): Promise<ProjectDoc> {
  const path = join(projectRoot, PROJECT_DOC_PATHS[kind])
  try {
    const info = await stat(path)
    if (!info.isFile()) return { ok: false, path, error: 'Not a regular file.' }
    if (info.size > MAX_DOC_BYTES) return { ok: false, path, error: 'File is larger than the 64 KB editor limit.' }
    const content = await readFile(path, 'utf8')
    return { ok: true, kind, path, exists: true, content }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { ok: true, kind, path, exists: false, content: '' }
    return { ok: false, path, error: 'Could not read the file.' }
  }
}

export async function writeProjectDoc(projectRoot: string, kind: ProjectDocKind, content: string): Promise<ProjectDoc> {
  const path = join(projectRoot, PROJECT_DOC_PATHS[kind])
  if (Buffer.byteLength(content, 'utf8') > MAX_DOC_BYTES) {
    return { ok: false, path, error: 'File is larger than the 64 KB editor limit.' }
  }
  try {
    await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    await writeFile(tmp, content, 'utf8')
    await rename(tmp, path)
    return { ok: true, kind, path, exists: true, content }
  } catch {
    return { ok: false, path, error: 'Could not save the file.' }
  }
}
