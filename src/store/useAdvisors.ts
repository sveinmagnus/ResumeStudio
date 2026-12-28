/**
 * Advisor runs that outlive the page you started them on.
 *
 * The problem this fixes is expensive in the most literal sense. An advisor run
 * costs real tokens and can take a minute on a frontier model; it lived in the
 * panel's `useState`, so navigating away from Overview — which the results
 * themselves invite you to do, since every finding has an "Open" button —
 * unmounted the component and threw the reply away. Worse, applying ONE of five
 * suggestions and coming back lost the other four. You paid for those.
 *
 * So runs live here instead:
 *
 *  - **A separate store from `useStore`.** Advisor state is not resume data: it
 *    must not be auto-saved to the server, synced between machines, written into
 *    snapshots, or land on the undo stack. Putting it in the resume store would
 *    do all four.
 *  - **The RAW reply is what's kept**, not the parsed result. Validation
 *    resolves ids against the live CV, so re-validating on each render means a
 *    finding pointing at an item you deleted in the meantime disappears by
 *    itself, with no invalidation logic.
 *  - **Resolution is per suggestion.** Accepting or dismissing one marks that
 *    key and leaves the rest, which is the whole complaint.
 *  - **Runs are keyed by resume**, because findings about one CV are nonsense
 *    against another.
 *
 * Persisted to localStorage so a reload doesn't bin work you paid for either.
 * Best-effort: a quota failure or a corrupt blob costs the cache, never the app.
 */

import { create } from 'zustand'
import { api } from '../lib/sync/api'
import { lookup } from '../../shared/lookup'
import { ADVISOR_RUNS_KEY } from '../lib/sync/localCache'
import type { RewriteBaseline } from '../lib/ai/advanced/assistProposals'
import type { LlmCallControl } from '../lib/sync/api/assistApi'

export type AdvisorId =
  | 'review' | 'voice' | 'drift' | 'achievements' | 'jobfit'
  | 'profile' | 'intro' | 'letter' | 'section' | 'ats' | 'hygiene'
  | 'write' | 'points' | 'skills' | 'fix'
  | 'fill' | 'brief' | 'retailor'

/** Where the results are read, so a notification can take you back to them. */
export const ADVISOR_HOME: Record<AdvisorId, string> = {
  review: 'overview',
  voice: 'overview',
  drift: 'overview',
  achievements: 'overview',
  jobfit: 'overview',
  profile: 'key_qualifications',
  intro: 'views',
  letter: 'cover_letters',
  ats: 'views',
  hygiene: 'skills',
  // D3 runs against whichever section you were standing in; the scope carries
  // which one, and `advisorSection` resolves it.
  section: 'overview',
  // The field advisors live inside ONE item's card, so their scope carries the
  // section AND the item — see `fieldScope`. The map entry is only the fallback
  // for a scope that can't be parsed.
  write: 'overview',
  points: 'overview',
  skills: 'overview',
  // A fix belongs to one finding, shown in the advisors pane, not on a page.
  fix: 'overview',
  fill: 'overview',
  brief: 'views',
  retailor: 'views',
}

export const ADVISOR_LABEL: Record<AdvisorId, string> = {
  review: 'CV review',
  voice: 'Writing consistency',
  drift: 'Cross-language check',
  achievements: 'Achievement mining',
  jobfit: 'Job fit report',
  profile: 'Profile generator',
  intro: 'View introduction',
  letter: 'Cover letter draft',
  section: 'Section gaps',
  ats: 'ATS keyword audit',
  hygiene: 'Registry hygiene',
  write: 'Writing assist',
  points: 'Suggested points',
  skills: 'Suggested skills',
  fix: 'Suggested fix',
  fill: 'Fill a language',
  brief: 'Interview brief',
  retailor: 'Re-tailoring',
}

/**
 * The whole-CV advisors, whose results live in the AI advisors side pane rather
 * than on a page: "Show me" opens the pane where you are instead of navigating.
 */
export const PANE_ADVISORS: ReadonlySet<AdvisorId> = new Set<AdvisorId>(
  ['review', 'voice', 'drift', 'achievements', 'jobfit', 'fix'],
)

/**
 * The advisors that belong to ONE item's card rather than to a whole page.
 *
 * They are the reason field-level runs are in this store at all. An
 * `EditorCard` renders its children only while expanded, so collapsing the card
 * — or clicking to any other item, which collapses it for you — unmounted the
 * panel and took the in-flight request's spinner and the finished suggestion
 * with it. You could not tell whether a reply was still coming, and coming back
 * showed nothing either way. Same defect the Overview advisors had, one level
 * down.
 */
export const FIELD_ADVISORS: ReadonlySet<AdvisorId> = new Set<AdvisorId>(['write', 'points', 'skills'])

