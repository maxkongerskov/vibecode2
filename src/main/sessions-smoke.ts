// Phase-6 gate, run by `npm run smoke:sessions` (scripts/smoke-sessions.mjs drives two
// Electron launches over one scratch store and one persistent mock backend):
//
//   create  → bind a git folder through the shell, start a chat (worktree created by
//             default), chat two turns (the second writes a file inside the worktree with
//             Auto-edit), switch Think → High, quit.
//   relaunch → the same store reopens: chat active, transcript + modes restored, the
//             worktree chip opens the review sheet with the file's diff, ⌘K palette and
//             Settings open, Merge into base lands the file in the project folder.
//
// Screenshots land in docs/evidence/phase-6-*.png; each phase exits 0 only if its
// assertions hold.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WorkspaceStore } from '@modules/projects'

interface ShellSnapshot {
  loaded: string | null
  sessionId: string | null
  emptyTitle: string | null
  heroButtons: string[]
  projectRows: string[]
  isolate: string | null
  title: string | null
  deskStatus: string | null
  deskError: string | null
  deskNotice: string | null
  modelLabel: string | null
  thinking: string | null
  effort: string | null
  permission: string | null
  focus: string | null
  verbose: string | null
  thinkChip: string | null
  verboseChip: string | null
  permissionChip: string | null
  focusPressed: string | null
  worktreeChip: string | null
  footers: number
  users: string[]
  assistants: string[]
  tools: number
  pendingApprovals: number
  recent: string[]
  rows: number
}

interface ReviewSnapshot {
  state: string | null
  error: string | null
  summary: string | null
  files: Array<{ path: string; status: string; stat: string }>
  diffText: string | null
  diffBlocks: number
  clean: boolean
  mergeButton: string | null
}

interface PaletteSnapshot {
  present: boolean
  input: string | null
  rows: Array<{ label: string; hint: string; group: string }>
}

const PROBE_SHELL = `(() => {
  const text = (selector) => { const node = document.querySelector(selector); return node ? node.textContent.replace(/\\s+/g, ' ').trim() : null }
  const attr = (selector, name) => { const node = document.querySelector(selector); return node ? node.getAttribute(name) : null }
  const desk = document.querySelector('[data-testid="desk"]')
  return {
    loaded: attr('[data-testid="shell"]', 'data-loaded'),
    sessionId: attr('[data-testid="shell"]', 'data-session'),
    emptyTitle: text('.vc-shell__hero-title'),
    heroButtons: Array.from(document.querySelectorAll('.vc-shell__hero-actions button')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()),
    projectRows: Array.from(document.querySelectorAll('[data-testid="project-row"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()),
    isolate: attr('[data-testid="isolate-toggle"]', 'aria-checked'),
    title: text('[data-testid="session-title"]') ?? text('.vc-titlemenu__title'),
    deskStatus: desk ? desk.getAttribute('data-status') : null,
    deskError: text('[data-testid="desk-error"]'),
    deskNotice: text('[data-testid="desk-notice"]'),
    modelLabel: text('[data-testid="desk-model-label"]'),
    thinking: desk ? desk.getAttribute('data-thinking') : null,
    effort: desk ? desk.getAttribute('data-applied-effort') : null,
    permission: desk ? desk.getAttribute('data-applied-permission') : null,
    focus: desk ? desk.getAttribute('data-focus') : null,
    verbose: desk ? desk.getAttribute('data-verbose') : null,
    thinkChip: text('.vc-chip[aria-label="Think"] .vc-chip__value'),
    verboseChip: text('.vc-chip[aria-label="Verbose"] .vc-chip__value'),
    permissionChip: text('.vc-chip[aria-label="Permission"] .vc-chip__value'),
    focusPressed: attr('.vc-chip[aria-label="Focus"]', 'aria-pressed'),
    worktreeChip: text('.vc-chip[aria-label="Worktree"]'),
    footers: document.querySelectorAll('[data-block="footer"]').length,
    users: Array.from(document.querySelectorAll('[data-block="user"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()),
    assistants: Array.from(document.querySelectorAll('[data-block="assistant"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()),
    tools: document.querySelectorAll('[data-block="tool"]').length,
    pendingApprovals: document.querySelectorAll('[data-block="approval"][data-pending="true"]').length,
    recent: Array.from(document.querySelectorAll('[data-testid="recent-session"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()),
    rows: document.querySelectorAll('.vc-transcript__inner [data-block]').length
  }
})()`

