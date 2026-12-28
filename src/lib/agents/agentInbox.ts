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
import { applyEntries, invertEntry, sameValue, touchedId, type Patch } from '../../../shared/agentPatches'
import { isLive, isPending } from './agentAttention'
import { applyView } from '../views/viewFilter'
import { richToPlain } from '../core/richText'
import { resolve } from '../core/locales'
import { isNoCountry } from '../core/countries'
import { CV_FIELDS } from '../../../shared/cvFields'
import { lookup } from '../../../shared/lookup'
import { countryLabel } from '../editor/cardFacts'
import { employmentTypeLabel } from '../editor/employmentTypes'
import { positionTypeLabel } from '../editor/positionTypes'
import { publicationTypeLabel } from '../editor/publicationTypes'
import { courseCategoryLabel } from '../editor/courseCategories'

type Rec = Record<string, unknown>

export { isLive, isPending, isUnreviewed, attentionCount, unreviewedIds } from './agentAttention'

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
  /**
   * True when `before`/`after` are what a linked list LOSES and GAINS rather
   * than its whole value: adding one role to a position shows that role, not
   * the old and new list side by side as if something were overwritten.
   */
  diff?: boolean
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

/**
 * What a preview names things against: the open resume, read in the editor's
 * language. A plain field that LINKS to something stores its id — a role, a
 * skill, a competency, an employer — and a person asked to approve "Roles:
 * 3f2c…" cannot tell what they are approving.
 */
export interface PreviewContext {
  data: ResumeStore
  locale: string
}

function localizedText(v: unknown, locale: string): string {
  if (typeof v === 'string') return v.trim()
  if (!v || typeof v !== 'object' || Array.isArray(v)) return ''
  return text(resolve(v as Record<string, string>, locale))
}

/** An item's or registry entry's name: its `name`, else the first identity field it has. */
function nameOf(section: string, item: Rec, locale: string): string {
  const keys = ['name', ...lookup(CV_FIELDS, section, [])
    .filter((f) => !f.prose && !f.list)
    .map((f) => f.key)]
  for (const k of keys) {
    const s = localizedText(item[k], locale)
    if (s) return s
  }
  return ''
}

/**
 * The name of whatever carries `id`: a registry entry the same change creates
 * (a new role linked to a position is not in the resume until accepted), else
 * anything in the resume; the id itself when nothing does (deleted since).
 */
function nameForId(id: string, ctx: PreviewContext | undefined, created: readonly Rec[]): string {
  const fresh = created.find((x) => x.id === id)
  if (fresh) return nameOf('', fresh, ctx?.locale ?? 'en') || id
  if (!ctx) return id
  for (const [section, list] of Object.entries(ctx.data as unknown as Rec)) {
    if (!Array.isArray(list)) continue
    const hit = (list as unknown[]).find((x): x is Rec => !!x && typeof x === 'object' && (x as Rec).id === id)
    if (hit) return nameOf(section, hit, ctx.locale) || id
  }
  return id
}

/** A stored code's label, for the plain fields that store one; '' for any other field. */
function codeLabel(field: string, v: string, locale: string): string {
  switch (field) {
    case 'employment_type': return employmentTypeLabel(v)
    case 'position_type': return positionTypeLabel(v)
    case 'publication_type': return publicationTypeLabel(v)
    case 'category': return courseCategoryLabel(v)
    case 'location_country_code': return isNoCountry(v) ? 'No country' : countryLabel(v, locale)
    default: return ''
  }
}

/** A project's link lists, and the key each link names its registry entry by. */
const LINK_ID_KEYS: Readonly<Record<string, string>> = { skills: 'skill_id', roles: 'role_id', industries: 'industry_id' }

/** A linked list's ids (a project's links by the entry they point at), or null for a value that is not one. */
function idList(field: string, v: unknown): string[] | null {
  const linkKey = lookup(LINK_ID_KEYS, field, '') || null
  if (!field.endsWith('_ids') && !linkKey) return null
  if (v === null || v === undefined) return []
  if (!Array.isArray(v)) return null
  if (linkKey) return v.map((l) => (l && typeof l === 'object' ? (l as Rec)[linkKey] : null)).filter((x): x is string => typeof x === 'string')
  return v.filter((x): x is string => typeof x === 'string')
}

/** What a change to a linked list does to it: ids it gains and ids it loses. */
function idDiff(field: string, before: unknown, after: unknown): { added: string[]; removed: string[]; reordered: boolean } | null {
  const b = idList(field, before)
  const a = idList(field, after)
  if (!b || !a) return null
  const added = a.filter((x) => !b.includes(x))
  const removed = b.filter((x) => !a.includes(x))
  return { added, removed, reordered: !added.length && !removed.length && a.join() !== b.join() }
}

