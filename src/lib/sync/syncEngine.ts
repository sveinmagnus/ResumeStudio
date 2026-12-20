/**
 * PURE sync-decision logic, extracted from `useResumePersistence` so the
 * branchy, high-risk parts are testable without timers, the store, or the DOM.
 * The hook stays thin glue around these functions.
 */

import type { ResumeStore } from '../../../shared/types'
import { deepEqual, mergeStores, type MergeConflict } from './threeWayMerge'

/** What the boot sequence should do, given the server result + local queue. */
export type BootAction =
  /** A dirty pending record exists and the server is reachable → push the
   *  local edits (with their base version) instead of taking the server copy. */
  | { kind: 'flush-local' }
  /** Take the server copy as the source of truth (drop any clean local record). */
  | { kind: 'load-server' }
  /** Unknown id, or unreachable with nothing cached → there's nothing to show. */
  | { kind: 'not-found' }
  /** Server unreachable but a local record exists → load it and work offline. */
  | { kind: 'offline-local' }

export interface BootInput {
  /** Outcome of the server load attempt. */
  server: 'hit' | 'not-found' | 'unreachable'
  /** The local pending record, if any (only `dirty` matters to the decision). */
  pending: { dirty: boolean } | null
}

/**
 * Decide the boot action. The rules, in one place:
 *   - server hit + dirty local edits  → flush-local (local work wins, then sync)
 *   - server hit + no/clean local     → load-server
 *   - server says 404                 → not-found (no cache fallback for ghosts)
 *   - server unreachable + any record → offline-local
 *   - server unreachable + nothing    → not-found
 */
export function decideBoot({ server, pending }: BootInput): BootAction {
  if (server === 'hit') {
    return pending?.dirty ? { kind: 'flush-local' } : { kind: 'load-server' }
  }
  if (server === 'not-found') return { kind: 'not-found' }
  // unreachable
  return pending ? { kind: 'offline-local' } : { kind: 'not-found' }
}

/**
 * Split the set of dirty resume ids into the active one (resolved through the
 * editor, so it can surface a conflict modal) and the rest (drained in the
 * background). The active id is included only if it's actually dirty.
 */
export function selectDrainTargets(
  dirtyIds: string[],
  activeId: string,
): { active: boolean; background: string[] } {
  return {
    active: dirtyIds.includes(activeId),
    background: dirtyIds.filter((id) => id !== activeId),
  }
}

// ─── A refused save (409) ─────────────────────────────────────────────────────

/** What a refused save should do next. */
export type ConflictDecision =
  /**
   * The server already holds one of OUR writes whose answer never arrived (a
   * lost response, a save cut off mid-flight). Not a conflict: adopt the
   * server's version with that write as the new base, and re-save whatever was
   * typed since.
   */
  | { kind: 'own-write'; base: ResumeStore }
  /** Both sides changed different things: apply `merged` and save it. */
  | { kind: 'merged'; merged: ResumeStore }
  /**
   * Both sides changed the same value. `conflicts` lists those values, or is
   * null when there was no base to merge against and only a whole-document
   * choice is possible.
   */
  | { kind: 'ask'; conflicts: MergeConflict[] | null }

export interface ConflictInput {
  /** The document at the version our edits derive from, when known. */
  base: ResumeStore | null
  /**
   * Our document as it is NOW — not as it was when the refused save was sent.
   * Anything typed while the request was in flight is part of it, and merging
   * the send-time copy instead would replace those characters.
   */
  mine: ResumeStore
  /** The server's current document, from the 409. */
  theirs: ResumeStore
  /** Documents we sent whose response never came back, newest last. */
  unacknowledged: readonly ResumeStore[]
}

export function decideConflict({ base, mine, theirs, unacknowledged }: ConflictInput): ConflictDecision {
  // Exact equality is the only safe test: using an unacknowledged write as the
  // base when it did NOT land would read every edit in it as "theirs reverted
  // it" and silently drop them.
  for (let i = unacknowledged.length - 1; i >= 0; i--) {
    if (deepEqual(unacknowledged[i], theirs)) return { kind: 'own-write', base: theirs }
  }
  if (!base) return { kind: 'ask', conflicts: null }
  const merge = mergeStores(base, mine, theirs)
  return merge.conflicts.length === 0
    ? { kind: 'merged', merged: merge.merged }
    : { kind: 'ask', conflicts: merge.conflicts }
}

export interface ResolveInput {
  base: ResumeStore | null
  mine: ResumeStore
  theirs: ResumeStore
  choice: 'keep' | 'discard'
}

/**
 * The document a conflict resolution produces. With a base, the choice
 * decides only the contested values and every uncontested edit — ours and
 * theirs — survives, which is what the modal promises. Without one there is
 * nothing to tell an edit from an untouched value, so it is the whole document.
 */
export function resolveConflictDocument({ base, mine, theirs, choice }: ResolveInput): ResumeStore {
  if (!base) return choice === 'keep' ? mine : theirs
  return mergeStores(base, mine, theirs, choice === 'keep' ? 'mine' : 'theirs').merged
}

// ─── Retrying a failed save ──────────────────────────────────────────────────

const RETRY_FIRST_MS = 2_000
const RETRY_MAX_MS = 60_000

/**
 * Delay before the `attempt`-th automatic retry of a failed save (0-based):
 * doubling from 2 s, capped at a minute so a long outage costs one request a
 * minute rather than a storm.
 */
export function retryDelayMs(attempt: number): number {
  return Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** Math.max(0, attempt))
}

/**
 * Whether a failed save is worth retrying unchanged. A 413 is not — the same
 * document will be refused again — and neither is any other 4xx; a 429 or a
 * 5xx is.
 */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}
