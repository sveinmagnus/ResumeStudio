/**
 * Resume Studio — "Bulk summarize" work list.
 *
 * The section-level sibling of `DualField`'s per-column Summarize button: it
 * finds every short-description field that is empty but COULD be filled, so the
 * section bar can offer to run the AI summarizer over the lot.
 *
 * The rule matches DualField's exactly, deliberately — a batch must fill the
 * same fields the per-field buttons would, or the count lies:
 *   - one job per (item, locale), never per item;
 *   - a job exists only where the SOURCE has real text in THAT locale (the
 *     summarizer writes in the language it reads — a Norwegian description
 *     yields a Norwegian summary), and the TARGET is empty there;
 *   - "real text" means text after stripping rich markup, so an empty `<p></p>`
 *     is not a source.
 *
 * Pure except for `richToPlain` (DOMParser) — jsdom-testable, like viewText.
 */

import type { ResumeStore, LocalizedString } from '../../../shared/types'
import { richToPlain } from '../core/richText'
import { CV_FIELDS } from '../../../shared/cvFields'
import { resolve } from '../core/locales'
import { lookup } from '../../../shared/lookup'
import { BULK_RUN_PREFIX } from '../sync/localCache'

/** Which long field feeds which short field, per section. */
export interface SummaryFieldPair {
  /** The long description the summary is drawn FROM. */
  source: string
  /** The single-line field the summary lands IN. */
  target: string
  /**
   * 'extract' keeps the source's own words (a testimonial is someone else's
   * writing); absent → the ordinary rewritten summary.
   */
  mode?: 'extract'
}

/**
 * The sections whose editor offers a Summarize button, and the field pair it
 * uses. Mirrors the `summarizeFrom` wiring in the editors — if you add the
 * button to a new section's DualField, add it here too or the batch will
 * quietly skip that section.
 *
 * Projects and Employment summarize from `long_description` (their
 * `description` is the short project/role name), everything else from its own
 * main description field.
 */
export const SUMMARY_FIELDS: Readonly<Record<string, SummaryFieldPair>> = {
  projects: { source: 'long_description', target: 'short_description' },
  work_experiences: { source: 'long_description', target: 'short_description' },
  positions: { source: 'description', target: 'short_description' },
  educations: { source: 'description', target: 'short_description' },
  courses: { source: 'description', target: 'short_description' },
  certifications: { source: 'description', target: 'short_description' },
  presentations: { source: 'description', target: 'short_description' },
  publications: { source: 'abstract', target: 'short_description' },
  honor_awards: { source: 'description', target: 'short_description' },
  key_competencies: { source: 'description', target: 'short_description' },
  recommendations: { source: 'text', target: 'short_description', mode: 'extract' },
}

/** The field pair for a section, or undefined when it has no summary field. */
export function summaryFields(section: string): SummaryFieldPair | undefined {
  return SUMMARY_FIELDS[section]
}

/**
 * The plain-text summarizable content of a rich value, or `''` when there's
 * nothing worth sending to a model.
 *
 * Shared by this batch and DualField's per-column button so both agree on what
 * "has a source" means — the batch count must match the buttons exactly.
 *
 * Emptiness needs more than a trim: `richToPlain` renders list items with a
 * bullet, so an empty `<ul><li></li></ul>` flattens to a lone "•" and would
 * otherwise read as text and cost a real LLM call. Require at least one letter
 * or digit.
 */
export function summarizableSource(rich: string | undefined): string {
  const text = richToPlain(rich ?? '').trim()
  return /[\p{L}\p{N}]/u.test(text) ? text : ''
}

/**
 * The entry's heading as the reader sees it — "Customer: Statoil", "Employer:
 * Cartavio", "Course: Kubernetes Fundamentals" — in `locale`.
 *
 * Sent with the summarize request so the prompt can name the exact words the
 * line must NOT spend itself on. The complaint that started this was a model
 * answering "Consultant for Statoil" for an entry already headed *Statoil —
 * Consultant*: a model given only the description has no way to know that
 * sentence is already on screen, so it restates the most salient thing it read.
 *
 * The identity fields come from `CV_FIELDS` (`prose: false`) rather than a
 * second per-section table — that map already exists to say which fields NAME
 * an item and which are writing, and a copy of it would drift.
 */
