/**
 * @vitest-environment jsdom
 *
 * `useResumePersistence` branch by branch, through the real hook, the real
 * store and the real local queue — only the network is mocked.
 *
 * The pure decisions have their own suites (`syncEngine`, `threeWayMerge`);
 * this one proves the hook actually takes them, in the windows where edits
 * used to be lost: a save in flight, a lost response, a refused save, the first
 * quarter-second after a keystroke, the conflict modal's two buttons.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useResumePersistence } from '../src/store/useResumePersistence'
import { useUndoRedo } from '../src/store/useUndoRedo'
import { useStore } from '../src/store/useStore'
import { api, ConflictError, NotFoundError, ServerError, UnauthorizedError } from '../src/lib/sync/api'
import { loadPending, savePending } from '../src/lib/sync/localCache'
import { __resetConnectivityForTests } from '../src/lib/sync/connectivity'
import { resetStore } from './helpers/store-reset'
import { emptyStore, makeProject, makeResume, makeResumeMeta } from './fixtures'
import type { ResumeStore } from '../shared/types'

const ID = 'r1'
const KEY = `resumestudio:store-cache:v1:${ID}`
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const meta = (version: number) => makeResumeMeta({ id: ID, saved_at: 'x', created_at: 'x', version })

function baseStore(): ResumeStore {
  return {
    ...emptyStore(),
    resume: makeResume(),
    projects: [
      makeProject({ id: 'a', customer: { en: 'Acme' } }),
      makeProject({ id: 'b', customer: { en: 'Beta' } }),
    ],
  }
}

const customer = (s: ResumeStore, id: string) => s.projects.find((p) => p.id === id)?.customer.en
const setCustomer = (id: string, en: string) =>
  act(() => { useStore.getState().updateItem('projects', id, { customer: { en } }) })
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

/** A promise the test resolves or rejects by hand — a save "in flight". */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

beforeEach(() => {
  localStorage.clear()
  resetStore()
  __resetConnectivityForTests()
  vi.useFakeTimers()
  vi.spyOn(api, 'listRegistry').mockResolvedValue([])
  vi.spyOn(api, 'me').mockResolvedValue(null)
  vi.spyOn(api, 'health').mockResolvedValue(true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
})

async function boot(server: ResumeStore | null = baseStore(), version = 1) {
  vi.spyOn(api, 'loadResume').mockResolvedValue(server ? { data: clone(server), meta: meta(version), section_sort: null } : null)
  const view = renderHook(() => useResumePersistence(ID))
  await act(async () => { await Promise.resolve() })
  return view
}

// ─── Boot ────────────────────────────────────────────────────────────────────

describe('boot', () => {
  it('takes the server copy and saves nothing when there is no queued edit', async () => {
    const save = vi.spyOn(api, 'saveResume')
    const view = await boot()
    expect(view.result.current.loadState).toBe('ready')
    expect(customer(useStore.getState().data, 'a')).toBe('Acme')
    await advance(3000)
    expect(save).not.toHaveBeenCalled()
  })

  it('a dirty queued edit wins over the server copy and is pushed on its own base version', async () => {
    const local = baseStore()
    local.projects[0].customer = { en: 'Edited offline' }
    savePending(ID, { data: local, locales: { primary: 'en', secondary: null }, base_version: 4, dirty: true })
    const save = vi.spyOn(api, 'saveResume').mockResolvedValue({ saved_at: 'y', version: 5 })

    await boot(baseStore(), 4)
    await advance(10)

    expect(customer(useStore.getState().data, 'a')).toBe('Edited offline')
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][3]).toBe(4)
    expect(loadPending(ID)).toBeNull()
  })

  it('opens the queued copy offline when the server cannot be reached', async () => {
    savePending(ID, { data: baseStore(), locales: { primary: 'en', secondary: null }, base_version: 2, dirty: true })
    vi.spyOn(api, 'loadResume').mockRejectedValue(new TypeError('fetch failed'))
    const view = renderHook(() => useResumePersistence(ID))
    await act(async () => { await Promise.resolve() })
    expect(view.result.current.loadState).toBe('ready')
    expect(view.result.current.saveState).toBe('offline')
  })

  it('reports not-found for an unknown id, and for no server with nothing queued', async () => {
    const view = await boot(null)
    expect(view.result.current.loadState).toBe('not-found')

    vi.spyOn(api, 'loadResume').mockRejectedValue(new TypeError('fetch failed'))
    const offline = renderHook(() => useResumePersistence('other'))
    await act(async () => { await Promise.resolve() })
    expect(offline.result.current.loadState).toBe('not-found')
  })

  it('asks for credentials on a 401', async () => {
    vi.spyOn(api, 'loadResume').mockRejectedValue(new UnauthorizedError())
    const view = renderHook(() => useResumePersistence(ID))
    await act(async () => { await Promise.resolve() })
    expect(view.result.current.loadState).toBe('auth')
  })
})

