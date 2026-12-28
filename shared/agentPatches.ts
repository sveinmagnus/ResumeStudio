/**
 * PURE: the one patch applier for agent changes, used on both sides.
 *
 * The server resolves an agent's op into patches (before/after against the
 * resume as it stood), stores them, and applies apply-tier additions itself;
 * the browser applies the ones a person accepted through `replaceData`, so a
 * whole accepted changeset is ONE undo step and saves through the ordinary path
 * with its conflict handling. One applier, so the two can never disagree.
 *
 * Every patch is compare-and-swap: one whose before-value the resume no longer
 * holds is reported STALE and skipped, never forced — the person's newer edit
 * always wins over a proposal written against older text.
 */

import type { LocalizedString } from './types'
export type { LocalizedString }

type Rec = Record<string, unknown>

export type Patch =
  | { kind: 'set_text'; section: string; itemId: string; field: string; locale: string; index?: number; before: string; after: string }
  /** `at`: where the entry stood, so undoing a removal puts it back in its place. */
  /**
   * `others`: how many entries saying exactly this the list holds BESIDES this
   * one. Set when one of several identical entries is removed, so that undoing
   * the removal can tell "the one I took is missing" from "already back".
   */
  | { kind: 'add_list_entry'; section: string; itemId: string; field: string; value: LocalizedString; at?: number; others?: number }
  | { kind: 'remove_list_entry'; section: string; itemId: string; field: string; value: LocalizedString; at?: number; others?: number }
  | { kind: 'insert_item'; section: string; item: Rec; keepOrder?: boolean }
  | { kind: 'remove_item'; section: string; itemId: string; before: Rec; loose?: boolean }
  | { kind: 'add_link'; section: string; itemId: string; field: string; link: Rec; registry?: { section: string; entry: Rec } }
  | { kind: 'remove_link'; section: string; itemId: string; field: string; link: Rec; registry?: { section: string; entry: Rec } }
  | { kind: 'set_starred'; section: string; itemId: string; before: boolean; after: boolean }
  | { kind: 'set_dates'; section: string; itemId: string; before: Rec; after: Rec }
  | { kind: 'set_value'; section: string; itemId: string; field: string; before: unknown; after: unknown }
  | { kind: 'insert_view'; view: Rec }
  | { kind: 'remove_view'; viewId: string; before: Rec }
  | { kind: 'update_view'; viewId: string; before: Rec; after: Rec }

/** JSON with sorted keys, so two equal values compare equal whatever their key order. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Rec
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v ?? null)
}

export function sameValue(a: unknown, b: unknown): boolean {
  return stableJson(a) === stableJson(b)
}

function without(o: Rec, key: string): Rec {
  const c = { ...o }
  delete c[key]
  return c
}

function arr(data: Rec, section: string): Rec[] | null {
  const v = data[section]
  return Array.isArray(v) ? (v as Rec[]) : null
}

/**
 * A section as a list, for the patches that change an item in place. The
 * header (`resume`) is one object, not a list: it reads as a one-item list
 * and `putList` writes it back as the object, so text and field patches reach it
 * like any item while nothing can insert into it or remove it.
 */
function listOf(data: Rec, section: string): Rec[] | null {
  const v = data[section]
  if (Array.isArray(v)) return v as Rec[]
  return v && typeof v === 'object' ? [v as Rec] : null
}

function putList(data: Rec, section: string, list: Rec[]): void {
  data[section] = Array.isArray(data[section]) ? list : list[0]
}

/**
 * A slot's text, with a BLANK one read as ''. Whitespace or markup with no
 * words in it (`<p></p>`, `<p><br></p>`, `&nbsp;`) is what imports and older
 * editors left in "empty" fields. Read literally, it made an agent's fill of an
 * empty field a replacement, and the editor tidying it to '' on a click made
 * that suggestion stale. No person can tell those values from empty, so
 * neither may the classifier or the compare-and-swap.
 */
export function textOrEmpty(s: string): string {
  const words = s.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').trim()
  return words ? s : ''
}

/**
 * A non-localized value as the compare-and-swap reads it: absent, null, '' and
 * an empty list are all "nothing there". The editor writes '' where a template
 * holds null (a cleared text box), and neither is a value anyone could see.
 */