export function summaryContext(section: string, item: unknown, locale: string): string[] {
  if (!item || typeof item !== 'object') return []
  const rec = item as Record<string, unknown>
  const out: string[] = []
  for (const field of lookup(CV_FIELDS, section, [])) {
    if (field.prose || field.list) continue
    // Resolved, not raw: the heading itself falls back across locales, so a
    // customer name stored only in `en` is still what the reader sees here.
    const value = resolve(asLocalized(rec[field.key]), locale).trim()
    if (value) out.push(`${field.label}: ${value}`)
  }
  return out
}

/** One summarize job: fill `target[locale]` of item `id` from `source`. */
export interface SummaryTarget {
  id: string
  locale: string
  /** Plain-text source, already stripped of rich markup and trimmed. */
  source: string
  /** The item's heading lines in `locale` — see {@link summaryContext}. */
  context: string[]
}

/** A completed job, ready to apply. */
export interface SummaryResult {
  id: string
  locale: string
  text: string
}

function asLocalized(v: unknown): LocalizedString {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as LocalizedString) : {}
}

/**
 * Every (item, locale) pair in `section` whose summary is empty and whose
 * source has text to summarize — the work list, in item order then locale
 * order.
 *
 * `locales` is normally the columns the user can actually see (primary, plus
 * secondary when shown): filling a language that isn't on screen would be a
 * surprise, and the user can switch columns and re-run.
 *
 * Disabled items are skipped — they're excluded from every export, so
 * spending LLM calls on them is waste.
 */
export function emptySummaryTargets(
  store: ResumeStore,
  section: string,
  locales: string[],
  /** Include fields that already have text, to be replaced (the user chose to). */
  overwrite = false,
): SummaryTarget[] {
  const fields = summaryFields(section)
  if (!fields) return []
  const items = (store[section as keyof ResumeStore] ?? []) as unknown as Record<string, unknown>[]
  if (!Array.isArray(items)) return []

  const wanted = [...new Set(locales.filter(Boolean))]
  const out: SummaryTarget[] = []
  for (const item of items) {
    // An imported or older-build store can hold something that isn't an item;
    // the section bar must show a count, not crash.
    if (!item || typeof item !== 'object') continue
    if (item['disabled'] === true) continue
    const id = typeof item['id'] === 'string' ? item['id'] : ''
    if (!id) continue
    const source = asLocalized(item[fields.source])
    const target = asLocalized(item[fields.target])
    for (const locale of wanted) {
      // A short description the user already has is kept unless they asked
      // for every field to be redone.
      if (!overwrite && (target[locale] ?? '').trim()) continue
      const text = summarizableSource(source[locale])
      if (!text) continue
      out.push({ id, locale, source: text, context: summaryContext(section, item, locale) })
    }
  }
  return out
}

/**
 * Apply completed summaries to `store`, returning a NEW store.
 *
 * Applied in one pass and fed to `replaceData` so a whole batch is a single
 * undo step — a run of twenty is one Ctrl+Z, not twenty (CLAUDE.md §7). Each
 * result merges into the item's existing localized value, so a summary written
 * for `no` never disturbs an `en` one already there.
 *
 * Results whose item has since vanished are ignored rather than resurrecting it.
 */
export function applySummaries(
  store: ResumeStore,
  section: string,
  results: SummaryResult[],
  /** Replace text already there. Off: a field filled in during the run (by
   *  hand, while the batch was working) keeps what was typed. */
  overwrite = true,
): ResumeStore {
  const fields = summaryFields(section)
  if (!fields || results.length === 0) return store

  const byId = new Map<string, SummaryResult[]>()
  for (const r of results) {
    if (!r.text.trim()) continue
    const list = byId.get(r.id)
    if (list) list.push(r)
    else byId.set(r.id, [r])
  }
  if (byId.size === 0) return store

  const items = (store[section as keyof ResumeStore] ?? []) as unknown as Record<string, unknown>[]
  if (!Array.isArray(items)) return store

  const next = items.map((item) => {
    const id = item['id']
    const hits = typeof id === 'string' ? byId.get(id) : undefined
    if (!hits) return item
    const merged: LocalizedString = { ...asLocalized(item[fields.target]) }
    for (const r of hits) {
      if (!overwrite && (merged[r.locale] ?? '').trim()) continue
      merged[r.locale] = r.text.trim()
    }
    return { ...item, [fields.target]: merged }
  })

  return { ...store, [section]: next } as ResumeStore
}

