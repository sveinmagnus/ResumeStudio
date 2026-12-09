/**
 * The open tab follows the desktop app through an update and reloads itself
 * onto the new version, so the person comes back to the same window, updated,
 * instead of a stale page beside a freshly opened one.
 *
 * Pure decisions only: `store/useUpdateReload` owns the timer and the reload.
 * The server half is `updateRuntime.waitForClient` — the relaunched launcher
 * opens a browser only when no tab checks in, and a poll here IS the check-in.
 */

import type { UpdateStatus } from './api'

/** What one ask of `/api/update/status` came back as. */
export type UpdateProbe =
  | { kind: 'status'; status: UpdateStatus }
  /** No answer at all: the app is restarting (or was quit). */
  | { kind: 'down' }
  | { kind: 'unauthorized' }

export interface WatchState {
  /** The build this page was loaded from; null until the first answer. */
  loadedBuild: string | null
  /** An install is under way, so the restart is imminent. */
  armed: boolean
}

export type WatchStep =
  | { action: 'reload' }
  | { action: 'stop' }
  | { action: 'poll'; delayMs: number; state: WatchState }

/**
 * Fast enough to check in well inside the launcher's wait (15 s) even when a
 * background tab's timers are slowed to once a second.
 */
export const FAST_POLL_MS = 1_500
/** Quiet rate: still notices an install started from the tray before it ends. */
export const SLOW_POLL_MS = 5_000

export const INITIAL_WATCH: WatchState = { loadedBuild: null, armed: false }

/**
 * Both halves, because a development build keeps its semver while its label
 * (`Dev-<commit>`) changes, and a release changes both.
 */
export function buildKey(status: Pick<UpdateStatus, 'currentVersion' | 'versionLabel'>): string {
  return `${status.currentVersion}|${status.versionLabel}`
}

/**
 * The next move after one probe. Never reloads over unsynced edits — the
 * persistence layer drains them once the server is back, and the reload
 * follows on a later poll; reloading first would raise the unsaved-work prompt
 * on a page nobody is looking at.
 */
export function nextWatchStep(
  state: WatchState,
  probe: UpdateProbe,
  hasUnsyncedEdits: boolean,
): WatchStep {
  if (probe.kind === 'unauthorized') return { action: 'poll', delayMs: SLOW_POLL_MS, state }
  if (probe.kind === 'down') {
    return { action: 'poll', delayMs: state.armed ? FAST_POLL_MS : SLOW_POLL_MS, state }
  }
  const { status } = probe
  // A hosted server and the dev server never update themselves.
  if (!status.supported) return { action: 'stop' }
  const build = buildKey(status)
  if (state.loadedBuild != null && build !== state.loadedBuild) {
    return hasUnsyncedEdits
      ? { action: 'poll', delayMs: FAST_POLL_MS, state }
      : { action: 'reload' }
  }
  const armed = status.state === 'downloading' || status.state === 'applying'
  return {
    action: 'poll',
    delayMs: armed ? FAST_POLL_MS : SLOW_POLL_MS,
    state: { loadedBuild: build, armed },
  }
}

/**
 * Marks a reload this module caused, for `swRegister`: the reloaded page
 * already runs the new build, so the new service worker that installs next is
 * swapped in silently instead of offering a "newer version — reload" prompt
 * for code that is already on screen.
 */
export const UPDATE_RELOAD_KEY = 'resumestudio:update-reload'

/** How long that mark is honoured; a stale one must not swap a worker unasked. */
export const UPDATE_RELOAD_TTL_MS = 60_000

export function isFreshUpdateReload(stamp: string | null, now: number): boolean {
  if (!stamp) return false
  const at = Number(stamp)
  return Number.isFinite(at) && now - at >= 0 && now - at < UPDATE_RELOAD_TTL_MS
}
