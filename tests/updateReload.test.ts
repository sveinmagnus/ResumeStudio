import { describe, it, expect } from 'vitest'
import {
  nextWatchStep, buildKey, isFreshUpdateReload, INITIAL_WATCH,
  FAST_POLL_MS, SLOW_POLL_MS, UPDATE_RELOAD_TTL_MS, type UpdateProbe, type WatchState,
} from '../src/lib/updateReload'
import type { UpdateStatus } from '../src/lib/api'

function status(over: Partial<UpdateStatus> = {}): UpdateProbe {
  return {
    kind: 'status',
    status: {
      supported: true, state: 'idle', currentVersion: '1.2.14', versionLabel: 'v1.2.14',
      latestVersion: null, updateAvailable: false, downloadable: false, installVersion: null,
      progress: 0, lastCheckedAt: null, notes: '', htmlUrl: null, error: null,
      ...over,
    },
  }
}

const loaded: WatchState = { loadedBuild: buildKey({ currentVersion: '1.2.14', versionLabel: 'v1.2.14' }), armed: false }

describe('nextWatchStep', () => {
  it('stops on a build that cannot update itself (hosted, dev)', () => {
    expect(nextWatchStep(INITIAL_WATCH, status({ supported: false }), false)).toEqual({ action: 'stop' })
  })

  it('remembers the build on the first answer and polls quietly', () => {
    const step = nextWatchStep(INITIAL_WATCH, status(), false)
    expect(step).toEqual({ action: 'poll', delayMs: SLOW_POLL_MS, state: loaded })
  })

  it('never reloads on the first answer, whatever it says', () => {
    expect(nextWatchStep(INITIAL_WATCH, status({ currentVersion: '9.9.9' }), false).action).toBe('poll')
  })

  it('arms and polls fast while an install downloads or applies', () => {
    for (const state of ['downloading', 'applying'] as const) {
      const step = nextWatchStep(loaded, status({ state }), false)
      expect(step).toEqual({ action: 'poll', delayMs: FAST_POLL_MS, state: { ...loaded, armed: true } })
    }
  })

  it('keeps polling fast through the restart once armed, slowly otherwise', () => {
    const armed = { ...loaded, armed: true }
    expect(nextWatchStep(armed, { kind: 'down' }, false)).toEqual({ action: 'poll', delayMs: FAST_POLL_MS, state: armed })
    expect(nextWatchStep(loaded, { kind: 'down' }, false)).toEqual({ action: 'poll', delayMs: SLOW_POLL_MS, state: loaded })
  })

  it('reloads when a different build answers', () => {
    expect(nextWatchStep(loaded, status({ currentVersion: '1.2.15', versionLabel: 'v1.2.15' }), false))
      .toEqual({ action: 'reload' })
  })

  it('treats a new dev label on the same semver as a new build', () => {
    const dev = { loadedBuild: buildKey({ currentVersion: '1.2.14', versionLabel: 'Dev-aaa' }), armed: false }
    expect(nextWatchStep(dev, status({ versionLabel: 'Dev-bbb' }), false)).toEqual({ action: 'reload' })
  })

  it('does not reload over unsynced edits; waits for them to drain', () => {
    const next = status({ currentVersion: '1.2.15', versionLabel: 'v1.2.15' })
    expect(nextWatchStep(loaded, next, true)).toEqual({ action: 'poll', delayMs: FAST_POLL_MS, state: loaded })
    expect(nextWatchStep(loaded, next, false)).toEqual({ action: 'reload' })
  })

  it('does not reload when the same build comes back (a plain restart)', () => {
    expect(nextWatchStep({ ...loaded, armed: true }, status(), false).action).toBe('poll')
  })

  it('keeps waiting through a sign-in wall', () => {
    expect(nextWatchStep(loaded, { kind: 'unauthorized' }, false))
      .toEqual({ action: 'poll', delayMs: SLOW_POLL_MS, state: loaded })
  })
})

describe('isFreshUpdateReload', () => {
  const now = 1_000_000
  it('honours a recent mark only', () => {
    expect(isFreshUpdateReload(String(now - 1_000), now)).toBe(true)
    expect(isFreshUpdateReload(String(now - UPDATE_RELOAD_TTL_MS), now)).toBe(false)
    expect(isFreshUpdateReload(String(now + 5_000), now)).toBe(false)
  })
  it('rejects absent and malformed marks', () => {
    expect(isFreshUpdateReload(null, now)).toBe(false)
    expect(isFreshUpdateReload('', now)).toBe(false)
    expect(isFreshUpdateReload('soon', now)).toBe(false)
  })
})
