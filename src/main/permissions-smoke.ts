// Phase-7 gate, run by `npm run smoke:permissions` (scripts/smoke-permissions.mjs drives one
// Electron launch over one scratch store and one scripted mock backend):
//
//   ask-first turn → the desk blocks on an approval row (nothing runs while it waits)
//     → the row's rule suggestion is accepted: the rule lands in the workspace store AND in
//       <project>/.vibecoder/permissions.json where AgentCore reads it, and the command runs
//   second shell turn → denied at the row: the engine's refusal reaches the transcript, the
//     folder is never created, and the blocked log gains a row
//   Permission → Plan only → the read-only badge shows, create_plan renders the plan card,
//     and a mutating shell call is refused at dispatch (no approval, no file)
//   permissions sheet → the rule is listed, the recently-blocked tab shows the denial, and
//     Clear log empties the store
//
// Screenshots land in docs/evidence/phase-7-*.png; the phase exits 0 only if its assertions hold.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WorkspaceStore } from '@modules/projects'

interface DeskSnapshot {
  status: string | null
  readOnly: string | null
  rules: string | null
  permissionChip: string | null
  rulesChip: string | null
  footers: number
  pendingApprovals: number
  pendingPatches: number
  planCards: number
  planTitle: string | null
  planProgress: string | null
  planSteps: Array<{ status: string; text: string }>
  approvalButtons: string[]
  approvalSuggestion: string | null
  approvalTitle: string | null
  toolErrors: string[]
  toolStates: string[]
  toolTexts: string[]
  assistants: string[]
}

interface SheetSnapshot {
  open: boolean
  rules: string[]
  blocked: Array<{ tool: string; subject: string; reason: string }>
  blockedCount: string | null
}

const PROBE_DESK = `(() => {
  const text = (selector) => { const node = document.querySelector(selector); return node ? node.textContent.replace(/\\s+/g, ' ').trim() : null }
  const attr = (selector, name) => { const node = document.querySelector(selector); return node ? node.getAttribute(name) : null }
  const desk = document.querySelector('[data-testid="desk"]')
  const plan = document.querySelector('[data-block="plan"]')
  return {
    status: desk ? desk.getAttribute('data-status') : null,
    readOnly: desk ? desk.getAttribute('data-read-only') : null,
    rules: desk ? desk.getAttribute('data-rules') : null,
    permissionChip: text('.vc-chip[aria-label="Permission"] .vc-chip__value'),
    rulesChip: text('.vc-chip[aria-label="Rules"] .vc-chip__value'),
    footers: document.querySelectorAll('[data-block="footer"]').length,
    pendingApprovals: document.querySelectorAll('[data-block="approval"][data-pending="true"]').length,
    pendingPatches: document.querySelectorAll('[data-block="patch"][data-pending="true"]').length,
    planCards: document.querySelectorAll('[data-block="plan"]').length,
    planTitle: plan ? (plan.querySelector('.vc-plan__title')?.textContent ?? '').replace(/\\s+/g, ' ').trim() : null,
    planProgress: plan ? (plan.querySelector('.vc-badge')?.textContent ?? '').replace(/\\s+/g, ' ').trim() : null,
    planSteps: Array.from(document.querySelectorAll('[data-block="plan"] .vc-plan__step')).map((node) => ({
      status: node.getAttribute('data-status') ?? '',
      text: (node.querySelector('.vc-plan__step-text')?.textContent ?? '').replace(/\\s+/g, ' ').trim()
    })),
    approvalButtons: Array.from(document.querySelectorAll('[data-block="approval"][data-pending="true"] .vc-approval__actions button')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()),
    approvalSuggestion: text('[data-testid="approval-suggestion"]'),
    approvalTitle: text('[data-block="approval"][data-pending="true"] .vc-approval__title'),
    toolErrors: Array.from(document.querySelectorAll('[data-block="tool"][data-state="error"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()),
    toolStates: Array.from(document.querySelectorAll('[data-block="tool"]')).map((node) => node.getAttribute('data-state') ?? ''),
    toolTexts: Array.from(document.querySelectorAll('[data-block="tool"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim().slice(0, 140)),
    assistants: Array.from(document.querySelectorAll('[data-block="assistant"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim())
  }
})()`