export async function runSessionsSmoke(win: BrowserWindow): Promise<void> {
  const phase = process.env.VIBECODE2_SMOKE_PHASE ?? 'create'
  const mockURL = process.env.VIBECODE2_SMOKE_URL ?? ''
  const projectDir = process.env.VIBECODE2_SMOKE_PICK ?? ''
  const storeDir = process.env.VIBECODE2_STORE_DIR ?? ''
  try {
    if (!mockURL || !projectDir || !storeDir) {
      throw new Error('smoke:sessions needs VIBECODE2_SMOKE_URL, VIBECODE2_SMOKE_PICK and VIBECODE2_STORE_DIR')
    }
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    const store = new WorkspaceStore(storeDir)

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
    const waitUntil = async (predicate: () => boolean, timeoutMs = 15_000, label = 'condition'): Promise<boolean> => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (predicate()) return true
        await sleep(40)
      }
      console.error(`VIBECODE2_SMOKE sessions timed out waiting for ${label}`)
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
    const probeShell = (): Promise<ShellSnapshot> => run<ShellSnapshot>(PROBE_SHELL)
    const pickOption = (chipLabel: string, optionLabel: string): Promise<boolean> =>
      run<boolean>(`(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
        const chip = Array.from(document.querySelectorAll('.vc-chip')).find((node) => node.getAttribute('aria-label') === ${JSON.stringify(chipLabel)})
        if (!chip) return false
        chip.click()
        await nextFrame()
        const item = Array.from(document.querySelectorAll('.vc-menu__item, .vc-permission-row')).find((node) => {
          const label = node.querySelector('.vc-menu__item-label, .vc-permission-row__label')
          return label && label.textContent.trim() === ${JSON.stringify(optionLabel)}
        })
        if (!item) return false
        item.click()
        await nextFrame()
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

    if (phase === 'create') {
      // ── Empty shell → bind the git folder through the picker path ──────────
      nativeTheme.themeSource = 'light'
      const loaded = await waitFor(`document.querySelector('[data-testid="shell"]')?.getAttribute('data-loaded') === 'true'`)
      const emptyShown = await waitFor(`document.querySelector('[data-testid="empty-bind"]') !== null`)
      const empty = await probeShell()
      await capture('phase-6-shell-empty-light.png')

      await run(`document.querySelector('[data-testid="empty-bind"]').click()`)
      const bound = await waitFor(`document.querySelectorAll('[data-testid="project-row"]').length === 1`)
      const project = await probeShell()

      // ── New chat on the git project → isolated worktree ────────────────────
      await run(`document.querySelector('[data-testid="nav-chats"]').click()`)
      await waitFor(`document.querySelector('[data-testid="new-chat"]')?.disabled === false`)
      await run(`document.querySelector('[data-testid="new-chat"]').click()`)
      const deskReady = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`)
      const chipShown = await waitFor(`document.querySelector('.vc-chip[aria-label="Worktree"]') !== null`)
      const fresh = await probeShell()

      // ── Turn 1: plain reply; the chat is titled from the first message ─────
      const sent0 = await typeAndSend('Write a note in the worktree')
      const done0 = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 1`)
      const titled = await waitFor(`document.querySelector('[data-testid="session-title"]')?.textContent.trim() === 'Write a note in the worktree'`)
      const afterTurn0 = await probeShell()

      // ── Modes: Think → High, Permission → Approve for me (both persisted) ──
      const pickedThink = await pickOption('Think', 'High')
      const thinkHigh = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-applied-effort') === 'high'`)
      const pickedEdit = await pickOption('Permission', 'Approve for me')
      const editApplied = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-applied-permission') === 'approve'`)
      const modesSet = await probeShell()

      // ── Turn 2: write_file lands inside the worktree, not the project ──────
      const sent1 = await typeAndSend('Add notes/hello.md')
      const done1 = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 2`)
      const afterTurn1 = await probeShell()
      const sessionId = afterTurn1.sessionId ?? ''
      const worktreePath = store.readSessions().find((session) => session.id === sessionId)?.worktree?.path ?? ''
      const worktreeFile = worktreePath ? join(worktreePath, 'notes', 'hello.md') : ''
      const projectFile = join(projectDir, 'notes', 'hello.md')
      const fileInWorktree = await waitUntil(() => worktreeFile !== '' && existsSync(worktreeFile), 10_000, 'worktree file')
      const fileNotInProject = !existsSync(projectFile)
      await capture('phase-6-shell-chat-light.png')

      // ── Persistence checkpoint: the store on disk holds the chat + modes ───
      const persisted = await waitUntil(() => {
        const record = store.readSessions().find((session) => session.id === sessionId)
        const conversation = store.readConversation(sessionId)
        return (
          record !== undefined &&
          record.turns === 2 &&
          record.title === 'Write a note in the worktree' &&
          record.modelId === 'qwen3-8k' &&
          record.modes.think === 'high' &&
          record.modes.permission === 'approve' &&
          record.worktree !== null &&
          conversation !== null &&
          conversation.blocks.length >= 4
        )
      }, 10_000, 'store checkpoint')
      const record = store.readSessions().find((session) => session.id === sessionId)
      const conversation = store.readConversation(sessionId)
      const storedModes = JSON.parse(store.readModes()[projectDir] || '{}') as { think?: string; permission?: string }

      // Quit the way the window does: beforeunload → flush() over IPC.
      await run(`window.dispatchEvent(new Event('beforeunload'))`)
      await sleep(250)
      const saved = store.readSessions().find((session) => session.id === sessionId)

      const ok =
        loaded &&
        emptyShown &&
        empty.emptyTitle === 'Start a chat on your own models' &&
        empty.heroButtons.includes('New chat') &&
        empty.heroButtons.includes('Bind a project folder') &&
        bound &&
        project.projectRows.length === 1 &&
        project.projectRows[0]?.includes(projectDir.split('/').pop() ?? '') === true &&
        project.isolate === 'true' &&
        deskReady &&
        chipShown &&
        fresh.deskStatus === 'ready' &&
        fresh.worktreeChip !== null &&
        fresh.title === 'New chat' &&
        sent0 &&
        done0 &&
        titled &&
        afterTurn0.footers === 1 &&
        afterTurn0.users.some((text) => text.includes('Write a note in the worktree')) &&
        pickedThink &&
        thinkHigh &&
        pickedEdit &&
        editApplied &&
        modesSet.thinkChip === 'High' &&
        modesSet.permissionChip === 'Approve for me' &&
        sent1 &&
        done1 &&
        afterTurn1.footers === 2 &&
        afterTurn1.deskStatus === 'ready' &&
        afterTurn1.pendingApprovals === 0 &&
        afterTurn1.tools >= 1 &&
        fileInWorktree &&
        fileNotInProject &&
        persisted &&
        record?.turns === 2 &&
        record.modes.think === 'high' &&
        record.modes.permission === 'approve' &&
        record.worktree !== null &&
        conversation !== null &&
        conversation.blocks.length >= 4 &&
        storedModes.think === 'high' &&
        storedModes.permission === 'approve' &&
        saved?.turns === 2 &&
        store.readConversation(sessionId) !== null

      console.log(
        `VIBECODE2_SMOKE sessions-create ${JSON.stringify({
          empty,
          project,
          fresh,
          afterTurn0,
          modesSet,
          sent0,
          done0,
          afterTurn1,
          sent1,
          done1,
          sessionId,
          worktreePath,
          fileInWorktree,
          fileNotInProject,
          persisted,
          storedModes,
          stored: {
            turns: saved?.turns,
            title: saved?.title,
            modes: saved?.modes,
            blocks: conversation?.blocks.length,
            worktree: saved?.worktree?.branch
          }
        })}`
      )
      console.log(`VIBECODE2_SMOKE sessions-create ${ok ? 'PASS' : 'FAIL'}`)
      app.exit(ok ? 0 : 1)
      return
    }

    // ── relaunch: same store, fresh process ──────────────────────────────────
    nativeTheme.themeSource = 'light'
    const loaded = await waitFor(`document.querySelector('[data-testid="shell"]')?.getAttribute('data-loaded') === 'true'`)
    const deskReady = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`)
    const restoredBlocks = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 2`)
    const restoredTitle = await waitFor(`document.querySelector('[data-testid="session-title"]')?.textContent.trim() === 'Write a note in the worktree'`)
    const restored = await probeShell()
    await capture('phase-6-shell-restored-light.png')

    // ── Worktree chip → review sheet shows the diff ──────────────────────────
    await run(`document.querySelector('.vc-chip[aria-label="Worktree"]')?.click()`)
    const sheetReady = await waitFor(`document.querySelector('[data-testid="review-sheet"]')?.getAttribute('data-state') === 'ready'`)
    const review = await run<ReviewSnapshot>(`(() => {
      const text = (selector) => { const node = document.querySelector(selector); return node ? node.textContent.replace(/\\s+/g, ' ').trim() : null }
      return {
        state: document.querySelector('[data-testid="review-sheet"]')?.getAttribute('data-state') ?? null,
        error: text('[data-testid="review-error"]'),
        summary: text('[data-testid="review-summary"]'),
        files: Array.from(document.querySelectorAll('[data-testid="review-file"]')).map((node) => ({
          path: node.getAttribute('data-path') ?? '',
          status: node.querySelector('.vc-review__status')?.textContent.trim() ?? '',
          stat: node.querySelector('.vc-review__file-stat')?.textContent.replace(/\\s+/g, ' ').trim() ?? ''
        })),
        diffText: text('[data-testid="review-diff"]'),
        diffBlocks: document.querySelectorAll('[data-testid="review-diff"] .vc-diff').length,
        clean: document.querySelector('[data-testid="review-clean"]') !== null,
        mergeButton: text('[data-testid="review-merge"]')
      }
    })()`)
    await capture('phase-6-review-sheet-light.png')
    nativeTheme.themeSource = 'dark'
    await run(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`)
    await capture('phase-6-review-sheet-dark.png')
    await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    const sheetClosed = await waitFor(`document.querySelector('[data-testid="review-sheet"]') === null`)

    // ── Title menu opens with the chat actions ───────────────────────────────
    await run(`document.querySelector('[data-testid="title-menu"]')?.click()`)
    const menuShown = await waitFor(`document.querySelector('[data-testid="title-action-rename"]') !== null`)
    const menuActions = await run<string[]>(
      `Array.from(document.querySelectorAll('.vc-titlemenu__menu .vc-menu__item')).map((node) => node.getAttribute('data-testid') ?? '')`
    )
    await run(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
    const menuClosed = await waitFor(`document.querySelector('[data-testid="title-action-rename"]') === null`)

    // ── ⌘K command palette (still dark) ──────────────────────────────────────
    await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`)
    const paletteShown = await waitFor(`document.querySelector('[data-testid="palette"]') !== null`)
    const palette = await run<PaletteSnapshot>(`(() => {
      const overlay = document.querySelector('[data-testid="palette"]')
      const rows = Array.from(document.querySelectorAll('[data-testid="palette-row"]')).map((node) => ({
        label: (node.querySelector('.vc-palette__row-label')?.textContent ?? '').trim(),
        hint: (node.querySelector('.vc-palette__row-hint')?.textContent ?? '').trim(),
        group: (node.closest('.vc-palette__group')?.querySelector('.vc-palette__group-title')?.textContent ?? '').trim()
      }))
      const input = document.querySelector('[data-testid="palette-input"]')
      return { present: overlay !== null, input: input ? input.value : null, rows }
    })()`)
    await capture('phase-6-palette-dark.png')
    await run(`(() => {
      const input = document.querySelector('[data-testid="palette-input"]')
      if (!input) return
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, 'review')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    const filtered = await waitFor(
      `Array.from(document.querySelectorAll('[data-testid="palette-row"]')).some((node) => node.textContent.includes('Review worktree changes'))`
    )
    await run(`document.querySelector('[data-testid="palette-input"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    const paletteClosed = await waitFor(`document.querySelector('[data-testid="palette"]') === null`)

    // ── Settings entry (back to light) ───────────────────────────────────────
    nativeTheme.themeSource = 'light'
    await run(`document.querySelector('[data-testid="open-settings"]')?.click()`)
    const settingsShown = await waitFor(`document.querySelector('[data-testid="settings-sheet"]') !== null`)
    // Phase 8's sheet opens on Connection and keeps the theme choices in its Appearance group,
    // so the probe walks there and back instead of expecting one long panel.
    await run(`document.querySelector('[data-testid="settings-group"][data-group="appearance"]')?.click()`)
    const themes = await run<string[]>(
      `['system', 'light', 'dark'].filter((id) => document.querySelector('[data-testid="theme-' + id + '"]') !== null)`
    )
    await run(`document.querySelector('[data-testid="settings-group"][data-group="connection"]')?.click()`)
    const settings = await run<{ storePath: string | null; backends: string[] }>(`(() => ({
      storePath: document.querySelector('[data-testid="settings-store-path"]')?.textContent.trim() ?? null,
      backends: Array.from(document.querySelectorAll('[data-testid="settings-backend"]')).map((node) => node.getAttribute('data-backend') ?? '')
    }))()`)
    await capture('phase-6-settings-light.png')
    await run(`document.querySelector('[data-testid="settings-done"]')?.click()`)
    const settingsClosed = await waitFor(`document.querySelector('[data-testid="settings-sheet"]') === null`)

    // ── Merge into base → file lands in the project, worktree is retired ────
    await run(`document.querySelector('.vc-chip[aria-label="Worktree"]')?.click()`)
    await waitFor(`document.querySelector('[data-testid="review-sheet"]')?.getAttribute('data-state') === 'ready'`)
    await run(`document.querySelector('[data-testid="review-merge"]')?.click()`)
    const merged = await waitFor(`document.querySelector('[data-testid="review-sheet"]') === null`)
    const projectFile = join(projectDir, 'notes', 'hello.md')
    const mergedOnDisk = await waitUntil(() => existsSync(projectFile), 10_000, 'merged file')
    const afterMerge = await probeShell()
    const sessionAfter = store.readSessions().find((session) => session.id === restored.sessionId)
    await capture('phase-6-after-merge-light.png')

    const ok =
      loaded &&
      deskReady &&
      restoredBlocks &&
      restoredTitle &&
      restored.sessionId !== null &&
      restored.title === 'Write a note in the worktree' &&
      restored.deskStatus === 'ready' &&
      restored.thinking === 'yes' &&
      restored.effort === 'high' &&
      restored.permission === 'approve' &&
      restored.thinkChip === 'High' &&
      restored.permissionChip === 'Approve for me' &&
      restored.verboseChip === 'Standard' &&
      restored.focusPressed === 'false' &&
      restored.footers === 2 &&
      restored.rows >= 6 &&
      restored.users.some((text) => text.includes('Write a note in the worktree')) &&
      restored.users.some((text) => text.includes('Add notes/hello.md')) &&
      restored.assistants.some((text) => text.includes('Noted — I will write the note in the worktree.')) &&
      restored.assistants.some((text) => text.includes('Added notes/hello.md to the worktree.')) &&
      restored.worktreeChip !== null &&
      restored.recent.length === 1 &&
      restored.recent[0]?.includes('Write a note in the worktree') === true &&
      restored.recent[0]?.includes('2 turns') === true &&
      sheetReady &&
      review.state === 'ready' &&
      review.error === null &&
      review.clean === false &&
      review.files.length === 1 &&
      review.files[0]?.path === 'notes/hello.md' &&
      review.files[0]?.status === 'A' &&
      review.summary?.includes('1 file changed') === true &&
      review.diffBlocks === 1 &&
      review.diffText !== null &&
      review.diffText.includes('# Notes') &&
      review.diffText.includes('Phase 6 gate') &&
      review.mergeButton === 'Merge into base' &&
      sheetClosed &&
      menuShown &&
      menuActions.includes('title-action-rename') &&
      menuActions.includes('title-action-duplicate') &&
      menuActions.includes('title-action-export') &&
      menuActions.includes('title-action-review') &&
      menuActions.includes('title-action-delete') &&
      !menuActions.includes('title-action-isolate') &&
      menuClosed &&
      paletteShown &&
      palette.present &&
      palette.rows.some((row) => row.label === 'New chat') &&
      palette.rows.some((row) => row.label === 'Review worktree changes' && row.hint.includes('s-')) &&
      palette.rows.some((row) => row.label === 'Open settings') &&
      filtered &&
      paletteClosed &&
      settingsShown &&
      themes.length === 3 &&
      settings.storePath === storeDir &&
      settings.backends.includes('ollama') &&
      settings.backends.includes('lmStudio') &&
      settingsClosed &&
      merged &&
      mergedOnDisk &&
      afterMerge.worktreeChip === null &&
      afterMerge.footers === 2 &&
      sessionAfter?.worktree === null &&
      sessionAfter?.workdir === projectDir

    console.log(
      `VIBECODE2_SMOKE sessions-relaunch ${JSON.stringify({
        restored,
        review,
        menuActions,
        palette,
        filtered,
        themes,
        settings,
        mergedOnDisk,
        afterMerge: { worktreeChip: afterMerge.worktreeChip, footers: afterMerge.footers, title: afterMerge.title },
        sessionAfter: sessionAfter && { worktree: sessionAfter.worktree, workdir: sessionAfter.workdir, turns: sessionAfter.turns, modes: sessionAfter.modes }
      })}`
    )
    console.log(`VIBECODE2_SMOKE sessions-relaunch ${ok ? 'PASS' : 'FAIL'}`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    app.exit(1)
  }
}
