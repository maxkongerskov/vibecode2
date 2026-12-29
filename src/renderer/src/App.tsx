import { useEffect, useState } from 'react'
import { KitchenSink } from '@modules/design-system'
import { InstrumentStage } from '@modules/instrument'
import { DeskView, parseDeskQuery } from '@modules/session'
import { Gallery, type Verbosity } from '@modules/transcript'
import { galleryFixtures } from './gallery-fixtures'
import { WorkspaceShell } from './shell/WorkspaceShell'
import { UxStage } from './ux-stage'

function useHashRoute(): string {
  const [hash, setHash] = useState(() => window.location.hash.replace(/^#\/?/, ''))
  useEffect(() => {
    const onChange = () => setHash(window.location.hash.replace(/^#\/?/, ''))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return hash
}

function readVerbosity(value: string | null): Verbosity | undefined {
  return value === 'quiet' || value === 'standard' || value === 'verbose' ? value : undefined
}

// Gate routes: #/kitchen (Phase 2 primitives), #/gallery (Phase 3 transcript),
// #/instrument (Phase 4 HUD + state line), #/desk (Phase 5 composer + modes + model
// picker over the live sidecar, still reachable for its gate). #/empty keeps the blank
// Phase-0 window probe. Everything else opens the Phase-6 app shell.
export function App() {
  const route = useHashRoute()
  const [path, query = ''] = route.split('?')
  const params = new URLSearchParams(query)

  if (path === 'kitchen') return <KitchenSink />

  if (path === 'gallery') {
    return (
      <Gallery
        fixtures={galleryFixtures}
        initialFixture={params.get('fixture') ?? undefined}
        initialVerbosity={readVerbosity(params.get('verbose'))}
        initialFocus={params.get('focus') === 'on'}
      />
    )
  }

  if (path === 'instrument') {
    const atParam = params.get('at')
    const fixture = params.get('fixture') ?? undefined
    const initial =
      fixture !== undefined && atParam !== null
        ? {
            fixture,
            at: Number(atParam) || 0,
            cancel: params.get('cancel') === '1',
            stepMs: Number(params.get('step')) || undefined
          }
        : undefined
    return (
      <InstrumentStage
        fixtures={galleryFixtures}
        model="mock-coder-7b · 8K"
        contextLength={8192}
        initial={initial}
        initialFixture={fixture}
        paceMs={Number(params.get('pace')) || undefined}
        verbose={readVerbosity(params.get('verbose'))}
        focus={params.get('focus') === 'on'}
      />
    )
  }

  if (path === 'desk') {
    const config = parseDeskQuery(params)
    if (config) {
      return (
        <DeskView
          projectRoot={config.projectRoot}
          backend={config.backend}
          modelId={config.modelId}
          resetModes={config.resetModes}
        />
      )
    }
  }

  if (path === 'ux') return <UxStage />

  if (path === 'empty') return <div className="vc-titlebar-drag" aria-hidden="true" />

  return <WorkspaceShell />
}