const PROBE_SHEET = `(() => {
  const sheet = document.querySelector('[data-testid="permissions-sheet"]')
  return {
    open: sheet !== null,
    rules: Array.from(document.querySelectorAll('[data-testid^="permissions-rule-"]')).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()),
    blocked: Array.from(document.querySelectorAll('[data-testid^="blocked-b-"]')).map((node) => ({
      tool: (node.querySelector('.vc-perm__blocked-tool')?.textContent ?? '').trim(),
      subject: (node.querySelector('.vc-perm__blocked-subject')?.textContent ?? '').trim(),
      reason: (node.querySelector('.vc-perm__blocked-reason')?.textContent ?? '').replace(/\\s+/g, ' ').trim()
    })),
    blockedCount: sheet ? sheet.getAttribute('data-blocked') : null
  }
})()`

export async function runPermissionsSmoke(win: BrowserWindow): Promise<void> {
  const mockURL = process.env.VIBECODE2_SMOKE_URL ?? ''
  const projectDir = process.env.VIBECODE2_SMOKE_PICK ?? ''
  const storeDir = process.env.VIBECODE2_STORE_DIR ?? ''
  try {
    if (!mockURL || !projectDir || !storeDir) {
      throw new Error('smoke:permissions needs VIBECODE2_SMOKE_URL, VIBECODE2_SMOKE_PICK and VIBECODE2_STORE_DIR')
    }
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    const store = new WorkspaceStore(storeDir)
    const enginePermissionsFile = join(projectDir, '.vibecoder', 'permissions.json')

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
      console.error(`VIBECODE2_SMOKE permissions timed out waiting for ${label}`)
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
    const probeDesk = (): Promise<DeskSnapshot> => run<DeskSnapshot>(PROBE_DESK)
    const probeSheet = (): Promise<SheetSnapshot> => run<SheetSnapshot>(PROBE_SHEET)
    const click = (selector: string): Promise<boolean> =>
      run<boolean>(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node) return false; node.click(); return true })()`)
    const clickApprovalButton = (label: string): Promise<boolean> =>
      run<boolean>(`(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
        const row = document.querySelector('[data-block="approval"][data-pending="true"]')
        if (!row) return false
        const button = Array.from(row.querySelectorAll('.vc-approval__actions button')).find(
          (node) => node.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(label)}
        )
        if (!button) return false
        button.click()
        await nextFrame()
        return true
      })()`)
    const pickChipOption = (chipLabel: string, optionLabel: string): Promise<boolean> =>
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

    // ── Bind the folder, start a chat (Ask first is the default permission) ────────
    nativeTheme.themeSource = 'light'
    const loaded = await waitFor(`document.querySelector('[data-testid="shell"]')?.getAttribute('data-loaded') === 'true'`)
    await click('[data-testid="empty-bind"]')
    const bound = await waitFor(`document.querySelectorAll('[data-testid="project-row"]').length === 1`)
    await click('[data-testid="nav-chats"]')
    await waitFor(`document.querySelector('[data-testid="new-chat"]')?.disabled === false`)
    await click('[data-testid="new-chat"]')
    const deskReady = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`)
    const fresh = await probeDesk()

    // ── Input-card permission menu: Unsloth-style rows + direct sandbox toggle ────
    const permissionMenuOpenClick = await click('.vc-chip[aria-label="Permission"]')
    const permissionMenuOpen = await waitFor(`document.querySelector('[data-testid="permission-menu"]') !== null`)
    const permissionMenuText = await run<string>(
      `(document.querySelector('[data-testid="permission-menu"]')?.textContent ?? '').replace(/\\s+/g, ' ').trim()`
    )
    const permissionMenuRows = ['Ask for approval', 'Approve for me', 'Run automatically', 'Bypass permissions', 'Plan only'].every((label) => permissionMenuText.includes(label))
    const permissionMenuSandboxShown = await waitFor(`document.querySelector('[data-testid="permission-sandbox"]')?.getAttribute('data-enabled') === 'true'`)
    await capture('phase-7-permission-menu-light.png')
    await click('[data-testid="permission-sandbox"]')
    const sandboxOffFromMenu = await waitUntil(() => store.readSettings().sandbox === false, 10_000, 'sandbox off from permission menu')
    const sandboxOffReady = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`, 20_000)
    await click('[data-testid="permission-sandbox"]')
    const sandboxOnFromMenu = await waitUntil(() => store.readSettings().sandbox === true, 10_000, 'sandbox on from permission menu')
    const sandboxOnReady = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`, 20_000)
    await click('[data-testid="permission-option-full"]')
    const fullConfirmShown = await waitFor(`document.querySelector('[data-testid="permission-full-confirm"]')?.textContent?.includes('Turn on Bypass permissions?') === true`)
    await click('[data-testid="permission-full-confirm-button"]')
    const fullSelected = await waitFor(`document.querySelector('.vc-chip[aria-label="Permission"] .vc-chip__value')?.textContent?.trim() === 'Bypass permissions'`)
    const fullSandboxOff = await waitUntil(() => store.readSettings().sandbox === false, 10_000, 'sandbox off for Bypass permissions')
    const fullReady = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`, 20_000)
    await click('.vc-chip[aria-label="Permission"]')
    await waitFor(`document.querySelector('[data-testid="permission-menu"]') !== null`)
    await click('[data-testid="permission-option-ask"]')
    const askRestored = await waitFor(`document.querySelector('.vc-chip[aria-label="Permission"] .vc-chip__value')?.textContent?.trim() === 'Ask for approval'`)
    const sandboxRestored = await waitUntil(() => store.readSettings().sandbox === true, 10_000, 'sandbox restored after leaving Bypass permissions')
    const askReady = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`, 20_000)

    // ── Turn 1: an ask-for-approval shell call blocks the turn on the approval row ──
    const sentAsk = await typeAndSend('Create a marker file')
    const pendingRow = await waitFor(`document.querySelectorAll('[data-block="approval"][data-pending="true"]').length === 1`)
    const pending = await probeDesk()
    const markerFile = join(projectDir, 'ASK_FIRST_MARKER')
    const deniedFolder = join(projectDir, 'DENIED_FOLDER')
    const planFile = join(projectDir, 'PLAN_SHOULD_NOT_RUN')
    const nothingRanYet = !existsSync(markerFile)
    const blockedTurn = fresh.footers === 0 && pending.footers === 0
    await capture('phase-7-approval-pending-light.png')

    // Accept the row's own suggestion: an allow rule for this prefix, and let this call run.
    const suggestionUsed = await click('[data-testid="approval-suggestion"]')
    const turnOneDone = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 1`)
    const markerWritten = await waitUntil(() => existsSync(markerFile), 10_000, 'approved marker')
    const ruleStored = await waitUntil(
      () => (store.readPermissionRules()[projectDir] ?? []).some((rule) => rule.kind === 'allow' && rule.ruleContent === 'touch'),
      10_000,
      'rule in the workspace store'
    )
    const ruleOnDisk = await waitUntil(
      () => existsSync(enginePermissionsFile) && readFileSync(enginePermissionsFile, 'utf8').includes('touch'),
      10_000,
      'engine permissions.json'
    )
    const engineRules = existsSync(enginePermissionsFile)
      ? (JSON.parse(readFileSync(enginePermissionsFile, 'utf8')) as { version: number; rules: Array<Record<string, unknown>> })
      : null
    const afterAllow = await probeDesk()
    await capture('phase-7-approval-allowed-light.png')

    // ── Turn 2: a second shell call is denied at the row → engine refusal, no folder ─
    // Verbose opens tool bodies, so the refusal text the engine returned is on screen.
    const pickedVerbose = await pickChipOption('Verbose', 'Verbose')
    const verboseOn = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-verbose') === 'verbose'`)
    const sentDeny = await typeAndSend('Make a folder')
    const secondRow = await waitFor(
      `document.querySelectorAll('[data-block="approval"][data-pending="true"]').length === 1 && document.querySelectorAll('[data-block="footer"]').length === 1`
    )
    const deniedClicked = await clickApprovalButton('Deny')
    const turnTwoDone = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 2`)
    const refusalShown = await waitFor(
      `Array.from(document.querySelectorAll('[data-block="tool"]')).some((node) => node.textContent.includes('User denied'))`,
      10_000
    )
    const folderNotCreated = !existsSync(deniedFolder)
    const blockedLogged = await waitUntil(() => store.readBlocked().length >= 1, 10_000, 'blocked log entry')
    const blockedEntry = store.readBlocked()[0] ?? null
    const afterDeny = await probeDesk()
    await capture('phase-7-approval-denied-light.png')

    // ── Plan only: read-only badge, plan card, and a mutation refused at dispatch ───
    const pickedPlan = await pickChipOption('Permission', 'Plan only')
    const readOnlyShown = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-read-only') === 'true'`)
    const sentPlan = await typeAndSend('Plan the gate')
    const planCard = await waitFor(`document.querySelectorAll('[data-block="plan"]').length === 1`)
    const turnThreeDone = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 3`)
    const withPlan = await probeDesk()
    await capture('phase-7-plan-card-light.png')

    const sentRefusal = await typeAndSend('Touch a file anyway')
    const turnFourDone = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 4`)
    const planRefused = await waitFor(
      `Array.from(document.querySelectorAll('[data-block="tool"]')).some((node) => node.textContent.includes('Plan mode'))`,
      10_000
    )
    const afterPlanRefusal = await probeDesk()
    const planFileNotCreated = !existsSync(planFile)
    await capture('phase-7-plan-readonly-light.png')

    // ── Permissions sheet: the rule, the blocked log, and clearing it ──────────────
    const chipOpened = await click('.vc-chip[aria-label="Rules"]')
    const popoverOpen = await waitFor(`document.querySelector('[data-testid="permissions-popover"]') !== null`)
    const openedFromPopover = await click('[data-testid="permissions-open-sheet"]')
    const sheetOpen = await waitFor(`document.querySelector('[data-testid="permissions-sheet"]') !== null`)
    const rulesTab = await probeSheet()
    await capture('phase-7-permissions-rules-light.png')
    await click('[data-testid="permissions-tab-blocked"]')
    const blockedTab = await waitFor(`document.querySelectorAll('[data-testid^="blocked-b-"]').length >= 1`)
    const blockedView = await probeSheet()
    nativeTheme.themeSource = 'dark'
    await run(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`)
    await capture('phase-7-permissions-blocked-dark.png')
    nativeTheme.themeSource = 'light'
    await click('[data-testid="blocked-clear"]')
    const clearedInStore = await waitUntil(() => store.readBlocked().length === 0, 8_000, 'blocked log cleared')
    const afterClear = await probeSheet()
    await click('[data-testid="permissions-tab-rules"]')
    await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    const sheetClosed = await waitFor(`document.querySelector('[data-testid="permissions-sheet"]') === null`)

    const checks: Array<[string, boolean]> = [
      ['loaded', loaded],
      ['bound', bound],
      ['deskReady', deskReady],
      ['desk ready', fresh.status === 'ready'],
      ['approve-for-me default', fresh.permissionChip === 'Approve for me'],
      ['permission menu opens from input card', permissionMenuOpenClick && permissionMenuOpen],
      ['permission menu has Unsloth rows + Plan', permissionMenuRows],
      ['permission menu shows sandbox enabled', permissionMenuSandboxShown],
      ['sandbox can be disabled directly from permission menu', sandboxOffFromMenu && sandboxOffReady],
      ['sandbox can be re-enabled from permission menu', sandboxOnFromMenu && sandboxOnReady],
      ['Bypass permissions asks for confirmation', fullConfirmShown],
      ['Bypass permissions selected', fullSelected],
      ['Bypass permissions turns sandbox off', fullSandboxOff && fullReady],
      ['leaving Bypass permissions restores Ask for approval', askRestored],
      ['leaving Bypass permissions restores sandbox', sandboxRestored && askReady],
      ['not read-only at start', fresh.readOnly === 'false'],
      ['sentAsk', sentAsk],
      ['pendingRow', pendingRow],
      ['one pending row', pending.pendingApprovals === 1],
      ['approval title', pending.approvalTitle !== null],
      ['approval names run_shell', pending.approvalTitle!.includes('run_shell')],
      ['four decision buttons', pending.approvalButtons.length === 4],
      ['allow once button', pending.approvalButtons.includes('Allow once')],
      ['never allow button', pending.approvalButtons.includes('Never allow')],
      ['rule suggestion', (pending.approvalSuggestion ?? '').includes('touch')],
      ['nothing ran while pending', nothingRanYet],
      ['turn blocked while pending', blockedTurn],
      ['suggestionUsed', suggestionUsed],
      ['turnOneDone', turnOneDone],
      ['markerWritten', markerWritten],
      ['ruleStored', ruleStored],
      ['ruleOnDisk', ruleOnDisk],
      ['engine file version 1', engineRules?.version === 1],
      ['engine file has a rule', (engineRules?.rules.length ?? 0) >= 1],
      ['desk reports one rule', afterAllow.rules === '1'],
      ['rules chip counts one', afterAllow.rulesChip === '1'],
      ['row settled', afterAllow.pendingApprovals === 0],
      ['turn one finished', afterAllow.footers === 1],
      ['reply after allow', afterAllow.assistants.some((line) => line.includes('Created the marker.'))],
      ['pickedVerbose', pickedVerbose],
      ['verboseOn', verboseOn],
      ['sentDeny', sentDeny],
      ['secondRow', secondRow],
      ['deniedClicked', deniedClicked],
      ['turnTwoDone', turnTwoDone],
      ['refusalShown', refusalShown],
      ['folderNotCreated', folderNotCreated],
      ['blockedLogged', blockedLogged],
      ['blocked entry exists', blockedEntry !== null],
      ['blocked entry tool', blockedEntry?.tool === 'run_shell'],
      ['blocked entry subject', blockedEntry?.subject.includes('mkdir') === true],
      ['blocked entry outcome', blockedEntry?.outcome === 'ask_denied'],
      ['denied row is red', afterDeny.toolErrors.some((line) => line.includes('User denied'))],
      ['no pending row after deny', afterDeny.pendingApprovals === 0],
      ['pickedPlan', pickedPlan],
      ['readOnlyShown', readOnlyShown],
      ['sentPlan', sentPlan],
      ['planCard', planCard],
      ['turnThreeDone', turnThreeDone],
      ['one plan card', withPlan.planCards === 1],
      ['plan goal', (withPlan.planTitle ?? '').includes('Prove the Phase 7 gate')],
      ['plan progress', (withPlan.planProgress ?? '').includes('0/3 complete')],
      ['plan steps', withPlan.planSteps.length === 3],
      ['plan mode badge', withPlan.readOnly === 'true'],
      ['sentRefusal', sentRefusal],
      ['turnFourDone', turnFourDone],
      ['planRefused', planRefused],
      ['planFileNotCreated', planFileNotCreated],
      ['plan refusal is red', afterPlanRefusal.toolErrors.some((line) => line.includes('Plan mode'))],
      ['plan refusal asked nothing', afterPlanRefusal.pendingApprovals === 0],
      ['chipOpened', chipOpened],
      ['basic permissions popover', popoverOpen],
      ['advanced sheet opened from popover', openedFromPopover],
      ['sheetOpen', sheetOpen],
      ['sheet mounted', rulesTab.open],
      ['one rule row', rulesTab.rules.length === 1],
      ['rule row text', rulesTab.rules[0]?.includes('touch') === true],
      ['blockedTab', blockedTab],
      ['blocked row visible', blockedView.blocked.length >= 1],
      ['blocked row subject', blockedView.blocked.some((entry) => entry.subject.includes('mkdir'))],
      ['clearedInStore', clearedInStore],
      ['blocked list cleared', afterClear.blocked.length === 0],
      ['sheetClosed', sheetClosed],
    ]
    const failures = checks.filter(([, passed]) => !passed).map(([label]) => label)
    const ok = failures.length === 0
    console.log(
      `VIBECODE2_SMOKE permissions ${JSON.stringify({
        fresh: { status: fresh.status, permissionChip: fresh.permissionChip },
        permissionMenu: {
          open: permissionMenuOpen,
          rows: permissionMenuRows,
          sandbox: {
            off: sandboxOffFromMenu && sandboxOffReady,
            on: sandboxOnFromMenu && sandboxOnReady
          },
          full: {
            confirm: fullConfirmShown,
            selected: fullSelected,
            sandboxOff: fullSandboxOff && fullReady,
            restoredAsk: askRestored,
            restoredSandbox: sandboxRestored && askReady
          }
        },
        pending: {
          title: pending.approvalTitle,
          buttons: pending.approvalButtons,
          suggestion: pending.approvalSuggestion,
          blockedTurn
        },
        afterAllow: { rules: afterAllow.rules, chip: afterAllow.rulesChip, footers: afterAllow.footers },
        engineRules,
        blockedEntry,
        steps: {
          pickedVerbose,
          verboseOn,
          readOnlyShown,
          planRefused,
          chipOpened,
          sheetOpen,
          blockedTab,
          clearedInStore,
          sheetClosed,
          suggestionUsed,
          refusalShown,
          secondRow,
          deniedClicked,
          turnOneDone,
          turnTwoDone,
          turnThreeDone,
          turnFourDone
        },
        afterPlanRefusal: {
          pendingApprovals: afterPlanRefusal.pendingApprovals,
          toolErrors: afterPlanRefusal.toolErrors,
          toolStates: afterPlanRefusal.toolStates,
          toolTexts: afterPlanRefusal.toolTexts
        },
        afterDeny: { pendingApprovals: afterDeny.pendingApprovals, toolErrors: afterDeny.toolErrors, toolStates: afterDeny.toolStates },
        plan: { title: withPlan.planTitle, progress: withPlan.planProgress, steps: withPlan.planSteps, readOnly: withPlan.readOnly },
        rulesTab,
        blockedView,
        afterClear
      })}`
    )
    console.log(`VIBECODE2_SMOKE permissions ${ok ? 'PASS' : `FAIL — ${failures.join('; ')}`}`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    app.exit(1)
  }
}
