import { useEffect, useState } from 'react'
import { api } from '../lib/sync/api'
import { listDirty } from '../lib/sync/localCache'
import {
  INITIAL_WATCH, NO_OUTAGE, nextWatchStep, stalledReleaseUrl, trackOutage, UPDATE_RELOAD_KEY,
  type Outage, type WatchState,
} from '../lib/core/updateReload'

/**
 * Keeps this tab on the running build of the desktop app: through an update's
 * restart it keeps asking, and once the new version answers it reloads. See
 * `lib/core/updateReload.ts`. Stops after the first answer on a build that cannot
 * update itself (hosted, dev).
 *
 * Returns the release page to offer when the app has not come back from an
 * install (see `trackOutage`), else null.
 */
export function useUpdateReload(): string | null {
  const [stalledUrl, setStalledUrl] = useState<string | null>(null)

  useEffect(() => {
    let state: WatchState = INITIAL_WATCH
    let outage: Outage = NO_OUTAGE
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    let inFlight = false

    const run = async () => {
      if (stopped || inFlight) return
      inFlight = true
      clearTimeout(timer)
      const probe = await api.updateProbe()
      inFlight = false
      if (stopped) return
      const now = Date.now()
      outage = trackOutage(outage, probe, state.armed, now)
      setStalledUrl(stalledReleaseUrl(outage, now))
      const step = nextWatchStep(state, probe, listDirty().length > 0)
      if (step.action === 'stop') { stopped = true; return }
      if (step.action === 'reload') {
        stopped = true
        try { sessionStorage.setItem(UPDATE_RELOAD_KEY, String(Date.now())) } catch { /* private mode */ }
        window.location.reload()
        return
      }
      state = step.state
      timer = setTimeout(() => { void run() }, step.delayMs)
    }

    // Coming back to the tab is exactly when a finished update should show.
    const onVisible = () => { if (document.visibilityState === 'visible') void run() }

    void run()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  return stalledUrl
}
