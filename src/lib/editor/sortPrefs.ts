/**
 * Client-only persistence for a section's chosen SORT MODE (localStorage).
 *
 * The mode is a display preference, not resume data: it changes nothing in
 * `data`, so it must never ride the auto-save, the sync file, the snapshots or
 * the undo stack (same reasoning as `lib/views/readThrough.ts`'s annotations). But it
 * previously lived ONLY in Zustand memory, which meant every reload — and every
 * `loadStore`, so also a remote-update reload or a snapshot restore — silently
 * dropped the user back to Custom order. Picking "End date (newest)" and
 * finding Custom order on your next visit was that, not a bug in the sorting.
 *
 * Scoped per resume id: two CVs can legitimately want different orders, and a
 * shared key would let one person's choice surprise them in another document.
 *
 * The type filter is deliberately NOT persisted. It HIDES rows, and silently
 * restoring a filtered view days later — showing 2 of 40 courses with no memory
 * of having asked — is a worse failure than re-picking it.
 */

import type { SortMode } from '../../../shared/types'
import { SORT_LABELS } from './sectionSort'
import { lookup } from '../../../shared/lookup'

const KEY_PREFIX = 'rs.sectionSort.'

/**
 * A stored value is only honoured if it is a mode this build still knows.
 *
 * Through `lookup`, not `SORT_LABELS[v]`: the value comes off localStorage, so
 * `'toString'` would otherwise read the inherited function and pass as a valid
 * mode. Every real mode has a non-empty label. See shared/lookup.ts.
 */
function isSortMode(v: unknown): v is SortMode {
  return typeof v === 'string' && lookup(SORT_LABELS, v, '') !== ''
}

/**
 * The saved sort modes for one resume, `{}` when there is nothing usable.
 *
 * Unknown sections and retired mode names are dropped rather than carried:
 * `sortItems` falls back to `sort_order` for a mode it cannot honour, so a
 * stale value would present as "my sort silently stopped working".
 */
export function loadSortPrefs(resumeId: string | null | undefined): Record<string, SortMode> {
  if (!resumeId) return {}
  try {
    const raw = localStorage.getItem(KEY_PREFIX + resumeId)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, SortMode> = {}
    // Own properties only: a stored `__proto__` key is an own property after
    // JSON.parse, and copying it wholesale is how junk reaches a live map.
    for (const [section, mode] of Object.entries(parsed as Record<string, unknown>)) {
      if (section !== '__proto__' && isSortMode(mode)) out[section] = mode
    }
    return out
  } catch {
    return {}
  }
}

/**
 * Persist ONE section's mode for a resume, and return the resulting record.
 *
 * A read-modify-write of the STORED record, never a dump of the caller's map.
 * The caller's map is whatever this tab loaded when it opened the resume, and
 * sections are routinely open side by side in several tabs: writing the whole
 * map let any tab that predated a choice made elsewhere erase it the next time
 * it saved a sort of its own. Every section except the one just changed then
 * "went back to Custom" on its next open, with nobody having reordered a thing.
 *
 * The returned record is what the caller should adopt, so this tab also picks
 * up whatever other tabs chose in the meantime.
 */
export function saveSortPref(
  resumeId: string | null | undefined, section: string, mode: SortMode,
): Record<string, SortMode> {
  const next = { ...loadSortPrefs(resumeId) }
  if (mode === 'custom') delete next[section]
  else next[section] = mode
  if (!resumeId) return next
  try {
    // 'custom' is the default, so storing it only grows the record.
    const key = KEY_PREFIX + resumeId
    if (Object.keys(next).length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(next))
  } catch { /* storage disabled or full */ }
  return next
}

/**
 * Replace a resume's stored modes outright with the server's record, which is
 * the authority once it exists: this browser's copy is only a cache of it (and
 * the fallback offline, or for a CV someone else owns).
 */
export function replaceSortPrefs(
  resumeId: string | null | undefined, modes: Record<string, string>,
): Record<string, SortMode> {
  if (!resumeId) return {}
  try {
    const key = KEY_PREFIX + resumeId
    if (Object.keys(modes).length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(modes))
  } catch { /* storage disabled or full */ }
  return loadSortPrefs(resumeId)
}

/**
 * Call `onChange` with the resume's fresh modes whenever ANOTHER tab changes
 * them (the `storage` event never fires in the tab that wrote). Returns the
 * unsubscribe. Without it a second tab keeps showing the order it opened with.
 */
export function watchSortPrefs(
  resumeId: string | null | undefined, onChange: (prefs: Record<string, SortMode>) => void,
): () => void {
  if (!resumeId || typeof window === 'undefined') return () => {}
  const key = KEY_PREFIX + resumeId
  const handler = (e: StorageEvent) => {
    // key === null is localStorage.clear() in another tab.
    if (e.key === key || e.key === null) onChange(loadSortPrefs(resumeId))
  }
  window.addEventListener('storage', handler)
  return () => window.removeEventListener('storage', handler)
}
