// Phase 8: the rules the settings surface uses. Two layers are checked here — the pure edits the
// panels call (`@modules/session`) and what actually survives the store on disk
// (`@modules/projects`). The sidecar's own behaviour (files it writes, requests it changes) is
// covered against a real sidecar in `sidecar-roundtrip.test.ts`, not here.
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EngineReport } from '@modules/protocol'
import {
  EMPTY_HOOK_DRAFT,
  EMPTY_MCP_DRAFT,
  defaultDeskEngineState,
  engineSettingsEqual,
  engineSettingsFrom,
  engineSettingsSummary,
  envFromText,
  envToText,
  browserHostError,
  computerUseAppError,
  withComputerUse,
  withComputerUseApp,
  withoutComputerUseApp,
  hookDraftError,
  hookId,
  hookSpecFromDraft,
  hookSummary,
  mcpDraftError,
  mcpSpecFromDraft,
  mcpTarget,
  pruneSkillSwitches,
  removeHook,
  removeMcp,
  splitArgs,
  upsertHook,
  upsertMcp,
  withBrowser,
  withBrowserHost,
  withHookEnabled,
  withMcpEnabled,
  withMemory,
  withSkill,
  withSkillRetractions,
  withTool,
  withoutBrowserHost,
  type HookDraft,
  type McpDraft,
  type WorkspaceEngineSettings
} from '@modules/session'
import {
  WorkspaceStore,
  defaultEngineSettings,
  isDefaultEngineSettings,
  sanitizeComputerUseSettings,
  sanitizeEngineSettings,
  sanitizeEngineSettingsMap,
  type ProjectEngineSettings
} from '@modules/projects'

const scratchDirs: string[] = []
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'vc2-engine-'))
  scratchDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const settingsWith = (over: Partial<WorkspaceEngineSettings> = {}): WorkspaceEngineSettings => ({
  ...defaultEngineSettings(),
  ...over
})

describe('hook drafts', () => {
  it('refuses a hook with nothing to run, and a timeout the engine would reject', () => {
    expect(hookDraftError({ ...EMPTY_HOOK_DRAFT, name: 'Lint' })).toMatch(/command/)
    expect(hookDraftError({ ...EMPTY_HOOK_DRAFT, command: 'echo hi' })).toMatch(/name/)
    expect(hookDraftError({ ...EMPTY_HOOK_DRAFT, name: 'Lint', command: 'echo hi', timeoutSeconds: '0' })).toMatch(
      /1–300/
    )
    expect(hookDraftError({ ...EMPTY_HOOK_DRAFT, name: 'Lint', command: 'echo hi', timeoutSeconds: '90' })).toBeNull()
  })

  it('slugs a name into a unique id', () => {
    const existing = [{ id: 'format', name: 'Format', event: 'postToolUse', command: 'x', enabled: true }] as const
    expect(hookId('Format after edit', [...existing])).toBe('format-after-edit')
    expect(hookId('Format', [...existing])).toBe('format-2')
    expect(hookId('   ', [...existing])).toBe('hook')
  })

  it('omits the fields the user left blank instead of sending empty ones', () => {
    const spec = hookSpecFromDraft({ ...EMPTY_HOOK_DRAFT, name: 'Lint', command: 'npm run lint' }, 'lint')
    expect(spec).toEqual({ id: 'lint', name: 'Lint', event: 'postToolUse', command: 'npm run lint', enabled: true })
    const full = hookSpecFromDraft(
      { name: 'Lint', event: 'preToolUse', command: 'npm run lint', matcher: 'shell', timeoutSeconds: '45' } as HookDraft,
      'lint'
    )
    expect(full.matcher).toBe('shell')
    expect(full.timeoutSeconds).toBe(45)
    expect(hookSummary(full)).toContain('Before a tool')
  })

  it('replaces by id and removes by id', () => {
    const first = hookSpecFromDraft({ ...EMPTY_HOOK_DRAFT, name: 'A', command: 'a' }, 'a')
    const second = hookSpecFromDraft({ ...EMPTY_HOOK_DRAFT, name: 'B', command: 'b' }, 'b')
    const list = upsertHook([first], second)
    expect(list.map((hook) => hook.id)).toEqual(['a', 'b'])
    const edited = upsertHook(list, { ...first, command: 'a2' })
    expect(edited.find((hook) => hook.id === 'a')?.command).toBe('a2')
    expect(removeHook(edited, 'a').map((hook) => hook.id)).toEqual(['b'])
  })

  it('switching a hook off keeps every other field', () => {
    const hook = hookSpecFromDraft({ ...EMPTY_HOOK_DRAFT, name: 'A', command: 'a', matcher: 'shell' }, 'a')
    const next = withHookEnabled(settingsWith({ hooks: [hook] }), 'a', false)
    expect(next.hooks[0]).toEqual({ ...hook, enabled: false })
    expect(withHookEnabled(next, 'a', true).hooks[0]).toEqual(hook)
  })
})