// ─── A save in flight (D4a, the serialised save) ─────────────────────────────

describe('an edit made while a save is in flight', () => {
  it('does not abort the running save, and goes out as soon as it answers', async () => {
    await boot()
    const first = deferred<{ saved_at: string; version: number }>()
    const save = vi.spyOn(api, 'saveResume')
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ saved_at: 'y', version: 3 })

    setCustomer('a', 'One')
    await advance(1100)                       // first PUT in flight
    setCustomer('a', 'Two')
    await advance(1100)                       // its debounce elapses mid-flight
    expect(save).toHaveBeenCalledTimes(1)
    const signal = save.mock.calls[0][4]
    expect(signal?.aborted).toBe(false)

    await act(async () => { first.resolve({ saved_at: 'y', version: 2 }); await Promise.resolve() })
    await advance(10)
    expect(save).toHaveBeenCalledTimes(2)
    expect(customer(save.mock.calls[1][1], 'a')).toBe('Two')
    expect(save.mock.calls[1][3]).toBe(2)     // on the version the first save wrote
  })

  it('keeps the newer edit queued when the older save succeeds', async () => {
    await boot()
    const first = deferred<{ saved_at: string; version: number }>()
    vi.spyOn(api, 'saveResume').mockReturnValueOnce(first.promise).mockReturnValue(new Promise(() => {}))

    setCustomer('a', 'One')
    await advance(1100)
    setCustomer('a', 'Two')
    await advance(300)                        // queued, not yet sent
    await act(async () => { first.resolve({ saved_at: 'y', version: 2 }); await Promise.resolve() })

    const rec = loadPending(ID)
    expect(rec?.dirty).toBe(true)
    expect(customer(rec!.data, 'a')).toBe('Two')
    expect(rec!.base_version).toBe(2)
  })
})

// ─── A refused save (D3, D12) ────────────────────────────────────────────────

