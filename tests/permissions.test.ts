// Phase 7: approvals and safety. The permissions module mirrors AgentCore's grammar
// (SafeBash + CommandPrefixNormalizer + permissions.json rules) as an advisory layer, the
// transcript folds patch reviews and the plan checklist into blocks, and DeskController
// carries rules, patch decisions and the blocked log. Engine authority is proven against
// the real sidecar in sidecar-roundtrip.test.ts.
import { describe, expect, it } from 'vitest'
import type { EventMessage, PermissionRule, ServerMessage } from '@modules/protocol'
import {
  DeskController,
  type DeskBridge,
  type DeskCommand,
  type DeskCommandResult,
  type DeskProbe,
  type DeskStartInput,
  type DeskStartResult
} from '@modules/session'
import {
  EMPTY_RULE_DRAFT,
  blockedFromApproval,
  blockedFromPatch,
  blockedFromToolResult,
  buildRule,
  commandPrefix,
  describeRule,
  isDangerousCommand,
  makeBlockedEntry,
  removeRuleAt,
  ruleKindLabel,
  sameRule,
  suggestionForApproval,
  suggestionLabel,
  subjectFromArguments,
  upsertRule,
  type BlockedEntry
} from '@modules/permissions'
import { decidePatch, emptyTranscript, applyEvent, isBlockHidden, parsePlanChecklist } from '@modules/transcript'

const PROJECT = '/Users/max/Projects/alpha'

/* ── Advisory shell classification (port of SafeBash / CommandPrefixNormalizer) ─────── */

describe('shell classification', () => {
  it('takes the same command prefix as the engine', () => {
    expect(commandPrefix('git status -sb')).toBe('git status')
    // The engine's normalizer takes the first non-flag token after the primary, so a
    // global `-C <dir>` reads as the subcommand. VibeCode2 stays faithful to that rule.
    expect(commandPrefix('git -C /tmp/repo log --oneline')).toBe('git /tmp/repo')
    expect(commandPrefix('npm run build')).toBe('npm run')
    expect(commandPrefix('npm test')).toBe('npm test')
    expect(commandPrefix('pnpm run lint')).toBe('pnpm run')
    expect(commandPrefix('docker compose up -d')).toBe('docker compose')
    expect(commandPrefix('docker ps')).toBe('docker ps')
    expect(commandPrefix('kubectl get pods')).toBe('kubectl get')
    expect(commandPrefix('/usr/bin/true --flag')).toBe('true')
    expect(commandPrefix('env FOO=1 nice -n 5 rg TODO')).toBe('rg')
    expect(commandPrefix('git status && npm test')).toBe('git status')
  })

  it('flags the destructive shapes the engine refuses to auto-allow', () => {
    expect(isDangerousCommand('rm -rf /tmp/build')).toBe(true)
    expect(isDangerousCommand('sudo rm -r build')).toBe(true)
    expect(isDangerousCommand('git reset --hard HEAD~1')).toBe(true)
    expect(isDangerousCommand('echo hi && kill 1234')).toBe(true)
    expect(isDangerousCommand('env x=1 eval "rm -r build"')).toBe(true)
    expect(isDangerousCommand('git status')).toBe(false)
    expect(isDangerousCommand('rg TODO')).toBe(false)
  })
})

/* ── Rule editor grammar ───────────────────────────────────────────────────────────── */