describe('MCP drafts', () => {
  it('checks the shape the sidecar also checks', () => {
    expect(mcpDraftError({ ...EMPTY_MCP_DRAFT, transport: 'stdio' })).toMatch(/name/)
    expect(mcpDraftError({ ...EMPTY_MCP_DRAFT, id: '1bad', command: 'x' })).toMatch(/letter/)
    expect(mcpDraftError({ ...EMPTY_MCP_DRAFT, id: 'fs' })).toMatch(/command/)
    expect(mcpDraftError({ ...EMPTY_MCP_DRAFT, id: 'fs', transport: 'http' })).toMatch(/URL/)
    expect(mcpDraftError({ ...EMPTY_MCP_DRAFT, id: 'fs', transport: 'http', url: 'ftp://x' })).toMatch(/URL/)
    expect(mcpDraftError({ ...EMPTY_MCP_DRAFT, id: 'fs', command: 'npx', url: 'http://127.0.0.1:1/mcp' })).toMatch(
      /not a URL/
    )
    expect(mcpDraftError({ ...EMPTY_MCP_DRAFT, id: 'fs', command: 'npx' })).toBeNull()
    expect(mcpDraftError({ ...EMPTY_MCP_DRAFT, id: 'fs', transport: 'sse', url: 'http://127.0.0.1:1/mcp' })).toBeNull()
  })

  it('keeps quoted arguments in one token', () => {
    expect(splitArgs('-y @mcp/server-filesystem "/tmp/my dir" --read-only')).toEqual([
      '-y',
      '@mcp/server-filesystem',
      '/tmp/my dir',
      '--read-only'
    ])
  })

  it('round-trips environment lines and ignores junk', () => {
    const env = envFromText('API_KEY=abc123\n# a comment\n\nPATH= /usr/bin \nnot-an-assignment\n')
    expect(env).toEqual([
      { name: 'API_KEY', value: 'abc123' },
      { name: 'PATH', value: '/usr/bin' }
    ])
    expect(envFromText(envToText(env))).toEqual(env)
  })

  it('writes only the fields the transport uses', () => {
    const stdio = mcpSpecFromDraft({ ...EMPTY_MCP_DRAFT, id: 'fs', command: 'npx', args: '-y server "/tmp"' } as McpDraft)
    expect(stdio).toEqual({
      id: 'fs',
      transport: 'stdio',
      enabled: true,
      command: 'npx',
      args: ['-y', 'server', '/tmp']
    })
    expect(mcpTarget(stdio)).toBe('npx -y server /tmp')
    const http = mcpSpecFromDraft({
      ...EMPTY_MCP_DRAFT,
      id: 'remote',
      transport: 'http',
      url: 'http://127.0.0.1:3000/mcp',
      env: 'TOKEN=abc'
    })
    expect(http).toEqual({
      id: 'remote',
      transport: 'http',
      enabled: true,
      url: 'http://127.0.0.1:3000/mcp',
      env: [{ name: 'TOKEN', value: 'abc' }]
    })
    expect(mcpTarget(http)).toBe('http://127.0.0.1:3000/mcp')
  })

  it('adds, toggles and removes a server', () => {
    const spec = mcpSpecFromDraft({ ...EMPTY_MCP_DRAFT, id: 'fs', command: 'npx' })
    const list = upsertMcp([], spec)
    expect(withMcpEnabled(settingsWith({ mcp: list }), 'fs', false).mcp[0].enabled).toBe(false)
    expect(removeMcp(list, 'fs')).toEqual([])
  })
})

