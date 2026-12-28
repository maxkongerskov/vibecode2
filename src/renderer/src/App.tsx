import { useEffect, useState } from 'react'
import { KitchenSink } from '@modules/design-system'

function useHashRoute(): string {
  const [hash, setHash] = useState(() => window.location.hash.replace(/^#\/?/, ''))
  useEffect(() => {
    const onChange = () => setHash(window.location.hash.replace(/^#\/?/, ''))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return hash
}

// Phase 2: the kitchen-sink route (#/kitchen) is the gate surface. Phase 3 replaces
// the empty stage with the transcript gallery and then the app shell.
export function App() {
  const route = useHashRoute()
  if (route === 'kitchen') return <KitchenSink />
  return <div className="vc-titlebar-drag" aria-hidden="true" />
}