const isPicture = (v: unknown): v is string => typeof v === 'string' && v.startsWith('data:image/')
/**
 * One picture replacing another, in words: both sides read "A picture", and a
 * person approving that line could not tell it changed anything.
 */
function pictureSwap(a: unknown, b: unknown): { before: string; after: string } | null {
  return isPicture(a) && isPicture(b) && a !== b ? { before: 'The current picture', after: 'A new picture' } : null
}

/** A plain field's value as a person reads it: names for linked ids, labels for codes. */
function fieldLine(field: string, v: unknown, ctx: PreviewContext | undefined, created: readonly Rec[] = []): string {
  const ids = idList(field, v)
  if (ids && (ctx || created.length)) return ids.map((x) => nameForId(x, ctx, created)).join(', ')
  if (typeof v === 'string' && v.startsWith('data:image/')) return 'A picture'
  if (ctx && field.endsWith('_id') && typeof v === 'string' && v) return nameForId(v, ctx, created)
  if (typeof v === 'string' && v) return codeLabel(field, v, ctx?.locale ?? 'en') || v
  return valueLine(v)
}

function previewOf(p: Patch, ctx: PreviewContext | undefined, created: readonly Rec[]): EntryPreview {
  switch (p.kind) {
    case 'set_text': return { before: text(p.before), after: text(p.after) }
    case 'add_list_entry': return { before: '', after: Object.values(p.value).map(text).filter(Boolean).join(' / ') }
    case 'remove_list_entry': return { before: Object.values(p.value).map(text).filter(Boolean).join(' / '), after: '' }
    case 'insert_item': return { before: '', after: firstText(p.item) }
    case 'remove_item': return { before: firstText(p.before), after: '' }
    case 'add_link': return { before: '', after: text(Object.values((p.link.name ?? {}) as Rec)[0]) }
    case 'set_starred': return { before: p.before ? 'Starred' : 'Not starred', after: p.after ? 'Starred' : 'Not starred' }
    case 'set_dates': return { before: dateLine(p.before), after: dateLine(p.after) }
    case 'set_value': {
      const d = idDiff(p.field, p.before, p.after)
      if (d && (d.added.length || d.removed.length)) {
        const names = (ids: string[]) => ids.map((x) => nameForId(x, ctx, created)).join(', ')
        return { before: names(d.removed), after: names(d.added), diff: true }
      }
      return pictureSwap(p.before, p.after)
        ?? { before: fieldLine(p.field, p.before, ctx, created), after: fieldLine(p.field, p.after, ctx, created) }
    }
    case 'remove_link': return { before: text(Object.values((p.link.name ?? {}) as Rec)[0]), after: '' }
    case 'insert_view': return { before: '', after: String(p.view.name ?? '') }
    case 'remove_view': return { before: String(p.before.name ?? ''), after: '' }
    case 'update_view': return viewPreview(p.before, p.after, ctx)
    default: return { before: '', after: '' }
  }
}

/** A view setting's name as a person reads it: "page_margin" → "page margin". */
const words = (k: string): string => k.replace(/_/g, ' ')

/** An entry of a list inside a view (a section, a header row, a part) by the key it is known by. */
function entryKey(v: unknown): string | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Rec
  const k = r.key ?? r.id ?? r.role
  return typeof k === 'string' ? k : null
}

/**
 * Every setting that differs between two versions of a view, down to the one
 * value: a person approving "style" cannot tell a wider margin from a hidden
 * client name.
 */