// ─── Interrupted runs: what a pass has not reached yet ──────────────────────

/**
 * A bulk pass that stopped before the end — a quota, a dropped connection, or
 * the user pressing Stop. It holds the fields the pass has NOT reached, so the
 * pass can be continued without redoing (and re-paying for) the ones it did.
 *
 * This is the only reliable marker for a REPLACE pass: every field already has
 * text, so "still empty" says nothing about what the new pass covered.
 *
 * `before` is each field's text when the pass started. A field that no longer
 * matches it was edited by hand since, and a continue leaves it alone — the
 * same apply-time re-check `assistProposals` makes.
 *
 * Kept in localStorage per (resume, section): it is a record of a tool run, not
 * CV content, so it must never be saved, synced, snapshotted or undone. It
 * lives until the pass finishes or a new one replaces it.
 */
export interface BulkRun {
  v: 1
  overwrite: boolean
  locales: string[]
  startedAt: string
  pending: Array<{ id: string; locale: string; before: string; failures?: number }>
}

/** After this many failed attempts at one field, a continue skips it. */
export const MAX_FIELD_FAILURES = 2

const runKey = (resumeId: string, section: string) => `${BULK_RUN_PREFIX}${resumeId}.${section}`

/** The interrupted pass for this section, or null. Tolerates anything stored. */
export function loadBulkRun(resumeId: string, section: string): BulkRun | null {
  try {
    const raw = localStorage.getItem(runKey(resumeId, section))
    if (!raw) return null
    const o = JSON.parse(raw) as Partial<BulkRun>
    if (o?.v !== 1 || !Array.isArray(o.pending) || !Array.isArray(o.locales)) return null
    const pending = o.pending.filter((p): p is BulkRun['pending'][number] =>
      !!p && typeof p.id === 'string' && typeof p.locale === 'string' && typeof p.before === 'string')
    if (!pending.length) return null
    return {
      v: 1, overwrite: o.overwrite === true, locales: o.locales.filter((l) => typeof l === 'string'),
      startedAt: typeof o.startedAt === 'string' ? o.startedAt : '', pending,
    }
  } catch {
    return null
  }
}

/** Store the pass's remainder; an empty remainder clears it (the pass is done). */
export function saveBulkRun(resumeId: string, section: string, run: BulkRun | null): void {
  try {
    if (!run || run.pending.length === 0) localStorage.removeItem(runKey(resumeId, section))
    else localStorage.setItem(runKey(resumeId, section), JSON.stringify(run))
  } catch { /* storage disabled or full: the pass simply cannot be continued */ }
}

/** A fresh record for a pass about to start over `list`. */
export function startBulkRun(
  store: ResumeStore, section: string, list: SummaryTarget[], locales: string[], overwrite: boolean, now = new Date(),
): BulkRun {
  return {
    v: 1, overwrite, locales: [...locales], startedAt: now.toISOString(),
    pending: list.map((t) => ({ id: t.id, locale: t.locale, before: targetText(store, section, t.id, t.locale) })),
  }
}

function targetText(store: ResumeStore, section: string, id: string, locale: string): string {
  const fields = summaryFields(section)
  const items = (store[section as keyof ResumeStore] ?? []) as unknown as Record<string, unknown>[]
  if (!fields || !Array.isArray(items)) return ''
  const item = items.find((it) => it && typeof it === 'object' && it['id'] === id)
  return (asLocalized(item?.[fields.target])[locale] ?? '').trim()
}

/**
 * What continuing `run` would do against the CV as it is NOW: the targets
 * still worth running, and the fields left out because a person changed them,
 * they disappeared, or they kept failing.
 */
export function continueTargets(store: ResumeStore, section: string, run: BulkRun): {
  targets: SummaryTarget[]
  edited: number
  gone: number
  failing: Array<{ id: string; locale: string }>
} {
  const fields = summaryFields(section)
  const items = (store[section as keyof ResumeStore] ?? []) as unknown as Record<string, unknown>[]
  const out = { targets: [] as SummaryTarget[], edited: 0, gone: 0, failing: [] as Array<{ id: string; locale: string }> }
  if (!fields || !Array.isArray(items)) return out
  const byId = new Map(items.filter((it) => it && typeof it === 'object').map((it) => [it['id'], it]))
  for (const p of run.pending) {
    const item = byId.get(p.id)
    const text = item ? summarizableSource(asLocalized(item[fields.source])[p.locale]) : ''
    if (!item || item['disabled'] === true || !text) { out.gone += 1; continue }
    if (targetText(store, section, p.id, p.locale) !== p.before) { out.edited += 1; continue }
    if ((p.failures ?? 0) >= MAX_FIELD_FAILURES) { out.failing.push({ id: p.id, locale: p.locale }); continue }
    out.targets.push({ id: p.id, locale: p.locale, source: text, context: summaryContext(section, item, p.locale) })
  }
  return out
}

