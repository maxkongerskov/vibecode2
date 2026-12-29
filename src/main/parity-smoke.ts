// Phase-14 packaged parity smoke: runs checkpoint history/diff/restore, execute_code RPC,
// and the ACP JSON-RPC bridge through one packaged Electron app against a scripted local
// model backend. Driven by scripts/smoke-parity.mjs.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

interface ParityProbe {
  loaded: boolean
  status: string | null
  tools: number
  assistantText: string
  toolText: string
  error: string | null
}

const PROBE = `(() => {
  const text = (selector) => { const node = document.querySelector(selector); return node ? node.textContent.replace(/\\s+/g, ' ').trim() : null }
  const desk = document.querySelector('[data-testid="desk"]')
  return {
    loaded: document.querySelector('[data-testid="shell"]')?.getAttribute('data-loaded') === 'true',
    status: desk ? desk.getAttribute('data-status') : null,
    tools: document.querySelectorAll('[data-block="tool"]').length,
    toolText: Array.from(document.querySelectorAll('[data-block="tool"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()).join(' '),
    assistantText: Array.from(document.querySelectorAll('[data-block="assistant"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()).join(' '),
    error: text('.vc-desk__error, [data-testid="desk-error"]')
  }
})()`

export async function runParitySmoke(win: BrowserWindow): Promise<void> {
  const projectDir = process.env.VIBECODE2_SMOKE_PICK ?? ''
  const port = Number(process.env.VIBECODE2_SMOKE_ACP_PORT ?? '0')
  const token = process.env.VIBECODE2_SMOKE_ACP_TOKEN ?? ''
  const noteFile = join(projectDir, 'NOTE.md')
  try {
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    const run = async <T>(source: string): Promise<T> => (await win.webContents.executeJavaScript(source)) as T
    const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
    const waitFor = (expression: string, timeoutMs = 30_000): Promise<boolean> =>
      run<boolean>(`(async () => {
        const deadline = Date.now() + ${timeoutMs}
        while (Date.now() < deadline) {
          try { if (${expression}) return true } catch {}
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return false
      })()`)
    nativeTheme.themeSource = 'dark'
    const loaded = await waitFor(`document.querySelector('[data-testid="shell"]')?.getAttribute('data-loaded') === 'true'`, 20_000)
    const ready = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`, 30_000)
    if (!loaded || !ready) {
      await writeFile(join(outDir, 'phase-14-parity-failed.png'), (await win.webContents.capturePage()).toPNG())
      console.log(`VIBECODE2_SMOKE parity FAIL — shell/desk not ready ${JSON.stringify(await run<ParityProbe>(PROBE))}`)
      app.exit(1)
      return
    }

    // The desk remembers modes in workspace storage; switch Permission → Yolo so the
    // scripted tool call (and its nested write_file RPC) runs without interactive gates.
    const pickYolo = await run<boolean>(`(async () => {
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const chip = Array.from(document.querySelectorAll('.vc-chip')).find((node) => node.getAttribute('aria-label') === 'Permission')
      if (!chip) return false
      chip.click()
      await nextFrame()
      const item = Array.from(document.querySelectorAll('.vc-menu__item')).find((node) => {
        const label = node.querySelector('.vc-menu__item-label')
        return label && label.textContent.trim() === 'Yolo'
      })
      if (!item) return false
      item.click()
      await nextFrame()
      return true
    })()`)
    const yoloApplied = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-applied-permission') === 'yolo'`, 10_000)

    // Enable the loopback API from the renderer, then drive ACP from main like an editor would.
    const configured = await run<boolean>(`(async () => {
      const workspace = window.vibe?.workspace
      if (!workspace?.remoteConfigure) return false
      const status = await workspace.remoteConfigure({ enabled: true, port: ${port}, token: ${JSON.stringify(token)} })
      return Boolean(status?.running)
    })()`)
    let running = configured
    for (let attempt = 0; attempt < 40 && !running; attempt += 1) {
      await sleep(50)
      running = await run<boolean>(`(async () => Boolean((await window.vibe?.workspace?.remoteStatus?.())?.running))()`)
    }
    const base = `http://127.0.0.1:${port}/acp`
    const acp = async (body: unknown): Promise<Record<string, unknown>> => {
      const response = await fetch(base, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      })
      return (await response.json()) as Record<string, unknown>
    }
    const init = await acp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    const session = await acp({ jsonrpc: '2.0', id: 2, method: 'session/new', params: { cwd: projectDir, mcpServers: [] } })
    const sessionId = (session.result as { sessionId?: string } | undefined)?.sessionId ?? ''
    if (sessionId) {
      const attached = await waitFor(
        `document.querySelector('[data-testid="shell"]')?.getAttribute('data-session') === ${JSON.stringify(sessionId)} && document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`,
        15_000
      )
      if (!attached) {
        console.log('VIBECODE2_SMOKE parity ACP session not ready', sessionId)
      }
    }
    const promptResult = await Promise.race([
      acp({
        jsonrpc: '2.0',
        id: 3,
        method: 'session/prompt',
        params: { sessionId, prompt: [{ type: 'text', text: 'Run the parity script' }] }
      }),
      new Promise<Record<string, unknown>>((resolve) => setTimeout(() => resolve({ timeout: true }), 90_000))
    ])
    const acpText =
      ((promptResult.result as { _meta?: { text?: string } } | undefined)?._meta?.text) ?? ''

    const toolSettled = await waitFor(`document.querySelectorAll('[data-block="tool"]').length >= 1`, 10_000)
    const preview = await run<ParityProbe>(PROBE)
    const noteWritten = existsSync(noteFile)

    // Checkpoint history: open the sheet, inspect the diff, restore the selected turn.
    await run(`document.querySelector('[data-testid="checkpoints-toggle"]')?.click()`)
    const sheetOpen = await waitFor(`document.querySelectorAll('[data-testid="checkpoint-row"]').length >= 1`, 15_000)
    const sheet = await run<Record<string, unknown>>(`(() => {
      const rows = document.querySelectorAll('[data-testid="checkpoint-row"]')
      const files = Array.from(document.querySelectorAll('[data-testid="checkpoint-file"]')).map((node) => ({
        name: node.querySelector('.vc-checkpoints__file-head code')?.textContent?.trim() ?? '',
        diff: node.querySelector('.vc-diff')?.textContent?.replace(/\\s+/g, ' ').trim() ?? ''
      }))
      return { rows: rows.length, files }
    })()`)
    await writeFile(join(outDir, 'phase-14-parity.png'), (await win.webContents.capturePage()).toPNG())
    await run(`document.querySelector('[data-testid="checkpoint-restore"]')?.click()`)
    let restored = false
    for (let attempt = 0; attempt < 80 && !restored; attempt += 1) {
      await sleep(100)
      restored = !existsSync(noteFile) && !(await run<boolean>(`Boolean(document.querySelector('[data-testid="checkpoints-panel"]'))`))
    }
    const after = await run<ParityProbe>(PROBE)
    await run(`window.vibe?.workspace?.remoteConfigure?.({ enabled: false })`)

    const ok =
      loaded &&
      ready &&
      pickYolo &&
      yoloApplied &&
      running &&
      (init.result as { protocolVersion?: number } | undefined)?.protocolVersion === 1 &&
      sessionId.length > 0 &&
      acpText.includes('VIBECODE2 PARITY OK') &&
      toolSettled &&
      noteWritten &&
      sheetOpen &&
      (sheet.rows as number) >= 1 &&
      JSON.stringify(sheet.files).includes('NOTE.md') &&
      JSON.stringify(sheet.files).includes('after') &&
      restored &&
      after.assistantText.includes('VIBECODE2 PARITY OK') &&
      after.error === null
    console.log(
      `VIBECODE2_SMOKE parity ${JSON.stringify({
        loaded,
        ready,
        pickYolo,
        yoloApplied,
        running,
        acpInit: init.result ?? init.error,
        acpSession: session.result ?? session.error,
        acpText,
        toolSettled,
        noteWritten,
        sheet,
        restored,
        preview,
        after
      })}`
    )
    console.log(`VIBECODE2_SMOKE parity ${ok ? 'PASS' : 'FAIL'} ${outDir}/phase-14-parity.png`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE parity FAIL', error)
    app.exit(1)
  }
}