describe('tool, skill and memory edits', () => {
  it('stores only the choice the engine would not have made anyway', () => {
    const off = withTool(settingsWith(), 'grep_code', false, true)
    expect(off.tools).toEqual({ grep_code: false })
    // Back to the engine's own default removes the entry, so the store stays honest about what you changed.
    expect(withTool(off, 'grep_code', true, true).tools).toEqual({})
    const skills = withSkill(settingsWith(), 'pdf', false, true)
    expect(skills.skills).toEqual({ pdf: false })
    expect(withSkill(skills, 'pdf', true, true).skills).toEqual({})
  })

  it('names a dropped skill switch once more, so the file it wrote gets cleaned', () => {
    // The desk sends its whole list and the sidecar replaces what it held, so a tool back at the
    // engine default needs nothing at all — but a skill the desk wrote off in the owner's own
    // SKILL.md has to be seen again, or the key would stay with nothing left to explain it.
    const off = withSkill(settingsWith(), 'pdf', false, true)
    expect(withSkillRetractions({ skills: [] }, off.skills).skills).toEqual([
      { id: 'pdf', enabled: true }
    ])
    // Still off, or never the desk's doing: nothing extra goes out.
    expect(withSkillRetractions({ skills: [{ id: 'pdf', enabled: false }] }, off.skills).skills).toEqual([
      { id: 'pdf', enabled: false }
    ])
    expect(withSkillRetractions({ skills: [] }, {}).skills).toEqual([])
    // A patch that says nothing about skills says nothing about the files either.
    expect(withSkillRetractions({ tools: [] }, off.skills)).toEqual({ tools: [] })

    // And the whole list always goes out, so a cleared tool arrives as an empty list, not silence.
    expect(engineSettingsFrom({ ...defaultDeskEngineState(), tools: {} }).tools).toEqual([])
  })

  it('sheds a skill switch whose file is gone', () => {
    // The engine's catalog is the only proof a switch still has something to write: a deleted skill
    // folder must not leave a switch that goes out with every later change and is answered by nothing.
    const reportWith = (skills: [string, boolean][]): EngineReport =>
      ({
        skills: skills.map(([id, managed]) => ({ id, name: id, managed }))
      }) as unknown as EngineReport
    const off = withSkill(settingsWith(), 'pdf', false, true)

    expect(pruneSkillSwitches(off, reportWith([['docx', true]])).skills).toEqual({})
    // A bundled skill has no editable file, so a switch naming one is not the desk's to keep either.
    expect(pruneSkillSwitches(off, reportWith([['pdf', false]])).skills).toEqual({})
    // Still editable (the id is matched the way the sidecar matches it): the same object back, so
    // the shell writes nothing.
    expect(pruneSkillSwitches(off, reportWith([['PDF', true]]))).toBe(off)
    // Nothing stored, nothing to look at.
    const clean = settingsWith()
    expect(pruneSkillSwitches(clean, reportWith([]))).toBe(clean)
  })

  it('keeps consolidation honest about needing the store on', () => {
    const next = withMemory(settingsWith(), { consolidate: true })
    expect(next.memory).toEqual({ enabled: false, injectProjectMemory: true, consolidate: true })
    expect(engineSettingsEqual(next, settingsWith({ memory: { enabled: false, injectProjectMemory: true, consolidate: true } }))).toBe(
      true
    )
    expect(isDefaultEngineSettings(next as ProjectEngineSettings)).toBe(false)
    expect(isDefaultEngineSettings(defaultEngineSettings() as ProjectEngineSettings)).toBe(true)
  })

  it('summarises what this project changes', () => {
    const settings = settingsWith({
      tools: { grep_code: false, shell: true },
      hooks: [
        { id: 'a', name: 'A', event: 'postToolUse', command: 'a', enabled: true },
        { id: 'b', name: 'B', event: 'stop', command: 'b', enabled: false }
      ],
      skills: { pdf: false },
      mcp: [{ id: 'fs', transport: 'stdio', command: 'npx', enabled: true }],
      memory: { enabled: true, injectProjectMemory: true, consolidate: false }
    })
    expect(engineSettingsSummary(settings)).toBe('2 tool edits · 1/2 hooks on · 1 skills off · 1/1 MCP on · memory on')
    expect(engineSettingsSummary(defaultEngineSettings())).toBe('')
  })
})

describe('browser policy edits', () => {
  it('validates hosts, adds/removes sorted exact hostnames, and summarises browsing', () => {
    expect(browserHostError('docs.python.org')).toBeNull()
    expect(browserHostError('  Docs.Python.ORG ')).toBeNull()
    expect(browserHostError('https://docs.python.org')).not.toBeNull()
    expect(browserHostError('localhost')).not.toBeNull()
    expect(browserHostError('127.0.0.1')).not.toBeNull()
    expect(browserHostError('a..b')).not.toBeNull()
    expect(browserHostError('a-.b')).not.toBeNull()
    expect(browserHostError('a-')).not.toBeNull()
    expect(browserHostError('-a')).not.toBeNull()
    expect(browserHostError('docs.python.org', ['docs.python.org'])).not.toBeNull()
    let settings = withBrowser(defaultEngineSettings(), { enabled: true })
    settings = withBrowserHost(settings, 'docs.python.org')
    settings = withBrowserHost(settings, 'example.org')
    expect(settings.browser).toEqual({ enabled: true, allowedHosts: ['docs.python.org', 'example.org'] })
    settings = withoutBrowserHost(settings, 'docs.python.org')
    expect(settings.browser.allowedHosts).toEqual(['example.org'])
    expect(engineSettingsSummary(settings)).toContain('browsing on (1 host)')
    const desk = engineSettingsFrom({ ...defaultDeskEngineState(), browser: settings.browser })
    expect(desk.browser).toEqual(settings.browser)
  })
})