/**
 * The scope for a field advisor: which item, in which section.
 *
 * Both halves are load-bearing. The section is what `advisorSection` navigates
 * to; the item id is what keeps two projects' rewrites apart — without it,
 * starting a second one would silently replace the first, which is the bug
 * `AdvisorRun.scope` was introduced for.
 *
 * `/` rather than `::`, which `runKey` already uses to join the parts.
 */
export function fieldScope(section: string, itemId: string): string {
  return `${section}/${itemId}`
}

/** Read a field scope back. Null for anything that isn't one. */
export function parseFieldScope(scope: string | undefined): { section: string; itemId: string } | null {
  if (!scope) return null
  const at = scope.indexOf('/')
  if (at <= 0 || at === scope.length - 1) return null
  return { section: scope.slice(0, at), itemId: scope.slice(at + 1) }
}

/**
 * Which editor section a finished run wants you on.
 *
 * Scoped advisors know better than their static home: a "Section gaps" run
 * belongs to the section it examined, a view-scoped run belongs to that view's
 * editor, and a field run belongs to the section holding its item. Falls back
 * to the static map.
 */
export function advisorSection(run: Pick<AdvisorRun, 'id' | 'scope'>): string {
  if (run.id === 'section' && run.scope) return run.scope
  if (FIELD_ADVISORS.has(run.id)) {
    const parsed = parseFieldScope(run.scope)
    if (parsed) return parsed.section
  }
  return lookup(ADVISOR_HOME, run.id, 'overview')
}

export type RunStatus = 'running' | 'done' | 'error'

export interface AdvisorRun {
  id: AdvisorId
  resumeId: string
  /**
   * What this run is ABOUT, when one advisor can be run against several things:
   * the view id for an intro draft or an ATS audit, the section key for a "what's
   * missing" pass. Without it, drafting an intro for the Board CV would overwrite
   * the draft you were still reading for the Partner CV.
   *
   * Undefined for whole-CV advisors, which can only have one run at a time.
   */
  scope?: string
  status: RunStatus
  startedAt: number
  finishedAt?: number
  /** The model's reply, verbatim. Re-validated against the live CV on render. */
  raw?: string
  /**
   * The model stopped at its token limit, so `raw` is probably incomplete.
   * Absent for a pasted reply, which says nothing about how it ended.
   */
  truncated?: boolean
  /**
   * The user's own input for this run — the pasted job posting, the brief.
   * Kept because some results are only readable ALONGSIDE it: the ATS audit maps
   * the model's answers onto terms derived from the posting, so a restored run
   * with an empty textarea is a report about nothing. Not the prompt (that's
   * rebuilt from the live CV), just the part the user typed.
   */
  input?: string
  /**
   * For a run that proposes rewrites: the language and the texts it was sent.
   * Taken once, when it starts. The reply is re-parsed on every visit, and only
   * this can tell a field edited since from one that was not.
   */
  baseline?: RewriteBaseline
  error?: string
  /**
   * Suggestions the user has finished with, by the key the validator assigns.
   * 'accepted' and 'dismissed' are tracked separately so the panel can say what
   * happened rather than just hiding the row.
   */
  resolved: Record<string, 'accepted' | 'dismissed'>
  /** False until the user has looked at the finished result — drives the toast. */
  seen: boolean
  /**
   * The results list is folded away. Persisted with the run because the results
   * themselves are: folding a twelve-item review, navigating off to fix
   * something and coming back to find it open again would undo the point.
   */
  collapsed?: boolean
}

/**
 * Which run we mean. `scope` narrows an advisor that can target several things
 * (a view, a section) — see `AdvisorRun.scope`.
 */
export interface AdvisorRef {
  id: AdvisorId
  resumeId: string
  scope?: string
  /** How to take `AdvisorRun.baseline`; read once, as the run starts. */
  takeBaseline?: () => RewriteBaseline
}

interface AdvisorState {
  runs: Record<string, AdvisorRun>
  /**
   * A one-shot request that whatever surface OWNS a run's results open itself.
   *
   * Set by the toast's "Show me" alongside the navigation. Most panels are
   * simply visible where you land, but the section-gaps results live behind
   * the section bar's modal — navigating to the section showed NOTHING, which
   * was a reported bug: a button promising "show me" must end with the
   * response on screen. Deliberately not persisted (see `save`): a reveal is
   * the click that asked for it, not state worth outliving the session.
   */
  reveal: (AdvisorRef & { at: number }) | null
  requestReveal: (ref: AdvisorRef) => void
  clearReveal: () => void
  start: (ref: AdvisorRef, exec: (control: LlmCallControl) => Promise<string>, input?: string) => Promise<void>
  /**
   * Stop a run in flight. The result it was replacing comes back; with none,
   * the run is gone. Either way nothing is left to dismiss.
   */
  cancel: (ref: AdvisorRef) => void
  resolve: (ref: AdvisorRef, key: string, how: 'accepted' | 'dismissed') => void
  resolveMany: (ref: AdvisorRef, keys: readonly string[], how: 'accepted' | 'dismissed') => void
  /** Undo a resolution: a finding ticked done by mistake goes back on the list. */
  reopen: (ref: AdvisorRef, key: string) => void
  markSeen: (ref: AdvisorRef) => void
  setCollapsed: (ref: AdvisorRef, collapsed: boolean) => void
  clear: (ref: AdvisorRef) => void
  clearResume: (resumeId: string) => void
}

