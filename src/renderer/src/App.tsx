import { useEffect, useState } from 'react'
import { KitchenSink } from '@modules/design-system'
import { Gallery, type Verbosity } from '@modules/transcript'
import { galleryFixtures } from './gallery-fixtures'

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

// Gate routes: #/kitchen (Phase 2 primitives) and #/gallery (Phase 3 transcript).
// Phase 6 replaces the empty stage with the app shell.
export function App() {
  const route = useHashRoute()
  const [path, query = ''] = route.split('?')
  if (path === 'kitchen') return <KitchenSink />
  if (path === 'gallery') {
    const params = new URLSearchParams(query)
    return (
      <Gallery
        fixtures={galleryFixtures}
        initialFixture={params.get('fixture') ?? undefined}
        initialVerbosity={readVerbosity(params.get('verbose'))}
        initialFocus={params.get('focus') === 'on'}
      />
    )
  }
  return <div className="vc-titlebar-drag" aria-hidden="true" />
}
