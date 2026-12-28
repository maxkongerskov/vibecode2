import { app, BrowserWindow, nativeTheme, shell } from 'electron'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

app.setName('VibeCode2')

const smokeMode = process.env.VIBECODE2_SMOKE
const isSmoke = smokeMode === '1' || smokeMode === 'kitchen'
const smokeRoute: string | undefined = smokeMode === 'kitchen' ? 'kitchen' : undefined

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
    trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: canvasColor(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.once('ready-to-show', () => win.show())

  // Nothing in VibeCode2 opens a second browser window; links go to the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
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

void app.whenReady().then(() => {
  const win = createWindow()
  if (isSmoke) {
    win.webContents.once('did-finish-load', () => {
      void (smokeMode === 'kitchen' ? runKitchenSmoke(win) : runSmoke(win))
    })
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
