// Phase-5 gate, run by `npm run smoke:modes`: open #/desk against the real sidecar
// (through preload → IPC → EngineHost) and a scripted OpenAI-compatible mock backend
// served from this process. Then drive the composer's chips through the rendered UI:
//
//   Think      → the NEXT turn's /v1/chat/completions body carries the new effort
//   Permission → Plan only refuses a mutating shell call at dispatch (no approval,
//                file never created); Ask first turns the next one into an approval
//                row that blocks until Deny, then settles denied
//   Verbose/Focus → change rendering only — zero engine commands
//   Model / connection test → /v1/models menu + re-probe
//
// Screenshots land in docs/evidence/phase-5-*.png; exits 0 only if every assertion holds.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EngineCommand } from '@modules/engine-bridge'
import { startMockModel, type MockReply } from '../../tests/helpers/mock-model'

export interface DeskSmokeOptions {
  /** Every validated engine command the renderer sent (recorded in engine-ipc). */
  commands: EngineCommand[]
}

interface DeskSnapshot {
  status: string | null
  error: string | null
  notice: string | null
  focus: string | null
  verbose: string | null
  model: string | null
  permission: string | null
  appliedPermission: string | null
  appliedEffort: string | null
  thinking: string | null
  modelLabel: string | null
  connection: string | null
  connectionState: string | null
  phase: string | null
  thinkValue: string | null
  verboseValue: string | null
  permissionValue: string | null
  focusPressed: string | null
  transcriptVerbosity: string | null
  transcriptFocus: string | null
  rows: number
  footers: number
  tools: number
  toolErrors: number
  toolErrorText: string | null
  approvals: Array<{ pending: string | null; decision: string | null; text: string }>
  hudCompact: string | null
  inputDisabled: boolean | null
}

interface MenuSnapshot {
  title: string | null
  items: Array<{ label: string; description: string; selected: boolean }>
}

const SHELL_TOUCH = (file: string, id: string): MockReply => ({
  chunks: [
    { toolCall: { id, name: 'run_shell', arguments: JSON.stringify({ command: `touch ${file}` }) } },
    { finish: 'tool_calls' }
  ]
})

function textReply(content: string, usage: { prompt: number; completion: number }): MockReply {
  return { chunks: [{ content }, { finish: 'stop' }, { usage }] }
}

