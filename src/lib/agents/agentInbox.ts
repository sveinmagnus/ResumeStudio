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

import type { ResumeStore, ResumeView } from '../../../shared/types'
import type { Changeset, ChangesetEntry } from './agentApi'
import { applyEntries, invertEntry, createdIds, type Patch } from '../../../shared/agentPatches'
import { applyView } from '../views/viewFilter'
import { richToPlain } from '../core/richText'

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
    case 'set_value': return { before: valueLine(p.before), after: valueLine(p.after) }
    case 'insert_view': return { before: '', after: String(p.view.name ?? '') }
    case 'update_view': return { before: Object.keys(p.before).join(', '), after: Object.keys(p.after).join(', ') }
    default: return { before: '', after: '' }
  }
}

/**
 * A plain field's value as one readable line: a list by its entries' names or
 * first text (a key point, a contact), an object (CEFR levels) as key: value.
 */
function valueLine(v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'string' || typeof v === 'number') return String(v)
  if (Array.isArray(v)) {
    return v
      .map((e) => {
        if (e === null || e === undefined) return ''
        if (typeof e !== 'object') return String(e)
        const r = e as Rec
        return typeof r.name === 'string' ? r.name : firstText(r)
      })
      .filter(Boolean)
      .join(', ')
  }
  if (typeof v === 'object') return Object.entries(v as Rec).map(([k, x]) => `${k}: ${String(x)}`).join(', ')
  return ''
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
  if (!e.patches.length) return { before: '', after: '' }
  const p = previewOf(e.patches[0])
  // A registry merge removes its source first; what a person judges is
  // source → target, and the target is named only in the label the server
  // wrote ("Merge skill: JS → JavaScript (used by 3 items)").
  if (e.op === 'merge_registry_entries') {
    const target = e.label.split(' → ').slice(1).join(' → ').replace(/ \((?:unused|used by \d+ items?)\)$/, '')
    return { before: p.before, after: target }
  }
  return p
}

