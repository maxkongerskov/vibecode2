// Offline desk smoke: actual renderer, preload, IPC, sidecar and loopback model.
// Script the dialog result and drop/paste events. Exercise both in-memory
// and disk-backed File objects through Electron's preload bridge.
import { app, type BrowserWindow } from 'electron'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockModel, type MockModel, type MockReply } from '../../tests/helpers/mock-model'

// Split each unsupported assertion across SSE chunks. The only tool lists a
// directory. It cannot support either a build or a test result.
const verificationScript: MockReply[] = [
  { chunks: [
    { content: 'Build suc' }, { content: 'ceeded.', delayMs: 40 },
    { toolCall: { name: 'list_directory', id: 'list', arguments: '{"path":"."}' } }, { finish: 'tool_calls' }
  ] },
  { chunks: [{ content: 'All te' }, { content: 'sts passed.', delayMs: 40 }, { finish: 'stop' }] },
  { chunks: [{ content: 'I did not run the tests.' }, { finish: 'stop' }] }
]

const recoveryScript: MockReply[] = [
  { chunks: [{ toolCall: { id: 'w', name: 'write_file', arguments: '{"path":"saved.txt","content":"first"}' } }, { finish: 'tool_calls' }] },
  { chunks: [{ content: 'Waiting here.' }], holdOpen: true },
  { chunks: [{ toolCall: { id: 'r', name: 'read_file', arguments: '{"path":"saved.txt"}' } }, { finish: 'tool_calls' }] },
  { chunks: [{ content: 'I read the saved note.' }, { finish: 'stop' }] },
  { chunks: [{ toolCall: { id: 'ask', name: 'run_shell', arguments: '{"command":"printf pending > pending.txt"}' } }, { finish: 'tool_calls' }] }
]