export function valueOrNull(v: unknown): unknown {
  if (v === undefined || v === null) return null
  if (typeof v === 'string') return v.trim() ? v : null
  if (Array.isArray(v) && v.length === 0) return null
  return v
}

function slot(item: Rec, field: string, locale: string, index?: number): string {
  const holder = index === undefined
    ? item[field]
    : (Array.isArray(item[field]) ? (item[field] as unknown[])[index] : undefined)
  if (!holder || typeof holder !== 'object') return ''
  const v = (holder as Rec)[locale]
  return typeof v === 'string' ? v : ''
}

/** The registries `registryReferenced` knows how to search. */
const LINKED_REGISTRIES = new Set(['skills', 'roles', 'industries'])

/** Every place a registry entry id can be referenced from inside one resume. */
function registryReferenced(data: Rec, section: string, id: string): boolean {
  const linkField = section === 'skills' ? 'skills' : section === 'roles' ? 'roles' : 'industries'
  const idKey = section === 'skills' ? 'skill_id' : section === 'roles' ? 'role_id' : 'industry_id'
  for (const p of arr(data, 'projects') ?? []) {
    const links = p[linkField]
    if (Array.isArray(links) && links.some((l) => (l as Rec | null)?.[idKey] === id)) return true
  }
  const idLists: Array<[string, string]> = section === 'skills'
    ? [['courses', 'skill_ids'], ['certifications', 'skill_ids']]
    : section === 'roles' ? [['work_experiences', 'role_ids'], ['positions', 'role_ids']] : []
  for (const [s, k] of idLists) {
    for (const it of arr(data, s) ?? []) {
      const ids = it[k]
      if (Array.isArray(ids) && ids.includes(id)) return true
    }
  }
  return false
}

/** The entry with this id and where it sits, or null when there is none. */
function locate(list: readonly Rec[] | null | undefined, id: unknown): { idx: number, item: Rec } | null {
  const idx = list?.findIndex((it) => it.id === id) ?? -1
  const item = list?.[idx]
  return item ? { idx, item } : null
}

/**
 * Apply one patch to `data` (a shallow-copied resume), mutating only copies.
 * Returns false when the resume no longer matches what the patch expects.
 */