describe('a refused save', () => {
  it('merges against the store as it is now, so text typed during the save survives', async () => {
    const base = baseStore()
    await boot(base)
    const theirs = clone(base)
    theirs.projects[1].customer = { en: 'Beta, theirs' }
    const first = deferred<{ saved_at: string; version: number }>()
    const save = vi.spyOn(api, 'saveResume')
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ saved_at: 'y', version: 3 })

    setCustomer('a', 'Hello')
    await advance(1100)
    setCustomer('a', 'Hello world')           // typed while the PUT is out
    await act(async () => {
      first.reject(new ConflictError({ data: theirs, meta: meta(2) }))
      await Promise.resolve()
    })

    const live = useStore.getState().data
    expect(customer(live, 'a')).toBe('Hello world')
    expect(customer(live, 'b')).toBe('Beta, theirs')
    await advance(1100)
    expect(customer(save.mock.calls.at(-1)![1], 'a')).toBe('Hello world')
    expect(save.mock.calls.at(-1)![3]).toBe(2)
  })

  it('recognises its own write whose answer was lost, instead of conflicting with itself', async () => {
    // The first PUT is written by the server, but its answer dies on the way
    // back. The retry still carries the old base version, so the server says
    // 409 — and what it holds is exactly what we sent.
    const save = vi.spyOn(api, 'saveResume')
      .mockRejectedValueOnce(new TypeError('connection reset'))
      .mockImplementationOnce((_id, data) => Promise.reject(
        new ConflictError({ data: clone(data), meta: meta(2) }),
      ))
      .mockResolvedValue({ saved_at: 'y', version: 3 })

    const view = await boot()
    setCustomer('a', 'Mine')
    await advance(1100)
    await advance(2100)                       // automatic retry after 2 s → 409

    expect(save).toHaveBeenCalledTimes(2)
    expect(view.result.current.conflict).toBeNull()
    expect(view.result.current.saveState).toBe('saved')
    expect(useStore.getState().data.projects[0].customer).toEqual({ en: 'Mine' })
    expect(loadPending(ID)).toBeNull()
    // And the next edit goes out on the version that write created.
    setCustomer('a', 'Mine, again')
    await advance(1100)
    expect(save.mock.calls[2][3]).toBe(2)
  })

  it('retries a 5xx on its own, with backoff, and stops once it lands', async () => {
    const view = await boot()
    const save = vi.spyOn(api, 'saveResume')
      .mockRejectedValueOnce(new ServerError(503, 'Unavailable'))
      .mockRejectedValueOnce(new ServerError(500, 'Oops'))
      .mockResolvedValue({ saved_at: 'y', version: 2 })

    setCustomer('a', 'Mine')
    await advance(1100)
    expect(view.result.current.saveState).toBe('error')
    expect(view.result.current.saveError?.retryable).toBe(true)
    await advance(2100)                       // 2 s
    expect(save).toHaveBeenCalledTimes(2)
    await advance(3000)
    expect(save).toHaveBeenCalledTimes(2)     // next wait is 4 s
    await advance(1100)
    expect(save).toHaveBeenCalledTimes(3)
    expect(view.result.current.saveError).toBeNull()
    await advance(60_000)
    expect(save).toHaveBeenCalledTimes(3)
  })

  it('retries a network error while the server still looks reachable', async () => {
    const view = await boot()
    const save = vi.spyOn(api, 'saveResume')
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValue({ saved_at: 'y', version: 2 })
    setCustomer('a', 'Mine')
    await advance(1100)
    expect(view.result.current.saveState).toBe('queued')
    await advance(2100)
    expect(save).toHaveBeenCalledTimes(2)
    expect(loadPending(ID)).toBeNull()
  })

  it('never retries a 413, and offers no Retry that cannot work', async () => {
    const view = await boot()
    const save = vi.spyOn(api, 'saveResume')
      .mockRejectedValue(new ServerError(413, 'This resume is too large to save.'))
    setCustomer('a', 'Mine')
    await advance(1100)
    expect(view.result.current.saveState).toBe('error')
    expect(view.result.current.saveError).toEqual({ message: 'This resume is too large to save.', retryable: false })
    await advance(120_000)
    expect(save).toHaveBeenCalledTimes(1)
    // The edit is still queued locally.
    expect(loadPending(ID)?.dirty).toBe(true)
  })

  it('drops the queue and goes home on a 404', async () => {
    await boot()
    vi.spyOn(api, 'saveResume').mockRejectedValue(new NotFoundError())
    setCustomer('a', 'Mine')
    await advance(1100)
    expect(loadPending(ID)).toBeNull()
  })
})

// ─── The local queue (D4b-d) ─────────────────────────────────────────────────

describe('the local queue', () => {
  it('reports a quota failure instead of claiming a local save', async () => {
    const view = await boot()
    vi.spyOn(api, 'saveResume').mockReturnValue(new Promise(() => {}))
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    setCustomer('a', 'Mine')
    await advance(300)
    expect(view.result.current.localBackupFailed).toBe(true)
    expect(view.result.current.cacheSavedAt).toBeNull()
  })

  it('writes an edit from its first 250 ms on beforeunload, and warns', async () => {
    await boot()
    vi.spyOn(api, 'saveResume').mockReturnValue(new Promise(() => {}))
    setCustomer('a', 'Just typed')
    expect(localStorage.getItem(KEY)).toBeNull()

    const e = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(customer(loadPending(ID)!.data, 'a')).toBe('Just typed')
  })

  it('writes it on pagehide too', async () => {
    await boot()
    setCustomer('a', 'Just typed')
    window.dispatchEvent(new Event('pagehide'))
    expect(customer(loadPending(ID)!.data, 'a')).toBe('Just typed')
  })

  it('does not warn on leave once everything is saved', async () => {
    await boot()
    vi.spyOn(api, 'saveResume').mockResolvedValue({ saved_at: 'y', version: 2 })
    setCustomer('a', 'Saved')
    await advance(1100)
    const e = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
  })
})

// ─── Undo across a merge ─────────────────────────────────────────────────────

