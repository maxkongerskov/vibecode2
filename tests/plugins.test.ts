import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listProjectAgents, listProjectCommands, listProjectPlugins } from '@modules/projects'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(prefix = 'vibecode2-plugin-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

describe('declarative plugin bundles', () => {
  it('lists bundles with accurate counts and surfaces plugin commands/agents with provenance', async () => {
    const root = tempDir()
    const bundle = join(root, '.vibecoder/plugins/review-kit')
    write(join(bundle, 'plugin.json'), JSON.stringify({
      id: 'review-kit',
      name: 'Review Kit',
      description: 'Review helpers',
      tools: [{ name: 'check', command: 'check', inputSchema: { type: 'object', properties: {} } }],
      hooks: [{ id: 'h', name: 'H', event: 'postToolUse', command: 'true', enabled: true }],
      mcp: [{ id: 'm', transport: 'http', url: 'http://127.0.0.1:9/mcp', enabled: true }]
    }))
    write(join(bundle, 'commands/audit.md'), '---\ndescription: Audit\n---\nAudit $ARGUMENTS')
    write(join(bundle, 'agents/auditor.md'), '---\nname: auditor\ndescription: Auditor\n---\nAudit code')
    write(join(bundle, 'skills/audit-skill/SKILL.md'), '---\nname: audit-skill\ndescription: Audit skill\n---\nBody')
    write(join(bundle, 'skills/not-a-skill.md'), 'ignored: sidecar only reads <name>/SKILL.md')

    const plugins = await listProjectPlugins(root)
    expect(plugins).toEqual([
      {
        id: 'review-kit',
        name: 'Review Kit',
        description: 'Review helpers',
        path: bundle,
        commands: 1,
        agents: 1,
        skills: 1,
        hooks: 1,
        mcp: 1,
        tools: 1
      }
    ])
    expect(await listProjectCommands(root)).toEqual([
      {
        name: 'audit',
        description: 'Audit',
        source: 'plugin',
        plugin: 'review-kit',
        template: 'Audit $ARGUMENTS'
      }
    ])
    expect(await listProjectAgents(root)).toEqual([
      {
        name: 'auditor',
        description: 'Auditor',
        source: 'plugin',
        plugin: 'review-kit',
        path: join(bundle, 'agents/auditor.md'),
        content: '---\nname: auditor\ndescription: Auditor\n---\nAudit code'
      }
    ])
  })

  it('keeps local project and user definitions above plugin definitions and is deterministic across bundles', async () => {
    const root = tempDir()
    const store = tempDir('vibecode2-plugin-store-')
    for (const id of ['a-kit', 'b-kit']) {
      write(join(root, '.vibecoder/plugins', id, 'commands/audit.md'), `---\ndescription: ${id} audit\n---\n${id} audit`)
      write(join(root, '.vibecoder/plugins', id, 'commands/shared.md'), `---\ndescription: ${id} shared\n---\n${id} shared`)
      write(join(root, '.vibecoder/plugins', id, 'agents/auditor.md'), `---\nname: auditor\ndescription: ${id} auditor\n---\n${id} auditor`)
      write(join(root, '.vibecoder/plugins', id, 'agents/reviewer.md'), `---\nname: reviewer\ndescription: ${id} reviewer\n---\n${id} reviewer`)
    }
    write(join(root, '.vibecoder/commands/audit.md'), '---\ndescription: Local audit\n---\nlocal audit')
    write(join(root, '.vibecoder/agents/auditor.md'), '---\nname: auditor\ndescription: Local auditor\n---\nlocal auditor')
    write(join(store, 'commands/shared.md'), '---\ndescription: User shared\n---\nuser shared')
    write(join(store, 'agents/reviewer.md'), '---\nname: reviewer\ndescription: User reviewer\n---\nuser reviewer')

    const commands = await listProjectCommands(root, store)
    expect(commands.map((command) => `${command.name}:${command.source}:${command.plugin ?? ''}:${command.description}`)).toEqual([
      'audit:project::Local audit',
      'shared:user::User shared'
    ])
    const agents = await listProjectAgents(root, store)
    expect(agents.map((agent) => `${agent.name}:${agent.source}:${agent.plugin ?? ''}:${agent.description}`)).toEqual([
      'auditor:project::Local auditor',
      'reviewer:user::User reviewer'
    ])
  })

  it('uses the alphabetically first bundle when plugins collide', async () => {
    const root = tempDir()
    write(join(root, '.vibecoder/plugins/a-kit/commands/check.md'), '---\ndescription: A\n---\na')
    write(join(root, '.vibecoder/plugins/b-kit/commands/check.md'), '---\ndescription: B\n---\nb')
    write(join(root, '.vibecoder/plugins/a-kit/agents/checker.md'), '---\nname: checker\ndescription: A\n---\na')
    write(join(root, '.vibecoder/plugins/b-kit/agents/checker.md'), '---\nname: checker\ndescription: B\n---\nb')
    const commands = await listProjectCommands(root)
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({ name: 'check', plugin: 'a-kit', description: 'A' })
    const agents = await listProjectAgents(root)
    expect(agents).toHaveLength(1)
    expect(agents[0]).toMatchObject({ name: 'checker', plugin: 'a-kit', description: 'A' })
  })

  it('ignores invalid bundle names and symlinked files or directories that escape their root', async () => {
    const root = tempDir()
    const outside = tempDir('vibecode2-plugin-outside-')
    write(join(outside, 'secret/commands/leak.md'), '---\ndescription: Leak\n---\nleak')
    write(join(outside, 'secret/agents/leaker.md'), '---\nname: leaker\ndescription: Leak\n---\nleak')
    write(join(outside, 'escape.md'), '---\ndescription: Escaped\n---\nescaped')
    write(join(outside, 'plugin.json'), JSON.stringify({ id: 'evil', name: 'Escaped Manifest' }))

    const bundle = join(root, '.vibecoder/plugins/valid-kit')
    mkdirSync(join(bundle, 'commands'), { recursive: true })
    mkdirSync(join(bundle, 'agents'), { recursive: true })
    mkdirSync(join(root, '.vibecoder/plugins/Bad Name/commands'), { recursive: true })
    write(join(root, '.vibecoder/plugins/Bad Name/commands/nope.md'), 'nope')
    // Valid bundle with symlinked metadata and Markdown files escaping the bundle.
    symlinkSync(join(outside, 'plugin.json'), join(bundle, 'plugin.json'))
    symlinkSync(join(outside, 'escape.md'), join(bundle, 'commands/escape.md'))
    symlinkSync(join(outside, 'escape.md'), join(bundle, 'agents/escape.md'))
    // Symlinked command/agent directories pointing outside the bundle.
    write(join(root, '.vibecoder/plugins/linked-kit/placeholder'), 'x')
    symlinkSync(join(outside, 'secret/commands'), join(root, '.vibecoder/plugins/linked-kit/commands'))
    symlinkSync(join(outside, 'secret/agents'), join(root, '.vibecoder/plugins/linked-kit/agents'))
    // Symlinked bundle directory itself.
    symlinkSync(join(outside, 'secret'), join(root, '.vibecoder/plugins/symlink-kit'))

    const plugins = await listProjectPlugins(root)
    expect(plugins.map((plugin) => plugin.id)).toEqual(['linked-kit', 'valid-kit'])
    expect(plugins.find((plugin) => plugin.id === 'valid-kit')).toMatchObject({
      name: 'valid-kit',
      description: '',
      commands: 0,
      agents: 0
    })
    expect(plugins.find((plugin) => plugin.id === 'linked-kit')).toMatchObject({ commands: 0, agents: 0 })
    expect(await listProjectCommands(root)).toEqual([])
    expect(await listProjectAgents(root)).toEqual([])
  })

  it('rejects a symlinked plugins root that escapes the project', async () => {
    const root = tempDir()
    const outside = tempDir('vibecode2-plugin-root-')
    write(join(outside, 'kit/commands/leak.md'), 'leak')
    write(join(outside, 'kit/agents/leaker.md'), '---\nname: leaker\n---\nleak')
    mkdirSync(join(root, '.vibecoder'), { recursive: true })
    symlinkSync(outside, join(root, '.vibecoder/plugins'))
    expect(await listProjectPlugins(root)).toEqual([])
    expect(await listProjectCommands(root)).toEqual([])
    expect(await listProjectAgents(root)).toEqual([])
  })
})
