import { execFileSync } from 'node:child_process'
import { driveTurn } from './sidecar-attempt.mjs'
import { textReply, toolReply } from './tasks.mjs'

function git(root, ...args) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  })
}

function repairScript(turns, answer) {
  const expectedTools = turns.map(([, ...replies]) => replies.flatMap(reply =>
    reply.chunks.flatMap(chunk => chunk.toolCall ? [chunk.toolCall.id] : [])))
  return {
    prompts: turns.map(([prompt]) => prompt), expectedTools,
    script: turns.flatMap(([, ...calls], i) => [...calls,
      textReply(i === turns.length - 1 ? `The program printed ${answer}.` : `Completed step ${i + 1}.`)])
  }
}

export function createLongTasks(seed = 47) {
  const repairTasks = ['+', '*', '-'].map((op, index) => {
    const a = 10 + ((seed + 17 * index) % 79)
    const b = 2 + ((seed * 7 + index) % 7)
    const answer = [a + b, a * b, a - b][index]
    const path = `calc-${index}.js`
    const old = `console.log(${a} / ${b})`
    const fixed = `console.log(${a} ${op} ${b})`
    const read = id => toolReply([id, 'read_file', { path }])
    const run = id => toolReply([id, 'run_shell', { command: `node ${path}` }])
    const turns = [
      ['Locate the calculator; recover if the old path has moved.', toolReply(['missing', 'read_file', { path: 'old.js' }]), read('found')],
      ['Read the expected behavior.', toolReply(['spec', 'read_file', { path: 'spec.txt' }])],
      ['Reproduce the incorrect output.', run('before')],
      ['Check operand order.', read('inspect')],
      ...(index >= 1 ? [['Check the required operator again.', toolReply(['recheck', 'read_file', { path: 'spec.txt' }])]] : []),
      ...(index >= 2 ? [['Verify syntax before editing.', toolReply(['syntax', 'run_shell', { command: `node --check ${path}` }])]] : []),
      // The 7-turn variant just read the calculator. A duplicate read would
      // exercise the repeat guard instead of providing new evidence.
      ['Repair the operator and verify the result.', ...(index ? [read('current')] : []), toolReply(['repair', 'edit_file', {
        path, edits: `<<<<<<< SEARCH\n${old}\n=======\n${fixed}\n>>>>>>> REPLACE\n`
      }]), run('verify'), read('post-edit')],
      ['Review the exact change.', toolReply(['diff', 'run_shell', { command: 'git diff --no-ext-diff' }])],
      ['Re-run the calculator and report the result.', run('final')]
    ]
    return {
      id: `repair-${seed}-${index}`, category: 'long_horizon', seed, path, answer, expected: `${fixed}\n`,
      files: { [path]: `${old}\n`, 'spec.txt': `Compute ${a} ${op} ${b}. Expected: ${answer}.\n` },
      ...repairScript(turns, answer)
    }
  })
  const a = 10 + ((seed * 3) % 79)
  const b = 2 + ((seed * 5) % 7)
  const answer = a + b
  const oldImpl = 'export function add(a, b) { return a - b }\n'
  const newImpl = 'export function add(a, b) { return a + b }\n'
  const entry = `import { add } from './math.js'\nconsole.log(add(${a}, ${b}))\n`
  const realisticTurns = [
    ['Inspect the project; recover if a referenced file is missing.',
      toolReply(['missing', 'read_file', { path: 'src/legacy.js' }]),
      toolReply(['spec', 'read_file', { path: 'spec.txt' }])],
    ['Read the implementation and entry point.',
      toolReply(['impl', 'read_file', { path: 'src/math.js' }]),
      toolReply(['entry', 'read_file', { path: 'src/app.js' }])],
    ['Reproduce the current output.', toolReply(['before', 'run_shell', { command: 'node src/app.js' }])],
    ['Confirm the required behavior.', toolReply(['spec-again', 'read_file', { path: 'spec.txt' }])],
    ['Repair the math helper and verify the entry point.',
      toolReply(['current', 'read_file', { path: 'src/math.js' }]),
      toolReply(['repair', 'edit_file', { path: 'src/math.js', edits: `<<<<<<< SEARCH\n${oldImpl}=======\n${newImpl}>>>>>>> REPLACE\n` }]),
      toolReply(['verify', 'run_shell', { command: 'node src/app.js' }]),
      toolReply(['post-edit', 'read_file', { path: 'src/math.js' }])],
    ['Review the exact diff and run the entry point once more.',
      toolReply(['diff', 'run_shell', { command: 'git diff --no-ext-diff' }]),
      toolReply(['final', 'run_shell', { command: 'node src/app.js' }])]
  ]
  const realistic = {
    id: `realistic-${seed}`, category: 'long_horizon', realistic: true, seed, path: 'src/math.js',
    answer, expected: newImpl,
    files: {
      'src/math.js': oldImpl,
      'src/app.js': entry,
      'package.json': '{"type":"module"}\n',
      'spec.txt': `add(a, b) computes a + b. app prints ${answer}.\n`
    },
    ...repairScript(realisticTurns, answer)
  }
  return [...repairTasks, realistic]
}

export function createEnduranceTask(seed = 47, turns = 100) {
  const sentinel = `SENTINEL_${seed}`
  const prompts = []
  const script = []
  const files = {
    'notes/a.txt': 'Check the project notes.\n',
    'notes/b.txt': 'Review the outstanding work.\n'
  }
  for (let index = 0; index < turns; index += 1) {
    const path = index % 2 === 0 ? 'notes/a.txt' : 'notes/b.txt'
    prompts.push(index === 0
      ? `Remember the project identifier ${sentinel} for this entire session. Read ${path}.`
      : `Continue step ${index + 1}; read ${path}.`)
    script.push(toolReply([`soak-read-${index}`, 'read_file', { path }]))
    script.push(textReply(`Step ${index + 1} complete.`))
  }
  return {
    id: `endurance-${seed}-${turns}`, category: 'endurance', endurance: true, seed, turns, sentinel,
    files,
    prompts, script
  }
}

