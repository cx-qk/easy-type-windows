import { useState, useEffect, useCallback } from 'react'

export type Route = 'home' | 'settings' | 'history' | 'dictionary' | 'upgrade' | 'account'

export function parseHash(): Route {
  const hash = window.location.hash.replace('#/', '')
  if (hash === 'history' || hash === 'dictionary' || hash === 'upgrade' || hash === 'account')
    return hash
  if (hash === 'settings') return 'settings'
  if (hash.startsWith('settings?')) {
    const pane = new URLSearchParams(hash.slice('settings?'.length)).get('pane')
    return pane === 'dictionary' ? 'dictionary' : 'settings'
  }
  return 'home'
}

export function useRoute() {
  const [route, setRoute] = useState<Route>(parseHash)

  useEffect(() => {
    const onHashChange = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const navigate = useCallback((r: Route) => {
    window.location.hash = r === 'home' ? '#/' : `#/${r}`
  }, [])

  return { route, navigate }
}
