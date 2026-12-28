// DeskView — the live gate stage for Phase 5 (#/desk). Composes the real transcript,
// state line, HUD pill and Composer over one DeskController: the composer's chips drive
// the engine's modes, the model picker lists the local backend's /v1/models, and every
// protocol event flows through the transcript + instrument reducers.
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { BackendConfig } from '@modules/protocol'
import { Composer } from '@modules/composer'
import { HudPill, StateLine, isInstrumentActive } from '@modules/instrument'
import { viewOptions } from '@modules/modes'
import { Transcript } from '@modules/transcript'
import { DeskController, activeModel, capabilityOf, modelLabel, type DeskControllerOptions } from './controller'
import { backendLabel } from './defaults'

export interface DeskViewProps {
  projectRoot: string
  backend: BackendConfig
  modelId?: string
  resetModes?: boolean
  /** undefined → window bridge (null outside Electron); null → no engine. */
  bridge?: DeskControllerOptions['bridge']
  storage?: DeskControllerOptions['storage']
  now?: () => number
  title?: string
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
  backend,
  modelId,
  resetModes,
  bridge,
  storage,
  now,
  title = 'New session'
}: DeskViewProps) {
  const [controller] = useState(
    () =>
      new DeskController({
        bridge,
        storage: storage === undefined ? (typeof window !== 'undefined' ? window.localStorage : null) : storage,
        now
      })
  )
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    void controller.connect({ projectRoot, backend, modelId, resetModes })
    // Primitives only: callers may rebuild the backend object every render.
  }, [controller, projectRoot, backend.kind, backend.baseURL, modelId, resetModes])

  const busy = isInstrumentActive(state.instrument)
  const nowMs = useLiveClock(busy)
  const model = activeModel(state)
  const capability = capabilityOf(state)
  const displayModel = model ? modelLabel(model) : undefined
  const ready = state.status === 'ready'
  const view = viewOptions(state.modes)

  const submit = (text: string): void => {
    void controller.send(text).then((result) => {
      if (result.ok) setDraft((current) => (current.trim() === text.trim() ? '' : current))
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
        <span className="vc-desk__title">{title}</span>
        {displayModel ? <span className="vc-desk__model" data-testid="desk-model-label">{displayModel}</span> : null}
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
            void controller.answer(questionId, answer)
          }}
          onDecideApproval={(requestId, decision) => {
            void controller.approve(requestId, decision)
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
            onClearQueue={() => controller.clearQueue()}
            busy={busy}
            onStop={() => {
              void controller.stop()
            }}
            modes={state.modes}
            onModesChange={(next) => controller.updateModes(next)}
            capability={capability}
            models={state.models}
            activeModelId={state.activeModelId}
            onPickModel={(id) => {
              void controller.chooseModel(id)
            }}
            connection={state.connection}
            onTestConnection={() => {
              void controller.refreshModels()
            }}
            disabled={!ready}
          />
          <span className="vc-desk__hint" data-testid="desk-hint">
            Phase 5 gate · live desk · local models only
          </span>
        </div>
      </div>
    </div>
  )
}
