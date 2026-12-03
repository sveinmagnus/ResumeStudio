/**
 * PURE: the agent inbox's logic — what is waiting, what was applied without a
 * person looking, what a changeset would do, and doing or undoing it.
 *
 * Two kinds of changeset reach a person (CLAUDE.md §17):
 *
 *  - PENDING: proposals. Nothing is in the resume yet. Accepting runs the
 *    ticked entries through `applyEntries` and the result goes into the store
 *    via `replaceData` — one undo step, saved like any edit.
 *  - APPLIED but UNREVIEWED: additions an apply-tier agent made directly. They
 *    are live, so they are flagged — on the inbox badge, and in the view
 *    editor for any view that would export one — until someone says "looks
 *    right" or reverts them. Exporting an invented project without anyone being
 *    told is the failure this exists to prevent.
 */

import type { ResumeStore, ResumeView } from '../types'
import type { Changeset, ChangesetEntry } from './agentApi'
import { applyEntries, invertEntry, createdIds, type Patch } from './agentPatches'
import { applyView } from './viewFilter'
import { richToPlain } from './richText'

type Rec = Record<string, unknown>

export function isPending(c: Changeset): boolean {
  return c.status === 'pending'
}

export function isUnreviewed(c: Changeset): boolean {
  return (c.status === 'applied' || c.status === 'partial') && c.reviewed_at === null
    && c.entries.some((e) => e.state === 'applied')
}

/** What the header badge counts: decisions waiting plus live, unchecked additions. */
export function attentionCount(list: readonly Changeset[]): number {
  return list.filter((c) => isPending(c) || isUnreviewed(c)).length
}

/** Item and view ids an agent created that nobody has reviewed yet. */
export function unreviewedIds(list: readonly Changeset[]): Set<string> {
  const out = new Set<string>()
  for (const c of list) {
    if (!isUnreviewed(c)) continue
    for (const e of c.entries) {
      if (e.state !== 'applied') continue
      for (const p of e.patches) for (const id of createdIds(p)) out.add(id)
    }
  }
  return out
}

/** Items of an unreviewed agent addition that this view would export. */
export function unreviewedInView(store: ResumeStore, view: ResumeView, ids: ReadonlySet<string>): number {
  if (!ids.size) return 0
  const filtered = applyView(store, view) as unknown as Rec
  let n = 0
  for (const v of Object.values(filtered)) {
    if (!Array.isArray(v)) continue
    for (const it of v as Rec[]) if (it && ids.has(String(it.id))) n++
  }
  return n
}

/** One line of before/after for the review UI. */
export interface EntryPreview {
  before: string
  after: string
}

function text(v: unknown): string {
  return typeof v === 'string' ? richToPlain(v).trim() : ''
}

function firstText(item: Rec): string {
  for (const v of Object.values(item)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const s = Object.values(v as Rec).find((x) => typeof x === 'string' && x.trim())
      if (typeof s === 'string') return text(s)
    }
  }
  return ''
}

function previewOf(p: Patch): EntryPreview {
  switch (p.kind) {
    case 'set_text': return { before: text(p.before), after: text(p.after) }
    case 'add_list_entry': return { before: '', after: Object.values(p.value).map(text).filter(Boolean).join(' / ') }
    case 'insert_item': return { before: '', after: firstText(p.item) }
    case 'remove_item': return { before: firstText(p.before), after: '' }
    case 'add_link': return { before: '', after: text(Object.values((p.link.name ?? {}) as Rec)[0]) }
    case 'set_starred': return { before: p.before ? 'Starred' : 'Not starred', after: p.after ? 'Starred' : 'Not starred' }
    case 'set_dates': return { before: dateLine(p.before), after: dateLine(p.after) }
    case 'insert_view': return { before: '', after: String(p.view.name ?? '') }
    case 'update_view': return { before: Object.keys(p.before).join(', '), after: Object.keys(p.after).join(', ') }
    default: return { before: '', after: '' }
  }
}

function dateLine(d: Rec): string {
  return Object.entries(d)
    .map(([k, v]) => {
      const ym = v as { year?: number; month?: number | null } | null
      return `${k}: ${ym && typeof ym.year === 'number' ? `${ym.year}${ym.month ? `-${String(ym.month).padStart(2, '0')}` : ''}` : '—'}`
    })
    .join(', ')
}

/** The main before/after of an entry (its first patch carries the meaning). */
export function entryPreview(e: ChangesetEntry): EntryPreview {
  return e.patches.length ? previewOf(e.patches[0]) : { before: '', after: '' }
}

/** True for an entry that takes something away — drawn as a warning. */
export function isRemoval(e: ChangesetEntry): boolean {
  return e.patches.some((p) => p.kind === 'remove_item')
}

/**
 * Apply the accepted entries of a pending changeset. Entry indexes in `accepted`
 * refer to `cs.entries`; the result reports applied/stale in the same terms.
 */
export function acceptEntries(
  data: ResumeStore,
  cs: Changeset,
  accepted: readonly number[],
): { data: ResumeStore; applied: number[]; stale: number[] } {
  const order = [...accepted].sort((a, b) => a - b)
  const r = applyEntries(data as unknown as Rec, order.map((i) => cs.entries[i].patches))
  return {
    data: r.data as unknown as ResumeStore,
    applied: r.applied.map((k) => order[k]),
    stale: r.stale.map((k) => order[k]),
  }
}

/**
 * Undo an applied changeset: its applied entries, newest first. An entry whose
 * result a person has edited since is left alone and reported stale.
 */
export function revertEntries(
  data: ResumeStore,
  cs: Changeset,
): { data: ResumeStore; reverted: number[]; stale: number[] } {
  const order = cs.entries.map((e, i) => ({ e, i })).filter((x) => x.e.state === 'applied').map((x) => x.i).reverse()
  const r = applyEntries(data as unknown as Rec, order.map((i) => invertEntry(cs.entries[i].patches)))
  return {
    data: r.data as unknown as ResumeStore,
    reverted: r.applied.map((k) => order[k]),
    stale: r.stale.map((k) => order[k]),
  }
}
