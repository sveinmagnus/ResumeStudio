/**
 * Client-only memory of when the registry-hygiene review last ran (localStorage,
 * per resume), so the Tidy card can fold itself when a run would find little.
 *
 * What is remembered is the set of registry entry ids the run saw — not a
 * timestamp alone. "How long ago" says nothing about whether there is anything
 * new to tidy; "how many entries appeared since" is exactly that. A resume that
 * gained two skills since the last review has at most two new duplicates, and a
 * full card above the registry is the wrong trade for that.
 *
 * Like the sort preference (`lib/editor/sortPrefs.ts`) this is a display hint,
 * never resume data: it does not save, sync, snapshot or undo.
 */

import type { ResumeStore } from '../../../../shared/types'

const KEY_PREFIX = 'rs.hygieneLastRun.'

/** At or below this many new entries since the last run, the card starts folded. */
export const FEW_NEW_ENTRIES = 5

function registryIds(data: ResumeStore): string[] {
  return [...data.skills, ...data.roles, ...data.industries].map((e) => e.id)
}

/**
 * Remember the registries as run `runId` saw them. Once per run: a result
 * outlives navigation (the advisor run store), and re-recording it on every
 * remount would mark entries added since as seen by a run that never saw them.
 */
export function recordHygieneRun(resumeId: string | null | undefined, runId: string | number, data: ResumeStore): void {
  if (!resumeId) return
  try {
    const key = KEY_PREFIX + resumeId
    const prev: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (prev && typeof prev === 'object' && (prev as { run?: unknown }).run === String(runId)) return
    localStorage.setItem(key, JSON.stringify({ run: String(runId), ids: registryIds(data) }))
  } catch {
    // A full or blocked localStorage only costs the fold.
  }
}

/**
 * How many registry entries exist now that the last run did not see, or null
 * when no run is remembered for this resume (never run, or unreadable).
 */
export function newEntriesSinceRun(resumeId: string | null | undefined, data: ResumeStore): number | null {
  if (!resumeId) return null
  try {
    const raw = localStorage.getItem(KEY_PREFIX + resumeId)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { ids?: unknown }).ids)) return null
    const seen = new Set((parsed as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
    return registryIds(data).filter((id) => !seen.has(id)).length
  } catch {
    return null
  }
}

/** Fold the card when a run is remembered and few entries appeared since. */
export function startFolded(newSince: number | null): boolean {
  return newSince !== null && newSince <= FEW_NEW_ENTRIES
}
