/**
 * Resume persistence orchestration — boot load + auto-save for one resume.
 *
 * The hook is parameterised by `resumeId` (read from the URL by the caller).
 * Mounting a new id loads it; navigating away unmounts and ejects the store.
 *
 * Owns the timing-sensitive effects and refs:
 *   1. Boot load — prefer the server, fall back to the per-id local cache.
 *   2. Local-cache write — 250 ms debounce after a mutation, plus a synchronous
 *      write on pagehide so the last quarter-second is not the one lost.
 *   3. Server save — 1 s debounce, ONE request in flight at a time. A mutation
 *      during a save waits for it and is sent next; aborting the running PUT
 *      instead (as this once did) let it land on the server unacknowledged, and
 *      the next save then conflicted with itself.
 *   4. A refused save (409) is routed by the pure `decideConflict`
 *      (lib/sync/syncEngine.ts): our own lost write, a clean three-way merge, or
 *      a question for the user, which `resolveConflictDocument` then answers per
 *      contested value.
 *   5. A failed save retries on its own with backoff; a 413 never does.
 *
 * See .claude/skills/store-and-persistence.md for the full sequence.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from './useStore'
import {
  api,
  canWriteResume,
  UnauthorizedError,
  NotFoundError,
  ConflictError,
  ServerError,
  isAbortError,
  type MeInfo,
  type ResumeMeta,
} from '../lib/sync/api'
import type { ResumeStore, RegistryEntry } from '../../shared/types'
import { type SaveState } from './saveState'
import { loadPending, savePending, clearPending, listDirty, clearAllCaches } from '../lib/sync/localCache'
import { forgetAdvisorRuns } from './useAdvisors'
import { subscribeOnline, recheckConnectivity, isOnline, type Connectivity } from '../lib/sync/connectivity'
import {
  decideBoot, selectDrainTargets, decideConflict, resolveConflictDocument, retryDelayMs, isRetryableStatus,
  type BootAction,
} from '../lib/sync/syncEngine'
import { deepEqual, type MergeConflict } from '../lib/sync/threeWayMerge'
import { navigate } from '../lib/core/router'
import { watchSortPrefs } from '../lib/editor/sortPrefs'
import { adoptServerSort, pushSortChanges, watchSortChanges } from './sortSync'

export type AppLoad = 'loading' | 'auth' | 'ready' | 'not-found'

/**
 * How often the editor checks whether its resume's server copy advanced under
 * it (a background sync merging another device's edits). Cheap metadata-only
 * request; slow enough to be near-free, fast enough to notice within ~half a
 * minute of a sync landing.
 */
const REMOTE_POLL_MS = 20_000

/**
 * Flush one resume's queued edits **without** loading it into the editor — used
 * to drain *non-active* dirty resumes (on reconnect, or on an online boot). A
 * 409 is left dirty on purpose: the conflict surfaces with the diff modal when
 * the user next opens that resume. Other failures keep it queued for the next
 * attempt. Never throws.
 */
export async function backgroundFlush(id: string): Promise<void> {
  const pending = loadPending(id)
  if (!pending?.dirty) return
  try {
    await api.saveResume(
      id,
      pending.data,
      { primary_locale: pending.locales.primary, secondary_locale: pending.locales.secondary },
      pending.base_version,
    )
    clearPending(id)
  } catch (err) {
    // A conflict keeps the pending record: it is resolved on the next open.
    if (err instanceof ConflictError) return
    // 404 is terminal, and means one of two things: the resume was deleted, or
    // it is a colleague's that this account may read but never write (the
    // server refuses that as "not found" so a member cannot enumerate ids).
    // Neither ever becomes writable by waiting, so keeping the record would
    // retry it on every reconnect for as long as the browser profile lives.
    if (err instanceof NotFoundError) { clearPending(id); return }
    // network/server error → leave queued for the next drain
  }
}

/** The other side of a conflict — the live server state, for diff + resolve. */
export interface ConflictState {
  data: ResumeStore
  meta: { version: number; primary_locale: string; secondary_locale: string | null }
  /**
   * The values both sides changed differently, when a three-way merge was
   * possible. Empty array is impossible here (a clean merge never reaches the
   * modal); `null` means we had no base document to merge against — a reload
   * mid-edit, or edits queued offline from a previous session — so the modal
   * falls back to a whole-document diff.
   */
  conflicts: MergeConflict[] | null
}

