// Phase-10 gate, run by `npm run smoke:ux`: a scripted multi-step turn (thinking → streamed
// prose with code/list/table → live plan card → tool call → hero approval → final answer)
// plays through the real transcript + instrument views on `#/ux`.
//   • live: no existing block is ever removed/re-mounted; one breathing caret settles to 0;
//     the thinking card shows live elapsed time then seals to "Thought for 3.2 s"; the plan
//     card progresses 0/3 → 3/3; tool state runs → ok; approval pending → settled once.
//   • reduced motion: every animation duration collapses and all content/counters still land.
//   • Quiet / Standard / Verbose × Focus on/off × Light / Dark captured at window resolution.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

interface UxShot {
  file: string
  query: string
  theme: 'light' | 'dark'
  verbosity: 'quiet' | 'standard' | 'verbose'
  focus: 'on' | 'off'
}

interface LiveProbe {
  done: string | null
  cursor: string | null
  total: string | null
  phase: string | null
  caret: number
  thinkingLabel: string | null
  planComplete: string | null
  planTotal: string | null
  approvalDecision: string | null
  toolStates: string[]
  footerText: string | null
  finalText: string
  innerWidth: number
  background: string
}

const PROBE = `(() => {
  const stage = document.querySelector('[data-testid="ux-stage"]')
  const norm = (v) => (v ?? '').replace(/\\s+/g, ' ').trim()
  const plan = document.querySelector('[data-testid="plan-card"]')
  const approval = document.querySelector('[data-block="approval"]')
  const footer = document.querySelector('[data-block="footer"]')
  const inner = document.querySelector('.vc-transcript__inner')
  const thinking = document.querySelector('[data-block="thinking"]')
  return {
    done: stage ? stage.getAttribute('data-done') : null,
    cursor: stage ? stage.getAttribute('data-cursor') : null,
    total: stage ? stage.getAttribute('data-total') : null,
    phase: stage ? stage.getAttribute('data-phase') : null,
    caret: document.querySelectorAll('.vc-prose--streaming').length,
    thinkingLabel: thinking ? norm(thinking.querySelector('.vc-thinking__label')?.textContent ?? thinking.textContent) : null,
    planComplete: plan ? plan.getAttribute('data-complete') : null,
    planTotal: plan ? plan.getAttribute('data-total') : null,
    approvalDecision: approval ? approval.getAttribute('data-decision') : null,
    toolStates: Array.from(document.querySelectorAll('[data-block="tool"]')).map((n) => n.getAttribute('data-state') ?? ''),
    footerText: footer ? norm(footer.textContent) : null,
    finalText: norm(document.querySelector('[data-testid="transcript"]')?.textContent ?? ''),
    innerWidth: inner ? Math.round(inner.getBoundingClientRect().width) : 0,
    background: getComputedStyle(document.body).backgroundColor
  }
})()`

const REDUCED_PROBE = `(() => {
  const tool = document.querySelector('[data-block="tool"]')
  const bar = document.querySelector('.vc-plan__bar-fill')
  const settled = document.querySelector('[data-block="approval"]')
  const stage = document.querySelector('[data-testid="ux-stage"]')
  const animations = document.getAnimations ? document.getAnimations() : []
  const finite = animations.filter((a) => {
    const timing = a.effect && a.effect.getComputedTiming()
    return timing && timing.iterations !== Infinity
  })
  const longest = finite.reduce((max, a) => {
    const timing = a.effect && a.effect.getComputedTiming()
    const duration = timing && typeof timing.duration === 'number' ? timing.duration : 0
    const delay = timing && typeof timing.delay === 'number' ? timing.delay : 0
    return Math.max(max, duration + delay)
  }, 0)
  return {
    toolAnimation: tool ? getComputedStyle(tool).animationDuration : null,
    toolAnimationName: tool ? getComputedStyle(tool).animationName : null,
    barTransitionProperty: bar ? getComputedStyle(bar).transitionProperty : null,
    barTransitionDuration: bar ? getComputedStyle(bar).transitionDuration : null,
    settledAnimation: settled ? getComputedStyle(settled).animationName : null,
    longestFiniteMs: longest,
    done: stage ? stage.getAttribute('data-done') : null,
    planComplete: document.querySelector('[data-testid="plan-card"]')?.getAttribute('data-complete') ?? null,
    footer: document.querySelector('[data-block="footer"]') ? true : false
  }
})()`