describe('permission rules', () => {
  it('builds a rule from the editor draft per match mode', () => {
    expect(buildRule({ ...EMPTY_RULE_DRAFT, kind: 'allow', tool: 'run_shell', mode: 'prefix', value: 'git status' })).toEqual({
      ok: true,
      rule: { kind: 'allow', tool: 'run_shell', ruleContent: 'git status' }
    })
    expect(buildRule({ ...EMPTY_RULE_DRAFT, kind: 'deny', tool: 'fetch_url', mode: 'host', value: '*.example.com' })).toEqual({
      ok: true,
      rule: { kind: 'deny', tool: 'fetch_url', ruleContent: '*.example.com' }
    })
    expect(buildRule({ ...EMPTY_RULE_DRAFT, kind: 'ask', tool: 'write_file', mode: 'tool', value: '  ' })).toEqual({
      ok: true,
      rule: { kind: 'ask', tool: 'write_file' }
    })
    expect(buildRule({ ...EMPTY_RULE_DRAFT, kind: 'allow', tool: 'run_shell', mode: 'contains', value: 'curl' })).toEqual({
      ok: true,
      rule: { kind: 'allow', tool: 'run_shell', commandContains: 'curl' }
    })
  })

  it('refuses an empty criterion and trims the value', () => {
    expect(buildRule({ ...EMPTY_RULE_DRAFT, mode: 'prefix', value: '   ' }).ok).toBe(false)
    const built = buildRule({ ...EMPTY_RULE_DRAFT, mode: 'prefix', value: '  npm test  ' })
    expect(built.ok && built.rule.ruleContent).toBe('npm test')
  })

  it('upserts by identity and removes by index', () => {
    const rule: PermissionRule = { kind: 'allow', tool: 'run_shell', ruleContent: 'git status' }
    const other: PermissionRule = { kind: 'deny', tool: 'delete_file' }
    let rules: PermissionRule[] = []
    rules = upsertRule(rules, rule)
    rules = upsertRule(rules, other)
    rules = upsertRule(rules, { kind: 'allow', tool: 'run_shell', ruleContent: 'git status' })
    expect(rules).toHaveLength(2)
    expect(sameRule(rules[0]!, rule)).toBe(true)
    expect(removeRuleAt(rules, 0)).toEqual([other])
    expect(describeRule(rule)).toContain('git status')
    expect(ruleKindLabel('ask')).toMatch(/ask/i)
  })

  it('suggests an allow rule for a plain shell call and none for a dangerous one', () => {
    const suggestion = suggestionForApproval('run_shell', 'git status -sb')
    expect(suggestion).toEqual({ kind: 'allow', tool: 'run_shell', ruleContent: 'git status' })
    expect(suggestionLabel(suggestion!)).toContain('git status')
    expect(suggestionForApproval('run_shell', 'rm -rf build')).toBeNull()
    expect(suggestionForApproval('write_file', undefined)).toBeNull()
  })
})

/* ── Blocked-log drafts ────────────────────────────────────────────────────────────── */

describe('blocked log drafts', () => {
  it('records engine dispatch refusals and skips settled echoes', () => {
    expect(blockedFromToolResult('run_shell', '{"command":"rm -rf build"}', 'Plan mode: dangerous shell commands are blocked.')).toEqual({
      tool: 'run_shell',
      subject: 'rm -rf build',
      outcome: 'denied',
      reason: 'Plan mode: dangerous shell commands are blocked.'
    })
    expect(blockedFromToolResult('run_shell', '{}', 'Denied by rule for tool \'run_shell\'')).not.toBeNull()
    expect(blockedFromToolResult('run_shell', '{}', 'User denied \'run_shell\': not now')).toBeNull()
    expect(blockedFromToolResult('read_file', '{}', 'file contents here')).toBeNull()
  })

  it('records the user denying or never-allowing at the row', () => {
    const denied = blockedFromApproval({ toolName: 'run_shell', command: 'npm publish', reason: 'not from this machine' }, 'deny')
    expect(denied.outcome).toBe('ask_denied')
    expect(denied.reason).toContain('not from this machine')
    const never = blockedFromApproval({ toolName: 'run_shell', command: 'npm publish' }, 'never')
    expect(never.reason).toContain('Never allow')
    expect(blockedFromPatch('src/app.ts').reason).toContain('src/app.ts')
  })

  it('builds a stored entry with an id, ISO timestamp and session', () => {
    const entry = makeBlockedEntry(blockedFromPatch('a.ts'), { projectRoot: PROJECT, sessionId: 's-1', now: 1_700_000_000_000, id: 'b-1' })
    expect(entry.id).toBe('b-1')
    expect(entry.timestamp).toBe(new Date(1_700_000_000_000).toISOString())
    expect(entry.projectRoot).toBe(PROJECT)
    expect(entry.sessionId).toBe('s-1')
    const auto = makeBlockedEntry(blockedFromPatch('a.ts'), { projectRoot: PROJECT })
    expect(auto.id.startsWith('b-')).toBe(true)
    expect(auto.sessionId).toBeUndefined()
  })

  it('reads a subject out of tool arguments', () => {
    expect(subjectFromArguments('{"path":"src/a.ts"}')).toBe('src/a.ts')
    expect(subjectFromArguments('{"query":"tomcat"}')).toBe('tomcat')
    expect(subjectFromArguments('not json at all', 'fallback')).toBe('not json at all')
    expect(subjectFromArguments(undefined, 'run_shell')).toBe('run_shell')
  })
})

