import { app, BrowserWindow, nativeTheme, shell } from 'electron'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerEngineIpc, type EngineIpc } from './engine-ipc'
import { registerWorkspaceIpc, ensureStoreDir, type WorkspaceIpc } from './workspace-ipc'
import { registerRemoteIpc, type RemoteIpc } from './remote-ipc'
import { registerMcpOAuth, type McpOAuthIpc } from './mcp-oauth'
import { registerMcpTaskIpc, type McpTaskIpc } from './mcp-tasks'
import { runModesSmoke } from './desk-smoke'
import { runAssistantSmoke } from './assistant-smoke'
import { runPermissionsSmoke } from './permissions-smoke'
import { runSettingsSmoke } from './settings-smoke'
import { runSessionsSmoke } from './sessions-smoke'
import { runBrowserSmoke } from './browser-smoke'
import { runUxSmoke } from './ux-smoke'
import { runLiveSmoke } from './live-smoke'
import { runParitySmoke } from './parity-smoke'
import type { EngineCommand } from '@modules/engine-bridge'

app.setName('VibeCode2')

const smokeMode = process.env.VIBECODE2_SMOKE
// These assistant smokes own both the Chromium profile and the workspace.
const assistantSmoke = smokeMode === 'attachments' || smokeMode === 'verification' || smokeMode === 'recovery'
const smokeProfile = assistantSmoke ? mkdtempSync(join(tmpdir(), 'vc2-assistant-profile-')) : null
if (smokeProfile) {
  app.setPath('userData', smokeProfile)
  app.once('quit', () => rmSync(smokeProfile, { recursive: true, force: true }))
}
const isSmoke =
  smokeMode === '1' ||
  smokeMode === 'kitchen' ||
  smokeMode === 'gallery' ||
  smokeMode === 'instrument' ||
  smokeMode === 'modes' ||
  assistantSmoke ||
  smokeMode === 'sessions' ||
  smokeMode === 'permissions' ||
  smokeMode === 'settings' ||
  smokeMode === 'browser' ||
  smokeMode === 'ux' ||
  smokeMode === 'live' ||
  smokeMode === 'parity'
const hasSingleInstanceLock = isSmoke || app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
}

const smokeRoute: string | undefined =
  smokeMode === '1' || assistantSmoke
    ? 'empty'
    : smokeMode === 'kitchen'
      ? 'kitchen'
      : smokeMode === 'gallery'
        ? 'gallery'
        : smokeMode === 'instrument'
          ? 'instrument'
          : smokeMode === 'modes'
            ? 'desk'
            : smokeMode === 'ux'
              ? 'ux'
              : undefined

/**
 * Window background comes from the design tokens, not a second hard-coded colour:
 * tokens.css writes colours as light-dark(light, dark), so we read the canvas pair.
 * (Packaging in Phase 10 ships tokens.css as a resource; until then, un-packaged runs
 * read it from the source tree, and a packaged run simply gets Electron's default.)
 */
function canvasColor(): string | undefined {
  try {
    const tokensCss = readFileSync(join(app.getAppPath(), 'src/modules/design-system/tokens.css'), 'utf8')
    const match = tokensCss.match(/--vc-canvas:\s*light-dark\(([^,]+),\s*([^)]+)\)/)
    if (!match) return undefined
    return (nativeTheme.shouldUseDarkColors ? match[2] : match[1]).trim()
  } catch {
    return undefined
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'VibeCode2',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 26 },
    backgroundColor: canvasColor(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Keep stream cadence alive while the window is in the background.
      backgroundThrottling: false
    }
  })

  win.once('ready-to-show', () => win.show())

  // Nothing in VibeCode2 opens a second browser window; downloadable links go to the
  // system browser only after a scheme check, and in-page navigation away from the
  // shipped page is refused. Privileged renderer never leaves its own document.
  const openExternalSafely = (raw: string): void => {
    try {
      const url = new URL(raw)
      if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') {
        void shell.openExternal(url.toString())
      }
    } catch {
      // malformed or relative link: ignore
    }
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url === win.webContents.getURL()) return
    event.preventDefault()
    openExternalSafely(url)
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    const base = process.env.ELECTRON_RENDERER_URL
    void win.loadURL(smokeRoute ? `${base}#/${smokeRoute}` : base)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), smokeRoute ? { hash: `/${smokeRoute}` } : undefined)
  }

  return win
}

