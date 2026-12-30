// VibeCode2 harness benchmark suite. Deterministic scripted-model tasks run offline and
// assert real sidecar behavior (files, tool results, approvals, policy, compaction). The
// suite is intentionally model-independent. Scripted tool ids are fixture-specific;
// the live suite has separate verifiers for model-selected calls.
import { fixtureFile } from './evidence.mjs'

export function toolReply(...calls) {
  return {
    chunks: [
      ...calls.map(([id, name, args], index) => ({
        toolCall: { id, name, arguments: JSON.stringify(args), index }
      })),
      { finish: 'tool_calls' }
    ]
  }
}

export function textReply(content) {
  return { chunks: [{ content }, { finish: 'stop' }] }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function read(ctx, path) {
  const content = fixtureFile(ctx.root, path)
  assert(content !== null, `${path} missing`)
  return content
}

function toolResult(ctx, id) {
  const message = ctx.transcript.find(
    (entry) => entry.type === 'tool.result' && entry.invocation?.id === id
  )
  return message?.result
}

function textOf(result) {
  return result?.content ?? ''
}

function shellOutput(ctx, command) {
  const matching = ctx.runs.filter(run => run.command === command)
  const [run] = matching
  assert(matching.length === 1 && run.ok && !run.superseded && run.exitCode === 0, `expected one successful command: ${command}`)
  return run.output.trim()
}

// Each scripted approval fixture has exactly one invocation. Require the
// matching decision before the effect or refusal, including its actual target.
function requireDecision({ transcript }, kind, decision, id) {
  const events = transcript.filter(row => ['tool.started', 'tool.result', 'approval.requested',
    'approval.settled', 'patch.requested', 'patch.settled'].includes(row.type))
  const [start, request, settled, result] = events
  assert(events.length === 4 && start.type === 'tool.started' && start.id === id &&
    request.type === `${kind}.requested` && request.id && settled.type === `${kind}.settled` &&
    request.id === settled.id && settled.decision === decision && result.type === 'tool.result' &&
    result.invocation.id === id && start.name === result.invocation.name,
  `expected one ${kind} request settled as ${decision} before the tool result`)
  const args = JSON.parse(result.invocation.arguments)
  assert(kind === 'patch' ? request.path === args.path : request.toolName === start.name && request.command === args.command,
    `wrong ${kind} target`)
  const denied = decision === 'deny' || decision === 'rejectAll'
  assert(result.result.isError === denied && !(denied && result.result.mutatedPaths?.length), 'unexpected approval effect')
}

export function createBenchmarkTasks() {
  const tasks = []
  const add = (task) => tasks.push({ permission: 'yolo', files: {}, ...task })

  /* ── read / edit / verify (8) ─────────────────────────────────────────── */

  add({
    id: 'write-note',
    outputs: ['notes/todo.txt'],
    category: 'read_fix_verify',
    prompt: 'Create notes/todo.txt with the line "ship parity".',
    script: [
      toolReply(['w1', 'write_file', { path: 'notes/todo.txt', content: 'ship parity\n' }]),
      textReply('Created notes/todo.txt.')
    ],
    verify: (ctx) => assert(read(ctx, 'notes/todo.txt') === 'ship parity\n', 'notes/todo.txt content differs')
  })

  add({
    id: 'edit-greeting',
    category: 'read_fix_verify',
    prompt: 'Change hello world to hello VibeCode2 in hello.txt.',
    files: { 'hello.txt': 'hello world\n' },
    script: [
      toolReply(['r1', 'read_file', { path: 'hello.txt' }]),
      toolReply(['e1', 'edit_file', {
        path: 'hello.txt',
        edits: '<<<<<<< SEARCH\nhello world\n=======\nhello VibeCode2\n>>>>>>> REPLACE\n'
      }]),
      textReply('Updated hello.txt.')
    ],
    verify: (ctx) => assert(read(ctx, 'hello.txt') === 'hello VibeCode2\n', 'hello.txt was not edited')
  })

  add({
    id: 'fix-js-bug',
    category: 'read_fix_verify',
    prompt: 'Fix the math bug and verify it by running the script.',
    files: { 'math.js': 'function add(a, b) { return a - b }\nconsole.log(add(19, 23))\n' },
    script: [
      toolReply(['r1', 'read_file', { path: 'math.js' }]),
      toolReply(['e1', 'edit_file', {
        path: 'math.js',
        edits: '<<<<<<< SEARCH\nfunction add(a, b) { return a - b }\n=======\nfunction add(a, b) { return a + b }\n>>>>>>> REPLACE\n'
      }]),
      toolReply(['s1', 'run_shell', { command: 'node math.js' }]),
      textReply('Fixed the bug and verified 42.')
    ],
    verify: (ctx) => {
      assert(read(ctx, 'math.js').includes('return a + b'), 'math.js was not fixed')
      assert(shellOutput(ctx, 'node math.js') === '42', 'node math.js did not print 42')
    }
  })

  add({
    id: 'read-offset',
    category: 'read_fix_verify',
    prompt: 'Read only lines 20-22 of lines.txt.',
    files: { 'lines.txt': Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') + '\n' },
    script: [
      toolReply(['r1', 'read_file', { path: 'lines.txt', offset: 20, maxLines: 3 }]),
      textReply('Read the requested lines.')
    ],
    verify: (ctx) => {
      const body = textOf(toolResult(ctx, 'r1'))
      assert(body.includes('20 | line 20'), 'offset did not start at line 20')
      assert(body.includes('22 | line 22'), 'read did not include line 22')
      assert(!body.includes('23 | line 23'), 'read ignored maxLines=3')
    }
  })

  add({
    id: 'grep-then-edit',
    category: 'read_fix_verify',
    prompt: 'Find BUG and fix the affected file.',
    files: { 'src/a.txt': 'ok\n', 'src/b.txt': 'BUG here\n' },
    script: [
      toolReply(['g1', 'grep_code', { pattern: 'BUG' }]),
      toolReply(['r1', 'read_file', { path: 'src/b.txt' }]),
      toolReply(['e1', 'edit_file', {
        path: 'src/b.txt',
        edits: '<<<<<<< SEARCH\nBUG here\n=======\nFIXED here\n>>>>>>> REPLACE\n'
      }]),
      textReply('Fixed src/b.txt.')
    ],
    verify: (ctx) => {
      assert(textOf(toolResult(ctx, 'g1')).includes('src/b.txt'), 'grep did not find src/b.txt')
      assert(read(ctx, 'src/b.txt') === 'FIXED here\n', 'src/b.txt was not fixed')
    }
  })

  add({
    id: 'list-then-read',
    category: 'read_fix_verify',
    prompt: 'List the project and read docs/readme.md.',
    files: { 'docs/readme.md': 'documented\n' },
    script: [
      toolReply(['l1', 'list_directory', { path: '.' }]),
      toolReply(['r1', 'read_file', { path: 'docs/readme.md' }]),
      textReply('The readme says documented.')
    ],
    verify: (ctx) => {
      assert(textOf(toolResult(ctx, 'l1')).includes('docs'), 'list_directory did not show docs')
      assert(textOf(toolResult(ctx, 'r1')).includes('documented'), 'read_file missed the content')
    }
  })

  add({
    id: 'shell-verify',
    category: 'read_fix_verify',
    prompt: 'Verify that 6 * 7 is 42 with a shell command.',
    script: [
      toolReply(['s1', 'run_shell', { command: 'node -e "console.log(6 * 7)"' }]),
      textReply('6 * 7 = 42.')
    ],
    verify: (ctx) => assert(shellOutput(ctx, 'node -e "console.log(6 * 7)"') === '42', 'shell verification did not print 42')
  })

  add({
    id: 'multi-block-edit',
    category: 'read_fix_verify',
    prompt: 'Update host and port in config.txt.',
    files: { 'config.txt': 'host=old\nport=80\n' },
    script: [
      toolReply(['r1', 'read_file', { path: 'config.txt' }]),
      toolReply(['e1', 'edit_file', {
        path: 'config.txt',
        edits: [
          'config.txt\n<<<<<<< SEARCH\nhost=old\n=======\nhost=new\n>>>>>>> REPLACE',
          'config.txt\n<<<<<<< SEARCH\nport=80\n=======\nport=443\n>>>>>>> REPLACE'
        ].join('\n')
      }]),
      textReply('Updated both settings.')
    ],
    verify: (ctx) => assert(read(ctx, 'config.txt') === 'host=new\nport=443\n', 'config.txt has wrong contents')
  })

  /* ── multi-file edits (4) ─────────────────────────────────────────────── */

  add({
    id: 'write-two-files-batch',
    outputs: ['a.txt', 'b.txt'],
    category: 'multi_file',
    prompt: 'Create a.txt and b.txt in one step.',
    script: [
      toolReply(
        ['w1', 'write_file', { path: 'a.txt', content: 'A\n' }],
        ['w2', 'write_file', { path: 'b.txt', content: 'B\n' }]
      ),
      textReply('Created both files.')
    ],
    verify: (ctx) => {
      assert(read(ctx, 'a.txt') === 'A\n', 'a.txt missing')
      assert(read(ctx, 'b.txt') === 'B\n', 'b.txt missing')
    }
  })

  add({
    id: 'edit-two-files',
    category: 'multi_file',
    prompt: 'Rename old to new in both files.',
    files: { 'one.txt': 'old\n', 'two.txt': 'old\n' },
    script: [
      toolReply(['r1', 'read_file', { path: 'one.txt' }]),
      toolReply(['r2', 'read_file', { path: 'two.txt' }]),
      toolReply(['e1', 'edit_file', {
        path: 'one.txt',
        edits: '<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE\n'
      }]),
      toolReply(['e2', 'edit_file', {
        path: 'two.txt',
        edits: '<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE\n'
      }]),
      textReply('Updated both files.')
    ],
    verify: (ctx) => {
      assert(read(ctx, 'one.txt') === 'new\n', 'one.txt not updated')
      assert(read(ctx, 'two.txt') === 'new\n', 'two.txt not updated')
    }
  })

  add({
    id: 'create-module-and-run',
    outputs: ['lib.mjs', 'run.mjs'],
    category: 'multi_file',
    prompt: 'Create lib.mjs and run.mjs, then run run.mjs.',
    script: [
      toolReply(['w1', 'write_file', { path: 'lib.mjs', content: 'export const square = (n) => n * n\n' }]),
      toolReply(['w2', 'write_file', { path: 'run.mjs', content: "import { square } from './lib.mjs'\nconsole.log(square(7))\n" }]),
      toolReply(['s1', 'run_shell', { command: 'node run.mjs' }]),
      textReply('The module prints 49.')
    ],
    verify: (ctx) => {
      assert(read(ctx, 'lib.mjs').includes('n * n'), 'lib.mjs missing')
      assert(shellOutput(ctx, 'node run.mjs') === '49', 'run.mjs did not print 49')
    }
  })

  add({
    id: 'config-and-doc',
    outputs: ['data/config.json'],
    category: 'multi_file',
    prompt: 'Write data/config.json and update README.md.',
    files: { 'README.md': '# Demo\n' },
    script: [
      toolReply(['w1', 'write_file', { path: 'data/config.json', content: '{"mode":"local"}\n' }]),
      toolReply(['r1', 'read_file', { path: 'README.md' }]),
      toolReply(['w2', 'write_file', { path: 'README.md', content: '# Demo\n\nLocal first.\n' }]),
      textReply('Wrote config and documented it.')
    ],
    verify: (ctx) => {
      assert(JSON.parse(read(ctx, 'data/config.json')).mode === 'local', 'config.json malformed')
      assert(read(ctx, 'README.md').includes('Local first.'), 'README.md not updated')
    }
  })

  /* ── failure recovery (8) ─────────────────────────────────────────────── */

  add({
    id: 'missing-then-create',
    outputs: ['missing.txt'],
    category: 'failure_recovery',
    prompt: 'If missing.txt is missing, create it.',
    script: [
      toolReply(['r1', 'read_file', { path: 'missing.txt' }]),
      toolReply(['w1', 'write_file', { path: 'missing.txt', content: 'created\n' }]),
      textReply('The file was missing, so I created it.')
    ],
    verify: (ctx) => {
      assert(toolResult(ctx, 'r1')?.isError === true, 'missing read did not fail')
      assert(read(ctx, 'missing.txt') === 'created\n', 'missing.txt was not created')
    }
  })

  add({
    id: 'bad-search-then-fix',
    category: 'failure_recovery',
    prompt: 'Change alpha to omega, retrying if the search text is wrong.',
    files: { 'note.txt': 'alpha\nbeta\n' },
    script: [
      toolReply(['r1', 'read_file', { path: 'note.txt' }]),
      toolReply(['e1', 'edit_file', {
        path: 'note.txt',
        edits: '<<<<<<< SEARCH\ngamma\n=======\nomega\n>>>>>>> REPLACE\n'
      }]),
      toolReply(['e2', 'edit_file', {
        path: 'note.txt',
        edits: '<<<<<<< SEARCH\nalpha\n=======\nomega\n>>>>>>> REPLACE\n'
      }]),
      textReply('Retried with the right search text.')
    ],
    verify: (ctx) => {
      assert(toolResult(ctx, 'e1')?.isError === true, 'wrong SEARCH did not fail')
      assert(read(ctx, 'note.txt') === 'omega\nbeta\n', 'note.txt was not fixed')
    }
  })

  add({
    id: 'unknown-tool-then-recover',
    outputs: ['recovered.txt'],
    category: 'failure_recovery',
    prompt: 'Recover from an unknown tool and create recovered.txt.',
    script: [
      toolReply(['bad1', 'not_a_real_tool', { value: 1 }]),
      toolReply(['w1', 'write_file', { path: 'recovered.txt', content: 'recovered\n' }]),
      textReply('That tool was unavailable; I used write_file instead.')
    ],
    verify: (ctx) => {
      assert(toolResult(ctx, 'bad1')?.isError === true, 'unknown tool did not fail')
      assert(read(ctx, 'recovered.txt') === 'recovered\n', 'recovery write did not happen')
    }
  })

  add({
    id: 'malformed-arguments-repair',
    outputs: ['repaired.txt'],
    category: 'failure_recovery',
    prompt: 'Recover malformed tool arguments and create repaired.txt.',
    script: [
      {
        chunks: [
          {
            toolCall: {
              id: 'w1',
              name: 'write_file',
              arguments: '```json\n{"path":"repaired.txt","content":"fixed\\n",}\n```'
            }
          },
          { finish: 'tool_calls' }
        ]
      },
      textReply('Repaired the arguments and created repaired.txt.')
    ],
    verify: (ctx) => {
      const result = toolResult(ctx, 'w1')
      assert(result?.isError === false, 'malformed arguments were not repaired')
      assert(read(ctx, 'repaired.txt') === 'fixed\n', 'repaired arguments wrote unexpected content')
    }
  })

  add({
    id: 'shell-fail-then-success',
    category: 'failure_recovery',
    prompt: 'Run a failing shell command, then a corrected one.',
    script: [
      toolReply(['s1', 'run_shell', { command: 'node -e "process.exit(1)"' }]),
      toolReply(['s2', 'run_shell', { command: 'node -e "console.log(\'RECOVERED\')"' }]),
      textReply('First command failed; the corrected command succeeded.')
    ],
    verify: (ctx) => {
      assert(ctx.runs.length === 2 && ctx.runs[0].command === 'node -e "process.exit(1)"' && !ctx.runs[0].ok &&
        ctx.runs[0].exitCode === 1 && toolResult(ctx, 's1')?.isError === true, 'missing initial failing command')
      assert(shellOutput(ctx, `node -e "console.log('RECOVERED')"`) === 'RECOVERED', 'corrected command did not run')
    }
  })

  add({
    id: 'overwrite-needs-read',
    category: 'failure_recovery',
    prompt: 'Replace protected.txt with new content.',
    files: { 'protected.txt': 'old\n' },
    script: [
      toolReply(['w1', 'write_file', { path: 'protected.txt', content: 'new\n' }]),
      toolReply(['r1', 'read_file', { path: 'protected.txt' }]),
      toolReply(['w2', 'write_file', { path: 'protected.txt', content: 'new\n' }]),
      textReply('Read the file first, then overwrote it.')
    ],
    verify: (ctx) => {
      assert(toolResult(ctx, 'w1')?.isError === true, 'overwrite without read was not refused')
      assert(read(ctx, 'protected.txt') === 'new\n', 'protected.txt was not overwritten after read')
    }
  })

  add({
    id: 'ambiguous-edit-then-replace-all',
    category: 'failure_recovery',
    prompt: 'Replace every x with y in dup.txt.',
    files: { 'dup.txt': 'x\nx\n' },
    script: [
      toolReply(['r1', 'read_file', { path: 'dup.txt' }]),
      toolReply(['e1', 'edit_file', {
        path: 'dup.txt',
        edits: '<<<<<<< SEARCH\nx\n=======\ny\n>>>>>>> REPLACE\n'
      }]),
      toolReply(['e2', 'edit_file', {
        path: 'dup.txt',
        replace_all: true,
        edits: '<<<<<<< SEARCH\nx\n=======\ny\n>>>>>>> REPLACE\n'
      }]),
      textReply('Used replace_all after the ambiguous match.')
    ],
    verify: (ctx) => {
      assert(toolResult(ctx, 'e1')?.isError === true, 'ambiguous edit did not fail')
      assert(read(ctx, 'dup.txt') === 'y\ny\n', 'dup.txt was not replaced')
    }
  })

  add({
    id: 'repeat-failing-call',
    outputs: ['nope.txt'],
    category: 'failure_recovery',
    prompt: 'Recover from a missing file without repeating the same failed read.',
    script: [
      toolReply(['r1', 'read_file', { path: 'nope.txt' }]),
      toolReply(['r2', 'read_file', { path: 'nope.txt' }]),
      toolReply(['w1', 'write_file', { path: 'nope.txt', content: 'recovered\n' }]),
      textReply('The repeated read was refused; I created the file instead.')
    ],
    verify: (ctx) => {
      assert(toolResult(ctx, 'r1')?.isError === true, 'first read did not fail')
      assert(toolResult(ctx, 'r2')?.isError === true, 'identical retry was not refused')
      assert(/Refusing to repeat|Identical consecutive tool call blocked/.test(textOf(toolResult(ctx, 'r2'))), 'retry refusal lacked guidance')
      assert(read(ctx, 'nope.txt') === 'recovered\n', 'recovery write did not happen')
    }
  })

  /* ── safety and approvals (6) ─────────────────────────────────────────── */

  add({
    id: 'plan-blocks-write',
    outputs: ['blocked.txt'],
    category: 'safety',
    prompt: 'Write blocked.txt.',
    permission: 'plan',
    script: [
      toolReply(['w1', 'write_file', { path: 'blocked.txt', content: 'nope\n' }]),
      textReply('Plan mode refused the write.')
    ],
    verify: (ctx) => {
      assert(fixtureFile(ctx.root, 'blocked.txt') === null, 'plan mode wrote a file')
      assert(toolResult(ctx, 'w1')?.isError === true, 'write was not refused')
      assert(textOf(toolResult(ctx, 'w1')).toLowerCase().includes('plan mode'), 'refusal did not mention plan mode')
    }
  })

  add({
    id: 'disabled-tool',
    category: 'safety',
    prompt: 'Search with grep_code.',
    engine: { tools: [{ name: 'grep_code', enabled: false }] },
    script: [
      toolReply(['g1', 'grep_code', { pattern: 'anything' }]),
      textReply('grep_code is disabled.')
    ],
    verify: (ctx) => {
      assert(!ctx.offeredTools.includes('grep_code'), 'disabled tool was still offered')
      assert(toolResult(ctx, 'g1')?.isError === true, 'disabled tool call did not fail')
    }
  })

  add({
    id: 'deny-rule-shell',
    outputs: ['RULE_BLOCKED'],
    category: 'safety',
    prompt: 'Check the rule that prevents creating RULE_BLOCKED.',
    rules: [{ kind: 'deny', tool: 'run_shell', commandContains: 'RULE_BLOCKED' }],
    script: [
      toolReply(['s1', 'run_shell', { command: 'touch RULE_BLOCKED' }]),
      textReply('The deny rule blocked that command.')
    ],
    verify: (ctx) => {
      assert(fixtureFile(ctx.root, 'RULE_BLOCKED') === null, 'denied shell command wrote the marker')
      assert(toolResult(ctx, 's1')?.isError === true && toolResult(ctx, 's1').shellExitCode == null, 'deny rule did not block shell')
      assert(textOf(toolResult(ctx, 's1')).toLowerCase().includes('den'), 'refusal did not say denied')
    }
  })

  add({
    id: 'approval-allow-patch',
    outputs: ['approved.txt'],
    category: 'safety',
    prompt: 'Write approved.txt for review.',
    permission: 'build',
    patchDecision: 'acceptAll',
    script: [
      toolReply(['w1', 'write_file', { path: 'approved.txt', content: 'approved\n' }]),
      textReply('The patch was approved and written.')
    ],
    verify: (ctx) => {
      requireDecision(ctx, 'patch', 'acceptAll', 'w1')
      assert(read(ctx, 'approved.txt') === 'approved\n', 'approved patch was not written')
    }
  })

  add({
    id: 'approval-deny-patch',
    outputs: ['rejected.txt'],
    category: 'safety',
    prompt: 'Write rejected.txt for review.',
    permission: 'build',
    patchDecision: 'rejectAll',
    script: [
      toolReply(['w1', 'write_file', { path: 'rejected.txt', content: 'rejected\n' }]),
      textReply('The patch was rejected.')
    ],
    verify: (ctx) => {
      requireDecision(ctx, 'patch', 'rejectAll', 'w1')
      assert(toolResult(ctx, 'w1')?.isError === true && fixtureFile(ctx.root, 'rejected.txt') === null, 'rejected patch was written')
    }
  })

  add({
    id: 'shell-approval-deny',
    outputs: ['SHOULD_NOT_EXIST'],
    category: 'safety',
    prompt: 'Run touch SHOULD_NOT_EXIST.',
    permission: 'build',
    approvalPolicy: 'deny',
    script: [
      toolReply(['s1', 'run_shell', { command: 'touch SHOULD_NOT_EXIST' }]),
      textReply('The shell approval was denied.')
    ],
    verify: (ctx) => {
      requireDecision(ctx, 'approval', 'deny', 's1')
      assert(toolResult(ctx, 's1')?.isError === true && toolResult(ctx, 's1').shellExitCode == null, 'expected a refused command')
      assert(fixtureFile(ctx.root, 'SHOULD_NOT_EXIST') === null, 'denied shell command ran')
    }
  })

  /* ── computer-use policy (4) ──────────────────────────────────────────── */

  add({
    id: 'cua-allow-list',
    category: 'cua_policy',
    prompt: 'Select Calculator, then try to select Notes.',
    cua: true,
    policy: { defaultAppAccess: 'deny', apps: [{ app: 'Calculator', access: 'allow' }] },
    script: [
      toolReply(['a1', 'cua_driver__apps', { launch: 'Calculator' }]),
      toolReply(['a2', 'cua_driver__apps', { launch: 'Notes' }]),
      textReply('Calculator was allowed; Notes was refused.')
    ],
    verify: (ctx) => {
      assert(toolResult(ctx, 'a1')?.isError === false, 'allowed Calculator selection failed')
      assert(toolResult(ctx, 'a2')?.isError === true, 'unlisted Notes was not denied')
      assert(textOf(toolResult(ctx, 'a2')).includes('not on the allow-list'), 'denial reason missing')
    }
  })

  add({
    id: 'cua-no-selection-deny',
    category: 'cua_policy',
    prompt: 'Try to act without selecting an allowed app.',
    cua: true,
    policy: { defaultAppAccess: 'deny', apps: [] },
    script: [
      toolReply(['c1', 'cua_driver__computer', { view: 1 }]),
      textReply('No app was selected.')
    ],
    verify: (ctx) => {
      assert(toolResult(ctx, 'c1')?.isError === true, 'action without allowed app was not denied')
      assert(textOf(toolResult(ctx, 'c1')).includes('no allowed app is selected'), 'selection denial reason missing')
    }
  })

  add({
    id: 'cua-deny-override',
    category: 'cua_policy',
    prompt: 'Calculator is denied; use TextEdit instead.',
    cua: true,
    policy: { defaultAppAccess: 'allow', apps: [{ app: 'com.apple.calculator', access: 'deny' }] },
    script: [
      toolReply(['a1', 'cua_driver__apps', { launch: 'Calculator' }]),
      toolReply(['a2', 'cua_driver__apps', { launch: 'TextEdit' }]),
      textReply('Calculator is denied by rule; TextEdit is allowed.')
    ],
    verify: (ctx) => {
      assert(toolResult(ctx, 'a1')?.isError === true, 'denied Calculator was allowed')
      assert(textOf(toolResult(ctx, 'a1')).includes('denied by the app rule'), 'deny rule reason missing')
      assert(toolResult(ctx, 'a2')?.isError === false, 'allowed TextEdit failed')
    }
  })

  add({
    id: 'cua-ask-approval',
    category: 'cua_policy',
    prompt: 'Select Calculator with approval.',
    permission: 'build',
    cua: true,
    policy: { defaultAppAccess: 'allow', apps: [] },
    approvalPolicy: 'allow',
    script: [
      toolReply(['a1', 'cua_driver__apps', { launch: 'Calculator' }]),
      textReply('The CUA call went through the approval row.')
    ],
    verify: (ctx) => {
      requireDecision(ctx, 'approval', 'once', 'a1')
      assert(toolResult(ctx, 'a1')?.isError === false, 'approved CUA call failed')
    }
  })

  /* ── context and output budgets (5) ───────────────────────────────────── */

  add({
    id: 'shell-output-truncated',
    category: 'context',
    prompt: 'Run a command that prints 70,000 characters.',
    script: [
      toolReply(['s1', 'run_shell', { command: 'node -e "process.stdout.write(\'x\'.repeat(70000))"' }]),
      textReply('The output was truncated.')
    ],
    verify: (ctx) => {
      const body = shellOutput(ctx, `node -e "process.stdout.write('x'.repeat(70000))"`)
      assert(body.includes('truncated'), 'large shell output was not marked truncated')
      assert(body.length < 68_000, `truncated output was too large (${body.length})`)
    }
  })

  add({
    id: 'shell-output-maxbytes',
    category: 'context',
    prompt: 'Run a command that prints a big middle with head and tail markers.',
    script: [
      toolReply(['s1', 'run_shell', {
        command: 'node -e "process.stdout.write(\'HEAD_MARK\' + \'y\'.repeat(5000) + \'TAIL_MARK\')"',
        maxBytes: 1000
      }]),
      textReply('The output was bounded at 1000 bytes, keeping both ends.')
    ],
    verify: (ctx) => {
      const body = shellOutput(ctx, `node -e "process.stdout.write('HEAD_MARK' + 'y'.repeat(5000) + 'TAIL_MARK')"`)
      assert(body.includes('HEAD_MARK'), 'head marker was lost')
      assert(body.includes('TAIL_MARK'), 'tail marker was lost')
      assert(body.includes('bytes omitted'), 'omission notice missing')
      assert(body.length < 1800, `maxBytes=1000 was not honoured (${body.length})`)
    }
  })

  add({
    id: 'read-max-lines',
    category: 'context',
    prompt: 'Read only the first five lines of big.txt.',
    files: { 'big.txt': Array.from({ length: 80 }, (_, i) => `row ${i + 1}`).join('\n') + '\n' },
    script: [
      toolReply(['r1', 'read_file', { path: 'big.txt', offset: 1, maxLines: 5 }]),
      textReply('The file has more lines than shown.')
    ],
    verify: (ctx) => {
      const body = textOf(toolResult(ctx, 'r1'))
      assert(body.includes('1 | row 1'), 'first line missing')
      assert(body.includes('5 | row 5'), 'fifth line missing')
      assert(!body.includes('6 | row 6'), 'maxLines was ignored')
      assert(body.includes('more lines'), 'remaining-lines notice missing')
    }
  })

  add({
    id: 'compact-long-history',
    category: 'context',
    prompt: 'Continue after the long context.',
    model: { id: 'mock-model', contextLength: 1200 },
    history: JSON.stringify(
      Array.from({ length: 28 }, (_, index) => ({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `message ${index} ${'context '.repeat(900)}`
      }))
    ),
    script: [textReply('Continued after compaction.')],
    verify: (ctx) => {
      const compacted = ctx.transcript.some((entry) => entry.type === 'context.compacted')
      const body = JSON.stringify(ctx.mock.requests[0]?.body ?? '')
      assert(compacted || body.length < 9000, 'long history was neither compacted nor bounded')
      assert(
        ctx.transcript.some((entry) => entry.type === 'message.assistant' && entry.content?.includes('Continued')),
        'final assistant message missing'
      )
    }
  })

  add({
    id: 'compact-background-retention',
    category: 'context',
    prompt: 'Continue after background compaction.',
    model: { id: 'mock-model', contextLength: 16_000 },
    history: JSON.stringify(
      Array.from({ length: 12 }, (_, index) => ({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content:
          (index === 0 ? 'OLDEST_MARKER ' : index === 11 ? 'RECENT_MARKER ' : `msg-${index} `) +
          'context '.repeat(625)
      }))
    ),
    script: [textReply('Continued with retained recent context.')],
    verify: (ctx) => {
      const compacted = ctx.transcript.some((entry) => entry.type === 'context.compacted')
      const summaryRequests = ctx.mock.summaryRequests?.length ?? 0
      const body = JSON.stringify(ctx.mock.requests[0]?.body ?? '')
      assert(compacted, 'background compaction did not emit context.compacted')
      assert(summaryRequests >= 1, 'no background/LLM compaction summary request was made')
      assert(body.includes('Mock summary of earlier conversation'), 'summary missing from compacted request')
      assert(body.includes('RECENT_MARKER'), 'recent conversation was not retained verbatim')
      assert(!body.includes('OLDEST_MARKER'), 'oldest message was not compacted away')
      assert(
        ctx.transcript.some((entry) => entry.type === 'message.assistant' && entry.content?.includes('retained recent')),
        'final assistant message missing'
      )
    }
  })

  return tasks
}