function applyOne(data: Rec, p: Patch): boolean {
  switch (p.kind) {
    case 'set_text': {
      const list = listOf(data, p.section)
      const hit = locate(list, p.itemId)
      if (!list || !hit) return false
      const { idx, item } = hit
      if (textOrEmpty(slot(item, p.field, p.locale, p.index)) !== textOrEmpty(p.before)) return false
      // Writing '' (a revert of a fill) removes the slot rather than leaving an
      // empty key behind, so a revert restores the exact shape it found.
      const withSlot = (ls: Rec | undefined): Rec => {
        const next: Rec = { ...(ls ?? {}), [p.locale]: p.after }
        if (p.after === '') delete next[p.locale]
        return next
      }
      let nextField: unknown
      if (p.index === undefined) {
        nextField = withSlot(item[p.field] as Rec | undefined)
      } else {
        const entries = Array.isArray(item[p.field]) ? [...(item[p.field] as Rec[])] : []
        if (p.index < 0 || p.index >= entries.length) return false
        entries[p.index] = withSlot(entries[p.index])
        nextField = entries
      }
      const copy = [...list]
      copy[idx] = { ...item, [p.field]: nextField }
      putList(data, p.section, copy)
      return true
    }
    case 'add_list_entry':
    case 'remove_list_entry': {
      const list = listOf(data, p.section)
      const hit = locate(list, p.itemId)
      if (!list || !hit) return false
      const { idx, item } = hit
      const entries = Array.isArray(item[p.field]) ? [...(item[p.field] as Rec[])] : []
      if (p.kind === 'add_list_entry') {
        // Already there means already applied (a retried accept): stale, not a
        // duplicate. Restoring one of several identical entries, "there" is one
        // more than the others that were left.
        if (entries.filter((e) => sameValue(e, p.value)).length !== (p.others ?? 0)) return false
        entries.splice(p.at ?? entries.length, 0, { ...p.value })
      } else {
        // The one the op named when it is still there (two entries can say the
        // same thing); else the last that matches, for a list reordered since.
        let at = p.at !== undefined && p.at >= 0 && p.at < entries.length && sameValue(entries[p.at], p.value) ? p.at : -1
        for (let i = entries.length - 1; at < 0 && i >= 0; i--) if (sameValue(entries[i], p.value)) at = i
        if (at < 0) return false
        entries.splice(at, 1)
      }
      const copy = [...list]
      copy[idx] = { ...item, [p.field]: entries }
      putList(data, p.section, copy)
      return true
    }
    case 'insert_item': {
      const list = arr(data, p.section) ?? []
      if (list.some((it) => it.id === p.item.id)) return false
      let item = { ...p.item }
      // Top of the custom order, exactly as `addItem` places a new item in the editor.
      if (!p.keepOrder && 'sort_order' in item) {
        const min = list.reduce((m, it) => Math.min(m, typeof it.sort_order === 'number' ? it.sort_order : 0), 0)
        item = { ...item, sort_order: min - 1 }
      }
      data[p.section] = [...list, item]
      return true
    }
    case 'remove_item': {
      const list = arr(data, p.section)
      const hit = locate(list, p.itemId)
      if (!list || !hit) return false
      const { idx, item: current } = hit
      const match = p.loose
        ? sameValue(without(current, 'sort_order'), without(p.before, 'sort_order'))
        : sameValue(current, p.before)
      if (!match) return false
      // Undoing the insert of a registry entry: another item may have linked to
      // it since, and removing it would leave that link pointing at nothing.
      if (p.loose && LINKED_REGISTRIES.has(p.section) && registryReferenced(data, p.section, p.itemId)) return true
      data[p.section] = list.filter((_, i) => i !== idx)
      return true
    }
    case 'add_link':
    case 'remove_link': {
      const list = listOf(data, p.section)
      const hit = locate(list, p.itemId)
      if (!list || !hit) return false
      const { idx, item } = hit
      const links = Array.isArray(item[p.field]) ? [...(item[p.field] as Rec[])] : []
      if (p.kind === 'add_link') {
        if (links.some((l) => l.id === p.link.id)) return false
        if (p.registry) {
          const reg = arr(data, p.registry.section) ?? []
          if (!reg.some((e) => e.id === p.registry!.entry.id)) {
            data[p.registry.section] = [...reg, { ...p.registry.entry }]
          }
        }
        links.push({ ...p.link, sort_order: links.length })
      } else {
        const at = links.findIndex((l) => l.id === p.link.id)
        if (at < 0) return false
        links.splice(at, 1)
      }
      const copy = [...list]
      copy[idx] = { ...item, [p.field]: links }
      putList(data, p.section, copy)
      if (p.kind === 'remove_link' && p.registry) {
        const regId = p.registry.entry.id as string
        if (!registryReferenced(data, p.registry.section, regId)) {
          const reg = arr(data, p.registry.section) ?? []
          data[p.registry.section] = reg.filter((e) => e.id !== regId)
        }
      }
      return true
    }
    case 'set_starred': {
      const list = listOf(data, p.section)
      const hit = locate(list, p.itemId)
      if (!list || !hit) return false
      const { idx, item } = hit
      if ((item.starred === true) !== p.before) return false
      const copy = [...list]
      copy[idx] = { ...item, starred: p.after }
      putList(data, p.section, copy)
      return true
    }
    case 'set_dates': {
      const list = listOf(data, p.section)
      const hit = locate(list, p.itemId)
      if (!list || !hit) return false
      const { idx, item } = hit
      for (const k of Object.keys(p.before)) if (!sameValue(item[k] ?? null, p.before[k])) return false
      const copy = [...list]
      copy[idx] = { ...item, ...p.after }
      putList(data, p.section, copy)
      return true
    }
    case 'set_value': {
      const list = listOf(data, p.section)
      const hit = locate(list, p.itemId)
      if (!list || !hit) return false
      const { idx, item } = hit
      if (!sameValue(valueOrNull(item[p.field]), valueOrNull(p.before))) return false
      const copy = [...list]
      copy[idx] = { ...item, [p.field]: p.after }
      putList(data, p.section, copy)
      return true
    }
    case 'insert_view': {
      const views = arr(data, 'views') ?? []
      if (views.some((v) => v.id === p.view.id)) return false
      data.views = [...views, { ...p.view }]
      return true
    }
    case 'remove_view': {
      const views = arr(data, 'views') ?? []
      const hit = locate(views, p.viewId)
      if (!hit) return false
      const { idx } = hit
      if (!sameValue(without(hit.item, 'updated_at'), without(p.before, 'updated_at'))) return false
      data.views = views.filter((_, i) => i !== idx)
      return true
    }
    case 'update_view': {
      const views = arr(data, 'views') ?? []
      const hit = locate(views, p.viewId)
      if (!hit) return false
      const { idx, item: view } = hit
      for (const k of Object.keys(p.before)) if (!sameValue(view[k] ?? null, p.before[k])) return false
      const copy = [...views]
      copy[idx] = { ...view, ...p.after, updated_at: new Date().toISOString() }
      data.views = copy
      return true
    }
  }
}