describe('undo after the other side\'s changes were merged in', () => {
  it('a clean merge ends the undo history, so Ctrl+Z cannot write their work away', async () => {
    const base = baseStore()
    await boot(base)
    const undo = renderHook(() => useUndoRedo())
    const theirs = clone(base)
    theirs.projects[1].customer = { en: 'Beta, theirs' }
    vi.spyOn(api, 'saveResume')
      .mockRejectedValueOnce(new ConflictError({ data: theirs, meta: meta(2) }))
      .mockResolvedValue({ saved_at: 'y', version: 3 })

    setCustomer('a', 'Acme, mine')
    await advance(600)
    expect(undo.result.current.canUndo).toBe(true)
    await advance(600)
    expect(customer(useStore.getState().data, 'b')).toBe('Beta, theirs')
    expect(undo.result.current.canUndo).toBe(false)

    act(() => { undo.result.current.undo() })
    expect(customer(useStore.getState().data, 'a')).toBe('Acme, mine')
    expect(customer(useStore.getState().data, 'b')).toBe('Beta, theirs')
  })

  it('a resolved conflict ends it too', async () => {
    const base = baseStore()
    const view = await boot(base)
    const undo = renderHook(() => useUndoRedo())
    const theirs = clone(base)
    theirs.projects[0].customer = { en: 'Acme, theirs' }
    theirs.projects.push(makeProject({ id: 'c', customer: { en: 'Theirs only' } }))
    vi.spyOn(api, 'saveResume')
      .mockRejectedValueOnce(new ConflictError({ data: theirs, meta: meta(2) }))
      .mockResolvedValue({ saved_at: 'y', version: 3 })
    setCustomer('a', 'Acme, mine')
    await advance(1100)
    expect(view.result.current.conflict).not.toBeNull()

    act(() => view.result.current.resolveConflict('keep'))
    await advance(10)
    expect(undo.result.current.canUndo).toBe(false)
    act(() => { undo.result.current.undo() })
    expect(useStore.getState().data.projects.map((p) => p.id)).toEqual(['a', 'b', 'c'])
  })
})

// ─── The conflict modal's two buttons (D1) ───────────────────────────────────

describe('resolving a conflict', () => {
  /**
   * I changed A and B; they changed A (contested) and added project C. The
   * modal lists only A; "everything else was merged".
   */
  async function contested() {
    const base = baseStore()
    const view = await boot(base)
    const theirs = clone(base)
    theirs.projects[0].customer = { en: 'Acme, theirs' }
    theirs.projects.push(makeProject({ id: 'c', customer: { en: 'Theirs only' } }))
    const save = vi.spyOn(api, 'saveResume')
      .mockRejectedValueOnce(new ConflictError({ data: theirs, meta: meta(2) }))
      .mockResolvedValue({ saved_at: 'y', version: 3 })
    setCustomer('a', 'Acme, mine')
    setCustomer('b', 'Beta, mine')
    await advance(1100)
    expect(view.result.current.conflict?.conflicts).toHaveLength(1)
    return { view, save }
  }

  it('keep mine: my contested value, and their uncontested work is kept', async () => {
    const { view, save } = await contested()
    act(() => view.result.current.resolveConflict('keep'))
    await advance(10)
    const sent = save.mock.calls.at(-1)!
    expect(customer(sent[1], 'a')).toBe('Acme, mine')
    expect(customer(sent[1], 'b')).toBe('Beta, mine')
    expect(customer(sent[1], 'c')).toBe('Theirs only')
    expect(sent[3]).toBe(2)
    expect(view.result.current.conflict).toBeNull()
  })

  it('discard mine: their contested value, and my uncontested work is kept', async () => {
    const { view, save } = await contested()
    act(() => view.result.current.resolveConflict('discard'))
    await advance(10)
    const sent = save.mock.calls.at(-1)!
    expect(customer(sent[1], 'a')).toBe('Acme, theirs')
    expect(customer(sent[1], 'b')).toBe('Beta, mine')
    expect(customer(sent[1], 'c')).toBe('Theirs only')
    expect(customer(useStore.getState().data, 'b')).toBe('Beta, mine')
  })

  it('discard mine with nothing else of mine to keep simply takes the server copy', async () => {
    const base = baseStore()
    const view = await boot(base)
    const theirs = clone(base)
    theirs.projects[0].customer = { en: 'Acme, theirs' }
    const save = vi.spyOn(api, 'saveResume')
      .mockRejectedValueOnce(new ConflictError({ data: theirs, meta: meta(2) }))
    setCustomer('a', 'Acme, mine')
    await advance(1100)
    act(() => view.result.current.resolveConflict('discard'))
    await advance(3000)
    expect(save).toHaveBeenCalledTimes(1)
    expect(customer(useStore.getState().data, 'a')).toBe('Acme, theirs')
    expect(loadPending(ID)).toBeNull()
  })

  it('without a merge base, keep mine overwrites with the whole local document', async () => {
    const local = baseStore()
    local.projects[0].customer = { en: 'Offline edit' }
    savePending(ID, { data: local, locales: { primary: 'en', secondary: null }, base_version: 1, dirty: true })
    const theirs = baseStore()
    theirs.projects[1].customer = { en: 'Beta, theirs' }
    const save = vi.spyOn(api, 'saveResume')
      .mockRejectedValueOnce(new ConflictError({ data: theirs, meta: meta(2) }))
      .mockResolvedValue({ saved_at: 'y', version: 3 })
    const view = await boot(baseStore(), 2)
    await advance(10)
    expect(view.result.current.conflict?.conflicts).toBeNull()

    act(() => view.result.current.resolveConflict('keep'))
    await advance(10)
    const sent = save.mock.calls.at(-1)!
    expect(customer(sent[1], 'a')).toBe('Offline edit')
    expect(customer(sent[1], 'b')).toBe('Beta')
    expect(sent[3]).toBe(2)
  })
})