/** Phase-0 gate, run by `npm run smoke`: load the empty window, prove the tokens
 *  resolve and the faces are bundled, capture a frame, quit with 0 only if all pass. */
async function runSmoke(win: BrowserWindow): Promise<void> {
  try {
    const probe = (await win.webContents.executeJavaScript(`(async () => {
      const faces = ['15.5px "Newsreader Variable"', '13.5px "Instrument Sans Variable"', '12.5px "Geist Mono Variable"']
      await Promise.all(faces.map((face) => document.fonts.load(face)))
      await document.fonts.ready
      const root = getComputedStyle(document.documentElement)
      const token = (name) => root.getPropertyValue(name).trim()
      return {
        canvas: token('--vc-canvas'),
        surface: token('--vc-surface'),
        ink: token('--vc-ink'),
        accent: token('--vc-accent'),
        fontProse: token('--vc-font-prose'),
        fontUi: token('--vc-font-ui'),
        fontMono: token('--vc-font-mono'),
        bodyBackground: getComputedStyle(document.body).backgroundColor,
        fontsLoaded: {
          newsreader: document.fonts.check(faces[0]),
          instrumentSans: document.fonts.check(faces[1]),
          geistMono: document.fonts.check(faces[2])
        },
        bridgePlatform: typeof window.vibe === 'object' && window.vibe !== null ? window.vibe.platform : null,
        visibleText: document.body.innerText.trim()
      }
    })()`)) as Record<string, unknown>

    const image = await win.webContents.capturePage()
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    const pngPath = join(outDir, 'phase-0-window.png')
    await writeFile(pngPath, image.toPNG())

    const fonts = probe.fontsLoaded as Record<string, boolean>
    const ok =
      probe.canvas !== '' &&
      probe.ink !== '' &&
      Object.values(fonts).every(Boolean) &&
      probe.visibleText === '' &&
      probe.bridgePlatform === 'darwin'
    console.log(`VIBECODE2_SMOKE ${JSON.stringify(probe)}`)
    console.log(`VIBECODE2_SMOKE ${ok ? 'PASS' : 'FAIL'} ${pngPath}`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    app.exit(1)
  }
}

/** Phase-2 gate, run by `npm run smoke:kitchen`: open #/kitchen, capture the screen in
 *  both themes, prove every primitive family rendered, quit 0 only if all pass. */
async function runKitchenSmoke(win: BrowserWindow): Promise<void> {
  try {
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    // Native colour-scheme switches with the tokens: light-dark() follows prefers-color-scheme.
    nativeTheme.themeSource = 'light'
    const sections = (await win.webContents.executeJavaScript(`(async () => {
      await document.fonts.ready
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      return Array.from(document.querySelectorAll('.vc-kitchen__section h2')).map((n) => n.textContent)
    })()`)) as string[]
    const expected = ['Button', 'IconButton', 'Chip', 'Input', 'Divider · Badge · Card', 'Sheet', 'Toast', 'Icons']
    const ok =
      expected.every((name) => sections.some((heading) => heading.startsWith(name))) &&
      (await win.webContents.executeJavaScript(`Boolean(document.querySelector('[data-testid="kitchen-sink"]'))`)) === true
    for (const theme of ['light', 'dark'] as const) {
      nativeTheme.themeSource = theme
      await win.webContents.executeJavaScript(`(async () => {
        document.documentElement.dataset.theme = '${theme}'
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      })()`)
      await new Promise((r) => setTimeout(r, 120))
      const image = await win.webContents.capturePage()
      await writeFile(join(outDir, `phase-2-kitchen-${theme}.png`), image.toPNG())
    }
    console.log(`VIBECODE2_SMOKE kitchen ${JSON.stringify({ sections })}`)
    console.log(`VIBECODE2_SMOKE ${ok ? 'PASS' : 'FAIL'} ${outDir}/phase-2-kitchen-{light,dark}.png`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    app.exit(1)
  }
}

interface GalleryShot {
  file: string
  query: string
  theme: 'light' | 'dark'
}

/** Phase-3 gate, run by `npm run smoke:gallery`: replay recorded fixtures through the
 *  real transcript renderer, capture Standard/Verbose/Focus in light/dark, prove the
 *  view policy holds (verbosity/focus hide rows without dropping the transcript). */
async function runGallerySmoke(win: BrowserWindow): Promise<void> {
  try {
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    const shots: GalleryShot[] = [
      { file: 'phase-3-gallery-standard-light.png', query: 'fixture=tool-turn&verbose=standard&focus=off', theme: 'light' },
      { file: 'phase-3-gallery-standard-dark.png', query: 'fixture=tool-turn&verbose=standard&focus=off', theme: 'dark' },
      { file: 'phase-3-gallery-verbose-light.png', query: 'fixture=tool-turn&verbose=verbose&focus=off', theme: 'light' },
      { file: 'phase-3-gallery-focus-light.png', query: 'fixture=tool-turn&verbose=verbose&focus=on', theme: 'light' },
      { file: 'phase-3-gallery-approval-light.png', query: 'fixture=approval-pending&verbose=standard&focus=off', theme: 'light' },
      { file: 'phase-3-gallery-question-dark.png', query: 'fixture=question-turn&verbose=standard&focus=off', theme: 'dark' }
    ]
    const report: (Record<string, unknown> & { file: string })[] = []
    for (const shot of shots) {
      nativeTheme.themeSource = shot.theme
      await win.webContents.executeJavaScript(`(async () => { location.hash = '#/gallery?${shot.query}' })()`)
      const loaded = new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
      win.webContents.reload()
      await loaded
      const probe = (await win.webContents.executeJavaScript(`(async () => {
        await document.fonts.ready
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const gallery = document.querySelector('[data-testid="gallery"]')
        const transcript = document.querySelector('[data-testid="transcript"]')
        const question = document.querySelector('[data-block="question"]')
        const approval = document.querySelector('[data-block="approval"]')
        return {
          fixture: gallery ? gallery.getAttribute('data-fixture') : null,
          verbosity: transcript ? transcript.getAttribute('data-verbosity') : null,
          focus: transcript ? transcript.getAttribute('data-focus') : null,
          tools: document.querySelectorAll('[data-block="tool"]').length,
          toolBodies: document.querySelectorAll('.vc-tool__body').length,
          infos: document.querySelectorAll('[data-block="info"]').length,
          footers: document.querySelectorAll('[data-block="footer"]').length,
          questionAnswered: question ? question.getAttribute('data-answered') : null,
          approvalPending: approval ? approval.getAttribute('data-pending') : null,
          caret: document.querySelectorAll('.vc-prose--streaming').length,
          bodyBackground: getComputedStyle(document.body).backgroundColor
        }
      })()`)) as Record<string, unknown>
      await new Promise((resolve) => setTimeout(resolve, 140))
      const image = await win.webContents.capturePage()
      await writeFile(join(outDir, shot.file), image.toPNG())
      report.push({ file: shot.file, ...probe })
    }
    const [standardLight, standardDark, verboseLight, focusLight, approvalLight, questionDark] = report
    const ok =
      report.every((entry) => entry.caret === 0) &&
      report.filter((entry) => entry.file !== 'phase-3-gallery-approval-light.png').every((entry) => entry.footers === 1) &&
      standardLight?.verbosity === 'standard' &&
      standardLight.infos === 0 &&
      standardLight.tools === 1 &&
      standardLight.toolBodies === 0 &&
      standardDark?.verbosity === 'standard' &&
      standardDark.bodyBackground !== standardLight.bodyBackground &&
      verboseLight?.verbosity === 'verbose' &&
      Number(verboseLight.infos) >= 2 &&
      verboseLight.toolBodies === 1 &&
      focusLight?.verbosity === 'quiet' &&
      focusLight.focus === 'on' &&
      focusLight.tools === 0 &&
      approvalLight?.approvalPending === 'true' &&
      questionDark?.questionAnswered === 'true'
    console.log(`VIBECODE2_SMOKE gallery ${JSON.stringify(report)}`)
    console.log(`VIBECODE2_SMOKE ${ok ? 'PASS' : 'FAIL'} ${outDir}/phase-3-gallery-*.png`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    app.exit(1)
  }
}

/** Phase-4 gate, run by `npm run smoke:instrument`: replay recorded turns through the
 *  instrument, prove HUD counters equal the fixture's usage numbers, cancel mid-stream
 *  through the live Replay/Stop path → Interrupted with a frozen timer and no caret. */
async function runInstrumentSmoke(win: BrowserWindow): Promise<void> {
  try {
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })

    const goto = async (query: string, theme: 'light' | 'dark'): Promise<void> => {
      nativeTheme.themeSource = theme
      await win.webContents.executeJavaScript(`(async () => { location.hash = '#/instrument?${query}' })()`)
      const loaded = new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
      win.webContents.reload()
      await loaded
      await win.webContents.executeJavaScript(`(async () => {
        await document.fonts.ready
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        // Let entry animations (state-word crossfade, odometer digit roll) settle so the
        // readout and the screenshot show the resting frame; looping cues (pulse, caret) stay.
        const finite = document.getAnimations().filter((a) => {
          const timing = a.effect && a.effect.getComputedTiming()
          return timing && timing.iterations !== Infinity
        })
        await Promise.race([
          Promise.all(finite.map((a) => a.finished.catch(() => undefined))),
          new Promise((r) => setTimeout(r, 600))
        ])
        await new Promise((r) => requestAnimationFrame(r))
      })()`)
    }

    // The readout the gate asserts on: HUD segments as text, state line, caret count.
    const probeJs = `(() => {
      const text = (selector) => { const node = document.querySelector(selector); return node ? node.textContent.replace(/\\s+/g, ' ').trim() : null }
      const stage = document.querySelector('[data-testid="instrument-stage"]')
      const footer = document.querySelector('[data-block="footer"]')
      return {
        phase: stage ? stage.getAttribute('data-phase') : null,
        mode: stage ? stage.getAttribute('data-mode') : null,
        transport: stage ? stage.getAttribute('data-transport') : null,
        total: text('[data-testid="hud-total"]'),
        in: text('[data-testid="hud-in"]'),
        out: text('[data-testid="hud-out"]'),
        rate: text('[data-testid="hud-rate"]'),
        ctx: text('[data-testid="hud-context"]'),
        word: text('.vc-stateline__word'),
        detail: text('.vc-stateline__detail'),
        timer: text('[data-testid="state-timer"]'),
        caret: document.querySelectorAll('.vc-prose--streaming').length,
        provisional: document.querySelectorAll('.vc-hud__est').length,
        footerReason: footer ? footer.getAttribute('data-reason') : null,
        footerRate: text('[data-testid="turn-rate"]'),
        model: text('.vc-turn-footer__model'),
        bodyBackground: getComputedStyle(document.body).backgroundColor
      }
    })()`
    const probe = async (): Promise<Record<string, unknown>> => (await win.webContents.executeJavaScript(probeJs)) as Record<string, unknown>

    const shots: { file: string; query: string; theme: 'light' | 'dark' }[] = [
      { file: 'phase-4-instrument-writing-light.png', query: 'fixture=text-turn&at=5&step=1000', theme: 'light' },
      { file: 'phase-4-instrument-done-dark.png', query: 'fixture=tool-turn&at=16&step=1000', theme: 'dark' },
      { file: 'phase-4-instrument-interrupted-light.png', query: 'fixture=cancel-turn&at=5&cancel=1&step=1000', theme: 'light' },
      { file: 'phase-4-instrument-waiting-dark.png', query: 'fixture=approval-turn&at=7&step=1000', theme: 'dark' }
    ]
    const report: Record<string, unknown>[] = []
    for (const shot of shots) {
      await goto(shot.query, shot.theme)
      if (shot.file.includes('interrupted')) {
        // Snapshot timer is frozen at the cancel stamp: it must not move in real time.
        const before = await probe()
        await new Promise((resolve) => setTimeout(resolve, 1100))
        const after = await probe()
        report.push({ file: shot.file, frozen: before.timer === after.timer, ...after })
        await win.webContents.executeJavaScript(`(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))) })()`)
      } else {
        report.push({ file: shot.file, ...(await probe()) })
      }
      const image = await win.webContents.capturePage()
      await writeFile(join(outDir, shot.file), image.toPNG())
    }

    // Live path 1: Replay a whole fixture on the wall clock → counters equal its usage.
    await goto('fixture=text-turn&pace=120', 'light')
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid="stage-replay"]').click()`)
    const liveDone = (await win.webContents.executeJavaScript(`(async () => {
      const deadline = Date.now() + 6000
      while (Date.now() < deadline) {
        const stage = document.querySelector('[data-testid="instrument-stage"]')
        if (stage && stage.getAttribute('data-phase') === 'done') return true
        await new Promise((r) => setTimeout(r, 40))
      }
      return false
    })()`)) as boolean
    const liveReplay = await probe()

    // Live path 2: Replay, Stop mid-stream → Interrupted, caret gone, timer frozen.
    await goto('fixture=text-turn&pace=280', 'light')
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid="stage-replay"]').click()`)
    const reachedWriting = (await win.webContents.executeJavaScript(`(async () => {
      const deadline = Date.now() + 6000
      while (Date.now() < deadline) {
        const stage = document.querySelector('[data-testid="instrument-stage"]')
        if (stage && stage.getAttribute('data-phase') === 'writing') return true
        await new Promise((r) => setTimeout(r, 30))
      }
      return false
    })()`)) as boolean
    const writingLive = await probe()
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid="stage-stop"]').click()`)
    await new Promise((resolve) => setTimeout(resolve, 120))
    const cancelled = await probe()
    await new Promise((resolve) => setTimeout(resolve, 1100))
    const cancelledLater = await probe()

    const byFile = (needle: string) => report.find((entry) => String(entry.file).includes(needle))
    const writing = byFile('writing-light')
    const done = byFile('done-dark')
    const interrupted = byFile('interrupted-light')
    const waiting = byFile('waiting-dark')

    const ok =
      writing?.phase === 'writing' &&
      writing.caret === 1 &&
      writing.provisional === 1 &&
      writing.timer === '00:04' &&
      done?.phase === 'done' &&
      done.total === 'Σ157' &&
      done.in === '↑140' &&
      done.out === '↓17' &&
      done.ctx === 'ctx 1%' &&
      done.rate === '6 tok/s' &&
      done.timer === '00:15' &&
      done.footerRate === '5.7 tok/s' &&
      done.model === 'mock-coder-7b · 8K' &&
      done.bodyBackground === 'rgb(23, 23, 23)' &&
      interrupted?.phase === 'interrupted' &&
      interrupted.caret === 0 &&
      interrupted.footerReason === null &&
      interrupted.timer === '00:04' &&
      interrupted.frozen === true &&
      waiting?.phase === 'waiting' &&
      waiting.word === 'Waiting for you' &&
      waiting.timer === '00:06' &&
      liveDone === true &&
      liveReplay.phase === 'done' &&
      liveReplay.total === 'Σ49' &&
      liveReplay.in === '↑42' &&
      liveReplay.out === '↓7' &&
      reachedWriting === true &&
      writingLive.caret === 1 &&
      cancelled.phase === 'interrupted' &&
      cancelled.caret === 0 &&
      cancelled.timer === cancelledLater.timer &&
      cancelled.footerReason === null

    console.log(`VIBECODE2_SMOKE instrument ${JSON.stringify({ shots: report, liveReplay, writingLive, cancelled, cancelledLater })}`)
    console.log(`VIBECODE2_SMOKE ${ok ? 'PASS' : 'FAIL'} ${outDir}/phase-4-instrument-*.png`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    app.exit(1)
  }
}