describe('engine settings on disk', () => {
  it('persists one project, drops the key at defaults, and re-sanitises on read', () => {
    const dir = scratch()
    const store = new WorkspaceStore(dir)
    const root = '/tmp/vc2-project'
    const settings = settingsWith({
      tools: { web_fetch: false },
      hooks: [{ id: 'fmt', name: 'Format', event: 'postToolUse', command: 'prettier -w .', matcher: 'write_file', enabled: true }],
      skills: { pdf: false },
      mcp: [{ id: 'fs', transport: 'stdio', command: 'npx', args: ['-y', 'srv'], enabled: false }],
      memory: { enabled: true, injectProjectMemory: false, consolidate: true }
    })

    expect(store.setEngineSettings(root, settings)).toBe(true)
    expect(existsSync(store.engineFile)).toBe(true)
    expect(store.readEngineSettings()[root]).toEqual(settings)

    // A reopened store reads exactly what the desk wrote — including the wire arrays.
    const reopened = new WorkspaceStore(dir).load().engineSettings[root]
    expect(reopened).toEqual(settings)

    expect(store.setEngineSettings(root, defaultEngineSettings())).toBe(true)
    expect(store.readEngineSettings()[root]).toBeUndefined()
  })

  it('rejects a whole settings object that carries one row the engine would refuse', () => {
    // The store would rather drop the project's settings than hand the sidecar a row it refuses,
    // so a bad entry is loud here instead of silently missing from the next turn.
    const good = { id: 'ok', name: 'Ok', event: 'stop', command: 'echo', enabled: true }
    expect(sanitizeEngineSettings({ tools: { grep_code: false, '': true } })).toBeNull()
    expect(sanitizeEngineSettings({ hooks: [good, { id: 'bad', name: 'B', event: 'onFire', command: 'e', enabled: true }] })).toBeNull()
    expect(sanitizeEngineSettings({ hooks: [{ id: 'n', name: 'N', event: 'stop', enabled: true }] })).toBeNull()
    expect(sanitizeEngineSettings({ mcp: [{ id: 'nope!', transport: 'stdio', command: 'npx', enabled: true }] })).toBeNull()
    expect(sanitizeEngineSettings({ mcp: [{ id: 'p', transport: 'carrierPigeon', url: 'http://x', enabled: true }] })).toBeNull()
    expect(sanitizeEngineSettings(null)).toBeNull()

    const map = sanitizeEngineSettingsMap({
      '/tmp/bad': { hooks: [{ id: 'bad', name: 'B', event: 'onFire', command: 'e', enabled: true }] },
      '/tmp/good': { tools: { grep_code: false } }
    })
    expect(Object.keys(map)).toEqual(['/tmp/good'])
    expect(map['/tmp/good'].hooks).toEqual([])
    expect(map['/tmp/good'].memory).toEqual({ enabled: false, injectProjectMemory: true, consolidate: false })
  })
})


describe('computer-use app policy edits', () => {
  it('validates, edits and persists per-app allow/deny rules', () => {
    expect(computerUseAppError('Calculator')).toBeNull()
    expect(computerUseAppError('   ')).not.toBeNull()
    expect(computerUseAppError('Calculator', ['calculator'])).not.toBeNull()
    let settings = withComputerUse(defaultEngineSettings(), { defaultAppAccess: 'deny' })
    settings = withComputerUseApp(settings, '  Calculator  ', 'allow')
    expect(settings.computerUse).toEqual({
      defaultAppAccess: 'deny',
      apps: [{ app: 'Calculator', access: 'allow' }]
    })
    // A duplicate is ignored; removing drops the rule but keeps the default.
    expect(withComputerUseApp(settings, 'calculator', 'deny')).toBe(settings)
    settings = withoutComputerUseApp(settings, 'Calculator')
    expect(settings.computerUse).toEqual({ defaultAppAccess: 'deny', apps: [] })
    expect(engineSettingsSummary(settings)).toContain('computer apps listed (0 rules)')

    expect(sanitizeComputerUseSettings({ defaultAppAccess: 'deny', apps: [{ app: 'Notes', access: 'deny' }] })).toEqual({
      defaultAppAccess: 'deny',
      apps: [{ app: 'Notes', access: 'deny' }]
    })
    expect(sanitizeComputerUseSettings({ defaultAppAccess: 'deny', apps: [{ app: 'A', access: 'allow' }, { app: 'a', access: 'deny' }] })).toEqual({
      defaultAppAccess: 'deny',
      apps: [{ app: 'A', access: 'allow' }]
    })
    expect(sanitizeComputerUseSettings({ defaultAppAccess: 'maybe', apps: [] })).toBeNull()
    expect(sanitizeComputerUseSettings({ defaultAppAccess: 'deny', apps: [{ app: '', access: 'allow' }] })).toBeNull()
    expect(sanitizeEngineSettings({ computerUse: { defaultAppAccess: 'deny', apps: [{ app: 'x', access: 'nope' }] } })).toBeNull()
  })
})
