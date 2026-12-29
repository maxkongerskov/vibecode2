// Live local-model gate (Phase 11 clean-install proof): the packaged app opens a pre-seeded
// chat on the user's own Unsloth Studio (Qwen4) or Ollama, sends one real user message through
// the composer, and waits for a settled assistant reply and turn footer.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

interface LiveProbe {
  loaded: boolean
  status: string | null
  error: string | null
  footers: number
  footerReason: string | null
  assistantText: string
  model: string | null
  errorBlocks: number
  phase: string | null
}

const PROBE = `(() => {
  const norm = (v) => (v ?? '').replace(/\\s+/g, ' ').trim()
  const shell = document.querySelector('[data-testid="shell"]')
  const desk = document.querySelector('[data-testid="desk"]')
  const footer = document.querySelector('[data-block="footer"]')
  const errorNode = document.querySelector('.vc-desk__error, [data-testid="desk-error"]')
  const stage = document.querySelector('[data-testid="instrument-stage"], [data-testid="desk"]')
  return {
    loaded: shell ? shell.getAttribute('data-loaded') === 'true' : false,
    status: desk ? desk.getAttribute('data-status') : null,
    error: errorNode ? norm(errorNode.textContent) : null,
    footers: document.querySelectorAll('[data-block="footer"]').length,
    footerReason: footer ? footer.getAttribute('data-reason') : null,
    assistantText: Array.from(document.querySelectorAll('[data-block="assistant"]')).map((n) => norm(n.textContent)).join(' '),
    model: desk ? desk.getAttribute('data-model') : null,
    errorBlocks: document.querySelectorAll('[data-block="error"]').length,
    phase: stage ? stage.getAttribute('data-phase') : null
  }
})()`

export async function runLiveSmoke(win: BrowserWindow): Promise<void> {
  const prompt = process.env.VIBECODE2_SMOKE_PROMPT ?? 'Reply with exactly: VIBECODE2 LIVE OK'
  try {
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    const run = async <T>(source: string): Promise<T> => (await win.webContents.executeJavaScript(source)) as T
    const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
    const waitFor = (expression: string, timeoutMs = 240_000): Promise<boolean> =>
      run<boolean>(`(async () => {
        const deadline = Date.now() + ${timeoutMs}
        while (Date.now() < deadline) {
          try { if (${expression}) return true } catch {}
          await new Promise((resolve) => setTimeout(resolve, 80))
        }
        return false
      })()`)
    nativeTheme.themeSource = 'dark'
    const loaded = await waitFor(`document.querySelector('[data-testid="shell"]')?.getAttribute('data-loaded') === 'true'`, 20_000)
    const ready = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`, 30_000)
    const early = await run<LiveProbe>(PROBE)
    if (!ready) {
      await writeFile(join(outDir, 'phase-11-live-failed.png'), (await win.webContents.capturePage()).toPNG())
      console.log(`VIBECODE2_SMOKE live FAIL — desk not ready ${JSON.stringify(early)}`)
      app.exit(1)
      return
    }
    const typed = await run<boolean>(`(async () => {
      const input = document.querySelector('[data-testid="composer-input"]')
      if (!input) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(input, ${JSON.stringify(prompt)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((resolve) => requestAnimationFrame(resolve))
      const button = document.querySelector('[data-testid="composer-send"]')
      if (!button || button.disabled) return false
      button.click()
      return true
    })()`)
    const deadline = Date.now() + 240_000
    let settled = false
    while (Date.now() < deadline) {
      const snapshot = await run<LiveProbe>(PROBE)
      if (snapshot.footers >= 1 || snapshot.errorBlocks > 0) {
        settled = true
        break
      }
      await sleep(250)
    }
    const probe = await run<LiveProbe>(PROBE)
    await sleep(150)
    const image = await win.webContents.capturePage()
    await writeFile(join(outDir, 'phase-11-live-dark.png'), image.toPNG())
    const ok =
      loaded &&
      ready &&
      typed &&
      settled &&
      probe.footers >= 1 &&
      !String(probe.footerReason ?? '').startsWith('error:') &&
      probe.assistantText.length > 0 &&
      probe.errorBlocks === 0
    console.log(`VIBECODE2_SMOKE live ${JSON.stringify({ prompt, ready, typed, settled, probe })}`)
    console.log(`VIBECODE2_SMOKE ${ok ? 'PASS' : 'FAIL'} ${outDir}/phase-11-live-dark.png`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    app.exit(1)
  }
}