/** The remainder after a pass over `attempted`: drop the done, count a failure on the one that failed. */
export function remainderAfter(
  run: BulkRun, done: ReadonlyArray<{ id: string; locale: string }>, failed: { id: string; locale: string } | null,
): BulkRun {
  const key = (x: { id: string; locale: string }) => `${x.id}\u0000${x.locale}`
  const finished = new Set(done.map(key))
  const failedKey = failed ? key(failed) : null
  return {
    ...run,
    pending: run.pending
      .filter((p) => !finished.has(key(p)))
      .map((p) => (key(p) === failedKey ? { ...p, failures: (p.failures ?? 0) + 1 } : p)),
  }
}

// ─── Pacing: staying under a provider's request limit ───────────────────────

/**
 * Seconds between requests when the pacing preference is 'auto'. Google's free
 * Gemini tier allows about 15 requests a minute, and a bulk pass hit it after
 * roughly fifteen calls every time; just over four seconds keeps under it. The
 * other providers bill rather than throttle at this volume, and a local model
 * paces itself by being slow, so they run unpaced — a 429 still waits out.
 */
export function autoPacingMs(provider: string): number {
  return provider === 'gemini' ? 4_500 : 0
}

/** The longest provider-asked wait a run sits through before it stops instead. */
export const MAX_QUOTA_WAIT_MS = 2 * 60_000
/** Waits after a 429 that names none, one per retry of the same field. */
export const QUOTA_BACKOFF_MS = [15_000, 30_000, 60_000] as const

export interface BatchCallError { status?: number; retryAfterMs?: number; message?: string }

export interface BatchHooks {
  call: (t: SummaryTarget) => Promise<string>
  /** Resolves after `ms`, early if the run is cancelled. */
  sleep: (ms: number) => Promise<void>
  cancelled: () => boolean
  paceMs: number
  onDone?: (n: number) => void
  /** A quota wait began (`ms` long) or ended (0). */
  onWait?: (ms: number) => void
}

export interface BatchOutcome {
  results: SummaryResult[]
  /** Every field the pass finished, including ones whose reply was empty. */
  done: Array<{ id: string; locale: string }>
  failed: { id: string; locale: string } | null
  failure: string | null
}

/**
 * Run `list` one field at a time, paced, waiting out a provider's quota
 * refusal (as long as it asks for a pause, not a new day), and stopping on any
 * other failure. Pure apart from the hooks, so the rules are testable without a
 * model or a clock.
 */
export async function runSummaryBatch(list: SummaryTarget[], hooks: BatchHooks): Promise<BatchOutcome> {
  const out: BatchOutcome = { results: [], done: [], failed: null, failure: null }
  let first = true
  for (const t of list) {
    if (hooks.cancelled()) break
    if (!first && hooks.paceMs > 0) {
      await hooks.sleep(hooks.paceMs)
      if (hooks.cancelled()) break
    }
    first = false
    let attempt = 0
    for (;;) {
      try {
        const text = await hooks.call(t)
        if (text.trim()) out.results.push({ id: t.id, locale: t.locale, text })
        out.done.push({ id: t.id, locale: t.locale })
        hooks.onDone?.(out.done.length)
        break
      } catch (e) {
        const err = (e ?? {}) as BatchCallError
        const wait = err.status === 429 ? (err.retryAfterMs ?? QUOTA_BACKOFF_MS[attempt]) : undefined
        if (wait !== undefined && attempt < QUOTA_BACKOFF_MS.length && wait <= MAX_QUOTA_WAIT_MS && !hooks.cancelled()) {
          attempt += 1
          hooks.onWait?.(wait)
          await hooks.sleep(wait)
          hooks.onWait?.(0)
          if (hooks.cancelled()) return out
          continue
        }
        out.failed = { id: t.id, locale: t.locale }
        out.failure = err.message || 'Summarize failed'
        return out
      }
    }
  }
  return out
}