export interface ApplyResult {
  data: Rec
  /** Indexes (into the given list) that were applied. */
  applied: number[]
  /** Indexes skipped because the resume no longer matched. */
  stale: number[]
}

/** Apply patches in order. A stale one is skipped and reported; the rest still apply. */
export function applyPatches(data: Rec, patches: readonly Patch[]): ApplyResult {
  const next: Rec = { ...data }
  const applied: number[] = []
  const stale: number[] = []
  patches.forEach((p, i) => {
    if (applyOne(next, p)) applied.push(i)
    else stale.push(i)
  })
  return { data: next, applied, stale }
}

/** The patch that undoes `p`, given how it was applied. */
export function invertPatch(p: Patch): Patch {
  switch (p.kind) {
    case 'set_text': return { ...p, before: p.after, after: p.before }
    case 'add_list_entry': return { ...p, kind: 'remove_list_entry' }
    case 'remove_list_entry': return { ...p, kind: 'add_list_entry' }
    case 'insert_item': return { kind: 'remove_item', section: p.section, itemId: String(p.item.id), before: p.item, loose: true }
    case 'remove_item': return { kind: 'insert_item', section: p.section, item: p.before, keepOrder: true }
    case 'add_link': return { ...p, kind: 'remove_link' }
    case 'remove_link': return { ...p, kind: 'add_link' }
    case 'set_starred': return { ...p, before: p.after, after: p.before }
    case 'set_dates': return { ...p, before: p.after, after: p.before }
    case 'set_value': return { ...p, before: p.after, after: p.before }
    case 'insert_view': return { kind: 'remove_view', viewId: String(p.view.id), before: p.view }
    case 'remove_view': return { kind: 'insert_view', view: p.before }
    case 'update_view': return { ...p, before: p.after, after: p.before }
  }
}

/** Ids of items and views a patch creates — what an "unreviewed addition" marker points at. */
export function createdIds(p: Patch): string[] {
  if (p.kind === 'insert_item') return [String(p.item.id)]
  if (p.kind === 'insert_view') return [String(p.view.id)]
  return []
}

export { touchedId } from './agentPatchIds'


/** Apply each entry as a unit: an entry with any stale patch applies none of them. */
export function applyEntries(data: Rec, groups: readonly Patch[][]): { data: Rec; applied: number[]; stale: number[] } {
  let cur = data
  const applied: number[] = []
  const stale: number[] = []
  groups.forEach((g, i) => {
    const r = applyPatches(cur, g)
    if (r.stale.length) stale.push(i)
    else { cur = r.data; applied.push(i) }
  })
  return { data: cur, applied, stale }
}

/** The patches that undo one entry, in reverse order. */
export function invertEntry(patches: readonly Patch[]): Patch[] {
  const undo = [...patches].reverse().map(invertPatch)
  // A registry entry this entry created goes last. It stays while anything
  // links to it, and the entry's own links must be undone before that is asked,
  // whichever order the op wrote them in.
  const created = (p: Patch): boolean => p.kind === 'remove_item' && p.loose === true && LINKED_REGISTRIES.has(p.section)
  return [...undo.filter((p) => !created(p)), ...undo.filter(created)]
}
