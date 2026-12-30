// Phase-8 gate, run by `npm run smoke:settings` (scripts/smoke-settings.mjs drives one Electron
// launch over one scratch store, one scratch project with its own skill, one throwaway engine
// home and one scripted mock backend). What the desk owns is proved here, in the UI:
//
//   Connection → the endpoint field shows the stored URL and "Check now" reports the mock
//     backend with its model count
//   Appearance → Large text rescales the tokens; Dark theme repaints the sheet
//   Models → a context window you vouch for lands in the store
//   Tools → switching a tool off is written to the store, and the driver proves the next model
//     request no longer offers it (that is the shrink check in scripts/smoke-settings.mjs)
//   Hooks → a hook added in the panel is written to the desk's own hooks file AND runs: the
//     engine touches the marker file on the following turn
//   Skills → switching the project's own skill off writes disable-model-invocation into its
//     SKILL.md, and switching it on again removes it
//   MCP / Memory / Permissions / Shortcuts → the rows you edit are the rows the store keeps
//
// Screenshots land in docs/evidence/phase-8-*.png; the phase exits 0 only if its assertions hold.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WorkspaceStore } from '@modules/projects'

interface SettingsSnapshot {
  open: boolean
  group: string | null
  rail: string[]
  rows: Array<{ label: string; checked: string; disabled: boolean; hint: string }>
  toolNames: string[]
  subheadings: string[]
  hookRows: string[]
  mcpRows: string[]
  modelRows: Array<{ label: string; value: string; placeholder: string }>
  paths: string[]
  probeResult: string | null
  probeOk: string | null
  endpoint: string | null
  /** `data-set` of the API key row: whether main holds a key for this backend (never the key). */
  keySet: string | null
  keyState: string | null
  notice: boolean
  empty: string | null
  error: string | null
  shortcuts: number
  permissionButton: boolean
}

interface DeskSnapshot {
  status: string | null
  footers: number
  blocks: number
}

const PROBE_SETTINGS = `(() => {
  const sheet = document.querySelector('[data-testid="settings-sheet"]')
  if (!sheet) return { open: false, group: null, rail: [], rows: [], toolNames: [], subheadings: [], hookRows: [], mcpRows: [], modelRows: [], paths: [], probeResult: null, probeOk: null, endpoint: null, keySet: null, keyState: null, notice: false, empty: null, error: null, shortcuts: 0, permissionButton: false }
  const norm = (value) => (value ?? '').replace(/\\s+/g, ' ').trim()
  const text = (selector) => { const node = sheet.querySelector(selector); return node ? norm(node.textContent) : null }
  const probe = sheet.querySelector('[data-testid="probe-result"]')
  const keyState = sheet.querySelector('[data-testid="settings-api-key-state"]')
  return {
    open: true,
    group: sheet.getAttribute('data-group'),
    rail: Array.from(sheet.querySelectorAll('[data-testid="settings-group"]')).map((node) => node.getAttribute('data-group') ?? ''),
    rows: Array.from(sheet.querySelectorAll('.vc-switch-row')).map((row) => ({
      label: norm(row.querySelector('.vc-switch-row__label')?.textContent),
      checked: row.querySelector('button[role="switch"]')?.getAttribute('aria-checked') ?? '',
      disabled: row.querySelector('button[role="switch"]')?.disabled === true,
      hint: norm(row.querySelector('.vc-switch-row__hint')?.textContent)
    })),
    toolNames: Array.from(sheet.querySelectorAll('.vc-switch-row .vc-engine__name')).map((node) => norm(node.textContent)),
    subheadings: Array.from(sheet.querySelectorAll('.vc-engine__subheading')).map((node) => norm(node.textContent)),
    hookRows: Array.from(sheet.querySelectorAll('[data-testid="hook-row"]')).map((node) => norm(node.textContent)),
    mcpRows: Array.from(sheet.querySelectorAll('[data-testid="mcp-row"]')).map((node) => norm(node.textContent)),
    modelRows: Array.from(sheet.querySelectorAll('[data-testid="model-row"]')).map((row) => ({
      label: norm(row.querySelector('.vc-engine__rowlabel')?.textContent),
      value: row.querySelector('input')?.value ?? '',
      placeholder: row.querySelector('input')?.placeholder ?? ''
    })),
    paths: Array.from(sheet.querySelectorAll('.vc-engine__path code')).map((node) => node.textContent ?? ''),
    probeResult: probe ? norm(probe.textContent) : null,
    probeOk: probe ? probe.getAttribute('data-ok') : null,
    endpoint: sheet.querySelector('.vc-settings__probe input')?.value ?? null,
    keySet: keyState ? keyState.getAttribute('data-set') : null,
    keyState: keyState ? norm(keyState.textContent) : null,
    notice: !!sheet.querySelector('[data-testid="engine-no-report"]'),
    empty: text('.vc-engine__empty'),
    error: text('.vc-engine__error'),
    shortcuts: sheet.querySelectorAll('.vc-settings__shortcuts li').length,
    permissionButton: !!sheet.querySelector('[data-testid="open-permissions"]')
  }
})()`

