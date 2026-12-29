import { execFileSync } from 'node:child_process'
import { textReply, toolReply } from './tasks.mjs'

function git(root, ...args) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  })
}

export function createLongTasks(seed = 47) {
  return ['+', '*', '-'].map((op, index) => {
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
}

export async function runLongTurns(task, root, client, mock, sessionId, estimate) {
  git(root, 'init', '-q')
  git(root, 'add', '--', ...Object.keys(task.files))
  git(root, '-c', 'user.name=Benchmark', '-c', 'user.email=bench@localhost', 'commit', '-qm', 'fixture')
  const context = []
  for (const [index, text] of task.prompts.entries()) {
    if (index === 4) {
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
  const changed = git(root, 'diff', '--name-only', 'HEAD').trim().split('\n')
  const untracked = git(root, 'ls-files', '--others', '--', '.', ':(exclude).vibecoder/checkpoints/*/*.json').trim()
  const dropped = client.transcript.filter(m => m.type === 'context.compacted').map(m => m.droppedMessages)
  return { seed: task.seed, turns: context.length, context, dropped, changed, untracked }
}

export function gradeLong(task, metrics, results, actual) {
  const { context, dropped, changed, untracked } = metrics
  const index = id => results.findIndex(r => r.id === id)
  const passed = id => index(id) >= 0 && !results[index(id)].isError
  const evidence = id => passed(id) && results[index(id)].content.split('\n').includes(String(task.answer))
  return {
    contextGrowth: context.length === task.prompts.length && context[3] > context[0] && context.every(n => n > 0 && n < 32768),
    compaction: dropped.length === 1 && dropped[0] > 0,
    recovery: index('missing') >= 0 && results[index('missing')].isError && index('missing') < index('found') && passed('found'),
    verification: passed('repair') && index('repair') < index('verify') && evidence('verify') && passed('diff') &&
      index('verify') < index('diff') && index('diff') < index('final') && evidence('final'),
    diff: changed.length === 1 && changed[0] === task.path && !untracked && actual === task.expected
  }
}