export async function runUxSmoke(win: BrowserWindow): Promise<void> {
  try {
    const outDir = process.env.VIBECODE2_SMOKE_OUT ?? join(process.cwd(), 'docs/evidence')
    await mkdir(outDir, { recursive: true })
    const run = async <T>(source: string): Promise<T> => (await win.webContents.executeJavaScript(source)) as T
    const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
    const waitFor = (expression: string, timeoutMs = 20_000): Promise<boolean> =>
      run<boolean>(`(async () => {
        const deadline = Date.now() + ${timeoutMs}
        while (Date.now() < deadline) {
          try { if (${expression}) return true } catch {}
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
        return false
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
          new Promise((resolve) => setTimeout(resolve, 700))
        ])
        await new Promise((resolve) => requestAnimationFrame(resolve))
      })()`)
    const capture = async (file: string): Promise<void> => {
      await settleAnimations()
      const image = await win.webContents.capturePage()
      await writeFile(join(outDir, file), image.toPNG())
    }
    const gotoUx = async (query: string, theme: 'light' | 'dark'): Promise<void> => {
      nativeTheme.themeSource = theme
      await run(`(async () => { location.hash = '#/ux?${query}' })()`)
      const loaded = new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
      win.webContents.reload()
      await loaded
      await waitFor(`document.querySelector('[data-testid="ux-stage"]') !== null`)
    }
    const probe = (): Promise<LiveProbe> => run<LiveProbe>(PROBE)

    // ── Live stream (dark theme): observe the whole choreography ─────────────────────
    await gotoUx('theme=dark&verbosity=standard&focus=off', 'dark')
    await run(`(() => {
      const root = document.querySelector('.vc-transcript__inner')
      const seen = new WeakSet()
      window.__uxObs = { removed: 0, remounted: 0, added: 0 }
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1) continue
            window.__uxObs.added += 1
            if (seen.has(node)) window.__uxObs.remounted += 1
            else seen.add(node)
          }
          for (const node of record.removedNodes) {
            if (node.nodeType === 1) window.__uxObs.removed += 1
          }
        }
      })
      observer.observe(root, { childList: true })
      window.__uxObs.observer = observer
    })()`)
    const playClicked = await run<boolean>(
      `(() => { const button = document.querySelector('[data-testid="ux-play"]'); if (!button) return false; button.click(); return true })()`
    )
    // Wait for the first block, then observe every direct child from there on: a removed or
    // re-added block node means React remounted an existing row mid-turn.
    await waitFor(`document.querySelector('[data-testid="transcript"] [data-block]') !== null`, 5_000)
    await run(`(() => {
      const root = document.querySelector('.vc-transcript__inner')
      const seen = new WeakSet()
      window.__uxObs = { removed: 0, remounted: 0, added: 0 }
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1) continue
            window.__uxObs.added += 1
            if (seen.has(node)) window.__uxObs.remounted += 1
            else seen.add(node)
          }
          for (const node of record.removedNodes) {
            if (node.nodeType === 1) window.__uxObs.removed += 1
          }
        }
      })
      observer.observe(root, { childList: true })
      window.__uxObs.observer = observer
    })()`)
    const seenStates = {
      thinkingStreaming: false,
      thinkingLiveElapsed: false,
      sealedThought: false,
      caret: false,
      plans: new Set<string>(),
      approvalPending: false,
      approvalSettled: false,
      toolRunning: false,
      toolOk: false
    }
    const deadline = Date.now() + 15_000
    let finished = false
    while (Date.now() < deadline) {
      const snapshot = await run<{
        done: string | null
        thinkingStreaming: boolean
        liveElapsed: string | null
        thinkingLabel: string | null
        caret: number
        plan: string | null
        approvalPending: string | null
        approvalDecision: string | null
        toolStates: string[]
      }>(`(() => {
        const stage = document.querySelector('[data-testid="ux-stage"]')
        const thinking = document.querySelector('[data-block="thinking"]')
        const plan = document.querySelector('[data-testid="plan-card"]')
        const approval = document.querySelector('[data-block="approval"]')
        const elapsed = document.querySelector('[data-testid="thinking-elapsed"]')
        return {
          done: stage ? stage.getAttribute('data-done') : null,
          thinkingStreaming: thinking ? thinking.getAttribute('data-streaming') === 'true' : false,
          liveElapsed: elapsed ? elapsed.textContent : null,
          thinkingLabel: thinking ? (thinking.querySelector('.vc-thinking__label')?.textContent ?? null) : null,
          caret: document.querySelectorAll('.vc-prose--streaming').length,
          plan: plan ? (plan.getAttribute('data-complete') ?? '') + '/' + (plan.getAttribute('data-total') ?? '') : null,
          approvalPending: approval ? approval.getAttribute('data-pending') : null,
          approvalDecision: approval ? approval.getAttribute('data-decision') : null,
          toolStates: Array.from(document.querySelectorAll('[data-block="tool"]')).map((n) => n.getAttribute('data-state') ?? '')
        }
      })()`)
      if (snapshot.thinkingStreaming) {
        seenStates.thinkingStreaming = true
        if (snapshot.liveElapsed && snapshot.liveElapsed.length > 0) seenStates.thinkingLiveElapsed = true
      }
      if ((snapshot.thinkingLabel ?? '').startsWith('Thought for ')) seenStates.sealedThought = true
      if (snapshot.caret === 1) seenStates.caret = true
      if (snapshot.plan) seenStates.plans.add(snapshot.plan)
      if (snapshot.approvalPending === 'true') seenStates.approvalPending = true
      if (snapshot.approvalDecision && snapshot.approvalDecision !== 'pending') seenStates.approvalSettled = true
      if (snapshot.toolStates.some((state) => state === 'running')) seenStates.toolRunning = true
      if (snapshot.toolStates.some((state) => state === 'ok')) seenStates.toolOk = true
      if (snapshot.done === 'true') {
        finished = true
        break
      }
      await sleep(16)
    }
    const live = await probe()
    const observer = await run<{ added: number; removed: number; remounted: number }>(`(() => {
      const obs = window.__uxObs
      if (obs && obs.observer) obs.observer.disconnect()
      return { added: obs?.added ?? -1, removed: obs?.removed ?? -1, remounted: obs?.remounted ?? -1 }
    })()`)
    await capture('phase-10-ux-live-dark.png')

    // ── View-mode / theme snapshots at window resolution ─────────────────────────────
    const shots: UxShot[] = [
      { file: 'phase-10-ux-standard-light.png', query: 'snapshot=1&theme=light&verbosity=standard&focus=off', theme: 'light', verbosity: 'standard', focus: 'off' },
      { file: 'phase-10-ux-standard-dark.png', query: 'snapshot=1&theme=dark&verbosity=standard&focus=off', theme: 'dark', verbosity: 'standard', focus: 'off' },
      { file: 'phase-10-ux-quiet-light.png', query: 'snapshot=1&theme=light&verbosity=quiet&focus=off', theme: 'light', verbosity: 'quiet', focus: 'off' },
      { file: 'phase-10-ux-verbose-dark.png', query: 'snapshot=1&theme=dark&verbosity=verbose&focus=off', theme: 'dark', verbosity: 'verbose', focus: 'off' },
      { file: 'phase-10-ux-focus-light.png', query: 'snapshot=1&theme=light&verbosity=verbose&focus=on', theme: 'light', verbosity: 'quiet', focus: 'on' },
      { file: 'phase-10-ux-focus-dark.png', query: 'snapshot=1&theme=dark&verbosity=verbose&focus=on', theme: 'dark', verbosity: 'quiet', focus: 'on' }
    ]
    const shotReports: Array<Record<string, unknown>> = []
    for (const shot of shots) {
      await gotoUx(shot.query, shot.theme)
      const state = await probe()
      const attrs = await run<{ verbosity: string | null; focus: string | null; tools: number; receipts: number; plan: string | null; approvals: number }>(
        `(() => {
          const transcript = document.querySelector('[data-testid="transcript"]')
          const plan = document.querySelector('[data-testid="plan-card"]')
          return {
            verbosity: transcript ? transcript.getAttribute('data-verbosity') : null,
            focus: transcript ? transcript.getAttribute('data-focus') : null,
            tools: document.querySelectorAll('.vc-tool').length,
            receipts: document.querySelectorAll('.vc-tool-receipt').length,
            plan: plan ? plan.getAttribute('data-complete') + '/' + plan.getAttribute('data-total') : null,
            approvals: document.querySelectorAll('[data-block="approval"]').length
          }
        })()`
      )
      await capture(shot.file)
      shotReports.push({ file: shot.file, ...attrs, width: state.innerWidth, background: state.background })
    }
    const standard = shotReports.find((entry) => entry.file === 'phase-10-ux-standard-light.png')
    const dark = shotReports.find((entry) => entry.file === 'phase-10-ux-standard-dark.png')
    const quiet = shotReports.find((entry) => entry.file === 'phase-10-ux-quiet-light.png')
    const verbose = shotReports.find((entry) => entry.file === 'phase-10-ux-verbose-dark.png')
    const focusLight = shotReports.find((entry) => entry.file === 'phase-10-ux-focus-light.png')

    // ── Reduced motion: emulate the media feature, prove collapse + content ───────────
    const debuggerApi = win.webContents.debugger
    let attached = false
    try {
      debuggerApi.attach('1.3')
      attached = true
    } catch {
      attached = false
    }
    let reduced: Record<string, unknown> = {}
    if (attached) {
      await debuggerApi.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
      })
      await gotoUx('snapshot=1&theme=light&verbosity=standard&focus=off', 'light')
      await settleAnimations()
      reduced = (await run(REDUCED_PROBE)) as Record<string, unknown>
      await capture('phase-10-ux-reduced-motion-light.png')
      await debuggerApi.sendCommand('Emulation.setEmulatedMedia', { features: [] })
      debuggerApi.detach()
    }

    const checks: [string, boolean][] = [
      ['Play clicked', playClicked],
      ['live stream finished', finished && live.done === 'true'],
      ['cursor reached the end', live.cursor === live.total],
      ['zero removed block nodes', observer.removed === 0],
      ['zero mid-turn block remounts', observer.remounted === 0],
      ['thinking streamed live', seenStates.thinkingStreaming],
      ['thinking showed live elapsed time', seenStates.thinkingLiveElapsed],
      ['thinking sealed to Thought for…', seenStates.sealedThought && (live.thinkingLabel ?? '').startsWith('Thought for ')],
      ['one breathing caret appeared during prose', seenStates.caret],
      ['caret settled to zero', live.caret === 0],
      ['plan progressed 0/3', seenStates.plans.has('0/3')],
      ['plan progressed 1/3', seenStates.plans.has('1/3')],
      ['plan progressed 2/3', seenStates.plans.has('2/3')],
      ['plan reached 3/3', live.planComplete === '3' && live.planTotal === '3'],
      ['approval was pending', seenStates.approvalPending],
      ['approval settled once', seenStates.approvalSettled && live.approvalDecision === 'once'],
      ['tool ran then resolved ok', seenStates.toolRunning && seenStates.toolOk],
      ['state line settled done', live.phase === 'done'],
      ['footer landed with tokens', (live.footerText ?? '').includes('tok/s') && (live.footerText ?? '').includes('420↑') && (live.footerText ?? '').includes('96↓')],
      ['final answer text landed', live.finalText.includes('desk is ready for your next turn')],
      ['code, list and table rendered', live.finalText.includes('requestAnimationFrame') && live.finalText.includes('Warm Instrument') && live.finalText.includes('Approvals')],
      ['standard light shot is standard', standard?.verbosity === 'standard' && standard?.focus === 'off'],
      ['dark theme differs from light', dark?.background !== standard?.background],
      ['quiet collapses tool cards to receipts', quiet?.verbosity === 'quiet' && Number(quiet?.tools) === 0 && Number(quiet?.receipts) === 1],
      ['verbose opens tool rows', verbose?.verbosity === 'verbose' && Number(verbose?.tools) >= 1],
      ['focus forces quiet and narrows the column', focusLight?.verbosity === 'quiet' && focusLight?.focus === 'on' && Number(focusLight?.width) <= Number(standard?.width)],
      ['plan present in every view', shotReports.every((entry) => entry.plan === '3/3')],
      ['approval present in every non-focus view', shotReports.filter((entry) => !String(entry.file).includes('focus')).every((entry) => Number(entry.approvals) >= 1)],
      ['reduced motion emulation attached', attached],
      ['reduced motion collapses tool animation', attached && (String(reduced.toolAnimation) === '0s' || String(reduced.toolAnimation).startsWith('0.001s')) && String(reduced.toolAnimationName) === 'none'],
      ['reduced motion folds transitions to opacity', attached && String(reduced.barTransitionProperty).includes('opacity')],
      ['reduced motion longest finite animation is instant', attached && Number(reduced.longestFiniteMs) <= 120],
      ['reduced motion keeps content and counters', attached && reduced.done === 'true' && reduced.planComplete === '3' && reduced.footer === true]
    ]
    const failures = checks.filter(([, passed]) => !passed).map(([name]) => name)
    const ok = failures.length === 0
    console.log(
      `VIBECODE2_SMOKE ux ${JSON.stringify({
        live,
        observer,
        seenStates: { ...seenStates, plans: [...seenStates.plans] },
        shots: shotReports,
        reduced,
        checks: checks.length
      })}`
    )
    console.log(`VIBECODE2_SMOKE ${ok ? 'PASS' : `FAIL — ${failures.join('; ')}`} ${outDir}/phase-10-ux-*.png`)
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('VIBECODE2_SMOKE FAIL', error)
    app.exit(1)
  }
}
