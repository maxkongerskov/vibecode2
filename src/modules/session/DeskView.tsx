// DeskView — the live desk: real transcript, state line, HUD pill and Composer over one
// DeskController. The composer's chips drive the engine's modes, the model picker lists
// the local backend's /v1/models, and every protocol event flows through the transcript +
// instrument reducers. Phase 6 lets the shell hand in its own controller (so checkpoints
// persist to VibeCode2's store), a session-title node, the worktree chip and a restored
// transcript; the legacy #/desk gate route still builds its own controller.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { BackendConfig } from '@modules/protocol'
import { Composer } from '@modules/composer'
import { HudPill, StateLine, isInstrumentActive } from '@modules/instrument'
import { viewOptions } from '@modules/modes'
import { Transcript } from '@modules/transcript'
import { DeskController, activeModel, capabilityOf, modelLabel, type DeskControllerOptions } from './controller'
import { backendLabel } from './defaults'

export interface DeskWorktreeView {
  branch: string
  base?: string
  onReview(): void
}

export interface DeskRestore {
  blocks: unknown[]
}

export interface DeskViewProps {
  /** Where the sidecar runs: the session worktree when isolated, else the project folder. */
  projectRoot: string
  /** Per-project mode memory key (the bound folder); defaults to projectRoot. */
  modesKey?: string
  backend: BackendConfig
  modelId?: string
  resetModes?: boolean
  /** Stored transcript to show immediately (relaunch restore). */
  restore?: DeskRestore
  /** undefined → window bridge (null outside Electron); null → no engine. */
  bridge?: DeskControllerOptions['bridge']
  storage?: DeskControllerOptions['storage']
  now?: () => number
  /** Shell-owned controller; DeskView creates its own when omitted (legacy gate route). */
  controller?: DeskController
  /** Session title node (the shell wraps it in the title menu). */
  title?: ReactNode
  /** Worktree chip on the composer row; clicking it opens the review sheet. */
  worktree?: DeskWorktreeView | null
  hint?: ReactNode
  /** Called after a message is accepted (the shell titles an untitled chat from it). */
  onFirstMessage?(text: string): void
}

function useLiveClock(active: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [active])
  return nowMs
}

export function DeskView({
  projectRoot,
  modesKey,
  backend,
  modelId,
  resetModes,
  restore,
  bridge,
  storage,
  now,
  controller,
  title = 'New session',
  worktree = null,
  hint = 'Phase 5 gate · live desk · local models only',
  onFirstMessage
}: DeskViewProps) {
  const [owned] = useState(
    () =>
      controller ??
      new DeskController({
        bridge,
        storage: storage === undefined ? (typeof window !== 'undefined' ? window.localStorage : null) : storage,
        now
      })
  )
  const ctrl = controller ?? owned
  const state = useSyncExternalStore(ctrl.subscribe, ctrl.getSnapshot, ctrl.getSnapshot)
  const [draft, setDraft] = useState('')
  const rootRef = useRef<string | null>(null)
  const restoreRef = useRef<unknown[] | undefined>(restore?.blocks)
  const firstMessageRef = useRef(onFirstMessage)
  firstMessageRef.current = onFirstMessage

  useEffect(() => {
    const changedRoot = rootRef.current !== null && rootRef.current !== projectRoot
    rootRef.current = projectRoot
    const pendingRestore = restoreRef.current
    restoreRef.current = undefined
    if (changedRoot) {
      // The session moved into (or out of) its worktree: reconnect on the new folder
      // but keep the conversation that is on screen.
      void ctrl.connect({ projectRoot, modesKey, backend, modelId, resetModes, preserveTranscript: true })
      return
    }
    void ctrl.connect({
      projectRoot,
      modesKey,
      backend,
      modelId,
      resetModes,
      ...(pendingRestore ? { restoreBlocks: pendingRestore } : {})
    })
    // Primitives only: callers may rebuild the backend object every render.
  }, [ctrl, projectRoot, modesKey, backend.kind, backend.baseURL, modelId, resetModes])

  const busy = isInstrumentActive(state.instrument)
  const nowMs = useLiveClock(busy)
  const model = activeModel(state)
  const capability = capabilityOf(state)
  const displayModel = model ? modelLabel(model) : undefined
  const ready = state.status === 'ready'
  const view = viewOptions(state.modes)

  const submit = (text: string): void => {
    void ctrl.send(text).then((result) => {
      if (result.ok) {
        setDraft((current) => (current.trim() === text.trim() ? '' : current))
        firstMessageRef.current?.(text)
      }
    })
  }

  return (
    <div
      className="vc-desk"
      data-testid="desk"
      data-status={state.status}
      data-focus={state.modes.focus ? 'on' : 'off'}
      data-model={state.activeModelId ?? ''}
      data-verbose={state.modes.verbose}
      data-permission={state.modes.permission}
      data-applied-permission={state.appliedModes.permission}
      data-applied-effort={state.appliedModes.effort ?? 'none'}
      data-thinking={state.thinkingSupported ? 'yes' : 'no'}
    >
      <header className="vc-desk__bar">
        <span className="vc-desk__title" data-testid="desk-title">
          {title}
        </span>
        {displayModel ? (
          <span className="vc-desk__model" data-testid="desk-model-label">
            {displayModel}
          </span>
        ) : null}
        {state.backend ? <span className="vc-desk__backend">{backendLabel(state.backend.kind)}</span> : null}
        <span className="vc-desk__spacer" />
        {ready ? <HudPill state={state.instrument} nowMs={nowMs} compact={state.modes.focus} /> : null}
      </header>
      <div className="vc-desk__main">
        {state.status === 'error' ? (
          <div className="vc-desk__error" data-testid="desk-error" role="alert">
            {state.error ?? 'The session could not be opened.'}
          </div>
        ) : null}
        <Transcript
          state={state.transcript}
          view={view}
          follow
          modelName={displayModel}
          empty={
            state.status === 'connecting'
              ? 'Connecting to your local backend…'
              : state.status === 'error'
                ? 'The session could not be opened.'
                : state.status === 'idle'
                  ? 'No session is open.'
                  : 'Ask, plan, or paste a diff — your model runs on this machine.'
          }
          onAnswer={(questionId, answer) => {
            void ctrl.answer(questionId, answer)
          }}
          onDecideApproval={(requestId, decision) => {
            void ctrl.approve(requestId, decision)
          }}
        />
        <div className="vc-desk__dock">
          {state.lastError ? (
            <div className="vc-desk__notice" data-testid="desk-notice" role="status">
              {state.lastError}
            </div>
          ) : null}
          <StateLine state={state.instrument} nowMs={nowMs} />
          <Composer
            value={draft}
            onChange={setDraft}
            onSubmit={submit}
            onQueue={submit}
            queued={state.queued}
            onClearQueue={() => ctrl.clearQueue()}
            busy={busy}
            onStop={() => {
              void ctrl.stop()
            }}
            modes={state.modes}
            onModesChange={(next) => ctrl.updateModes(next)}
            capability={capability}
            models={state.models}
            activeModelId={state.activeModelId}
            onPickModel={(id) => {
              void ctrl.chooseModel(id)
            }}
            connection={state.connection}
            onTestConnection={() => {
              void ctrl.refreshModels()
            }}
            worktree={worktree}
            disabled={!ready}
          />
          <span className="vc-desk__hint" data-testid="desk-hint">
            {hint}
          </span>
        </div>
      </div>
    </div>
  )
}