/**
 * How long a reveal stays actable. Navigation is synchronous, so a consumer
 * normally fires within a render — the window only matters when nothing could
 * consume it (the owning surface gated off since the run started). Without the
 * bound, that orphaned reveal would pop a modal on an unrelated visit to the
 * section minutes later.
 */
export const REVEAL_FRESH_MS = 15_000

export const runKey = ({ id, resumeId, scope }: AdvisorRef) =>
  scope ? `${resumeId}::${id}::${scope}` : `${resumeId}::${id}`

// ─── Persistence ─────────────────────────────────────────────────────────────

const STORAGE_KEY = ADVISOR_RUNS_KEY
/** A run older than this is stale advice about a CV that has moved on. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

function load(): Record<string, AdvisorRun> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, AdvisorRun>
    const now = Date.now()
    const out: Record<string, AdvisorRun> = {}
    for (const [k, run] of Object.entries(parsed)) {
      if (!run || typeof run !== 'object') continue
      if (now - (run.startedAt ?? 0) > MAX_AGE_MS) continue
      // A run that was in flight when the tab closed can never complete — there
      // is no request to reattach to. Surfacing it as an error is honest;
      // leaving it "running" would spin forever.
      out[k] = run.status === 'running'
        ? { ...run, status: 'error', error: 'Interrupted — the app closed before this finished.' }
        : run
    }
    return out
  } catch {
    return {}
  }
}

function save(runs: Record<string, AdvisorRun>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(runs))
  } catch {
    /* quota or private mode — the cache is a convenience, never load-bearing */
  }
}

// ─── Requests in flight ──────────────────────────────────────────────────────

/** Kept beside the runs rather than on them: a request cannot be persisted. */
interface InFlight {
  controller: AbortController
  /** The finished run this one is replacing, for `cancel` to put back. */
  previous?: AdvisorRun
}

const inFlight = new Map<string, InFlight>()

/** Stop the request behind a key, if there is one. Its reply is then ignored. */
function abortRun(key: string): void {
  inFlight.get(key)?.controller.abort()
  inFlight.delete(key)
}

// ─── The store ───────────────────────────────────────────────────────────────

/**
 * Forget every run held in memory. Sign-out wipes the stored copy with the
 * resume caches (lib/sync/localCache); without this the next person to sign in
 * on the same tab would still be shown the last person's runs, and the first
 * change would write them back.
 */
export function forgetAdvisorRuns(): void {
  for (const key of [...inFlight.keys()]) abortRun(key)
  useAdvisors.setState({ runs: {}, reveal: null })
}