function viewChanges(path: string, a: unknown, b: unknown, ctx: PreviewContext | undefined, out: Array<{ path: string; before: string; after: string }>): void {
  if (sameValue(a ?? null, b ?? null)) return
  const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
  const keyed = (v: unknown): v is Rec[] => Array.isArray(v) && v.length > 0 && v.every((x) => entryKey(x) !== null)
  if (keyed(a) && keyed(b)) {
    const keys = [...new Set([...a, ...b].map((x) => entryKey(x)!))]
    const order = (l: Rec[]) => l.map((x) => entryKey(x)!)
    for (const k of keys) {
      // Without the name the entry is listed under: "sections: courses key: courses" says nothing.
      const strip = (l: Rec[]) => {
        const hit = l.find((x) => entryKey(x) === k)
        return hit && Object.fromEntries(Object.entries(hit).filter(([f, v]) => f !== 'sort_order' && v !== k))
      }
      const was = strip(a)
      const now = strip(b)
      const at = `${path}: ${words(k)}`
      if (was && now) { viewChanges(at, was, now, ctx, out); continue }
      // Added or taken away: said once, then what an added one is set to.
      out.push({ path: at, before: was ? 'there' : '—', after: now ? 'added' : 'removed' })
      if (now) viewChanges(at, {}, now, ctx, out)
    }
    // Moved means the entries both lists hold changed places; one added or
    // taken away is said above and moves nothing.
    const shared = (l: Rec[], other: Rec[]) => order(l).filter((k) => order(other).includes(k))
    if (shared(a, b).join() !== shared(b, a).join()) {
      out.push({ path: `${path} order`, before: order(a).map(words).join(', '), after: order(b).map(words).join(', ') })
    }
    return
  }
  if (isObj(a) || isObj(b)) {
    const x = isObj(a) ? a : {}
    const y = isObj(b) ? b : {}
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      // Bookkeeping of the profile package, never something the view prints.
      if (['base', 'copied_at', 'source_id'].includes(k)) continue
      viewChanges(path ? `${path} ${words(k)}` : words(k), x[k], y[k], ctx, out)
    }
    return
  }
  const line = (v: unknown): string => {
    if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? nameForId(x, ctx, []) : entryKey(x) ?? valueLine(x))).join(', ')
    if (typeof v === 'string') return v.startsWith('data:image/') ? 'A picture' : text(v) || v
    return valueLine(v)
  }
  out.push({ path, ...(pictureSwap(a, b) ?? { before: line(a) || '—', after: line(b) || '—' }) })
}

function viewPreview(before: Rec, after: Rec, ctx: PreviewContext | undefined): EntryPreview {
  const changes: Array<{ path: string; before: string; after: string }> = []
  for (const k of Object.keys(after)) {
    if (k === 'excluded_item_ids') {
      const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
      const was = ids(before[k])
      const now = ids(after[k])
      const names = (l: string[]) => l.map((x) => nameForId(x, ctx, [])).join(', ')
      const hidden = now.filter((x) => !was.includes(x))
      const shown = was.filter((x) => !now.includes(x))
      if (hidden.length) changes.push({ path: 'left out', before: '—', after: names(hidden) })
      if (shown.length) changes.push({ path: 'included again', before: '—', after: names(shown) })
      continue
    }
    viewChanges(words(k), before[k], after[k], ctx, changes)
  }
  const side = (s: 'before' | 'after') => changes.map((c) => `${c.path}: ${c[s]}`).join('\n')
  return { before: side('before'), after: side('after') }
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
        // A highlight is its text per language, with no field around it.
        return typeof r.name === 'string' ? r.name : firstText(r) || Object.values(r).map(text).find(Boolean) || ''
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

/**
 * The main before/after of an entry (its first patch carries the meaning).
 * Without `ctx` a linked field's ids are shown as they are stored.
 */
export function entryPreview(e: ChangesetEntry, ctx?: PreviewContext): EntryPreview {
  if (!e.patches.length) return { before: '', after: '' }
  if (e.op === 'reorder') return reorderPreview(e.patches, ctx)
  const created = e.patches.slice(1).flatMap((x) => (x.kind === 'insert_item' ? [x.item] : []))
  const p = previewOf(e.patches[0], ctx, created)
  // A registry merge removes its source first; what a person judges is
  // source → target, and the target is named only in the label the server
  // wrote ("Merge skill: JS → JavaScript (used by 3 items)").
  if (e.op === 'merge_registry_entries') {
    const target = e.label.split(' → ').slice(1).join(' → ').replace(/ \((?:unused|used by \d+ items?)\)$/, '')
    return { before: p.before, after: target }
  }
  return p
}

/** A reorder as the moved items' names, in the order they had and the order they get. */
function reorderPreview(patches: readonly Patch[], ctx: PreviewContext | undefined): EntryPreview {
  const moves = patches.flatMap((p) => (p.kind === 'set_value' && p.field === 'sort_order' ? [p] : []))
  const num = (v: unknown) => (typeof v === 'number' ? v : 0)
  const line = (key: 'before' | 'after') => [...moves]
    .sort((a, b) => num(a[key]) - num(b[key]))
    .map((p) => nameForId(p.itemId, ctx, []))
    .join(', ')
  return { before: line('before'), after: line('after') }
}

/** True for an entry that takes something away — drawn as a warning. A merge keeps what it folds in. */
export function isRemoval(e: ChangesetEntry): boolean {
  return entryAction(e) === 'removes'
}

/**
 * What an entry does to what is already there, in the words the inbox uses.
 * Not the server's `cls`: that says whether a person must decide, and every
 * plain field waits for one — so adding a role to a position is a 'replace'
 * by class while it overwrites nothing. Reading the class as "rewrites your
 * text" told a person approving three new roles that their writing was at stake.
 */
export type EntryAction = 'adds' | 'sets' | 'rewrites' | 'changes' | 'reorders' | 'removes' | 'merges'

const isEmptyValue = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)
  || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as Rec).length)

