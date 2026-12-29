// Slash commands: pure parser/template helpers, project command discovery, and the
// composer menu (SSR).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BUILTIN_COMMANDS,
  Composer,
  expandCommandTemplate,
  findCommand,
  matchingCommands,
  parseSlashCommand,
  slashQuery,
  type SlashCommand
} from '@modules/composer'
import { canonicalCommandRoot, listProjectCommands, parseCommandFile } from '@modules/projects'
import { DEFAULT_MODES } from '@modules/modes'

const tempDirs: string[] = []

function tempProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vibecode2-commands-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('slash command helpers', () => {
  it('parses names and arguments, and rejects ordinary prose', () => {
    expect(parseSlashCommand('/compact')).toEqual({ name: 'compact', args: '' })
    expect(parseSlashCommand('  /Think high  ')).toEqual({ name: 'think', args: 'high' })
    expect(parseSlashCommand('/custom one two\nthree')).toEqual({ name: 'custom', args: 'one two\nthree' })
    expect(parseSlashCommand('hello /compact')).toBeNull()
    expect(parseSlashCommand('/')).toBeNull()
  })

  it('detects the command token while typing and closes after arguments start', () => {
    expect(slashQuery('/')).toBe('')
    expect(slashQuery('/co')).toBe('co')
    expect(slashQuery('/THINK')).toBe('think')
    expect(slashQuery('/compact ')).toBeNull()
    expect(slashQuery('hello')).toBeNull()
    expect(slashQuery('/a\nb')).toBeNull()
  })

  it('filters by name prefix and keeps built-ins discoverable', () => {
    expect(matchingCommands(BUILTIN_COMMANDS, 'co').map((command) => command.name)).toEqual(['compact', 'commit'])
    expect(matchingCommands(BUILTIN_COMMANDS, '').length).toBe(BUILTIN_COMMANDS.length)
    expect(findCommand(BUILTIN_COMMANDS, 'PLAN')?.name).toBe('plan')
    expect(findCommand(BUILTIN_COMMANDS, 'undo')?.source).toBe('builtin')
    expect(findCommand(BUILTIN_COMMANDS, 'rewind')?.source).toBe('builtin')
    expect(findCommand(BUILTIN_COMMANDS, 'compact')?.args).toBe('[focus]')
    expect(findCommand(BUILTIN_COMMANDS, 'init')?.template).toContain('AGENTS.md')
    expect(findCommand(BUILTIN_COMMANDS, 'review')?.template).toContain('Do not modify files yet')
    expect(findCommand(BUILTIN_COMMANDS, 'verify')?.template).toContain('re-run the checks')
    expect(findCommand(BUILTIN_COMMANDS, 'commit')?.template).toContain('Do not push yet')
    expect(findCommand(BUILTIN_COMMANDS, 'pr')?.template).toContain('create_pull_request')
    expect(findCommand(BUILTIN_COMMANDS, 'missing')).toBeNull()
  })

  it('expands custom templates with $ARGUMENTS or appends them', () => {
    expect(expandCommandTemplate('Run $ARGUMENTS with care', 'npm test')).toBe('Run npm test with care')
    expect(expandCommandTemplate('Run tests', 'unit')).toBe('Run tests\n\nunit')
    expect(expandCommandTemplate('Run tests\n', '')).toBe('Run tests')
  })
})