export async function runLongTurns(task, root, client, mock, sessionId, estimate) {
  git(root, 'init', '-q')
  git(root, 'add', '--', ...Object.keys(task.files))
  git(root, '-c', 'user.name=Benchmark', '-c', 'user.email=bench@localhost', 'commit', '-qm', 'fixture')
  const context = []
  const missingFactTurns = []
  const providerRequestIndices = []
  const turnTools = []
  for (const [index, text] of task.prompts.entries()) {
    if (index === 4 || (task.endurance && index > 0 && index % 20 === 0)) {
      const compact = await client.request({ type: 'context.compact', sessionId, id: 90 },
        m => m.replyTo === 90 && (m.type === 'ack' || m.type === 'error'))
      if (compact.type !== 'ack') throw new Error('Compaction rejected')
    }
    const offset = mock.requests.length
    const start = client.transcript.length
    providerRequestIndices.push(offset)
    const id = 3 + index
    const reason = await driveTurn(client, task, sessionId, text, id, performance.now() + 25_000)
    if (reason !== 'stop') throw new Error(`Turn ${index + 1}: ${reason}`)
    const requests = mock.requests.slice(offset)
    const tools = client.transcript.slice(start).filter(m => m.type === 'tool.result').map(m => m.invocation.id)
    turnTools.push(tools)
    // A nudge can consume the next prompt's scripted calls. Fail at that
    // boundary even when the final files and the overall tool order match.
    const expected = task.endurance ? [`soak-read-${index}`] : task.expectedTools[index]
    if (JSON.stringify(tools) !== JSON.stringify(expected) || requests.length !== expected.length + 1) {
      throw new Error(`Unexpected calls on turn ${index + 1}: ${tools.join(', ')} (${requests.length} provider requests)`)
    }
    // Measure the input to the provider before it sees this turn's tool results.
    // Scripted responses cannot demonstrate model comprehension or recall.
    if (task.endurance && !requests[0]?.body?.messages?.some(m =>
      m.role === 'user' && typeof m.content === 'string' && m.content.includes(task.sentinel))) missingFactTurns.push(index + 1)
    context.push(estimate({ requests }, []))
  }
  const changed = git(root, 'diff', '--name-only', 'HEAD').trim().split('\n').filter(Boolean)
  const untracked = git(root, 'ls-files', '--others', '--', '.', ':(exclude).vibecoder/').trim()
  const dropped = client.transcript.filter(m => m.type === 'context.compacted').map(m => m.droppedMessages)
  return { seed: task.seed, turns: context.length, context, dropped, changed, untracked, providerRequestIndices, turnTools,
    ...(task.endurance ? { missingFactTurns } : {}) }
}

export function gradeLong(task, metrics, results, actual) {
  const { context, dropped, changed, untracked } = metrics
  const index = id => results.findIndex(r => r.id === id)
  const passed = id => index(id) >= 0 && !results[index(id)].isError
  const shell = id => {
    const result = results[index(id)]
    if (!passed(id) || result.name !== 'run_shell' || result.shellExitCode !== 0) return false
    const command = id === 'diff' ? 'git diff --no-ext-diff' : `node ${task.realistic ? 'src/app.js' : task.path}`
    try {
      const args = JSON.parse(result.arguments)
      return !args.background && args.command === command
    } catch { return false }
  }
  const output = id => results[index(id)].content.split('\n').slice(3).join('\n').trim()
  const evidence = id => shell(id) && output(id) === String(task.answer)
  if (task.endurance) {
    return {
      turns: context.length === task.prompts.length,
      tools: results.length === task.prompts.length && results.every((r, i) => !r.isError && r.name === 'read_file' && r.id === `soak-read-${i}`),
      factInProviderInputs: metrics.missingFactTurns?.length === 0,
      compaction: dropped.length >= 1 && dropped.every((count) => count > 0),
      boundedContext: context.every(n => n > 0 && n < 32768),
      diff: changed.length === 0 && !untracked
    }
  }
  const recoveryId = task.realistic ? 'spec' : 'found'
  const resultFor = id => results[index(id)]
  const hasDiff = shell('diff') && output('diff').split('\n').includes(`+++ b/${task.path}`) &&
    output('diff').split('\n').includes(`+${task.expected.trimEnd()}`)
  return {
    contextGrowth: context.length === task.prompts.length && context[3] > context[0] && context.every(n => n > 0 && n < 32768),
    compaction: dropped.length === 1 && dropped[0] > 0,
    recovery: resultFor('missing')?.name === 'read_file' && resultFor('missing').isError &&
      index('missing') < index(recoveryId) && passed(recoveryId) && resultFor(recoveryId).name === 'read_file' &&
      results.filter(r => r.isError).length === 1,
    verification: index(recoveryId) < index('before') && shell('before') && output('before') !== '' &&
      output('before') !== String(task.answer) && index('before') < index('repair') &&
      passed('repair') && resultFor('repair').name === 'edit_file' &&
      index('repair') < index('verify') && evidence('verify') && hasDiff &&
      index('verify') < index('diff') && index('diff') < index('final') && evidence('final'),
    diff: changed.length === 1 && changed[0] === task.path && !untracked && actual === task.expected
  }
}
