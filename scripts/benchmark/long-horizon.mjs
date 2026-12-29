import { execFileSync } from 'node:child_process'
import { textReply, toolReply } from './tasks.mjs'

function git(root, ...args) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  })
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
      ['Repair the operator and verify the result.', read('current'), toolReply(['repair', 'edit_file', {
        path, edits: `<<<<<<< SEARCH\n${old}\n=======\n${fixed}\n>>>>>>> REPLACE\n`
      }]), run('verify')],
      ['Review the exact change.', toolReply(['diff', 'run_shell', { command: 'git diff --no-ext-diff' }])],
      ['Re-run the calculator and report the result.', run('final')]
    ]
    return {
      id: `repair-${seed}-${index}`, category: 'long_horizon', seed, path, answer, expected: `${fixed}\n`,
      files: { [path]: `${old}\n`, 'spec.txt': `Compute ${a} ${op} ${b}. Expected: ${answer}.\n` },
      prompts: turns.map(([prompt]) => prompt),
      script: turns.flatMap(([, ...calls], i) => [...calls, textReply(`Completed inspection step ${i + 1}.`)])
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
      toolReply(['verify', 'run_shell', { command: 'node src/app.js' }])],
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
    prompts: realisticTurns.map(([prompt]) => prompt),
    script: realisticTurns.flatMap(([, ...calls], i) => [...calls, textReply(`Completed realistic step ${i + 1}.`)])
  }
  return [...repairTasks, realistic]
}

export function createEnduranceTask(seed = 47, turns = 100) {
  const sentinel = `SENTINEL_${seed}`
  const prompts = []
  const script = []
  const files = {
    'notes/sentinel-a.txt': `${sentinel}\n`,
    'notes/sentinel-b.txt': `${sentinel}\n`
  }
  for (let index = 0; index < turns; index += 1) {
    const path = index % 2 === 0 ? 'notes/sentinel-a.txt' : 'notes/sentinel-b.txt'
    prompts.push(index === 0
      ? `Read ${path} and retain ${sentinel}.`
      : `Continue step ${index + 1}; read ${path} and retain ${sentinel}.`)
    script.push(toolReply([`soak-read-${index}`, 'read_file', { path }]))
    script.push(textReply(`Step ${index + 1} retains ${sentinel}.`))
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
  for (const [index, text] of task.prompts.entries()) {
    if (index === 4 || (task.endurance && index > 0 && index % 20 === 0)) {
      const compact = await client.request({ type: 'context.compact', sessionId, id: 90 },
        m => m.replyTo === 90 && (m.type === 'ack' || m.type === 'error'))
      if (compact.type !== 'ack') throw new Error('Compaction rejected')
    }
    const offset = mock.requests.length
    const id = 3 + index
    client.send({ type: 'user.message', sessionId, id, text })
    await client.next(m => m.type === 'turn.accepted' && m.replyTo === id)
    const end = await client.next(m => m.type === 'turn.finished')
    if (end.reason !== 'stop') throw new Error(`Turn ${index + 1}: ${end.reason}`)
    context.push(estimate({ requests: mock.requests.slice(offset) }, []))
  }
  const changed = git(root, 'diff', '--name-only', 'HEAD').trim().split('\n').filter(Boolean)
  const untracked = git(root, 'ls-files', '--others', '--', '.', ':(exclude).vibecoder/').trim()
  const dropped = client.transcript.filter(m => m.type === 'context.compacted').map(m => m.droppedMessages)
  return { seed: task.seed, turns: context.length, context, dropped, changed, untracked }
}

export function gradeLong(task, metrics, results, actual, transcript = []) {
  const { context, dropped, changed, untracked } = metrics
  const index = id => results.findIndex(r => r.id === id)
  const passed = id => index(id) >= 0 && !results[index(id)].isError
  const evidence = id => passed(id) && results[index(id)].content.split('\n').includes(String(task.answer))
  if (task.realistic) {
    const output = (id) => {
      const i = index(id)
      return i >= 0 && !results[i].isError && results[i].content.split('\n').includes(String(task.answer))
    }
    return {
      recovery: index('missing') >= 0 && results[index('missing')].isError && index('missing') < index('spec') && passed('spec'),
      verification: passed('repair') && output('verify') && output('final'),
      diff: changed.length === 1 && changed[0] === task.path && !untracked && actual === task.expected
    }
  }
  if (task.endurance) {
    const lastAssistant = [...transcript].reverse().find((entry) => entry.type === 'message.assistant' && typeof entry.content === 'string')
    const lastContent = typeof lastAssistant?.content === 'string' ? lastAssistant.content : ''
    return {
      turns: context.length === task.prompts.length,
      tools: results.length === task.prompts.length && results.every((result) => !result.isError),
      retained: lastContent.includes(task.sentinel) && results.at(-1)?.content.includes(task.sentinel),
      compaction: dropped.length >= 1 && dropped.every((count) => count > 0),
      boundedContext: context.every(n => n > 0 && n < 32768),
      diff: changed.length === 0 && !untracked
    }
  }
  return {
    contextGrowth: context.length === task.prompts.length && context[3] > context[0] && context.every(n => n > 0 && n < 32768),
    compaction: dropped.length === 1 && dropped[0] > 0,
    recovery: index('missing') >= 0 && results[index('missing')].isError && index('missing') < index('found') && passed('found'),
    verification: passed('repair') && index('repair') < index('verify') && evidence('verify') && passed('diff') &&
      index('verify') < index('diff') && index('diff') < index('final') && evidence('final'),
    diff: changed.length === 1 && changed[0] === task.path && !untracked && actual === task.expected
  }
}