// ─── Noticing a write from elsewhere (D13) ───────────────────────────────────

describe('the remote-update poll', () => {
  it('asks for one resume’s version, never the whole list', async () => {
    const view = await boot()
    const list = vi.spyOn(api, 'listResumes')
    const version = vi.spyOn(api, 'getResumeVersion').mockResolvedValue(1)
    await advance(20_100)
    expect(version).toHaveBeenCalledWith(ID)
    expect(list).not.toHaveBeenCalled()
    expect(view.result.current.remoteUpdate).toBe(false)

    version.mockResolvedValue(2)
    await advance(20_100)
    expect(view.result.current.remoteUpdate).toBe(true)
  })

  it('does not poll while this editor has unsaved edits', async () => {
    await boot()
    vi.spyOn(api, 'saveResume').mockReturnValue(new Promise(() => {}))
    const version = vi.spyOn(api, 'getResumeVersion').mockResolvedValue(5)
    setCustomer('a', 'Unsaved')
    await advance(20_100)
    expect(version).not.toHaveBeenCalled()
  })

  it('reload takes the newer copy and withdraws the notice', async () => {
    const view = await boot()
    vi.spyOn(api, 'getResumeVersion').mockResolvedValue(2)
    await advance(20_100)
    const newer = baseStore()
    newer.projects[0].customer = { en: 'From elsewhere' }
    vi.spyOn(api, 'loadResume').mockResolvedValue({ data: newer, meta: meta(2), section_sort: null })
    await act(async () => { view.result.current.reloadFromServer(); await Promise.resolve() })
    expect(view.result.current.remoteUpdate).toBe(false)
    expect(customer(useStore.getState().data, 'a')).toBe('From elsewhere')
  })
})

// ─── Reconnect drain ─────────────────────────────────────────────────────────

describe('the reconnect drain', () => {
  it('pushes the queued edit when the server answers again', async () => {
    await boot()
    const health = vi.spyOn(api, 'health').mockResolvedValue(false)
    const save = vi.spyOn(api, 'saveResume')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValue({ saved_at: 'y', version: 2 })
    act(() => { window.dispatchEvent(new Event('offline')) })
    setCustomer('a', 'Typed offline')
    await advance(1100)
    expect(save).toHaveBeenCalledTimes(1)
    await advance(5000)                       // backoff defers to the drain while offline
    expect(save).toHaveBeenCalledTimes(1)

    health.mockResolvedValue(true)
    await act(async () => { window.dispatchEvent(new Event('online')); await Promise.resolve() })
    await advance(10)
    expect(save).toHaveBeenCalledTimes(2)
    expect(loadPending(ID)).toBeNull()
  })
})