describe('custom command files', () => {
  it('parses frontmatter and rejects unsafe names or empty bodies', () => {
    const parsed = parseCommandFile('---\ndescription: "Run the tests"\n---\nRun $ARGUMENTS\n', 'test', 'project')
    expect(parsed).toEqual({ name: 'test', description: 'Run the tests', source: 'project', template: 'Run $ARGUMENTS' })
    expect(parseCommandFile('body only', 'deploy', 'user')?.description).toBe('Custom command /deploy')
    expect(parseCommandFile('   ', 'empty', 'project')).toBeNull()
    expect(parseCommandFile('body', '../evil', 'project')).toBeNull()
  })

  it('discovers project, Claude/OpenCode-compatible and user commands with later sources winning', async () => {
    const root = tempProject()
    const store = tempProject()
    mkdirSync(join(root, '.opencode/commands'), { recursive: true })
    mkdirSync(join(root, '.claude/commands'), { recursive: true })
    mkdirSync(join(root, '.vibecoder/commands'), { recursive: true })
    mkdirSync(join(store, 'commands'), { recursive: true })
    writeFileSync(join(root, '.opencode/commands/review.md'), '---\ndescription: OpenCode review\n---\nopencode review')
    writeFileSync(join(root, '.claude/commands/review.md'), '---\ndescription: Claude review\n---\nclaude review')
    writeFileSync(join(root, '.vibecoder/commands/review.md'), '---\ndescription: Vibe review\n---\nvibe $ARGUMENTS')
    writeFileSync(join(root, '.vibecoder/commands/notes.txt'), 'ignored')
    writeFileSync(join(root, '.vibecoder/commands/evil name.md'), 'ignored')
    writeFileSync(join(store, 'commands/ship.md'), '---\ndescription: Ship it\n---\nship it')

    const commands = await listProjectCommands(root, store)
    expect(commands.map((command) => `${command.name}:${command.source}`)).toEqual(['review:project', 'ship:user'])
    expect(commands.find((command) => command.name === 'review')).toMatchObject({
      description: 'Vibe review',
      template: 'vibe $ARGUMENTS'
    })
  })

  it('canonicalises command roots only inside known project/worktree roots', () => {
    const root = tempProject()
    expect(canonicalCommandRoot(root, [root])).toBe(root)
    expect(canonicalCommandRoot(`${root}/..`, [root])).toBeNull()
  })
})

describe('composer slash menu', () => {
  const base = {
    value: '/',
    onChange: () => undefined,
    onSubmit: () => undefined,
    busy: false,
    modes: DEFAULT_MODES,
    onModesChange: () => undefined,
    capability: null,
    models: [],
    activeModelId: null
  }

  it('shows built-ins and custom commands while typing /', () => {
    const custom: SlashCommand[] = [
      { name: 'deploy', description: 'Deploy the preview', source: 'project', template: 'Deploy $ARGUMENTS' }
    ]
    const markup = renderToStaticMarkup(createElement(Composer, { ...base, commands: custom }))
    expect(markup).toContain('data-testid="slash-menu"')
    expect(markup).toContain('data-command="compact"')
    expect(markup).toContain('data-command="deploy"')
    expect(markup).toContain('Deploy the preview')
  })

  it('marks plugin-provided slash commands with their provenance', () => {
    const custom: SlashCommand[] = [
      {
        name: 'audit',
        description: 'Audit with the review kit',
        source: 'plugin',
        plugin: 'review-kit',
        template: 'Audit $ARGUMENTS'
      }
    ]
    const markup = renderToStaticMarkup(createElement(Composer, { ...base, commands: custom }))
    expect(markup).toMatch(/data-command="audit"[^>]*data-source="plugin"/)
    expect(markup).toMatch(/data-command="audit"[^>]*data-plugin="review-kit"/)
  })

  it('renders the jobs trigger when background jobs are running', () => {
    const withJobs = renderToStaticMarkup(
      createElement(Composer, {
        ...base,
        value: '',
        jobs: [{ id: 'j1', kind: 'shell', status: 'running', command: 'npm run dev', outputPreview: 'ready', startedAt: '2026-12-29T00:00:00Z' }]
      })
    )
    expect(withJobs).toContain('data-testid="jobs-button"')
    expect(withJobs).toContain('aria-label="Background jobs: 1 running of 1"')
    const without = renderToStaticMarkup(createElement(Composer, { ...base, value: '' }))
    expect(without).not.toContain('data-testid="jobs-button"')
  })

  it('renders image attachment chips inside the card', () => {
    const markup = renderToStaticMarkup(
      createElement(Composer, {
        ...base,
        value: '',
        attachments: [{ path: '/tmp/bug.png', name: 'bug.png' }],
        onRemoveAttachment: () => undefined
      })
    )
    expect(markup).toContain('data-testid="composer-attachments"')
    expect(markup).toContain('bug.png')
    expect(markup).toContain('aria-label="Remove bug.png"')
  })

  it('filters the menu by prefix and closes once arguments begin', () => {
    const filtered = renderToStaticMarkup(createElement(Composer, { ...base, value: '/co' }))
    expect(filtered).toContain('data-command="compact"')
    expect(filtered).not.toContain('data-command="plan"')

    const withArgs = renderToStaticMarkup(createElement(Composer, { ...base, value: '/think high' }))
    expect(withArgs).not.toContain('data-testid="slash-menu"')
  })
})