export function entryAction(e: ChangesetEntry): EntryAction {
  if (e.op === 'merge_registry_entries') return 'merges'
  if (e.op === 'reorder' || e.op === 'reorder_highlights') return 'reorders'
  if (e.patches.some((p) => p.kind === 'remove_item' || p.kind === 'remove_view')) return 'removes'
  const p = e.patches[0]
  if (!p) return 'changes'
  switch (p.kind) {
    case 'set_text': return text(p.before) ? 'rewrites' : 'adds'
    case 'add_list_entry':
    case 'insert_item':
    case 'add_link':
    case 'insert_view':
      return 'adds'
    case 'remove_link':
    case 'remove_list_entry':
      return 'removes'
    case 'set_value': {
      const d = idDiff(p.field, p.before, p.after)
      if (d) {
        if (d.reordered) return 'reorders'
        if (!d.added.length && !d.removed.length) return 'changes'
        if (!d.removed.length) return 'adds'
        if (!d.added.length) return 'removes'
        return 'changes'
      }
      return isEmptyValue(p.before) ? 'sets' : 'changes'
    }
    default: return 'changes'
  }
}

/**
 * The warning before accepting several changes at once: what among them
 * touches something already there, by kind. Null when nothing does — adding
 * roles or filling empty fields needs no warning.
 */
export function acceptWarning(entries: readonly ChangesetEntry[]): string | null {
  const count = (as: readonly EntryAction[]) => entries.filter((e) => as.includes(entryAction(e))).length
  const one = (n: number, singular: string, plural: string) => `${n} ${n === 1 ? singular : plural}`
  const parts: string[] = []
  const rewrites = count(['rewrites'])
  const removes = count(['removes'])
  const changes = count(['changes', 'reorders', 'merges'])
  if (rewrites) parts.push(one(rewrites, 'rewrites text you wrote', 'rewrite text you wrote'))
  if (removes) parts.push(one(removes, 'removes something that is there now', 'remove something that is there now'))
  if (changes) parts.push(one(changes, 'changes a value or link that is set now', 'change a value or link that is set now'))
  if (!parts.length) return null
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  return `Of these, ${list}. You can undo the whole batch with Ctrl+Z.`
}

/** Plain-language nouns for the linked lists, so a heading reads "Add roles", not "Set Roles". */
const LINK_NOUNS: Record<string, string> = {
  role_ids: 'roles',
  skill_ids: 'skills',
  competency_ids: 'competencies',
  roles: 'roles',
  skills: 'skills',
  industries: 'industries',
}

const LINK_VERBS: Partial<Record<EntryAction, string>> = {
  adds: 'Add', removes: 'Remove', changes: 'Change', reorders: 'Reorder',
}

/** What an entry brings into the resume that a later entry can refer to by id. */
function creations(e: ChangesetEntry): Array<{ section: string; id: string }> {
  return e.patches.flatMap((p) => {
    if (p.kind === 'insert_item') return [{ section: p.section, id: String(p.item.id) }]
    if (p.kind === 'insert_view') return [{ section: 'views', id: String(p.view.id) }]
    if (p.kind === 'add_link' && p.registry) return [{ section: p.registry.section, id: String(p.registry.entry.id) }]
    return []
  })
}

function holds(data: Rec, section: string, id: string): boolean {
  const list = data[section]
  return Array.isArray(list) && list.some((x) => (x as Rec | null)?.id === id)
}

/**
 * Apply the accepted entries of a pending changeset. Entry indexes in `accepted`
 * refer to `cs.entries`; the result reports applied/stale in the same terms.
 *
 * Later ops of a call build on earlier ones, so an entry accepted by itself can
 * need one nobody has decided: the item it edits, the skill it links to, the
 * text it rewrites a second time. It is then `waiting`, not stale: it stays in
 * the inbox until the earlier one is decided. If that one was rejected it is
 * stale, and never applied as a link to an entry that does not exist.
 */