/* ── Transcript: plan card and patch review ────────────────────────────────────────── */

const PLAN_RESULT = `Created plan.
Plan — Ship the desk
1. [x] Wire the reducer
2. [~] Build the sheet
3. [ ] Screenshot the gate → waiting on the build
Progress: 1/3 complete`

describe('plan card', () => {
  it('parses the engine checklist', () => {
    const plan = parsePlanChecklist(PLAN_RESULT)
    expect(plan).not.toBeNull()
    expect(plan?.goal).toBe('Ship the desk')
    expect(plan?.steps.map((step) => step.status)).toEqual(['done', 'inProgress', 'pending'])
    expect(plan?.steps[2]?.result).toBe('waiting on the build')
    expect(plan?.complete).toBe(1)
    expect(plan?.total).toBe(3)
  })

  it('returns null for anything that is not a checklist', () => {
    expect(parsePlanChecklist('Updated todo 2.')).toBeNull()
    expect(parsePlanChecklist('')).toBeNull()
  })

  it('folds plan tool results into one live card and keeps it visible in focus mode', () => {
    let state = emptyTranscript()
    state = applyEvent(state, event('turn.started', { turnId: 't1' }), 0)
    state = applyEvent(state, toolCall('p1', 'create_plan', '{"goal":"Ship the desk"}'), 1)
    state = applyEvent(state, toolResult('p1', 'create_plan', PLAN_RESULT), 2)
    const cards = state.blocks.filter((block) => block.kind === 'plan')
    expect(cards).toHaveLength(1)
    expect(state.blocks.some((block) => block.kind === 'tool' && block.id === 'tool-p1')).toBe(true)
    const card = cards[0] as { goal: string; complete: number }
    expect(card.goal).toBe('Ship the desk')
    expect(card.complete).toBe(1)

    state = applyEvent(state, toolCall('p2', 'update_todo', '{"id":"2","status":"in_progress"}'), 3)
    state = applyEvent(state, toolResult('p2', 'update_todo', 'Plan — Ship the desk\n1. [x] Wire the reducer\nProgress: 2/3 complete'), 4)
    expect(state.blocks.filter((block) => block.kind === 'plan')).toHaveLength(1)
    const updated = state.blocks.find((block) => block.kind === 'plan') as { complete: number }
    expect(updated.complete).toBe(2)

    // Plan-tool rows stay out of the way; the card never hides.
    const focus = { focus: true, verbose: 'standard' as const }
    const planTool = state.blocks.find((block) => block.kind === 'tool' && block.name === 'update_todo')!
    expect(isBlockHidden(planTool, focus)).toBe(true)
    expect(isBlockHidden(state.blocks.find((block) => block.kind === 'plan')!, focus)).toBe(false)
  })
})

describe('refused tool row', () => {
  it('stays an error row when the completion event arrives after the refusal', () => {
    let state = emptyTranscript()
    state = applyEvent(state, event('turn.started', { turnId: 't1' }), 0)
    state = applyEvent(state, event('tool.started', { invocation: { id: 'c1', name: 'run_shell', arguments: '{}' } }), 1)
    state = applyEvent(state, toolResultError('c1', 'run_shell', 'Plan mode: shell execution beyond read-only inspect is blocked.'), 2)
    let row = state.blocks.find((entry) => entry.id === 'tool-c1') as { state: string }
    expect(row.state).toBe('error')
    // AgentCore then reports the call as completed (it never executed): the row stays red.
    state = applyEvent(state, event('tool.finished', { id: 'c1', name: 'run_shell', label: 'Ran run_shell', isError: false }), 3)
    row = state.blocks.find((entry) => entry.id === 'tool-c1') as { state: string }
    expect(row.state).toBe('error')
  })
})