export const useAdvisors = create<AdvisorState>((set, get) => ({
  runs: load(),
  reveal: null,

  requestReveal(ref) {
    set({ reveal: { ...ref, at: Date.now() } })
  },

  clearReveal() {
    set((s) => (s.reveal ? { reveal: null } : s))
  },

  /**
   * Start a run and see it through, regardless of what the user does next.
   *
   * `exec` is the whole request (the caller owns prompt building and the
   * privacy confirm), and the promise is deliberately NOT tied to a component:
   * the `.then` writes into this store, which the panel reads whenever it next
   * mounts. Navigating away mid-run is now free; only `cancel`, `clear` and a
   * newer run for the same key stop the request.
   */
  async start(ref, exec, input) {
    const key = runKey(ref)
    const before = get().runs[key]
    const previous = before?.status === 'running' ? inFlight.get(key)?.previous : before
    abortRun(key)
    const controller = new AbortController()
    inFlight.set(key, { controller, previous })
    let truncated = false

    const started: AdvisorRun = {
      id: ref.id, resumeId: ref.resumeId, scope: ref.scope, input, baseline: ref.takeBaseline?.(),
      status: 'running', startedAt: Date.now(), resolved: {}, seen: true,
    }
    set((s) => {
      const runs = { ...s.runs, [key]: started }
      save(runs)
      return { runs }
    })

    const finish = (patch: Partial<AdvisorRun>) => {
      // Cancelled, cleared, or superseded by a newer run for the same advisor:
      // a slow first reply must not overwrite a fast second.
      if (inFlight.get(key)?.controller !== controller) return
      inFlight.delete(key)
      set((s) => {
        const current = s.runs[key]
        if (!current) return s
        const runs = {
          ...s.runs,
          [key]: { ...current, ...patch, finishedAt: Date.now(), seen: false },
        }
        save(runs)
        return { runs }
      })
    }

    try {
      const raw = await exec({ signal: controller.signal, onTruncated: () => { truncated = true } })
      finish({ status: 'done', raw, ...(truncated ? { truncated } : {}) })
    } catch (e) {
      finish({ status: 'error', error: (e as Error).message || 'The run failed.' })
    }
  },

  cancel(ref) {
    const key = runKey(ref)
    if (get().runs[key]?.status !== 'running') return
    const previous = inFlight.get(key)?.previous
    abortRun(key)
    set((s) => {
      const runs = { ...s.runs }
      if (previous?.status === 'done') runs[key] = { ...previous, seen: true }
      else delete runs[key]
      save(runs)
      return { runs }
    })
  },

  resolve(ref, key, how) {
    get().resolveMany(ref, [key], how)
  },

  resolveMany(ref, keys, how) {
    if (!keys.length) return
    set((s) => {
      const k = runKey(ref)
      const run = s.runs[k]
      if (!run) return s
      const resolved = { ...run.resolved }
      for (const key of keys) resolved[key] = how
      const runs = { ...s.runs, [k]: { ...run, resolved } }
      save(runs)
      return { runs }
    })
  },

  reopen(ref, key) {
    set((s) => {
      const k = runKey(ref)
      const run = s.runs[k]
      if (!run || !(key in run.resolved)) return s
      const resolved = { ...run.resolved }
      delete resolved[key]
      const runs = { ...s.runs, [k]: { ...run, resolved } }
      save(runs)
      return { runs }
    })
  },

  markSeen(ref) {
    set((s) => {
      const k = runKey(ref)
      const run = s.runs[k]
      if (!run || run.seen) return s
      const runs = { ...s.runs, [k]: { ...run, seen: true } }
      save(runs)
      return { runs }
    })
  },

  setCollapsed(ref, collapsed) {
    set((s) => {
      const k = runKey(ref)
      const run = s.runs[k]
      if (!run || !!run.collapsed === collapsed) return s
      const runs = { ...s.runs, [k]: { ...run, collapsed } }
      save(runs)
      return { runs }
    })
  },

  clear(ref) {
    abortRun(runKey(ref))
    set((s) => {
      const runs = { ...s.runs }
      delete runs[runKey(ref)]
      save(runs)
      return { runs }
    })
  },

  clearResume(resumeId) {
    for (const [key, run] of Object.entries(get().runs)) if (run.resumeId === resumeId) abortRun(key)
    set((s) => {
      const runs = Object.fromEntries(
        Object.entries(s.runs).filter(([, r]) => r.resumeId !== resumeId),
      )
      save(runs)
      return { runs }
    })
  },
}))

// ─── Selectors ───────────────────────────────────────────────────────────────

/** The run for one advisor on one resume (and scope), or undefined. */
export function selectRun(
  runs: Record<string, AdvisorRun>,
  id: AdvisorId,
  resumeId: string,
  scope?: string,
): AdvisorRun | undefined {
  return runs[runKey({ id, resumeId, scope })]
}

/** Finished runs the user hasn't looked at yet — what the toast announces. */
export function unseenRuns(runs: Record<string, AdvisorRun>, resumeId: string): AdvisorRun[] {
  return Object.values(runs)
    .filter((r) => r.resumeId === resumeId && r.status !== 'running' && !r.seen)
    .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0))
}

/** True when anything is in flight for this resume (drives the header spinner). */
export function hasRunning(runs: Record<string, AdvisorRun>, resumeId: string): boolean {
  return Object.values(runs).some((r) => r.resumeId === resumeId && r.status === 'running')
}

/**
 * Drop the suggestions the user already dealt with. Shared by every panel so
 * "accepted or dismissed" means the same thing everywhere.
 */
export function unresolved<T extends { key: string }>(
  items: readonly T[],
  run: AdvisorRun | undefined,
): T[] {
  if (!run) return [...items]
  return items.filter((i) => !run.resolved[i.key])
}

/** Convenience for a panel: start a run through the store. */
export function startAdvisor(
  ref: AdvisorRef,
  prompt: string,
  opts: { maxTokens?: number; advanced?: boolean; input?: string } = {},
): Promise<void> {
  return useAdvisors.getState().start(
    ref,
    (control) => api.llmComplete(prompt, opts.maxTokens, opts.advanced, control),
    opts.input,
  )
}