export async function runModesSmoke(win: BrowserWindow, options: DeskSmokeOptions): Promise<void> {
  const projectRoot = mkdtempSync(join(tmpdir(), 'vibecode2-desk-smoke-'))
  const cleanupProject = (): void => rmSync(projectRoot, { recursive: true, force: true })
  let mock: Awaited<ReturnType<typeof startMockModel>> | null = null
  try {
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    writeFileSync(join(projectRoot, 'hello.txt'), 'hello from the smoke project\n')

    const script: MockReply[] = [
      textReply('Ready when you are.', { prompt: 40, completion: 5 }),
      textReply('Thinking a little harder now.', { prompt: 52, completion: 6 }),
      SHELL_TOUCH('PLAN_SHOULD_NOT_RUN', 'call_plan'),
      textReply('I cannot write files in Plan only mode.', { prompt: 60, completion: 8 }),
      SHELL_TOUCH('BUILD_ASK', 'call_build'),
      textReply('Stopped at the approval row.', { prompt: 70, completion: 9 })
    ]
    mock = await startMockModel('qwen3-8k', script)
    const mockModel = mock

    const run = async <T>(source: string): Promise<T> => (await win.webContents.executeJavaScript(source)) as T
    const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
    const waitUntil = async (predicate: () => boolean, timeoutMs = 20_000, label = 'condition'): Promise<boolean> => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (predicate()) return true
        await sleep(20)
      }
      console.error(`VIBECODE2_SMOKE desk timed out waiting for ${label}`)
      return false
    }
    const waitFor = (expression: string, timeoutMs = 20_000): Promise<boolean> =>
      run<boolean>(`(async () => {
        const deadline = Date.now() + ${timeoutMs}
        while (Date.now() < deadline) {
          try { if (${expression}) return true } catch {}
          await new Promise((resolve) => setTimeout(resolve, 25))
        }
        return false
      })()`)

    const probe = (): Promise<DeskSnapshot> =>
      run<DeskSnapshot>(`(() => {
        const desk = document.querySelector('[data-testid="desk"]')
        const attr = (selector, name) => { const node = document.querySelector(selector); return node ? node.getAttribute(name) : null }
        const text = (selector) => { const node = document.querySelector(selector); return node ? node.textContent.replace(/\\s+/g, ' ').trim() : null }
        const transcript = document.querySelector('[data-testid="transcript"]')
        const input = document.querySelector('[data-testid="composer-input"]')
        return {
          status: desk ? desk.getAttribute('data-status') : null,
          error: text('[data-testid="desk-error"]'),
          notice: text('[data-testid="desk-notice"]'),
          focus: desk ? desk.getAttribute('data-focus') : null,
          verbose: desk ? desk.getAttribute('data-verbose') : null,
          model: desk ? desk.getAttribute('data-model') : null,
          permission: desk ? desk.getAttribute('data-permission') : null,
          appliedPermission: desk ? desk.getAttribute('data-applied-permission') : null,
          appliedEffort: desk ? desk.getAttribute('data-applied-effort') : null,
          thinking: desk ? desk.getAttribute('data-thinking') : null,
          modelLabel: text('[data-testid="desk-model-label"]'),
          connection: text('[data-testid="connection-status"]'),
          connectionState: attr('[data-testid="connection-status"]', 'data-state'),
          phase: attr('[data-testid="state-line"]', 'data-phase'),
          thinkValue: text('.vc-chip[aria-label="Think"] .vc-chip__value'),
          verboseValue: text('.vc-chip[aria-label="Verbose"] .vc-chip__value'),
          permissionValue: text('.vc-chip[aria-label="Permission"] .vc-chip__value'),
          focusPressed: attr('.vc-chip[aria-label="Focus"]', 'aria-pressed'),
          transcriptVerbosity: transcript ? transcript.getAttribute('data-verbosity') : null,
          transcriptFocus: transcript ? transcript.getAttribute('data-focus') : null,
          rows: document.querySelectorAll('.vc-transcript__inner > *').length,
          footers: document.querySelectorAll('[data-block="footer"]').length,
          tools: document.querySelectorAll('[data-block="tool"]').length,
          toolErrors: document.querySelectorAll('[data-block="tool"][data-state="error"]').length,
          toolErrorText: (text('[data-block="tool"][data-state="error"]') || '').slice(0, 200),
          approvals: Array.from(document.querySelectorAll('[data-block="approval"]')).map((node) => ({
            pending: node.getAttribute('data-pending'),
            decision: node.getAttribute('data-decision'),
            text: node.textContent.replace(/\\s+/g, ' ').trim().slice(0, 160)
          })),
          hudCompact: attr('[data-testid="hud-pill"]', 'data-compact'),
          inputDisabled: input ? input.disabled : null
        }
      })()`)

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

    const pickOption = (chipLabel: string, optionLabel: string): Promise<boolean> =>
      run<boolean>(`(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
        const chip = Array.from(document.querySelectorAll('.vc-chip')).find((node) => node.getAttribute('aria-label') === ${JSON.stringify(chipLabel)})
        if (!chip) return false
        chip.click()
        await nextFrame()
        const item = Array.from(document.querySelectorAll('.vc-menu__item')).find((node) => {
          const label = node.querySelector('.vc-menu__item-label')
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

    const openModelMenu = (): Promise<MenuSnapshot> =>
      run<MenuSnapshot>(`(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
        const chip = document.querySelector('.vc-chip[aria-label="Model"]')
        if (!chip) return { title: null, items: [] }
        chip.click()
        await nextFrame()
        const menu = document.querySelector('.vc-menu')
        return {
          title: menu ? menu.querySelector('.vc-menu__title')?.textContent.trim() ?? null : null,
          items: Array.from(document.querySelectorAll('.vc-menu__item')).map((item) => ({
            label: item.querySelector('.vc-menu__item-label')?.textContent.trim() ?? '',
            description: item.querySelector('.vc-menu__item-desc')?.textContent.trim() ?? '',
            selected: item.getAttribute('aria-selected') === 'true'
          }))
        }
      })()`)

    const closeModelMenuByPicking = (): Promise<boolean> =>
      run<boolean>(`(async () => {
        const item = document.querySelector('.vc-menu__item')
        if (!item) return false
        item.click()
        await new Promise((resolve) => requestAnimationFrame(resolve))
        return document.querySelector('.vc-menu') === null
      })()`)

    const denyPendingApproval = (): Promise<boolean> =>
      run<boolean>(`(async () => {
        const row = document.querySelector('[data-block="approval"][data-pending="true"]')
        if (!row) return false
        const button = Array.from(row.querySelectorAll('button')).find((node) => node.textContent.trim() === 'Deny')
        if (!button) return false
        button.click()
        return true
      })()`)

    const bodyEffort = (index: number): string | null => {
      const request = mockModel.requests[index]
      if (!request) return null
      const body = request.body as { reasoning_effort?: unknown } | null
      return body && typeof body.reasoning_effort === 'string' ? body.reasoning_effort : null
    }

    // ── Load the live desk against the mock backend ──────────────────────────
    nativeTheme.themeSource = 'light'
    const query = new URLSearchParams({
      backend: 'custom',
      url: mockModel.url,
      project: projectRoot,
      model: 'qwen3-8k',
      reset: '1'
    }).toString()
    await run(`(async () => { location.hash = '#/desk?${query}' })()`)
    const reachedReady = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-status') === 'ready'`)
    const ready = await probe()
    if (!reachedReady) {
      console.log(`VIBECODE2_SMOKE desk not ready ${JSON.stringify(ready)}`)
    }
    await capture('phase-5-desk-ready-light.png')

    // ── Model picker: /v1/models menu with context + thinking ────────────────
    const menu = await openModelMenu()
    await capture('phase-5-desk-model-menu-light.png')
    const menuClosed = await closeModelMenuByPicking()
    // Everything counted here is what the *user's* actions sent. The desk also asks the engine
    // once for its catalog as soon as the session is ready, and polls background jobs while
    // live; those automatic requests are held out of these counts and asserted separately.
    const automaticCommand = (command: EngineCommand): boolean =>
      command.type === 'capabilities.inspect' || command.type === 'jobs.list'
    const userCommands = (): number =>
      options.commands.filter((command) => !automaticCommand(command)).length
    const commandsAfterMenu = userCommands()
    const probesBeforeTest = mockModel.modelProbes

    // ── Connection test: re-probe the backend's /v1/models ───────────────────
    await run(`document.querySelector('[data-testid="connection-test"]')?.click()`)
    const reprobed = await waitUntil(() => mockModel.modelProbes > probesBeforeTest, 10_000, 'connection test probe')
    const connectedAgain = await waitFor(`document.querySelector('[data-testid="connection-status"]')?.getAttribute('data-state') === 'ok'`)
    const afterTest = await probe()

    // ── Turn 0: baseline at the default effort (medium) ──────────────────────
    const sent0 = await typeAndSend('Hello')
    const done0 = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 1`)
    const afterTurn0 = await probe()
    const baselineEffort = bodyEffort(0)

    // ── Think chip: Medium → High; the NEXT turn's request carries "high" ──
    const pickedThink = await pickOption('Think', 'High')
    const thinkApplied = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-applied-effort') === 'high'`)
    const afterThink = await probe()
    const sent1 = await typeAndSend('Think harder')
    const done1 = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 2`)
    const afterTurn1 = await probe()
    const highEffort = bodyEffort(1)
    await capture('phase-5-desk-think-high-light.png')

    // ── Permission chip: Ask first → Plan only; mutating shell refused ───────
    const pickedPlan = await pickOption('Permission', 'Plan only')
    const planApplied = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-applied-permission') === 'plan'`)
    const sent2 = await typeAndSend('Create a file')
    const done2 = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 3`)
    const afterPlan = await probe()
    const planFileCreated = existsSync(join(projectRoot, 'PLAN_SHOULD_NOT_RUN'))
    const requestsAfterPlan = mockModel.requests.length
    const planEffort = bodyEffort(2)

    // ── Permission chip: Plan only → Ask first; next shell call awaits Deny ──
    const pickedBuild = await pickOption('Permission', 'Ask first')
    const buildApplied = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-applied-permission') === 'build'`)
    const sent3 = await typeAndSend('Create another file')
    const approvalShown = await waitFor(`document.querySelector('[data-block="approval"][data-pending="true"]') !== null`)
    const pending = await probe()
    const requestsWhileBlocked = mockModel.requests.length
    nativeTheme.themeSource = 'dark'
    await capture('phase-5-desk-approval-pending-dark.png')
    const denied = await denyPendingApproval()
    const done3 = await waitFor(`document.querySelectorAll('[data-block="footer"]').length === 4`)
    const settledDenied = await waitFor(`document.querySelector('[data-block="approval"][data-decision="deny"]') !== null`)
    const afterDeny = await probe()
    const buildFileCreated = existsSync(join(projectRoot, 'BUILD_ASK'))
    const requestsAfterDeny = mockModel.requests.length
    await capture('phase-5-desk-approval-denied-dark.png')

    // ── Verbose chip: Standard → Verbose. Rendering only: no engine command ──
    const commandsBeforeRender = userCommands()
    const pickedVerbose = await pickOption('Verbose', 'Verbose')
    const verboseApplied = await waitFor(
      `document.querySelector('[data-testid="transcript"]')?.getAttribute('data-verbosity') === 'verbose'`
    )
    const afterVerbose = await probe()
    await capture('phase-5-desk-verbose-dark.png')

    // ── Focus: folds tool cards + settled receipts, HUD collapses. Still zero commands ──
    await run(`document.querySelector('.vc-chip[aria-label="Focus"]')?.click()`)
    const focusApplied = await waitFor(`document.querySelector('[data-testid="desk"]')?.getAttribute('data-focus') === 'on'`)
    const afterFocus = await probe()
    await capture('phase-5-desk-focus-dark.png')
    const commandsAfterRender = userCommands()

    // The exact command stream the renderer sent: four sends, three engine-level mode
    // changes (Think High, Plan only, Ask first), one approval decision — and nothing
    // for the Model re-pick, the connection test, or the Verbose/Focus rendering changes.
    // The desk also asks the engine for its catalog once, as soon as the session is ready;
    // that one request is held out of the list and checked on its own.
    const catalogPings = options.commands.filter((command) => command.type === 'capabilities.inspect')
    const jobPolls = options.commands.filter((command) => command.type === 'jobs.list')
    const sent = options.commands.filter((command) => !automaticCommand(command))
    const commandTypes = sent.map((command) => command.type)
    const expectedCommands = [
      'user.message',
      'mode.set',
      'user.message',
      'mode.set',
      'user.message',
      'mode.set',
      'user.message',
      'approval.decision'
    ]
    const commandValues = sent
      .filter((command) => command.type === 'mode.set' || command.type === 'approval.decision')
      .map((command) => (command.type === 'mode.set' ? { ...command } : { decision: command.decision }))

    // Named so a failing run says which line broke instead of only `FAIL`.
    const checks: [string, boolean][] = [
      ['reached the ready desk', reachedReady],
      ['status ready', ready.status === 'ready'],
      ['thinking detected', ready.thinking === 'yes'],
      ['model qwen3-8k', ready.model === 'qwen3-8k' && ready.modelLabel === 'qwen3-8k'],
      ['effort applied medium', ready.appliedEffort === 'medium'],
      ['permission applied build', ready.appliedPermission === 'build'],
      ['chips read Med · Standard · Ask first',
        ready.thinkValue === 'Med' && ready.verboseValue === 'Standard' && ready.permissionValue === 'Ask first'],
      ['focus off, verbose standard, HUD full',
        ready.focusPressed === 'false' &&
          ready.transcriptVerbosity === 'standard' &&
          ready.hudCompact === 'false'],
      ['composer enabled', ready.inputDisabled === false],
      ['connection reads ok', ready.connectionState === 'ok' && ready.connection !== null],
      ['connection says 1 model', (ready.connection ?? '').includes('Connected · 1 model')],
      ['no error line', ready.error === null],
      ['model menu titled by the provider', menu.title === 'Models from the active provider'],
      ['model menu lists the probed model',
        menu.items.length === 1 &&
          menu.items[0]?.label === 'qwen3-8k' &&
          (menu.items[0]?.description ?? '').includes('Thinking') &&
          menu.items[0]?.selected === true],
      ['menu closed without a command', menuClosed === true && commandsAfterMenu === 0],
      ['Test connection re-probed', reprobed === true && connectedAgain === true],
      ['still ready after the probe', afterTest.connectionState === 'ok'],
      ['turn 1 sent and done', sent0 === true && done0 === true],
      ['turn 1 kept medium effort', baselineEffort === 'medium' && afterTurn0.appliedEffort === 'medium'],
      ['turn 1 footer', afterTurn0.phase === 'done' && afterTurn0.footers === 1],
      ['Think High picked and applied', pickedThink === true && thinkApplied === true],
      ['Think chip reads High', afterThink.thinkValue === 'High'],
      ['turn 2 sent and done', sent1 === true && done1 === true],
      ['turn 2 ran at high effort', highEffort === 'high'],
      ['turn 2 footer', afterTurn1.phase === 'done' && afterTurn1.footers === 2],
      ['Plan only picked and applied', pickedPlan === true && planApplied === true],
      ['turn 3 sent and settled', sent2 === true && done2 === true],
      ['plan refuses the write',
        afterPlan.appliedPermission === 'plan' &&
          afterPlan.permissionValue === 'Plan only' &&
          afterPlan.approvals.length === 0 &&
          afterPlan.toolErrors >= 1 &&
          planFileCreated === false],
      ['plan turn asked twice, kept effort', requestsAfterPlan === 4 && planEffort === 'high'],
      ['Ask first picked and applied', pickedBuild === true && buildApplied === true],
      ['turn 4 sent, approval pending', sent3 === true && approvalShown === true],
      ['approval row pending with one row',
        pending.approvals.length === 1 && pending.approvals[0]?.pending === 'true'],
      ['no second request while blocked', requestsWhileBlocked === 5],
      ['deny settled the row', denied === true && done3 === true && settledDenied === true],
      ['deny receipt reads deny', (afterDeny.approvals[0]?.decision ?? '') === 'deny'],
      ['turn ends after the deny', afterDeny.phase === 'done' && afterDeny.footers === 4],
      ['denied write never happened', buildFileCreated === false],
      ['one request after the deny', requestsAfterDeny === 6],
      ['Verbose applied', pickedVerbose === true && verboseApplied === true],
      ['Verbose opens the transcript',
        afterVerbose.verbose === 'verbose' &&
          afterVerbose.transcriptVerbosity === 'verbose' &&
          afterVerbose.hudCompact === 'false'],
      ['Focus applied', focusApplied === true && afterFocus.focus === 'on'],
      ['Focus folds and compacts',
        afterFocus.transcriptFocus === 'on' &&
          afterFocus.transcriptVerbosity === 'quiet' &&
          afterFocus.focusPressed === 'true' &&
          afterFocus.hudCompact === 'true'],
      ['Focus folds rows', afterFocus.rows < afterVerbose.rows],
      ['render-only changes sent nothing', commandsAfterRender === commandsBeforeRender],
      ['one capabilities ping', catalogPings.length === 1],
      ['background jobs polled', jobPolls.length >= 1],
      ['command types as expected', JSON.stringify(commandTypes) === JSON.stringify(expectedCommands)],
      [
        'command values as expected',
        JSON.stringify(commandValues) ===
          JSON.stringify([
            { type: 'mode.set', effort: 'high' },
            { type: 'mode.set', permission: 'plan' },
            { type: 'mode.set', permission: 'build' },
            { decision: 'deny' }
          ])
      ]
    ]
    const failures = checks.filter(([, passed]) => !passed).map(([name]) => name)
    const ok = failures.length === 0

    console.log(
      `VIBECODE2_SMOKE desk ${JSON.stringify({
        ready,
        menu,
        afterTest,
        turns: {
          baselineEffort,
          highEffort,
          planEffort,
          requestsAfterPlan,
          requestsWhileBlocked,
          requestsAfterDeny
        },
        afterPlan,
        pending,
        afterDeny,
        afterVerbose,
        afterFocus,
        commands: options.commands
      })}`
    )
    console.log(
      `VIBECODE2_SMOKE ${ok ? 'PASS' : `FAIL — ${failures.join('; ')}`} ${outDir}/phase-5-desk-*.png`
    )
    cleanupProject()
    await mockModel.close()
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    cleanupProject()
    if (mock) await mock.close().catch(() => undefined)
    app.exit(1)
  }
}