describe('patch review block', () => {
  it('opens pending, settles with the decision, and hides once settled in focus mode', () => {
    let state = emptyTranscript()
    state = applyEvent(state, event('turn.started', { turnId: 't1' }), 0)
    state = applyEvent(state, event('patch.requested', { id: 'pa1', path: 'src/a.ts', diff: '--- a\n+++ b\n+hi', fileCount: 1 }), 1)
    const open = state.blocks.find((entry) => entry.kind === 'patch') as { decision?: string; path: string }
    expect(open.decision).toBeUndefined()
    expect(open.path).toBe('src/a.ts')

    state = decidePatch(state, 'pa1', 'acceptAll')
    const settledByRow = state.blocks.find((entry) => entry.kind === 'patch') as { decision?: string }
    expect(settledByRow.decision).toBe('acceptAll')
    // The engine's own settlement agrees, and never re-opens the row.
    state = applyEvent(state, event('patch.settled', { id: 'pa1', decision: 'acceptAll' }), 2)
    const settled = state.blocks.find((entry) => entry.kind === 'patch') as { decision?: string }
    expect(settled.decision).toBe('acceptAll')
    expect(isBlockHidden(state.blocks.find((entry) => entry.kind === 'patch')!, { focus: true, verbose: 'standard' })).toBe(true)
    expect(isBlockHidden(state.blocks.find((entry) => entry.kind === 'patch')!, { focus: false, verbose: 'standard' })).toBe(false)
  })
})

/* ── DeskController: rules, patch decisions, blocked log ───────────────────────────── */

class FakeBridge implements DeskBridge {
  starts: DeskStartInput[] = []
  commands: DeskCommand[] = []
  commandResult: (command: DeskCommand) => DeskCommandResult = () => ({ ok: true })
  private readonly eventListeners = new Set<(message: ServerMessage) => void>()