const PROBE_DESK = `(() => {
  const desk = document.querySelector('[data-testid="desk"]')
  return {
    status: desk ? desk.getAttribute('data-status') : null,
    footers: document.querySelectorAll('[data-block="footer"]').length,
    blocks: document.querySelectorAll('[data-block]').length
  }
})()`

export async function runSettingsSmoke(win: BrowserWindow): Promise<void> {
  const mockURL = process.env.VIBECODE2_SMOKE_URL ?? ''
  const projectDir = process.env.VIBECODE2_SMOKE_PICK ?? ''
  const storeDir = process.env.VIBECODE2_STORE_DIR ?? ''
  const engineHome = process.env.VIBECODE2_ENGINE_HOME ?? ''
  // A synthetic key the smoke's own mock demands (never a real credential, never printed).
  const accessKey = process.env.VIBECODE2_SMOKE_KEY ?? ''
  try {
    if (!mockURL || !projectDir || !storeDir || !engineHome || !accessKey) {
      throw new Error('smoke:settings needs VIBECODE2_SMOKE_URL, VIBECODE2_SMOKE_PICK, VIBECODE2_STORE_DIR, VIBECODE2_ENGINE_HOME and VIBECODE2_SMOKE_KEY')
    }
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    const store = new WorkspaceStore(storeDir)
    const hooksFile = join(engineHome, '.vibecoder', 'hooks', 'hooks.json')
    const skillFile = join(projectDir, '.vibecoder', 'skills', 'smoke-skill', 'SKILL.md')
    const hookMarker = join(projectDir, 'SMOKE_HOOK_RAN')

    const run = async <T>(source: string): Promise<T> => (await win.webContents.executeJavaScript(source)) as T
    const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
    const waitFor = (expression: string, timeoutMs = 25_000): Promise<boolean> =>
      run<boolean>(`(async () => {
        const deadline = Date.now() + ${timeoutMs}
        while (Date.now() < deadline) {
          try { if (${expression}) return true } catch {}
          await new Promise((resolve) => setTimeout(resolve, 25))
        }
        return false
      })()`)
    const waitUntil = async (predicate: () => boolean, timeoutMs = 12_000, label = 'condition'): Promise<boolean> => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (predicate()) return true
        await sleep(40)
      }
      console.error(`VIBECODE2_SMOKE settings timed out waiting for ${label}`)
      return false
    }
    const settleAnimations = (): Promise<unknown> =>
      run(`(async () => {
        await document.fonts.ready
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const finite = document.getAnimations().filter((a) => {
          const timing = a.effect && a.effect.getComputedTiming()
          return timing && timing.iterations !== Infinity
        })
        await Promise.race([
          Promise.all(finite.map((a) => a.finished.catch(() => undefined))),
          new Promise((resolve) => setTimeout(resolve, 600))
        ])
        await new Promise((resolve) => requestAnimationFrame(resolve))
      })()`)
    const capture = async (file: string): Promise<void> => {
      await settleAnimations()
      const image = await win.webContents.capturePage()
      await writeFile(join(outDir, file), image.toPNG())
    }
    const probeSettings = (): Promise<SettingsSnapshot> => run<SettingsSnapshot>(PROBE_SETTINGS)
    const probeDesk = (): Promise<DeskSnapshot> => run<DeskSnapshot>(PROBE_DESK)
    const click = (selector: string): Promise<boolean> =>
      run<boolean>(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node) return false; node.click(); return true })()`)
    /** Sheets portal to the end of <body>, so the last one is the one on top. */
    const closeTopSheet = (): Promise<boolean> =>
      run<boolean>(`(() => {
        const sheets = document.querySelectorAll('.vc-sheet')
        const button = sheets[sheets.length - 1]?.querySelector('.vc-sheet__head button[aria-label="Close"]')
        if (!button) return false
        button.click()
        return true
      })()`)
    const openGroup = async (group: string): Promise<boolean> => {
      const clicked = await click(`[data-testid="settings-group"][data-group="${group}"]`)
      if (!clicked) return false
      return waitFor(`document.querySelector('[data-testid="settings-sheet"]')?.getAttribute('data-group') === ${JSON.stringify(group)}`)
    }
    /** React owns these inputs: set the value through the native setter, then tell React about it. */
    const fillField = (selector: string, value: string): Promise<boolean> =>
      run<boolean>(`(async () => {
        const node = document.querySelector(${JSON.stringify(selector)})
        if (!node) return false
        const proto = node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : node.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
        if (setter) setter.call(node, ${JSON.stringify(value)})
        else node.value = ${JSON.stringify(value)}
        node.dispatchEvent(new Event('input', { bubbles: true }))
        node.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise((resolve) => requestAnimationFrame(resolve))
        return true
      })()`)
    const toggleSwitch = (label: string): Promise<boolean> =>
      run<boolean>(`(async () => {
        const sheet = document.querySelector('[data-testid="settings-sheet"]')
        if (!sheet) return false
        const norm = (value) => (value ?? '').replace(/\\s+/g, ' ').trim()
        const row = Array.from(sheet.querySelectorAll('.vc-switch-row')).find((node) => norm(node.querySelector('.vc-switch-row__label')?.textContent) === ${JSON.stringify(label)})
        if (!row) return false
        const button = row.querySelector('button[role="switch"]')
        if (!button || button.disabled) return false
        button.click()
        await new Promise((resolve) => requestAnimationFrame(resolve))
        return true
      })()`)
    const typeAndSend = (text: string): Promise<boolean> =>
      run<boolean>(`(async () => {
        const input = document.querySelector('[data-testid="composer-input"]')
        if (!input) return false
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
        setter.call(input, ${JSON.stringify(text)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const button = document.querySelector('[data-testid="composer-send"]')
        if (!button || button.disabled) return false
        button.click()
        return true
      })()`)
    const stored = (): ReturnType<WorkspaceStore['readEngineSettings']>[string] | undefined =>
      store.readEngineSettings()[projectDir]
    const skillText = (): string => (existsSync(skillFile) ? readFileSync(skillFile, 'utf8') : '')

    // ── Bind the folder, open a chat, take one turn (so the engine has answered capabilities) ──
    nativeTheme.themeSource = 'light'
    const loaded = await waitFor(`document.querySelector('[data-testid="shell"]')?.getAttribute('data-loaded') === 'true'`)
    await click('[data-testid="empty-bind"]')
    const bound = await waitFor(`document.querySelectorAll('[data-testid="project-row"]').length === 1`)
    await click('[data-testid="nav-chats"]')
    await waitFor(`document.querySelector('[data-testid="new-chat"]')?.disabled === false`)
    await click('[data-testid="new-chat"]')
    const deskReady = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`)
    const sentFirst = await typeAndSend('Say hello')
    const turnOne = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 1`)

    // ── Settings opens on Connection: the keyed mock answers only with its key ────────
    await click('[data-testid="open-settings"]')
    const sheetOpen = await waitFor(`!!document.querySelector('[data-testid="settings-sheet"]')`)
    const connection = await probeSettings()
    const endpointShown = connection.endpoint === mockURL
    // The mock wants a Bearer key, the way Studio does. The key was stored before launch (main
    // injected it for the session). Forgetting it turns the check into a 401 in the server's own
    // words; typing it back in turns the same check green again.
    await click('[data-testid="settings-api-key-forget"]')
    const keyForgotten = await waitFor(`document.querySelector('[data-testid="settings-api-key-state"]')?.getAttribute('data-set') === 'false'`)
    await click('[data-testid="connection-probe-run"]')
    const probeRefused = await waitFor(`document.querySelector('[data-testid="probe-result"]')?.getAttribute('data-ok') === 'false'`, 15_000)
    const refusedState = await probeSettings()
    await fillField('[data-testid="settings-api-key-input"]', accessKey)
    await click('[data-testid="settings-api-key-save"]')
    const keySaved = await waitFor(`document.querySelector('[data-testid="settings-api-key-state"]')?.getAttribute('data-set') === 'true'`)
    // One line only: the draft is cleared on save, and the key appears nowhere in the page.
    const keyStillShown = await run<boolean>(`Boolean(document.querySelector('[data-testid="settings-api-key-input"]')?.value)`)
    const keyLeaked = await run<boolean>(
      `document.body.innerText.includes(${JSON.stringify(accessKey)}) || Array.from(document.querySelectorAll('input')).some((node) => node.value.includes(${JSON.stringify(accessKey)}))`
    )
    await click('[data-testid="connection-probe-run"]')
    const probed = await waitFor(`document.querySelector('[data-testid="probe-result"]')?.getAttribute('data-ok') === 'true'`, 15_000)
    const afterProbe = await probeSettings()
    // Settings search finds the sandbox control and jumps to its group.
    await fillField('[data-testid="settings-search"]', 'disable sandbox')
    const searchShown = await waitFor(`document.querySelectorAll('[data-testid="settings-search-result"]').length > 0`)
    const searchText = await run<string>(
      `Array.from(document.querySelectorAll('[data-testid="settings-search-result"]')).map((node) => node.textContent ?? '').join(' | ')`
    )
    await click('[data-testid="settings-search-result"][data-group="connection"]')
    const searchNavigated = await waitFor(
      `document.querySelector('[data-testid="settings-sheet"]')?.getAttribute('data-group') === 'connection' && (document.querySelector('[data-testid="settings-search"]')?.value ?? '') === ''`
    )
    // Sandbox can be disabled and re-enabled from the same sheet.
    const sandboxOffClicked = await toggleSwitch('Sandbox engine sidecar')
    const sandboxOffStored = await waitUntil(() => store.readSettings().sandbox === false, 10_000, 'sandbox off in the store')
    const sandboxOnClicked = await toggleSwitch('Sandbox engine sidecar')
    const sandboxOnStored = await waitUntil(() => store.readSettings().sandbox === true, 10_000, 'sandbox back on in the store')
    // Evidence: the key row in view with its state line, read after the toasts have faded.
    await run(`document.querySelector('[data-testid="settings-api-key"]')?.scrollIntoView({ block: 'center' })`)
    await waitFor(`document.querySelectorAll('.vc-toast').length === 0`, 8_000)
    await capture('phase-8-connection-light.png')

    // ── Appearance: text size and theme apply immediately, to every chat ──────────────
    await openGroup('appearance')
    await click('[data-testid="font-scale-large"]')
    const fontLarge = await waitFor(`document.documentElement.getAttribute('data-font-scale') === 'large'`)
    const proseLarge = await run<string>(
      `getComputedStyle(document.documentElement).getPropertyValue('--vc-text-prose').trim()`
    )
    await capture('phase-8-appearance-large-light.png')
    await click('[data-testid="theme-dark"]')
    const themeDark = await waitFor(`document.documentElement.getAttribute('data-theme') === 'dark'`)
    await capture('phase-8-appearance-dark.png')
    await click('[data-testid="theme-light"]')
    const themeLight = await waitFor(`document.documentElement.getAttribute('data-theme') === 'light'`)
    await click('[data-testid="font-scale-default"]')
    const fontBack = await waitFor(`!document.documentElement.hasAttribute('data-font-scale')`)
    const proseDefault = await run<string>(
      `getComputedStyle(document.documentElement).getPropertyValue('--vc-text-prose').trim()`
    )

    // ── Models: a context window you vouch for is stored per model ──────────────────
    await openGroup('models')
    const modelPanel = await probeSettings()
    const modelListed = modelPanel.modelRows.length >= 1
    const modelFilled = modelListed ? await fillField('[data-testid="model-row"] input', '131072') : false
    const modelStored = await waitUntil(
      () => JSON.stringify(store.readSettings().modelContext ?? {}).includes('131072'),
      10_000,
      'model context in the store'
    )
    await capture('phase-8-models-light.png')

    // ── Tools: switching one off is a store write (the driver proves the wire shrink) ─
    await openGroup('tools')
    const toolsPanel = await probeSettings()
    const targetTool = ['grep_code', 'list_files', 'read_file'].find((name) => toolsPanel.toolNames.includes(name)) ?? toolsPanel.toolNames[0]
    const toolToggled = targetTool ? await toggleSwitch(targetTool) : false
    const toolOffStored = await waitUntil(() => stored()?.tools?.[targetTool ?? ''] === false, 10_000, 'tool off in the store')
    await capture('phase-8-tools-light.png')

    // A second turn after the toggle: the driver reads this request's tool list.
    const sentSecond = await typeAndSend('Say hello again')
    const turnTwo = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 2`)
    const deskStillLive = await probeDesk()
    const noReconnect = deskStillLive.status === 'ready' && deskStillLive.blocks > 0

    // Back to the engine's own default removes the entry entirely.
    await click('[data-testid="open-settings"]')
    await openGroup('tools')
    const toolBackOn = targetTool ? await toggleSwitch(targetTool) : false
    const toolCleared = await waitUntil(() => stored()?.tools === undefined || Object.keys(stored()?.tools ?? {}).length === 0, 10_000, 'tool edit cleared')

    // ── Hooks: the panel writes the desk's hooks file, and the engine runs it ─────────
    const hooksOn = await openGroup('hooks')
    const addHook = await (async () => {
      if (!(await click('[data-testid="hook-add-open"]'))) return false
      if (!(await fillField('[data-testid="hook-name"]', 'Smoke marker'))) return false
      if (!(await fillField('[data-testid="hook-event"]', 'postToolUse'))) return false
      if (!(await fillField('[data-testid="hook-command"]', `touch ${hookMarker}`))) return false
      return click('[data-testid="hook-add"]')
    })()
    const hookStored = await waitUntil(() => (stored()?.hooks ?? []).length === 1, 10_000, 'hook in the store')
    // Swift's JSON encoder escapes slashes, so the full command never appears verbatim. Assert on
    // the pieces that survive: the desk handler id, the marker file name, the mapped event.
    const hooksFileWritten = await waitUntil(
      () => {
        if (!existsSync(hooksFile)) return false
        const text = readFileSync(hooksFile, 'utf8')
        return (
          text.includes('vibecode2:smoke-marker') &&
          text.includes('SMOKE_HOOK_RAN') &&
          text.includes('PostToolUse')
        )
      },
      10_000,
      'the desk hooks file'
    )
    const hooksPanel = await probeSettings()
    await capture('phase-8-hooks-light.png')

    // A turn that uses a tool → the engine fires postToolUse → the marker file appears.
    const sentThird = await typeAndSend('List the folder')
    const turnThree = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 3`, 40_000)
    const hookRan = await waitUntil(() => existsSync(hookMarker), 20_000, 'the hook marker the engine should have written')

    // ── Skills: off writes the key into the skill's own SKILL.md, on removes it ──────
    await click('[data-testid="open-settings"]')
    const skillsOn = await openGroup('skills')
    const skillsPanel = await probeSettings()
    const skillListed = skillsPanel.rows.some((row) => row.label === 'smoke-skill')
    const skillOff = skillListed ? await toggleSwitch('smoke-skill') : false
    const keyWritten = await waitUntil(() => skillText().includes('disable-model-invocation: true'), 12_000, 'the skill frontmatter key')
    await capture('phase-8-skills-light.png')
    const skillBack = await toggleSwitch('smoke-skill')
    const keyRemoved = await waitUntil(() => !skillText().includes('disable-model-invocation'), 12_000, 'the key removed again')
    const skillsPanelAfter = await probeSettings()

    // ── MCP: a server added here is the store's, and the row shows where it goes ─────
    await openGroup('mcp')
    const addServer = await (async () => {
      if (!(await click('[data-testid="mcp-add-open"]'))) return false
      if (!(await fillField('[data-testid="mcp-id"]', 'smoke-fs'))) return false
      if (!(await fillField('[data-testid="mcp-transport"]', 'stdio'))) return false
      if (!(await fillField('[data-testid="mcp-command"]', 'npx'))) return false
      if (!(await fillField('[data-testid="mcp-args"]', '-y smoke-server'))) return false
      return click('[data-testid="mcp-add"]')
    })()
    const serverStored = await waitUntil(() => (stored()?.mcp ?? []).some((server) => server.id === 'smoke-fs'), 10_000, 'MCP server in the store')
    const mcpPanel = await probeSettings()
    await capture('phase-8-mcp-light.png')
    const mcpInvalid = await (async () => {
      await click('[data-testid="mcp-add-open"]')
      await fillField('[data-testid="mcp-id"]', '1 bad name')
      const shown = await probeSettings()
      await click('[data-testid="mcp-add-open"]')
      return shown.error
    })()

    // ── Memory: consolidation cannot be on while the store is off ────────────────────
    await openGroup('memory')
    const memoryBefore = await probeSettings()
    const consolidateLocked = memoryBefore.rows.find((row) => row.label === 'Consolidate after a turn')?.disabled === true
    await toggleSwitch('Engine memory store')
    const memoryStored = await waitUntil(() => stored()?.memory?.enabled === true, 10_000, 'memory on in the store')
    const memoryAfter = await probeSettings()
    const consolidateFree = memoryAfter.rows.find((row) => row.label === 'Consolidate after a turn')?.disabled === false
    await capture('phase-8-memory-light.png')
    await toggleSwitch('Engine memory store')
    const memoryOff = await waitUntil(() => stored()?.memory?.enabled === false, 10_000, 'memory back off')

    // ── Permissions links out; Shortcuts lists what the desk answers ──────────────────
    await openGroup('permissions')
    const permissionsView = await probeSettings()
    await click('[data-testid="open-permissions"]')
    const permissionsSheet = await waitFor(`!!document.querySelector('[data-testid="permissions-sheet"]')`)
    await closeTopSheet()
    await click('[data-testid="settings-done"]')
    const sheetClosed = await waitFor(`!document.querySelector('[data-testid="settings-sheet"]')`)
    await click('[data-testid="open-settings"]')
    await openGroup('shortcuts')
    const shortcutsView = await probeSettings()
    const finalGroup = await openGroup('tools')
    const finalPanel = await probeSettings()
    await click('[data-testid="settings-done"]')
    const closed = await waitFor(`!document.querySelector('[data-testid="settings-sheet"]')`)

    const checks: Array<[string, boolean]> = [
      ['shell loaded', loaded],
      ['project bound', bound],
      ['desk ready', deskReady],
      ['first turn ended', sentFirst && turnOne],
      ['settings sheet open', sheetOpen],
      ['sixteen groups in the rail', connection.rail.length === 16 && connection.rail.includes('plugins')],
      ['endpoint shown', endpointShown],
      ['a key was already stored for the backend', connection.keySet === 'true'],
      ['forgetting the key cleared it', keyForgotten],
      ['the keyed backend refused the probe without the key', probeRefused && refusedState.probeOk === 'false'],
      ['the refusal carries the server reason', (refusedState.probeResult ?? '').includes('401') && (refusedState.probeResult ?? '').includes('Not authenticated')],
      ['saving the key stored it', keySaved],
      ['the key field cleared after saving', !keyStillShown],
      ['the key is nowhere in the page', !keyLeaked],
      ['probe answered', probed && afterProbe.probeOk === 'true'],
      ['probe names the models', (afterProbe.probeResult ?? '').includes('model')],
      ['large text applied', fontLarge],
      ['large prose bigger', proseLarge !== proseDefault],
      ['dark theme applied', themeDark],
      ['light theme back', themeLight],
      ['text size back to default', fontBack],
      ['settings search found sandbox control', searchShown && searchText.includes('Sandbox engine sidecar')],
      ['settings search jumped to the group', searchNavigated],
      ['sandbox switch can be turned off', sandboxOffClicked && sandboxOffStored],
      ['sandbox switch can be turned back on', sandboxOnClicked && sandboxOnStored],
      ['models listed from the probe', modelListed],
      ['context field filled', modelFilled],
      ['context stored', modelStored],
      ['tools panel has the catalog', toolsPanel.toolNames.length > 5],
      ['core and extra groups', toolsPanel.subheadings.some((label) => label.includes('Core'))],
      ['tool switch clicked', toolToggled],
      ['tool off in the store', toolOffStored],
      ['second turn ended', sentSecond && turnTwo],
      ['session survived the change', noReconnect],
      ['tool back on', toolBackOn],
      ['tool edit cleared from the store', toolCleared],
      ['hooks group opened', hooksOn],
      ['hook form completed', addHook],
      ['hook in the store', hookStored],
      ['hook written to the desk hooks file', hooksFileWritten],
      ['hook row shown with its event', hooksPanel.hookRows.some((row) => row.includes('After a tool'))],
      ['third turn ended', sentThird && turnThree],
      ['the engine ran the hook', hookRan],
      ['skills panel opened', skillsOn],
      ['project skill listed', skillListed],
      ['skill switched off', skillOff],
      ['key written into SKILL.md', keyWritten],
      ['skill switched on again', skillBack],
      ['key removed from SKILL.md', keyRemoved],
      ['skill reads as available again', skillsPanelAfter.rows.some((row) => row.label === 'smoke-skill' && row.checked === 'true')],
      ['MCP server added', addServer],
      ['MCP server in the store with its args', serverStored && (stored()?.mcp ?? []).some((server) => server.args?.join(' ') === '-y smoke-server')],
      ['MCP row shown', mcpPanel.mcpRows.some((row) => row.includes('smoke-fs'))],
      ['bad server name refused', (mcpInvalid ?? '').length > 0],
      ['consolidation locked while memory is off', consolidateLocked],
      ['memory on in the store', memoryStored],
      ['consolidation unlocked with memory on', consolidateFree],
      ['memory back off in the store', memoryOff],
      ['permissions panel links to the rules', permissionsView.permissionButton],
      ['permissions sheet opened from settings', permissionsSheet],
      ['shortcuts listed', shortcutsView.shortcuts >= 4],
      ['engine file paths shown', mcpPanel.paths.length >= 1],
      ['the desk owns its hooks file path', hooksPanel.paths.some((path) => path.endsWith('.vibecoder/hooks/hooks.json'))],
      ['settings closed', closed && sheetClosed],
      ['settings reopened and closed again', finalGroup && closed]
    ]
    const failures = checks.filter(([, passed]) => !passed).map(([label]) => label)
    const ok = failures.length === 0
    console.log(
      `VIBECODE2_SMOKE settings ${JSON.stringify({
        rail: connection.rail,
        connection: {
          endpoint: connection.endpoint,
          search: { shown: searchShown, text: searchText, navigated: searchNavigated },
          sandbox: { off: sandboxOffStored, on: sandboxOnStored },
          probe: afterProbe.probeResult,
          key: {
            stored: connection.keySet,
            forgotten: keyForgotten,
            refused: refusedState.probeResult,
            saved: keySaved,
            state: afterProbe.keyState
          }
        },
        prose: { large: proseLarge, default: proseDefault },
        modelRows: modelPanel.modelRows,
        tools: { count: toolsPanel.toolNames.length, target: targetTool ?? null, groups: toolsPanel.subheadings },
        stored: stored() ?? null,
        hooksFile: existsSync(hooksFile) ? readFileSync(hooksFile, 'utf8').slice(0, 400) : null,
        hookRows: hooksPanel.hookRows,
        skill: {
          listed: skillListed,
          keyWritten,
          keyRemoved,
          head: skillText().slice(0, 120)
        },
        mcp: { rows: mcpPanel.mcpRows, paths: mcpPanel.paths, error: mcpInvalid },
        memory: {
          before: memoryBefore.rows.map((row) => ({ label: row.label, checked: row.checked, disabled: row.disabled })),
          after: memoryAfter.rows.map((row) => ({ label: row.label, checked: row.checked, disabled: row.disabled }))
        },
        shortcuts: shortcutsView.shortcuts,
        finalTools: { groups: finalPanel.subheadings, rows: finalPanel.rows.length, paths: finalPanel.paths },
        desk: deskStillLive,
        store: store.readEngineSettings()
      })}`
    )
    console.log(`VIBECODE2_SMOKE settings ${ok ? 'PASS' : `FAIL — ${failures.join('; ')}`}`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    app.exit(1)
  }
}