export function acceptEntries(
  data: ResumeStore,
  cs: Changeset,
  accepted: readonly number[],
  rejected: readonly number[] = [],
): { data: ResumeStore; applied: number[]; stale: number[]; waiting: number[] } {
  const order = [...accepted].sort((a, b) => a - b)
  const undecided = (i: number) => cs.entries[i].state === 'pending' && !order.includes(i) && !rejected.includes(i)
  let next = data as unknown as Rec
  const applied: number[] = []
  const stale: number[] = []
  const waiting: number[] = []
  for (const i of order) {
    const { patches } = cs.entries[i]
    const text = JSON.stringify(patches)
    const touched = new Set(patches.map(touchedId))
    const earlier = cs.entries.slice(0, i).map((e, j) => ({ e, j }))
    const missing = earlier.filter(({ e }) => creations(e).some((c) => text.includes(JSON.stringify(c.id)) && !holds(next, c.section, c.id)))
    const r = missing.length ? null : applyEntries(next, [patches])
    if (r?.applied.length) {
      next = r.data
      applied.push(i)
      continue
    }
    const open = missing.length
      ? missing.some(({ j }) => undecided(j) || waiting.includes(j))
      : earlier.some(({ e, j }) => (undecided(j) || waiting.includes(j)) && e.patches.some((p) => touched.has(touchedId(p))))
    ;(open ? waiting : stale).push(i)
  }
  return { data: next as unknown as ResumeStore, applied, stale, waiting }
}

/**
 * Undo an applied changeset: its applied entries, newest first. An entry whose
 * result a person has edited since is left alone and reported stale. `only`
 * names single entries; by default every one nobody has checked yet.
 */
export function revertEntries(
  data: ResumeStore,
  cs: Changeset,
  only?: readonly number[],
): { data: ResumeStore; reverted: number[]; stale: number[] } {
  const order = cs.entries.map((e, i) => ({ e, i })).filter((x) => isLive(x.e) && (!only || only.includes(x.i))).map((x) => x.i).reverse()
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
  const p = e.patches[0]
  if (p && p.kind === 'set_value' && idList(p.field, p.after)) {
    // The label's verb predates knowing what the list gained ("Set Roles" for a
    // list that had one role and gets a second), so the heading is rebuilt.
    const noun = lookup(LINK_NOUNS, p.field, head.split(' ').slice(1).join(' ').toLowerCase())
    const verb = LINK_VERBS[entryAction(e)]
    if (verb && noun) return `${verb} ${noun}`
  }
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
  // A reorder moves several items at once: one group, named by its label.
  if (e.op === 'reorder' && 'section' in p) return { key: `reorder:${cs.id}:${index}`, section: p.section, title: after || e.label }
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
  /** Accepted, but built on an earlier change still undecided: left in the inbox. */
  waiting: number[]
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
    const r = d.accept.length ? acceptEntries(next, d.cs, d.accept, d.reject) : { data: next, applied: [], stale: [], waiting: [] }
    next = r.data
    const asc = (xs: readonly number[]) => [...xs].sort((a, b) => a - b)
    decisions.push({ cs: d.cs, accepted: asc(r.applied), rejected: asc(d.reject), stale: asc(r.stale), waiting: asc(r.waiting) })
  }
  return { data: next, decisions }
}

/**
 * The refs the server still holds as waiting, re-read from its current list.
 * The inbox on screen is a poll old, and an agent can withdraw a changeset (or
 * another tab decide it) in between; what is no longer waiting is dropped.
 */
export function stillWaiting(refs: readonly PendingRef[], live: readonly Changeset[]): PendingRef[] {
  const byId = new Map(live.map((c) => [c.id, c]))
  return refs.flatMap((r) => {
    const cs = byId.get(r.cs.id)
    const entry = cs?.entries[r.index]
    return cs && isPending(cs) && entry?.state === 'pending' ? [{ cs, index: r.index, entry }] : []
  })
}

/**
 * Take back out what `decisions` accepted, newest first. For an acceptance the
 * server did not record: the text must not stay in the resume with no
 * changeset that says where it came from. Compare-and-swap like a revert, so
 * anything the person edited meanwhile is left alone.
 */
export function undoAccepted(data: ResumeStore, decisions: readonly Decision[]): ResumeStore {
  let next = data as unknown as Rec
  for (const d of [...decisions].reverse()) {
    next = applyEntries(next, [...d.accepted].reverse().map((i) => invertEntry(d.cs.entries[i].patches))).data
  }
  return next as unknown as ResumeStore
}