  probe(baseURL: string): Promise<DeskProbe> {
    return Promise.resolve({ ok: true, baseURL, models: [{ id: 'mock-model' }], latencyMs: 3, probedAt: 0 })
  }
  start(input: DeskStartInput): Promise<DeskStartResult> {
    this.starts.push(input)
    return Promise.resolve({ ok: true, sessionId: input.sessionId, thinkingSupported: false })
  }
  command(command: DeskCommand): Promise<DeskCommandResult> {
    this.commands.push(command)
    return Promise.resolve(this.commandResult(command))
  }
  onEvent(listener: (message: ServerMessage) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }
  onExit(): () => void {
    return () => undefined
  }
  emit(...events: EventMessage[]): void {
    for (const message of events) for (const listener of [...this.eventListeners]) listener(message)
  }
  ofType(type: DeskCommand['type']): DeskCommand[] {
    return this.commands.filter((command) => command.type === type)
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function phase7Controller(bridge: FakeBridge, onBlocked?: (entry: BlockedEntry) => void): DeskController {
  return new DeskController({ bridge, storage: null, sessionId: () => 'desk-p7', ...(onBlocked ? { onBlocked } : {}) })
}

describe('DeskController permissions surface', () => {
  it('sends stored rules with session.start and pushes later edits as permissions.set', async () => {
    const bridge = new FakeBridge()
    const controller = phase7Controller(bridge)
    const rules: PermissionRule[] = [{ kind: 'allow', tool: 'run_shell', ruleContent: 'git status' }]
    await controller.connect({ projectRoot: PROJECT, backend: { kind: 'custom', baseURL: 'http://127.0.0.1:1/v1' }, rules })
    expect(bridge.starts[0]?.rules).toEqual(rules)
    expect(controller.getSnapshot().rules).toEqual(rules)

    const next: PermissionRule[] = [...rules, { kind: 'deny', tool: 'delete_file' }]
    await controller.setRules(next)
    expect(bridge.ofType('permissions.set')).toEqual([{ type: 'permissions.set', rules: next }])
    expect(controller.getSnapshot().rules).toEqual(next)
    controller.dispose()
  })

  it('omits rules from session.start when the project has none', async () => {
    const bridge = new FakeBridge()
    const controller = phase7Controller(bridge)
    await controller.connect({ projectRoot: PROJECT, backend: { kind: 'custom', baseURL: 'http://127.0.0.1:1/v1' } })
    expect(bridge.starts[0]?.rules).toBeUndefined()
    controller.dispose()
  })

  it('sends a patch decision to the engine and records a rejection', async () => {
    const bridge = new FakeBridge()
    const logged: BlockedEntry[] = []
    const controller = phase7Controller(bridge, (entry) => logged.push(entry))
    await controller.connect({ projectRoot: PROJECT, backend: { kind: 'custom', baseURL: 'http://127.0.0.1:1/v1' } })
    bridge.emit(
      event('turn.started', { turnId: 't1' }),
      event('patch.requested', { id: 'pa1', path: 'src/a.ts', diff: '+hi', fileCount: 1 })
    )
    await controller.approvePatch('pa1', 'rejectAll')
    expect(bridge.ofType('patch.decision')).toEqual([{ type: 'patch.decision', requestId: 'pa1', decision: 'rejectAll' }])
    expect(logged).toHaveLength(1)
    expect(logged[0]?.tool).toBe('patch')
    expect(logged[0]?.subject).toBe('src/a.ts')
    expect(logged[0]?.outcome).toBe('ask_denied')
    controller.dispose()
  })

  it('records a denial at the approval row once per decision', async () => {
    const bridge = new FakeBridge()
    const logged: BlockedEntry[] = []
    const controller = phase7Controller(bridge, (entry) => logged.push(entry))
    await controller.connect({ projectRoot: PROJECT, backend: { kind: 'custom', baseURL: 'http://127.0.0.1:1/v1' } })
    bridge.emit(
      event('turn.started', { turnId: 't1' }),
      event('approval.requested', {
        id: 'ap1',
        toolName: 'run_shell',
        reason: 'Ask mode requires approval for \'run_shell\'',
        command: 'npm publish',
        detail: 'npm publish',
        permissionRequestAlreadyEvaluated: false
      })
    )
    await controller.approve('ap1', 'never')
    expect(bridge.ofType('approval.decision')).toEqual([{ type: 'approval.decision', requestId: 'ap1', decision: 'never' }])
    expect(logged).toHaveLength(1)
    expect(logged[0]?.outcome).toBe('ask_denied')
    expect(logged[0]?.subject).toBe('npm publish')
    controller.dispose()
  })

  it('logs a dispatch refusal from an errored tool result and ignores ordinary errors', async () => {
    const bridge = new FakeBridge()
    const logged: BlockedEntry[] = []
    const controller = phase7Controller(bridge, (entry) => logged.push(entry))
    await controller.connect({ projectRoot: PROJECT, backend: { kind: 'custom', baseURL: 'http://127.0.0.1:1/v1' } })
    bridge.emit(
      event('turn.started', { turnId: 't1' }),
      toolCall('c1', 'run_shell', '{"command":"touch PLAN_SHOULD_NOT_RUN"}'),
      toolResultError('c1', 'run_shell', 'Plan mode: shell execution beyond read-only inspect is blocked.', '{"command":"touch PLAN_SHOULD_NOT_RUN"}'),
      toolCall('c2', 'read_file', '{"path":"missing.txt"}'),
      toolResultError('c2', 'read_file', 'No such file or directory')
    )
    await flush()
    expect(logged).toHaveLength(1)
    expect(logged[0]?.reason).toContain('Plan mode:')
    expect(logged[0]?.subject).toBe('touch PLAN_SHOULD_NOT_RUN')
    controller.dispose()
  })
})

/* ── helpers ───────────────────────────────────────────────────────────────────────── */

function event<T extends EventMessage['type']>(type: T, fields: Record<string, unknown> = {}): EventMessage {
  return { type, ...fields } as unknown as EventMessage
}

function toolCall(id: string, name: string, args: string): EventMessage {
  return event('tool.started', { invocation: { id, name, arguments: args } })
}

function toolResult(id: string, name: string, content: string, args = '{}'): EventMessage {
  return event('tool.result', { invocation: { id, name, arguments: args }, result: { content, isError: false, mutatedPaths: [] } })
}

function toolResultError(id: string, name: string, content: string, args = '{}'): EventMessage {
  return event('tool.result', { invocation: { id, name, arguments: args }, result: { content, isError: true, mutatedPaths: [] } })
}