let engineIpc: EngineIpc | null = null
let workspaceIpc: WorkspaceIpc | null = null
let remoteIpc: RemoteIpc | null = null
let mcpOAuthIpc: McpOAuthIpc | null = null
let mcpTaskIpc: McpTaskIpc | null = null
/** Diagnostics for the Phase-5 smoke: the validated commands the renderer sent. */
const smokeCommands: EngineCommand[] = []
/** Scratch store created for a smoke that did not bring its own VIBECODE2_STORE_DIR. */
let smokeScratchStore: string | null = null

if (hasSingleInstanceLock) void app.whenReady().then(() => {
  // VibeCode2's own store: conversations, settings, per-project mode memory. Smokes and
  // tests point VIBECODE2_STORE_DIR at a scratch folder so they never touch the real one;
  // a smoke that brings none gets a throwaway store under the temp dir.
  let storeDir = process.env.VIBECODE2_STORE_DIR ?? app.getPath('userData')
  if (smokeProfile) {
    storeDir = join(smokeProfile, 'store')
  } else if (!process.env.VIBECODE2_STORE_DIR && isSmoke) {
    smokeScratchStore = mkdtempSync(join(tmpdir(), 'vibecode2-smoke-store-'))
    storeDir = smokeScratchStore
  }
  void ensureStoreDir(storeDir)
  const chatFixture = { files: [] as string[], endpoint: '' }
  // A script-driven chat must not discover models on the user's other servers
  // or look up a provider credential. The settings gate has a separate mock key.
  const mockEndpoint = assistantSmoke
    ? () => chatFixture.endpoint
    : smokeMode === 'sessions' || smokeMode === 'permissions' || smokeMode === 'parity'
      ? () => process.env.VIBECODE2_SMOKE_URL ?? ''
      : undefined
  engineIpc = registerEngineIpc({
    appPath: app.getAppPath(),
    clientVersion: app.getVersion(),
    storeDir,
    getWindow: () => BrowserWindow.getAllWindows()[0] ?? null,
    ...(smokeMode === 'modes' ? { onCommand: (command: EngineCommand) => smokeCommands.push(command) } : {}),
    ...(mockEndpoint ? { mockEndpoint } : {}),
    sandboxEnabled: () => workspaceIpc?.sandboxEnabled() ?? true,
    allowCloudProviders: () => workspaceIpc?.allowCloudProviders() ?? false,
    mcpOAuth: {
      authorizationHeader: (id, url) => mcpOAuthIpc?.authorizationHeader(id, url) ?? Promise.resolve(null)
    },
    // Keys live in the workspace store, created just below; the engine IPC is only asked once a
    // window is up, so this forwarder can stand in for the store (and stay null before then).
    apiKeys: {
      read: (kind) => workspaceIpc?.apiKeys.read(kind),
      kinds: () => workspaceIpc?.apiKeys.kinds() ?? [],
      set: (kind, key) => workspaceIpc?.apiKeys.set(kind, key) ?? false
    }
  })
  const smokePick = process.env.VIBECODE2_SMOKE_PICK
  workspaceIpc = registerWorkspaceIpc({
    storeDir,
    ...(assistantSmoke ? { pickAttachments: () => chatFixture.files } : {}),
    getWindow: () => BrowserWindow.getAllWindows()[0] ?? null,
    ...(process.env.VIBECODE2_EXPORT_DIR ? { defaultExportDir: process.env.VIBECODE2_EXPORT_DIR } : {}),
    ...((smokeMode === 'sessions' || smokeMode === 'permissions' || smokeMode === 'settings' || smokeMode === 'browser') && smokePick
      ? { pickFolder: () => smokePick }
      : {})
  })
  remoteIpc = registerRemoteIpc({
    storeDir,
    getWindow: () => BrowserWindow.getAllWindows()[0] ?? null
  })
  mcpOAuthIpc = registerMcpOAuth({
    storeDir,
    getWindow: () => BrowserWindow.getAllWindows()[0] ?? null
  })
  mcpTaskIpc = registerMcpTaskIpc({
    getWindow: () => BrowserWindow.getAllWindows()[0] ?? null,
    authorizationHeader: (id, url) => mcpOAuthIpc?.authorizationHeader(id, url) ?? Promise.resolve(null)
  })
  const win = createWindow()
  if (isSmoke) {
    win.webContents.once('did-finish-load', () => {
      if (assistantSmoke) {
        void runAssistantSmoke(win, chatFixture, smokeMode, engineIpc?.interruptMockSessions)
        return
      }
      void (
        smokeMode === 'kitchen'
          ? runKitchenSmoke(win)
          : smokeMode === 'gallery'
            ? runGallerySmoke(win)
            : smokeMode === 'instrument'
              ? runInstrumentSmoke(win)
              : smokeMode === 'modes'
                ? runModesSmoke(win, { commands: smokeCommands })
                : smokeMode === 'sessions'
                  ? runSessionsSmoke(win)
                  : smokeMode === 'permissions'
                    ? runPermissionsSmoke(win)
                    : smokeMode === 'settings'
                      ? runSettingsSmoke(win)
                      : smokeMode === 'browser'
                        ? runBrowserSmoke(win)
                        : smokeMode === 'ux'
                          ? runUxSmoke(win)
                          : smokeMode === 'live'
                            ? runLiveSmoke(win)
                            : smokeMode === 'parity'
                              ? runParitySmoke(win)
                              : runSmoke(win)
      )
    })
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
  engineIpc?.dispose()
  engineIpc = null
  workspaceIpc?.dispose()
  workspaceIpc = null
  remoteIpc?.dispose()
  remoteIpc = null
  mcpOAuthIpc?.dispose()
  mcpOAuthIpc = null
  mcpTaskIpc?.dispose()
  mcpTaskIpc = null
  if (smokeScratchStore) {
    try {
      rmSync(smokeScratchStore, { recursive: true, force: true })
    } catch {
      // best-effort cleanup of the smoke's throwaway store
    }
    smokeScratchStore = null
  }
})