/** True for an entry that takes something away — drawn as a warning. A merge keeps what it folds in. */
export function isRemoval(e: ChangesetEntry): boolean {
  return e.op !== 'merge_registry_entries' && e.patches.some((p) => p.kind === 'remove_item')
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

// ─── Waiting changes, grouped by the item they touch ─────────────────────────
//
// An agent sends changesets in the order it worked, and one call can touch
// several items and several languages of one field, each as its own entry. Read
// as sent, the inbox interleaved them: an item's Norwegian rewrite three rows
// from its English one, another item between. A person decides per ITEM, so the
// inbox shows one group per item — across every changeset — with each field's
// languages side by side in a fixed order: primary, secondary, then the rest.

/** One waiting entry and where it lives, so a decision can be recorded. */
export interface PendingRef {
  cs: Changeset
  index: number
  entry: ChangesetEntry
}

/** One field of one item (all its languages), or one non-text change. */
export interface FieldChange {
  key: string
  /** What happens, without the item's name or the language ("Rewrite Description"). */
  heading: string
  refs: PendingRef[]
}

/** Every waiting change to one item (or to one new item, or one view). */
export interface ItemGroup {
  key: string
  /** The section the item lives in, for its label; null for a view. */
  section: string | null
  /** The item's name as the agent's request named it. */
  title: string
  changes: FieldChange[]
}

/** The language a text entry writes, or null for an entry that is not per-language. */
export function entryLocale(e: ChangesetEntry): string | null {
  const p = e.patches[0]
  return p && p.kind === 'set_text' ? p.locale : null
}

/** Locales in reading order: the two the person edits in first, then the rest A–Z. */
export function localeOrder(primary: string, secondary: string | null, locales: readonly string[]): string[] {
  const lead = [primary, secondary].filter((l): l is string => !!l)
  return [...lead, ...[...new Set(locales)].filter((l) => !lead.includes(l)).sort()]
}

/** "Rewrite Description (no, #2) — Acme" → "Rewrite Description #2". */
export function entryHeading(e: ChangesetEntry): string {
  const head = e.label.split(' — ')[0]
  const locale = entryLocale(e)
  if (!locale) return head.split(': ')[0]
  const plain = ` (${locale})`
  if (head.endsWith(plain)) return head.slice(0, -plain.length)
  // A list entry's language is written with its position: " (no, #2)".
  const at = head.lastIndexOf(` (${locale}, #`)
  if (at >= 0 && head.endsWith(')')) return `${head.slice(0, at)} ${head.slice(at + locale.length + 4, -1)}`
  return head
}

function groupOf(cs: Changeset, index: number, e: ChangesetEntry): { key: string; section: string | null; title: string } {
  const p = e.patches[0]
  const after = e.label.split(' — ').slice(1).join(' — ')
  if (!p) return { key: `entry:${cs.id}:${index}`, section: null, title: e.label }
  switch (p.kind) {
    case 'insert_item':
      // A new item has no id the resume knows yet: it is its own group.
      return { key: `new:${cs.id}:${index}`, section: p.section, title: e.label }
    case 'insert_view':
      return { key: `new-view:${cs.id}:${index}`, section: null, title: e.label }
    case 'update_view':
    case 'remove_view':
      return { key: `view:${p.viewId}`, section: null, title: e.label }
    default:
      // "Rewrite Description (en) — Acme" names the item after the dash;
      // "Remove projects: Acme" after the colon.
      return {
        key: `${p.section}:${p.itemId}`,
        section: p.section,
        title: after || e.label.split(': ').slice(1).join(': ') || e.label,
      }
  }
}

function fieldKey(e: ChangesetEntry, cs: Changeset, index: number): string {
  const p = e.patches[0]
  if (p && p.kind === 'set_text') return `text:${p.field}:${p.index ?? ''}`
  return `entry:${cs.id}:${index}`
}

/**
 * The waiting entries of every pending changeset, grouped by item, each item's
 * text changes merged per field with their languages in `order`. Groups and
 * fields keep the order the agent first touched them in; a field's languages
 * follow `order`, unknown ones last.
 */
export function groupPending(list: readonly Changeset[], order: readonly string[]): ItemGroup[] {
  const groups = new Map<string, ItemGroup & { fields: Map<string, FieldChange> }>()
  const oldestFirst = [...list].filter(isPending).sort((a, b) => a.created_at.localeCompare(b.created_at))
  for (const cs of oldestFirst) {
    cs.entries.forEach((entry, index) => {
      if (entry.state !== 'pending') return
      const g = groupOf(cs, index, entry)
      let group = groups.get(g.key)
      if (!group) {
        group = { ...g, changes: [], fields: new Map() }
        groups.set(g.key, group)
      }
      const fk = fieldKey(entry, cs, index)
      let field = group.fields.get(fk)
      if (!field) {
        field = { key: fk, heading: entryHeading(entry), refs: [] }
        group.fields.set(fk, field)
        group.changes.push(field)
      }
      field.refs.push({ cs, index, entry })
    })
  }
  const rank = (ref: PendingRef) => {
    const l = entryLocale(ref.entry)
    const i = l ? order.indexOf(l) : -1
    return i < 0 ? order.length : i
  }
  return [...groups.values()].map(({ fields: _fields, ...g }) => ({
    ...g,
    changes: g.changes.map((f) => ({ ...f, refs: [...f.refs].sort((a, b) => rank(a) - rank(b)) })),
  }))
}

/** Every ref of a group, in display order. */
export function groupRefs(g: ItemGroup): PendingRef[] {
  return g.changes.flatMap((f) => f.refs)
}

/** A stable id for one waiting entry, for ticks and decisions. */
export function refKey(r: PendingRef): string {
  return `${r.cs.id}#${r.index}`
}

/** What a decision across several changesets does, per changeset. */
export interface Decision {
  cs: Changeset
  accepted: number[]
  rejected: number[]
  stale: number[]
}

/**
 * Accept `accept` and reject `reject`, across however many changesets they come
 * from: the accepted entries are applied to `data` changeset by changeset (one
 * result, so the caller makes it ONE undo step), and each changeset gets the
 * decisions that belong to it — nothing about entries it was not asked about.
 */
export function decideAcross(
  data: ResumeStore,
  accept: readonly PendingRef[],
  reject: readonly PendingRef[],
): { data: ResumeStore; decisions: Decision[] } {
  const byCs = new Map<string, { cs: Changeset; accept: number[]; reject: number[] }>()
  const slot = (r: PendingRef) => {
    let d = byCs.get(r.cs.id)
    if (!d) { d = { cs: r.cs, accept: [], reject: [] }; byCs.set(r.cs.id, d) }
    return d
  }
  for (const r of accept) slot(r).accept.push(r.index)
  for (const r of reject) slot(r).reject.push(r.index)
  let next = data
  const decisions: Decision[] = []
  for (const d of byCs.values()) {
    const r = d.accept.length ? acceptEntries(next, d.cs, d.accept) : { data: next, applied: [], stale: [] }
    next = r.data
    const asc = (xs: readonly number[]) => [...xs].sort((a, b) => a - b)
    decisions.push({ cs: d.cs, accepted: asc(r.applied), rejected: asc(d.reject), stale: asc(r.stale) })
  }
  return { data: next, decisions }
}