export async function runAssistantSmoke(
  win: BrowserWindow,
  fixture: { files: string[]; endpoint: string },
  mode: 'attachments' | 'verification' | 'recovery',
  interrupt?: () => void
): Promise<void> {
  let mock: MockModel | undefined
  let root: string | undefined
  let exit = 1
  const run = (source: string) => win.webContents.executeJavaScript(source)
  const setDraft = (text: string) => run(`(() => {
    const input = document.querySelector('[data-testid="composer-input"]')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  const requestCount = () => mock?.requests.length
  const reload = async (): Promise<void> => {
    const loaded = new Promise<void>(resolve => win.webContents.once('did-finish-load', () => resolve()))
    win.webContents.reload()
    await loaded
  }
  const capture = async (path: string): Promise<void> => {
    // Let the updated tiles reach the compositor, especially after remove → paste.
    await run(`(async () => {
      await document.fonts.ready
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      await frame()
      const card = document.querySelector('[data-testid="composer"]')
      const transitions = card.getAnimations({ subtree: true }).filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
      await Promise.allSettled(transitions.map(a => a.finished))
      await frame()
      await frame()
    })()`)
    await writeFile(path, (await win.webContents.capturePage()).toPNG())
  }
  const expectUI = async (condition: string, label: string): Promise<void> => {
    const ok = await run(`(async () => {
      const end = Date.now() + 12_000
      while (Date.now() < end) {
        if (${condition}) return true
        await new Promise(resolve => requestAnimationFrame(resolve))
      }
      return false
    })()`)
    if (!ok) {
      const notice = await run(`document.querySelector('[data-testid="desk-notice"]')?.textContent`)
      throw new Error(`${label}: ${notice ?? 'missing UI state'}`)
    }
  }
  try {
    const out = process.env.VIBECODE2_SMOKE_OUT
    if (out) await mkdir(out, { recursive: true })
    mock = await startMockModel('mock-model', mode === 'verification' ? verificationScript : mode === 'recovery' ? recoveryScript : [
      { chunks: [{ content: 'Received.' }, { finish: 'stop' }] },
      { chunks: [{ content: 'Received the image and preview.' }, { finish: 'stop' }] },
      { chunks: [{ content: 'Waiting here.' }], holdOpen: true },
      { chunks: [{ content: 'Received the queued files.' }, { finish: 'stop' }] }
    ])
    fixture.endpoint = mock.url
    const settings = { backend: { kind: 'custom', baseURL: mock.url }, theme: 'system', sandbox: true }
    if (!await run(`window.vibe.workspace.putSettings(${JSON.stringify(settings)})`)) throw new Error('Could not configure the mock.')
    // Enter the normal workspace. The files live outside the new chat's private folder.
    await run(`location.hash = '#/'`)
    await expectUI(`document.querySelector('[data-testid="empty-new-chat"]')`, 'blank workspace')
    await run(`document.querySelector('[data-testid="empty-new-chat"]').click()`)
    await expectUI(`document.querySelector('[data-testid="desk"][data-status="ready"]')`, 'desk')
    if (mode === 'recovery') {
      if (!interrupt) throw new Error('Missing mock session control.')
      const first = 'Write saved.txt once and read it back.'
      const queued = 'Hold this follow-up for review.'
      const second = 'Ask me before creating pending.txt.'
      const session = `(await window.vibe.workspace.load()).sessions[0]`
      const history = `(await window.vibe.workspace.getConversation(${session}.id))`
      const root = await run(`(async () => ${session}.workdir)()`)
      const saved = join(root, 'saved.txt')
      const send = () => run(`document.querySelector('[data-testid="composer-send"]').click()`)
      const reconnect = `document.querySelector('[data-testid="desk-error"] button')`
      const resume = `document.querySelector('[data-testid="desk-resume"]')`
      const notice = `document.querySelector('[data-testid="desk-interrupted"]')`
      const approval = `document.querySelector('[data-block="approval"][data-pending="true"]')`
      const observe = () => run(`(() => {
        window.recovery = { starts: [], users: [], results: [], stops: [], exits: [], requested: [], settled: [] }
        window.vibe.engine.onExit(info => window.recovery.exits.push(info.signal))
        window.vibe.engine.onEvent(m => {
          if (m.type === 'turn.started') window.recovery.starts.push(m.turnId)
          if (m.type === 'message.user') window.recovery.users.push(m.content)
          if (m.type === 'tool.result') window.recovery.results.push([m.invocation.name, m.result.isError])
          if (m.type === 'turn.finished') window.recovery.stops.push([m.reason, m.outcome])
          if (m.type === 'approval.requested') window.recovery.requested.push(m.id)
          if (m.type === 'approval.settled') window.recovery.settled.push(m.id)
        })
      })()`)
      await observe()
      await setDraft(first)
      await send()
      await expectUI(`document.body.textContent.includes('Waiting here.') && window.recovery.results.length === 1`, 'saved write')
      await setDraft(queued)
      await run(`document.querySelector('[data-testid="composer-input"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
      await expectUI(`${session}.queued?.[0]?.text === ${JSON.stringify(queued)}`, 'saved follow-up')
      const before = await stat(saved, { bigint: true })
      interrupt()
      await expectUI(`${reconnect} && ${history}?.blocks.at(-1)?.reason === 'interrupted'`, 'closed stream and saved interruption')
      const initial = await run('window.recovery')
      if (requestCount() !== 2 || JSON.stringify(initial.results) !== '[["write_file",false]]' ||
          JSON.stringify(initial.exits) !== '["SIGKILL"]' || initial.starts.length !== 1 || initial.users[0] !== first || initial.stops.length) {
        throw new Error('Expected exactly one write and an interrupted model response.')
      }
      await run(`${reconnect}.click()`)
      await expectUI(`${resume} && !${resume}.disabled`, 'offer on reconnect')
      await reload()
      await expectUI(`${resume} && !${resume}.disabled && document.querySelectorAll('[data-block="user"]:not([data-pending])').length === 1 &&
        document.querySelector('[data-testid="pending-comment-send"]')`, 'offer and follow-up on reload')
      if (out) await capture(join(out, 'recovery.png'))
      if (requestCount() !== 2) throw new Error('The chat was automatically replayed.')
      await observe()
      await run(`${resume}.click()`)
      await expectUI(`document.body.textContent.includes('I read the saved note.') && !${resume} &&
        ${history}?.blocks.at(-1)?.reason === 'stop'`, 'resumed answer and saved stop')
      const resumed = await run('window.recovery')
      const inputs = (mock.requests[2].body as { messages: Array<{ role: string; content: unknown }> }).messages
      const after = await stat(saved, { bigint: true })
      const persisted = await run(`(async () => {
        const chat = ${history}
        return { users: chat.blocks.filter(b => b.kind === 'user').map(b => b.content),
          history: JSON.parse(chat.engineMessages).filter(m => m.role === 'user').map(m => m.content),
          endings: chat.blocks.filter(b => b.kind === 'footer').map(b => b.reason) }
      })()`)
      const prompts = inputs.filter(m => m.role === 'user').map(m => m.content)
      const pending = await run(`(async () => ${session}.queued?.map(m => m.text))()`)
      if (requestCount() !== 4 || JSON.stringify(resumed.results) !== '[["read_file",false]]' || resumed.users.length ||
          JSON.stringify(pending) !== JSON.stringify([queued]) || JSON.stringify(inputs).includes(queued) ||
          resumed.starts.length !== 1 || resumed.starts[0] === initial.starts[0] || JSON.stringify(resumed.stops) !== '[["stop","completed"]]' ||
          JSON.stringify(persisted.endings) !== '["interrupted","stop"]' || inputs.filter(m => m.role === 'tool').length !== 1 ||
          ![prompts, persisted.users, persisted.history].every(rows => JSON.stringify(rows) === JSON.stringify([first])) ||
          before.ino !== after.ino || before.mtimeNs !== after.mtimeNs || await readFile(saved, 'utf8') !== 'first') {
        throw new Error('Expected one user request, the earlier tool receipt, one read and the original file.')
      }
      await run(`document.querySelector('[aria-label="Remove queued message"]').click()`)
      await expectUI(`!${session}.queued?.length`, 'follow-up removed')
      // A second loss during review must never answer the prompt or create the file.
      await run(`document.querySelector('.vc-chip[aria-label="Permission"]').click()`)
      await expectUI(`document.querySelector('[data-testid="permission-option-ask"]')`, 'permission menu')
      await run(`document.querySelector('[data-testid="permission-option-ask"]').click()`)
      await expectUI(`document.querySelector('.vc-chip[aria-label="Permission"]').textContent.includes('Ask for approval')`, 'ask mode')
      await setDraft(second)
      await send()
      await expectUI(`${approval} && window.recovery.requested.length === 1`, 'approval request')
      interrupt()
      await expectUI(`${reconnect} && !${approval} && ${history}?.blocks.at(-1)?.reason === 'interrupted'`, 'closed review')
      await run(`${reconnect}.click()`)
      await expectUI(`${notice} && !${approval} && !${resume} && document.body.textContent.includes('Approval closed')`, 'no resume during approval')
      const interrupted = await run('window.recovery')
      if (out) await capture(join(out, 'recovery-closed.png'))
      await reload()
      await expectUI(`${notice} && !${approval} && !${resume} && document.body.textContent.includes('Approval closed')`, 'closed review after reload')
      const pendingExists = (await readdir(root)).includes('pending.txt')
      if (requestCount() !== 5 || pendingExists || interrupted.settled.length || interrupted.requested.length !== 1 ||
          JSON.stringify(interrupted.exits) !== '["SIGKILL"]' || JSON.stringify(interrupted.users) !== JSON.stringify([second])) {
        throw new Error('Interrupted approval was replayed or incorrectly settled.')
      }
      if (out) await writeFile(join(out, 'recovery.json'), JSON.stringify({ initial, resumed, persisted, pending, interrupted,
        prompts, requests: requestCount(), pendingExists, savedFile: { contents: await readFile(saved, 'utf8'),
          before: [String(before.ino), String(before.mtimeNs)], after: [String(after.ino), String(after.mtimeNs)] } }, null, 2), { mode: 0o600 })
      console.log('VIBECODE2_SMOKE PASS recovery: two real process losses, explicit resume after reconnect and reload, one write, one read, closed approval, no queued or automatic replay')
      exit = 0
      return
    }
    if (mode === 'verification') {
      await run(`(() => {
        window.receipts = { stream: [], answers: [], tools: [], reasons: [] }
        window.vibe.engine.onEvent(m => {
          if (m.type === 'text.delta') window.receipts.stream.push(m.text)
          if (m.type === 'message.assistant') window.receipts.answers.push(m.content)
          if (m.type === 'tool.result') window.receipts.tools.push([m.invocation.name, m.result.isError])
          if (m.type === 'turn.finished') window.receipts.reasons.push(m.reason)
        })
      })()`)
      const send = () => run(`document.querySelector('[data-testid="composer-send"]').click()`)
      const visible = () => run(`Array.from(document.querySelectorAll('[data-block="assistant"] .vc-prose'), el => el.innerText.trim())`)
      const history = `(await window.vibe.workspace.getConversation((await window.vibe.workspace.load()).sessions[0].id))`
      await setDraft('List the files and tell me what checks actually ran.')
      await send()
      await expectUI(`document.querySelector('[data-block="footer"]') && ${history}?.engineMessages`, 'saved turn')
      const events = await run('window.receipts')
      const displayed = await visible()
      const { saved, historyText } = await run(`(async () => {
        const chat = ${history}
        return {
          saved: chat.blocks.filter(b => b.kind === 'assistant').map(b => b.content),
          historyText: JSON.parse(chat.engineMessages).filter(m => m.role === 'assistant').map(m => m.content)
        }
      })()`)
      if (out) await capture(join(out, 'verification.png'))
      await reload()
      await expectUI(`document.querySelector('[data-testid="desk"][data-status="ready"]') && document.querySelector('[data-block="assistant"]')`, 'restored turn')
      const restored = await visible()
      await setDraft('Did you run any tests?')
      await send()
      await expectUI(`document.body.textContent.includes('I did not run the tests.')`, 'follow-up')
      const request = mock.requests[2]?.body as { messages?: Array<{ role: string; content: unknown }> }
      const replayed = request?.messages?.filter(m => m.role === 'assistant').map(m => m.content)
      const receipt = { events, displayed, saved, historyText, restored, replayed }
      if (out) await writeFile(join(out, 'verification.json'), JSON.stringify(receipt, null, 2), { mode: 0o600 })
      const expected = ['I could not verify a successful build.', 'I could not verify a passing test run.']
      if (requestCount() !== 3 || JSON.stringify(events.tools) !== '[["list_directory",false]]' || JSON.stringify(events.reasons) !== '["stop"]') {
        throw new Error('Expected one completed directory listing and a follow-up after reload.')
      }
      if (events.stream.join('') !== expected.join('') ||
          ![events.answers, displayed, saved, historyText, restored, replayed].every(rows => JSON.stringify(rows) === JSON.stringify(expected))) {
        throw new Error('Unverified build or test claim reached the stream, desk, saved history or next request.')
      }
      console.log('VIBECODE2_SMOKE PASS verification: split stream, tool preamble, final answer, saved chat, reload and provider replay')
      exit = 0
      return
    }
    root = await mkdtemp(join(tmpdir(), 'vc2-attach-'))
    const picked = join(root, 'example.unusual')
    const doc = join(root, 'report.rtf')
    await writeFile(picked, 'PICKED_CONTENT_71')
    await writeFile(doc, '{\\rtf1\\ansi EXTRACTED_CONTENT_74}')
    fixture.files = [picked, doc, picked, join(root, 'missing.txt')]
    await run(`document.querySelector('[aria-label="Attach files or folders"]').click()`)
    const count = `document.querySelectorAll('[data-testid="composer-attachments"] [data-kind="file"]').length`
    await expectUI(`${count} === 2 && document.querySelector('[data-testid="desk-notice"]')?.textContent.includes('missing.txt')`, 'picker, error and deduplication')
    await run(`(() => {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File(['DROPPED_CONTENT_72'], 'source.ts'))
      dataTransfer.items.add(new File(['REMOVED_CONTENT_75'], 'remove.me'))
      document.querySelector('[data-testid="composer"]').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }))
    })()`)
    await expectUI(`${count} === 4`, 'drop')
    await run(`document.querySelector('[aria-label="Remove remove.me"]').click()`)
    await expectUI(`${count} === 3`, 'remove')
    await run(`(() => {
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File(['PASTED_CONTENT_73'], 'pasted.csv'))
      document.querySelector('[data-testid="composer-input"]').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }))
    })()`)
    await expectUI(`${count} === 4 && document.querySelector('[aria-label="Remove pasted.csv"]') &&
      !document.querySelector('[aria-label="Remove remove.me"]') && !document.querySelector('[data-testid="composer-send"]').disabled`, 'paste')
    if (out) await capture(join(out, 'attachments.png'))
    await run(`document.querySelector('[data-testid="composer-send"]').click()`)
    await expectUI(`document.querySelector('[data-block="footer"]') && ${count} === 0 &&
      document.querySelectorAll('[data-testid="user-attachments"] [data-kind="file"]').length === 4 &&
      !document.querySelector('[data-block="user"]').textContent.includes('CONTENT_')`, 'sent cards')
    const body = mock.requests[0]?.body as { messages: Array<{ role: string; content: string }> }
    const content = body.messages.find(message => message.role === 'user' && message.content.includes('PICKED_CONTENT_71'))?.content
    const markers = ['PICKED_CONTENT_71', 'DROPPED_CONTENT_72', 'PASTED_CONTENT_73', 'EXTRACTED_CONTENT_74']
    if (mock.requests.length !== 1 || !content || !markers.every(m => content.split(m).length === 2) || content.includes('REMOVED_CONTENT_75')) {
      throw new Error('Provider did not receive exactly the selected file contents.')
    }
    if (out) await writeFile(join(out, 'attachment-input.json'), JSON.stringify({ role: 'user', content }, null, 2), { mode: 0o600 })
    const photo = join(root, 'shot.png')
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
    const binary = join(root, 'preview.dat')
    await writeFile(photo, bytes)
    await writeFile(binary, Buffer.from([0, 3, 175, 46, 0, 255]))
    fixture.files = [photo, binary]
    await run(`document.querySelector('[aria-label="Attach files or folders"]').click()`)
    const hasPhoto = `!!document.querySelector('[data-testid="composer-attachments"] [data-kind="image"]')`
    await expectUI(`${hasPhoto} && ${count} === 1 && document.querySelector('[data-testid="composer-attachments"]').textContent.includes('byte preview')`, 'mixed attachments')
    await rm(photo)
    await setDraft('Review both.')
    await run(`document.querySelector('[data-testid="composer-send"]').click()`)
    await expectUI(`document.querySelector('[data-testid="desk-notice"]')?.textContent.includes('image could not be read') &&
      document.querySelector('[data-testid="composer-input"]').value === 'Review both.' && ${hasPhoto} && ${count} === 1`, 'missing image keeps draft')
    if (mock.requests.length !== 1) throw new Error('A partial request reached the provider.')
    await writeFile(photo, bytes)
    await run(`document.querySelector('[data-testid="composer-send"]').click()`)
    await expectUI(`document.querySelectorAll('[data-block="footer"]').length === 2 && ${count} === 0 && !(${hasPhoto})`, 'retry after restoring image')
    const retry = mock.requests[1]?.body as { messages: Array<{ role: string; content: unknown }> }
    const mixed = JSON.stringify(retry.messages.filter(message => message.role === 'user').at(-1)?.content)
    if (!mixed?.includes('data:image/') || !mixed.includes('0003af2e00ff') || !mixed.includes('Review both.')) {
      throw new Error('Retry omitted the image, binary preview or user text.')
    }
    if (out) await writeFile(join(out, 'attachment-retry.json'), mixed, { mode: 0o600 })

    // Hold the next reply open so the follow-up really enters the queue. The
    // native File handles come from Chromium, as they would for a Finder drop.
    await setDraft('Wait here.')
    await run(`document.querySelector('[data-testid="composer-send"]').click()`)
    await expectUI(`document.querySelector('[data-testid="composer-stop"]') && document.body.textContent.includes('Waiting here.')`, 'active turn')
    const queued = join(root, 'follow-up.txt')
    await writeFile(queued, 'QUEUED_CONTENT_76')
    const debug = win.webContents.debugger
    debug.attach('1.3')
    try {
      await run(`(() => {
        const picker = document.createElement('input')
        picker.id = 'attachment-smoke-files'
        picker.type = 'file'
        picker.hidden = picker.multiple = true
        document.body.append(picker)
      })()`)
      const { root: doc } = await debug.sendCommand('DOM.getDocument')
      const { nodeId } = await debug.sendCommand('DOM.querySelector', { nodeId: doc.nodeId, selector: '#attachment-smoke-files' })
      await debug.sendCommand('DOM.setFileInputFiles', { nodeId, files: [queued, photo] })
      await run(`(() => {
        const input = document.querySelector('#attachment-smoke-files')
        const dataTransfer = new DataTransfer()
        for (const file of input.files) {
          if (!window.vibe.pathForFile(file)) throw new Error('Expected a native file handle')
          dataTransfer.items.add(file)
        }
        document.querySelector('[data-testid="composer"]').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }))
        input.remove()
      })()`)
    } finally {
      debug.detach()
    }
    await expectUI(`${hasPhoto} && ${count} === 1`, 'disk-backed drop')
    await setDraft('Read these next.')
    await run(`document.querySelector('[data-testid="composer-input"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
    const pending = `document.querySelector('[data-testid="pending-comment"]')`
    await expectUI(`${pending}?.textContent.includes('Read these next.') && !${pending}.textContent.includes('QUEUED_CONTENT_76') &&
      ${pending}.querySelectorAll('[data-kind]').length === 2 && ${count} === 0`, 'queued attachment cards')
    await rm(photo)
    await rm(queued)
    await run(`document.querySelector('[data-testid="pending-comment-steer"]').click()`)
    const retryQueued = `document.querySelector('[data-testid="pending-comment-send"]')`
    await expectUI(`${retryQueued} && document.querySelector('[data-testid="desk-notice"]')?.textContent.includes('image could not be read')`, 'refused queue item')
    await expectUI(`(await window.vibe.workspace.load()).sessions[0]?.queued?.[0]?.text.includes('QUEUED_CONTENT_76')`, 'saved queue')
    if (requestCount() !== 3) throw new Error('Queued message sent with a missing image.')
    await expectUI(`(() => {
      const button = ${retryQueued}
      const box = button.getBoundingClientRect()
      const dock = document.querySelector('.vc-desk__dock').getBoundingClientRect()
      return ${pending}.getBoundingClientRect().bottom <= dock.top &&
        button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) &&
        Number(getComputedStyle(${pending}).opacity) > 0.95
    })()`, 'visible retry action')
    if (out) await capture(join(out, 'attachment-queue.png'))
    await reload()
    await expectUI(`${retryQueued} && ${pending}?.querySelectorAll('[data-kind]').length === 2 &&
      !document.querySelector('[data-testid="transcript"]').textContent.includes('CONTENT_')`, 'queue and cards after reload')
    await writeFile(photo, bytes)
    await run(`${retryQueued}.click()`)
    await expectUI(`!${pending} && document.body.textContent.includes('Received the queued files.') &&
      document.querySelector('[data-testid="composer-send"]')`, 'queued retry')
    const result = mock.requests[3]?.body as { messages: Array<{ role: string; content: unknown }> }
    const followUp = JSON.stringify(result.messages.filter(message => message.role === 'user').at(-1)?.content)
    if (requestCount() !== 4 || followUp?.split('QUEUED_CONTENT_76').length !== 2 || followUp.split('data:image/').length !== 2 ||
        !followUp.includes('Read these next.')) throw new Error('Queue reply did not contain the selected inputs exactly once.')
    if (out) await writeFile(join(out, 'attachment-queue.json'), followUp, { mode: 0o600 })
    await expectUI(`!(await window.vibe.workspace.load()).sessions[0].queued?.length`, 'queue cleared after retry')
    console.log('VIBECODE2_SMOKE PASS attachments: new chat, picker, memory and native drops, paste, document extraction, removal, missing, display, provider input, image retry, binary preview, queue persistence, reload and retry')
    exit = 0
  } catch (error) {
    console.error(`VIBECODE2_SMOKE FAIL ${mode}`, error)
  } finally {
    await mock?.close()
    if (root) await rm(root, { recursive: true, force: true })
    app.exit(exit)
  }
}