/** Why the last save failed, when the user needs more than "Save failed". */
export interface SaveError {
  message: string
  /** False when sending the same document again cannot work (a 413). */
  retryable: boolean
}

export interface ResumePersistence {
  loadState: AppLoad
  saveState: SaveState
  cacheSavedAt: string | null
  /** Number of resumes with unsynced (dirty) edits — for the unsynced badge. */
  unsyncedCount: number
  /**
   * Non-null when the last save was refused because the server copy changed
   * elsewhere. Holds the server's current state so the editor can show a
   * keep/discard + diff resolution. Until resolved, auto-save is
   * paused and the local edits are kept (not discarded).
   */
  conflict: ConflictState | null
  /**
   * Resolve an active conflict. With a merge base, the choice decides ONLY the
   * contested values: `keep` takes ours, `discard` takes theirs, and every
   * uncontested edit from both sides survives either way. Without a base (the
   * whole-document fallback) `keep` overwrites the server with the local
   * document and `discard` takes the server copy. Both resume auto-save.
   */
  resolveConflict: (choice: 'keep' | 'discard') => void
  /** Re-run the pending server save (Retry button in SaveStatus). */
  retry: () => void
  /** Detail for the 'error' state; null when there is nothing to add. */
  saveError: SaveError | null
  /**
   * True when the last local-queue write failed (browser storage full): the
   * newest edits exist only in this tab until the server save lands.
   */
  localBackupFailed: boolean
  /**
   * True when the open resume's server copy advanced past what this editor
   * holds while we have NO unsynced local edits — i.e. a background sync merged
   * newer data from another device (see the desktop BackupWatcher). Distinct
   * from `conflict`, which is for the case where WE also have local edits.
   * Cleared by `reloadFromServer` (or by a save that re-syncs us).
   */
  remoteUpdate: boolean
  /** Discard nothing, re-load the newer server copy into the editor. */
  reloadFromServer: () => void
  /**
   * Store a token and try to load with it. Resolves on success (and flips
   * loadState to 'ready'); rejects with the underlying error so the caller
   * can map it to a user-facing message. Clears the bad token on 401.
   */
  submitToken: (token: string) => Promise<void>
}

