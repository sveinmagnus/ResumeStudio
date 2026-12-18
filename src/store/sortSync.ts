/**
 * Keeps a resume's editor sort modes on the SERVER, beside the document.
 *
 * localStorage alone was not enough: it is per browser AND per address, and the
 * desktop app does not always open at the same one (`resumestudio.localhost`,
 * the same on :1923 when port 80 is taken, `127.0.0.1`), so a sort chosen at
 * one address was simply absent at the next. The server row (`section_sort`,
 * see `server/persistence/db.ts`) is the authority; the browser copy is its
 * cache and the offline fallback.
 *
 * - Load: a stored record replaces the browser's. A resume that has never had
 *   one adopts what this browser remembers and uploads it, so nothing chosen
 *   before this existed is lost.
 * - Change: only sections that differ from what the server is known to hold
 *   are sent, one at a time and in order. A failed send stays different, so
 *   the next change or reconnect sends it again.
 * - A resume this person may not write is sorted for them alone, in their
 *   browser: their order must not rearrange the owner's.
 */
import { useStore } from './useStore'
import { api } from '../lib/sync/api'
import { loadSortPrefs, replaceSortPrefs } from '../lib/editor/sortPrefs'
import type { SectionSortRecord } from '../../shared/contracts'

interface Tracked {
  /** What the server holds, as far as this tab knows. Absent = Custom. */
  known: Record<string, string>
  writable: boolean
  /** Sends are chained so two quick changes cannot land out of order. */
  chain: Promise<void>
}

const tracked = new Map<string, Tracked>()

const differs = (a: Record<string, string>, b: Record<string, string>, k: string) =>
  (a[k] ?? 'custom') !== (b[k] ?? 'custom')

/** Send every section whose mode differs from what the server holds. */
export function pushSortChanges(resumeId: string): void {
  const t = tracked.get(resumeId)
  if (!t || !t.writable) return
  t.chain = t.chain.then(async () => {
    const st = useStore.getState()
    if (st.currentResumeId !== resumeId) return
    const mine = st.sectionSort as Record<string, string>
    const sections = new Set([...Object.keys(mine), ...Object.keys(t.known)])
    for (const section of sections) {
      if (!differs(mine, t.known, section)) continue
      const mode = mine[section] ?? 'custom'
      try {
        await api.saveSectionSort(resumeId, section, mode)
        if (mode === 'custom') delete t.known[section]
        else t.known[section] = mode
      } catch {
        // Offline or refused: left differing, so the next push retries it.
        return
      }
    }
  })
}

/**
 * Take the server's record for the resume just loaded. `undefined` means the
 * server did not say (an older server), which leaves sorting browser-only.
 */
export function adoptServerSort(
  resumeId: string, record: SectionSortRecord | null | undefined, writable: boolean,
): void {
  if (record === undefined) { tracked.delete(resumeId); return }
  const t: Tracked = { known: {}, writable, chain: Promise.resolve() }
  tracked.set(resumeId, t)
  if (!writable) return
  if (record) {
    t.known = { ...record.modes }
    useStore.getState().adoptSortPrefs(replaceSortPrefs(resumeId, record.modes))
  } else {
    useStore.getState().adoptSortPrefs(loadSortPrefs(resumeId))
  }
  // A never-saved record uploads this browser's choices; otherwise a no-op.
  pushSortChanges(resumeId)
}

/** Send changes as they happen, until the returned function is called. */
export function watchSortChanges(resumeId: string): () => void {
  const unsub = useStore.subscribe((s, prev) => {
    if (s.sectionSort !== prev.sectionSort && s.currentResumeId === resumeId) {
      pushSortChanges(resumeId)
    }
  })
  return () => { unsub(); tracked.delete(resumeId) }
}

/** Test seam: forget every tracked resume. */
export function resetSortSync(): void { tracked.clear() }
