/**
 * "Fill a language" as a run: it starts, reports progress and stops here, so
 * closing the dialog or leaving the page changes nothing about it.
 *
 * The finished drafts are an ordinary advisor run (`useAdvisors`, scoped by the
 * language being filled), which is what keeps them, their ticks and their edits
 * across navigation and a reload. Only what exists while requests are in flight
 * is held here, and none of it is persisted.
 *
 * Its Cancel is its own because it means something else: `useAdvisors.cancel`
 * drops a run, where this one ends it with the drafts it already has.
 */

import { create } from 'zustand'
import type { ResumeStore } from '../../shared/types'
import { api } from '../lib/sync/api'
import { fillBaseline, runFill, withDraft, type FillSlot } from '../lib/ai/advanced/fillLanguage'
import { runKey, useAdvisors, type AdvisorRef } from './useAdvisors'

export interface FillProgress {
  done: number
  total: number
  /** The service asked for a pause; the run goes on by itself after it. */
  waiting: boolean
  cancelling: boolean
}

export const useFillProgress = create<{ runs: Record<string, FillProgress> }>(() => ({ runs: {} }))

const stops = new Map<string, () => void>()

function patchProgress(key: string, patch: Partial<FillProgress> | null): void {
  useFillProgress.setState((s) => {
    const { [key]: current, ...rest } = s.runs
    return { runs: patch && current ? { ...rest, [key]: { ...current, ...patch } } : rest }
  })
}

export function fillRef(resumeId: string, target: string): AdvisorRef {
  return { id: 'fill', resumeId, scope: target }
}

/** Draft `slots` of `data` from `source` into the language `ref` is scoped to. */
export async function startFill(ref: AdvisorRef, data: ResumeStore, slots: readonly FillSlot[], source: string): Promise<void> {
  const key = runKey(ref)
  const target = ref.scope ?? ''
  let cancelled = false
  const waits = new Set<() => void>()
  const stop = () => {
    cancelled = true
    for (const wake of waits) wake()
  }

  await useAdvisors.getState().start(
    { ...ref, takeBaseline: () => fillBaseline(slots, source) },
    async ({ signal }) => {
      stops.set(key, stop)
      useFillProgress.setState((s) => ({
        runs: { ...s.runs, [key]: { done: 0, total: slots.length, waiting: false, cancelling: false } },
      }))
      // Discarded, signed out of, or replaced: no more requests for nobody.
      signal?.addEventListener('abort', stop)
      try {
        return JSON.stringify(await runFill(data, slots, source, target, {
          translate: (...args) => api.translate(...args),
          cancelled: () => cancelled,
          sleep: (ms) => new Promise((resolve) => {
            const wake = () => { clearTimeout(timer); waits.delete(wake); resolve() }
            const timer = setTimeout(wake, ms)
            waits.add(wake)
          }),
          onProgress: (done) => patchProgress(key, { done }),
          onWait: (ms) => patchProgress(key, { waiting: ms > 0 }),
        }))
      } finally {
        // A newer run for the same language owns these by now if it replaced this one.
        if (stops.get(key) === stop) {
          stops.delete(key)
          patchProgress(key, null)
        }
      }
    },
  )
}

/** Stop asking for more; the drafts already made become the result. */
export function cancelFill(ref: AdvisorRef): void {
  const key = runKey(ref)
  patchProgress(key, { cancelling: true })
  stops.get(key)?.()
}

/** Keep the person's own wording of a draft on the run. Editing one is choosing it, so it is ticked too. */
export function editFillDraft(ref: AdvisorRef, draftKey: string, text: string): void {
  const key = runKey(ref)
  useAdvisors.setState((s) => {
    const run = s.runs[key]
    return run?.raw ? { runs: { ...s.runs, [key]: { ...run, raw: withDraft(run.raw, draftKey, text) } } } : s
  })
  useAdvisors.getState().resolve(ref, draftKey, 'accepted')
}