export function useResumePersistence(resumeId: string): ResumePersistence {
  // Actions are stable references (created once in the store), so selecting
  // them here doesn't subscribe this hook to re-renders.
  const loadStore = useStore((s) => s.loadStore)
  const replaceData = useStore((s) => s.replaceData)
  const unloadStore = useStore((s) => s.unloadStore)
  const reconcileRegistry = useStore((s) => s.reconcileRegistry)
  const setCurrentResumeId = useStore((s) => s.setCurrentResumeId)
  const setReadOnly = useStore((s) => s.setReadOnly)
  const hasData = useStore((s) => s.hasData)
  const mutationCount = useStore((s) => s.mutationCount)

  const [loadState, setLoadState] = useState<AppLoad>('loading')
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [cacheSavedAt, setCacheSavedAt] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [unsyncedCount, setUnsyncedCount] = useState(0)
  const [remoteUpdate, setRemoteUpdate] = useState(false)
  const [saveError, setSaveError] = useState<SaveError | null>(null)
  const [localBackupFailed, setLocalBackupFailed] = useState(false)

  // "have we changed anything since the last successful save?" — both `data`
  // and `mutationCount` change together on a mutation, so the save effect
  // depends on `mutationCount` only and reads `data` via getState().
  const lastSavedMutation = useRef(0)
  // Only cancels a save when the editor leaves the resume (unmount or switch).
  // A newer edit never aborts a running save: see the header comment.
  const saveAbort = useRef<AbortController | null>(null)
  // The server version this client last saw — sent as the optimistic-
  // concurrency base on each save, advanced on every successful save.
  const baseVersion = useRef<number | undefined>(undefined)
  /**
   * The DOCUMENT at `baseVersion` — what our edits are derived from. Held so a
   * refused save can be three-way merged instead of thrown at the user as a
   * whole-document choice (see `lib/sync/threeWayMerge.ts`).
   *
   * In memory only, deliberately. The obvious alternative is to persist it
   * beside the queued edit, but a pending record already carries the whole
   * document including base64 images, and localStorage is capped around 5 MB per
   * origin — doubling it to buy a better modal is the wrong trade. Null means
   * "no base available" (offline edits from a previous session, or a reload
   * mid-conflict), and the conflict path degrades to what it did before.
   */
  const baseData = useRef<ResumeStore | null>(null)
  /** The base an open conflict was computed against, kept for its resolution. */
  const conflictBase = useRef<ResumeStore | null>(null)
  /**
   * Documents sent since `baseVersion` whose response never arrived (a network
   * error after the server may already have written). A 409 whose server copy
   * equals one of these is our own write coming back, not someone else's.
   */
  const unacknowledged = useRef<ResumeStore[]>([])
  const inFlight = useRef(false)
  // Set when the save debounce elapsed while a save was running, so the edit
  // behind it goes out as soon as that save answers.
  const resaveWanted = useRef(false)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const retryAttempt = useRef(0)
  /**
   * Bumped whenever the editor switches resume. A save that answers after the
   * switch belongs to the previous resume and must not touch this one's refs.
   */
  const generation = useRef(0)
  // While a conflict is unresolved we pause auto-save (read inside the effect
  // via the ref so each mutation re-check sees the current value).
  const conflictPaused = useRef(false)
  /**
   * The store's `readOnly` flag, mirrored where the save effects can read it
   * synchronously. They must not merely stop firing once React re-renders: the
   * boot decision and the flush both run before any render could happen.
   */
  const readOnly = useRef(false)

  /**
   * Adopt a server copy as the editor's new baseline: load it, take its
   * version as the concurrency base, and drop any queued local record.
   *
   * `loadStore` resets mutationCount, so `lastSavedMutation` must be reset to
   * match — otherwise the save effect sees a difference and fires a spurious
   * PUT. Getting that pairing wrong is silent, which is why the four call
   * sites (boot, reload, discard-conflict, re-auth) share one helper.
   */
  const adoptServerCopy = useCallback((
    data: ResumeStore,
    meta: { version: number; primary_locale: string; secondary_locale: string | null },
  ) => {
    loadStore(data, { primary: meta.primary_locale, secondary: meta.secondary_locale })
    baseVersion.current = meta.version
    // Read the store back rather than reusing `data`: loadStore migrates, so the
    // in-memory document can differ from what arrived, and a base that doesn't
    // match what we are editing would read every migrated field as an edit.
    baseData.current = useStore.getState().data
    unacknowledged.current = []
    lastSavedMutation.current = 0
    clearPending(resumeId)
    setCacheSavedAt(null)
    setLocalBackupFailed(false)
  }, [loadStore, resumeId])

  /** Edits in memory the server has not acknowledged (the queue may not hold them yet). */
  const hasUnsavedInMemory = useCallback((): boolean => {
    const st = useStore.getState()
    return !readOnly.current && st.hasData && st.mutationCount !== lastSavedMutation.current
  }, [])

  /**
   * Write the live document into the durable queue now. A failed write (quota)
   * is reported, never dressed up as a local save: the tab is then the only
   * place the newest edits exist.
   */
  const writeQueue = useCallback((): boolean => {
    const st = useStore.getState()
    const ok = savePending(resumeId, {
      data: st.data,
      locales: { primary: st.primaryLocale, secondary: st.secondaryLocale },
      base_version: baseVersion.current ?? 0,
      dirty: true,
    })
    setLocalBackupFailed(!ok)
    if (ok) setCacheSavedAt(new Date().toISOString())
    return ok
  }, [resumeId])

  const clearRetry = useCallback(() => {
    if (retryTimer.current) { clearTimeout(retryTimer.current); retryTimer.current = null }
  }, [])

  // The retry timer calls the save it belongs to; a ref breaks the cycle
  // between the two callbacks.
  const flushRef = useRef<() => Promise<void>>(() => Promise.resolve())

  /**
   * Try the save again after a failure nobody has to act on (a 5xx, a 429, a
   * network error while the server's health check still answers). Without this
   * nothing retried until the next keystroke: the connectivity probe drains
   * only on an offline→online transition, which never happens in those cases.
   */
  const scheduleRetry = useCallback(() => {
    if (retryTimer.current) return
    const gen = generation.current
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null
      if (gen !== generation.current || conflictPaused.current || readOnly.current) return
      // Offline is the reconnect drain's job; it fires when the server answers.
      if (!isOnline()) return
      void flushRef.current()
    }, retryDelayMs(retryAttempt.current++))
  }, [])

  const flushToServer = useCallback(async () => {
    if (readOnly.current) return
    if (inFlight.current) { resaveWanted.current = true; return }
    clearRetry()
    const gen = generation.current
    const st = useStore.getState()
    const snapshot = st.data
    const counterAtSend = st.mutationCount
    const locales = {
      primary_locale: st.primaryLocale,
      secondary_locale: st.secondaryLocale,
    }
    const abort = new AbortController()
    saveAbort.current = abort
    inFlight.current = true
    resaveWanted.current = false
    unacknowledged.current.push(snapshot)
    setSaveState('saving')
    // Whether an edit made during this save may go out the moment it answers.
    let caughtUp = false
    try {
      const res = await api.saveResume(
        resumeId, snapshot, locales, baseVersion.current, abort.signal,
      )
      if (gen !== generation.current) return
      baseVersion.current = res.version
      // What the server now holds is what our next edits are derived from.
      baseData.current = snapshot
      unacknowledged.current = []
      lastSavedMutation.current = counterAtSend
      retryAttempt.current = 0
      setSaveError(null)
      // We now hold the server's latest version, so any pending "updated
      // elsewhere" notice is stale.
      setRemoteUpdate(false)
      if (useStore.getState().mutationCount === counterAtSend) {
        clearPending(resumeId)
        setCacheSavedAt(null)
        setLocalBackupFailed(false)
        setSaveState('saved')
        setTimeout(() => setSaveState((s) => (s === 'saved' ? 'idle' : s)), 2000)
      } else {
        // Edited while the save was in flight. Clearing the queue here left
        // those edits in memory only, and the unsaved-work guard silent.
        // Re-queue them on the version just written; if that write fails, drop
        // the record rather than keep one whose content the server already has
        // under an older base.
        if (!writeQueue()) clearPending(resumeId)
        caughtUp = true
      }
    } catch (err) {
      if (isAbortError(err) || gen !== generation.current) return
      if (err instanceof UnauthorizedError) { setLoadState('auth'); return }
      if (err instanceof NotFoundError) {
        // Deleted server-side under us, or a resume this account may read but
        // not write (refused as "not found" so ids stay unenumerable). Either
        // way the queued copy can never be saved, so drop it rather than leave
        // a dirty record that every reconnect retries. Then send the user home.
        clearPending(resumeId)
        navigate('/', { replace: true })
        return
      }
      if (err instanceof ConflictError) {
        // The server copy moved on (another tab, another machine, the desktop
        // sync watcher — or our own write whose answer was lost). Merge against
        // the store as it is NOW: what was typed while this request was in
        // flight is part of "mine".
        const theirs = err.current.data
        const decision = decideConflict({
          base: baseData.current,
          mine: useStore.getState().data,
          theirs,
          unacknowledged: unacknowledged.current,
        })
        const version = err.current.meta.version
        unacknowledged.current = []
        switch (decision.kind) {
          case 'own-write': {
            // Our write landed; only its answer was lost. Take the version and
            // carry on — never a question for the user.
            baseVersion.current = version
            baseData.current = decision.base
            setSaveError(null)
            const live = useStore.getState()
            if (deepEqual(live.data, decision.base)) {
              lastSavedMutation.current = live.mutationCount
              clearPending(resumeId)
              setCacheSavedAt(null)
              setSaveState('saved')
              setTimeout(() => setSaveState((s) => (s === 'saved' ? 'idle' : s)), 2000)
            } else {
              lastSavedMutation.current = counterAtSend
              if (!writeQueue()) clearPending(resumeId)
              caughtUp = true
            }
            return
          }
          case 'merged':
            // Unambiguous. Adopt the reconciled document at the server's version
            // and let the ordinary save effect push it (replaceData bumps
            // mutationCount, which is what schedules that).
            //
            // replaceData, never loadStore: this is an in-app rewrite, so it must
            // reach auto-save (CLAUDE.md §7). As a rebase it also ends the undo
            // history: undoing past it would write the pre-merge document, minus
            // the other side's changes, at the server's new version.
            baseVersion.current = version
            baseData.current = theirs
            replaceData(decision.merged, { rebase: true })
            setSaveState('saving')
            return
          case 'ask':
            // Genuine overlap (or no base to merge against) — keep the local edits
            // (don't clear the cache) and pause auto-save until the user resolves.
            conflictPaused.current = true
            conflictBase.current = baseData.current
            setConflict({
              data: theirs,
              meta: {
                version,
                primary_locale: err.current.meta.primary_locale,
                secondary_locale: err.current.meta.secondary_locale,
              },
              conflicts: decision.conflicts,
            })
            setSaveState('conflict')
            return
        }
      }
      if (err instanceof ServerError) {
        console.error('Auto-save failed:', err)
        setSaveState('error')
        if (isRetryableStatus(err.status)) {
          setSaveError({ message: 'The server could not save just now. Trying again automatically.', retryable: true })
          scheduleRetry()
        } else {
          // A 413 (or another 4xx) refuses the same document every time; a
          // Retry button that cannot work is worse than none.
          setSaveError({ message: err.message, retryable: false })
        }
        return
      }
      // Anything else (a fetch TypeError) is almost certainly a network drop.
      // Distinguish a confirmed outage ('offline') from a transient blip while
      // we still believe we're online ('queued'). Either way the edit is safe in
      // the dirty pending record; recheck to drive the drain, and retry on our
      // own in case the probe keeps answering (no transition, so no drain).
      console.warn('Save failed; edit is queued locally:', err)
      setSaveState(isOnline() ? 'queued' : 'offline')
      recheckConnectivity()
      scheduleRetry()
    } finally {
      if (gen === generation.current) {
        inFlight.current = false
        const sendNow = caughtUp && resaveWanted.current && !conflictPaused.current && hasUnsavedInMemory()
        resaveWanted.current = false
        if (sendNow) void flushRef.current()
      }
    }
  }, [resumeId, replaceData, clearRetry, scheduleRetry, writeQueue, hasUnsavedInMemory])
  flushRef.current = flushToServer

  // ── Initial load: prefer server, fall back to per-id local cache ──────────
  useEffect(() => {
    generation.current++
    setLoadState('loading')
    setCurrentResumeId(resumeId)
    lastSavedMutation.current = 0
    baseVersion.current = undefined
    baseData.current = null
    conflictBase.current = null
    unacknowledged.current = []
    inFlight.current = false
    resaveWanted.current = false
    retryAttempt.current = 0
    clearRetry()
    conflictPaused.current = false
    readOnly.current = false
    setReadOnly(false)
    setConflict(null)
    setRemoteUpdate(false)
    setSaveError(null)
    setLocalBackupFailed(false)

    // Apply a boot decision (the *what* comes from the pure `decideBoot`; this
    // does the I/O). `res` is present for a server hit; `pending` for the
    // local-record branches.
    const applyBoot = (
      action: BootAction,
      res: { data: ResumeStore; meta: { version: number; primary_locale: string; secondary_locale: string | null } } | null,
      pending: ReturnType<typeof loadPending>,
    ) => {
      switch (action.kind) {
        case 'not-found':
          // Unknown id, or unreachable with nothing cached — back to the picker.
          setLoadState('not-found')
          return
        case 'load-server':
          // Also drops any clean local snapshot.
          adoptServerCopy(res!.data, res!.meta)
          setLoadState('ready')
          return
        case 'flush-local':
          // Unsynced offline edits win over the server copy: load them and push
          // with their base version (clean → syncs; stale → non-blocking conflict).
          //
          // `baseData` stays null here: the queued record holds OUR edits, not
          // the document they were derived from, and passing our own edits off
          // as the base would make the merge read every one of them as "nobody
          // changed this" and quietly discard them.
          loadStore(pending!.data, pending!.locales)
          baseVersion.current = pending!.base_version
          setCacheSavedAt(pending!.saved_at)
          setLoadState('ready')
          void flushToServer()
          return
        case 'offline-local':
          loadStore(pending!.data, pending!.locales)
          baseVersion.current = pending!.base_version
          setCacheSavedAt(pending!.saved_at)
          setSaveState('offline')
          setLoadState('ready')
          recheckConnectivity()
          return
      }
    }

    /**
     * Lock the editor when the loaded resume is somebody else's, shared with
     * the team: readable, never writable (`server/auth/access.ts`).
     *
     * Returns whether the resume is writable. Called BEFORE `applyBoot`,
     * because the boot decision itself has to change: a queued offline edit
     * would otherwise be flushed straight into a 404 and read as "this resume
     * was deleted" on a colleague's CV.
     */
    const applyWritability = (meta: ResumeMeta, me: MeInfo | null): boolean => {
      const writable = canWriteResume(meta, me)
      readOnly.current = !writable
      setReadOnly(!writable)
      return writable
    }

    // Fetch the instance registry alongside the resume so linked entries can be
    // reconciled to their shared canonical identity right after load. Guarded so
    // a registry failure never blocks the resume boot (falls back to stored
    // names). No-op for un-shared resumes (nothing links).
    //
    // The identity comes along for the same reason: whether this editor may
    // write has to be settled before the first save could fire. `api.me()`
    // memoizes, so this is one request per session, not one per resume.
    Promise.all([
      api.loadResume(resumeId),
      api.listRegistry().catch(() => [] as RegistryEntry[]),
      api.me(),
    ])
      .then(([res, registry, me]) => {
        const writable = res ? applyWritability(res.meta, me) : true
        const pending = res ? loadPending(resumeId) : null
        // A read-only resume always takes the server copy. Any queued record
        // for it is unsyncable, and `adoptServerCopy` drops it — leaving it
        // would keep a dirty entry that every reconnect retries forever.
        const action = writable
          ? decideBoot({ server: res ? 'hit' : 'not-found', pending })
          : ({ kind: 'load-server' } as const)
        applyBoot(action, res, pending)
        if (res) {
          // After applyBoot: loadStore restores the browser's copy, which the
          // server's record then replaces (see sortSync.ts).
          adoptServerSort(resumeId, res.section_sort, writable)
          // Overlays canonical names for display only — never writes.
          reconcileRegistry(registry)
          // Server reachable on boot — drain any OTHER resumes' queued edits
          // (e.g. left from a previous offline session). The active resume is
          // handled by applyBoot above.
          for (const { id } of listDirty()) if (id !== resumeId) void backgroundFlush(id)
        }
      })
      .catch((err: unknown) => {
        if (err instanceof UnauthorizedError) { setLoadState('auth'); return }
        console.warn('Could not reach server:', err)
        const pending = loadPending(resumeId)
        applyBoot(decideBoot({ server: 'unreachable', pending }), null, pending)
      })

    return () => {
      // Cancel any in-flight save and eject the resume so a quick switch
      // doesn't briefly show the old data under the new id.
      saveAbort.current?.abort()
      clearRetry()
      unloadStore()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- boot runs once per resumeId, by design
  }, [resumeId])

  // A sort picked in another tab reaches this one now, not at its next reload:
  // a tab still showing the old order invites "fixing" it by hand, which bakes
  // that order and switches the section to Custom.
  useEffect(
    () => watchSortPrefs(resumeId, (prefs) => useStore.getState().adoptSortPrefs(prefs)),
    [resumeId],
  )
  // ...and every sort change is stored with the resume on the server, so it
  // holds at any address the app is opened from and on other machines.
  useEffect(() => watchSortChanges(resumeId), [resumeId])

  // ── Queue write: short debounce so we don't stringify per keystroke. Marks
  //    the record dirty (unsynced) with the base version it was derived from,
  //    so a crash/outage leaves a durable, drainable copy.
  useEffect(() => {
    if (!hasData || mutationCount === 0) return
    // A read-only resume never queues. The store already refuses the mutation,
    // so this cannot fire — but the cache is the thing that would OUTLIVE the
    // mistake, so it is guarded here too rather than trusted.
    if (readOnly.current) return
    const t = setTimeout(() => {
      // A save that already carried this edit has cleared the queue; writing it
      // back would leave a dirty record of something the server holds.
      if (hasUnsavedInMemory()) writeQueue()
    }, 250)
    return () => clearTimeout(t)
  }, [mutationCount, hasData, writeQueue, hasUnsavedInMemory])

  // ── Server save: 1s debounce after the latest user mutation ───────────────
  useEffect(() => {
    if (!hasData) return
    // Paused while a conflict is unresolved — local edits keep flowing into the
    // cache (above), but we don't re-PUT (it would just 409 again) until the
    // user resolves. `conflictPaused` is a ref so this re-check sees its
    // current value on every mutation without re-creating the effect.
    if (conflictPaused.current) return
    if (readOnly.current) return
    if (mutationCount === lastSavedMutation.current) return
    // Re-checked when the timer fires: a save that answered in the meantime (a
    // conflict resolution, a caught-up resave) may already have sent this edit.
    const t = setTimeout(() => { if (hasUnsavedInMemory()) void flushToServer() }, 1000)
    return () => clearTimeout(t)
  }, [mutationCount, hasData, flushToServer, hasUnsavedInMemory])

  // ── Reconnect drain: when connectivity returns, push the active resume's
  //    queued edits. Only fires on a real offline→online transition (not the
  //    initial subscribe — boot handles the first flush), and not while a
  //    conflict is unresolved.
  useEffect(() => {
    let prev: Connectivity = 'online'
    const unsub = subscribeOnline((conn) => {
      const recovered = prev === 'offline' && conn === 'online'
      prev = conn
      if (!recovered) return
      const { active, background } = selectDrainTargets(
        listDirty().map((d) => d.id), resumeId,
      )
      // Active resume resolves through the editor (can raise a conflict modal),
      // unless a conflict is already pending. Others push in the background.
      if (active && !conflictPaused.current && !readOnly.current) void flushToServer()
      // A sort changed while offline was kept in the browser; send it now.
      pushSortChanges(resumeId)
      for (const id of background) void backgroundFlush(id)
    })
    return unsub
  }, [resumeId, flushToServer])

  // ── Keep the unsynced-resume count fresh. The queue changes on every local
  //    write (cacheSavedAt) and on every sync (saveState), so recompute then.
  useEffect(() => { setUnsyncedCount(listDirty().length) }, [saveState, cacheSavedAt])

  // ── Remote-update poll: notice when the open resume's server copy advanced
  //    under us. On the desktop build a background sync (BackupWatcher) can merge
  //    newer edits from another device into the DB while the editor sits idle;
  //    without this poll the user wouldn't see them until a reload. We only
  //    surface it when this editor is CLEAN — with local edits the next save
  //    409s into the conflict modal, which is the right UX for that case.
  useEffect(() => {
    if (loadState !== 'ready') return
    let stopped = false
    const poll = async () => {
      // Skip while a conflict is open, while offline, while a save is running,
      // or while we have unsynced edits (those resolve via save/conflict, not a
      // passive "reload" notice).
      if (conflictPaused.current || inFlight.current || !isOnline()) return
      const base = baseVersion.current
      if (base === undefined) return
      if (hasUnsavedInMemory()) return
      if (listDirty().some((d) => d.id === resumeId)) return
      try {
        // One row's version, never the list: every open tab polls, and the list
        // query reads every document the viewer can see.
        const version = await api.getResumeVersion(resumeId)
        if (stopped) return
        if (version !== null && version > base) setRemoteUpdate(true)
      } catch {
        // Auth/network hiccups are handled by the save path — ignore here so a
        // transient blip never disrupts editing.
      }
    }
    const t = setInterval(() => { void poll() }, REMOTE_POLL_MS)
    return () => { stopped = true; clearInterval(t) }
  }, [loadState, resumeId, hasUnsavedInMemory])

  // Once the user starts editing, withdraw the passive "reload" offer: they now
  // have local edits, so the right resolution is the conflict flow on save (a
  // plain reload here would silently drop those edits).
  useEffect(() => {
    if (remoteUpdate && mutationCount !== lastSavedMutation.current) setRemoteUpdate(false)
  }, [mutationCount, remoteUpdate])

  const reloadFromServer = useCallback(async () => {
    try {
      const res = await api.loadResume(resumeId)
      // The resume was deleted elsewhere while this editor was open.
      if (!res) { navigate('/', { replace: true }); return }
      adoptServerCopy(res.data, res.meta)
      adoptServerSort(resumeId, res.section_sort, !readOnly.current)
      setRemoteUpdate(false)
      setSaveState('idle')
    } catch (err) {
      if (err instanceof UnauthorizedError) { setLoadState('auth'); return }
      // A failed reload just leaves the notice up to try again.
      console.warn('Reload from server failed:', err)
    }
  }, [resumeId, adoptServerCopy])

  // ── Leaving the page. The queue write is debounced, so an edit in its first
  //    250 ms exists only in memory: write it synchronously on the way out, and
  //    warn while anything, queued or in memory, is unsynced. pagehide and a
  //    hidden tab are where mobile browsers stop running a page, often without
  //    a beforeunload.
  useEffect(() => {
    const flushQueue = () => { if (hasUnsavedInMemory()) writeQueue() }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      flushQueue()
      if (hasUnsavedInMemory() || listDirty().length > 0) { e.preventDefault(); e.returnValue = '' }
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flushQueue() }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', flushQueue)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', flushQueue)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [writeQueue, hasUnsavedInMemory])

  // ── Security residual §4 close: on an auth gate (token expired/rotated
  //    mid-session), wipe the plaintext local caches IF nothing is unsynced.
  //    With unsynced edits we keep them (data safety wins over the residual);
  //    the durable queue means they're recoverable once the user re-auths.
  useEffect(() => {
    if (loadState === 'auth' && listDirty().length === 0) { clearAllCaches(); forgetAdvisorRuns() }
  }, [loadState])

  const resolveConflict = useCallback((choice: 'keep' | 'discard') => {
    if (!conflict) return
    const live = useStore.getState().data
    // Decided against the document as it is now: edits made while the modal
    // was open are part of "mine", and every uncontested change on either side
    // survives whichever way the contested values go.
    const doc = resolveConflictDocument({ base: conflictBase.current, mine: live, theirs: conflict.data, choice })
    conflictPaused.current = false
    conflictBase.current = null
    setConflict(null)
    if (deepEqual(doc, conflict.data)) {
      // Nothing of ours survives the choice: the server copy IS the result.
      adoptServerCopy(conflict.data, conflict.meta)
      setSaveState('idle')
      return
    }
    // Based on the server copy the result was merged with from here on, so a
    // further concurrent write merges against the right document.
    baseVersion.current = conflict.meta.version
    baseData.current = conflict.data
    unacknowledged.current = []
    // replaceData so the result reaches the save; a rebase, because it carries
    // the server copy's uncontested changes, which no earlier snapshot has.
    if (doc !== live) replaceData(doc, { rebase: true })
    void flushToServer()
  }, [conflict, adoptServerCopy, flushToServer, replaceData])

  const submitToken = useCallback(async (token: string) => {
    // Exchange the token for the HttpOnly session cookie first; a wrong token
    // throws UnauthorizedError here (no cookie set), which the AuthGate surfaces.
    await api.login(token)
    const res = await api.loadResume(resumeId)
    if (res) {
      adoptServerCopy(res.data, res.meta)
      adoptServerSort(resumeId, res.section_sort, !readOnly.current)
      setLoadState('ready')
    } else {
      setLoadState('not-found')
    }
  }, [adoptServerCopy, resumeId])

  const retry = useCallback(() => {
    retryAttempt.current = 0
    clearRetry()
    void flushToServer()
  }, [clearRetry, flushToServer])

  return {
    loadState, saveState, cacheSavedAt, unsyncedCount, conflict, resolveConflict,
    retry, saveError, localBackupFailed,
    remoteUpdate,
    // Async underneath; exposed as void because it handles its own failures
    // and a caller has nothing to await.
    reloadFromServer: () => { void reloadFromServer() },
    submitToken,
  }
}
