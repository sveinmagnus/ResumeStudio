/**
 * Agent ops: validate, resolve into patches, classify. Pure.
 *
 * THE RULE (CLAUDE.md §17): an agent may ADD; only a person may
 * REPLACE or REMOVE. Every op is resolved against the resume as it stands and
 * classified:
 *
 *  - `add` — fills an EMPTY prose slot, appends a highlight, creates an item,
 *    a link or a view, or edits something this same token added that nobody
 *    has reviewed yet.
 *  - `replace` — overwrites non-empty text, touches an identity field, a plain
 *    field or a date, stars/unstars, reorders, removes, merges registry
 *    entries, or edits an existing view.
 *
 * The tier (`policy.ts`) decides what each class may do; this module never
 * writes anything. A malformed op is an ERROR with a message the model can act
 * on — never silently ignored, because an agent that thinks its edit landed
 * will build on it.
 */

import { randomUUID } from 'node:crypto'
import { agentFieldOf, agentFieldsOf, dateFieldsOf, hasStarred, isAgentSection, REGISTRY_SECTIONS } from './fields.js'
import { emptyItemOf, itemSpecOf } from './itemSpecs.js'
import { parseScalar, scalarFieldOf, scalarFieldsOf, type ScalarCtx, type ScalarField } from './scalars.js'
import { rev, storedText, itemLabel, itemName } from './digest.js'
import { mergeRegistryEntries, removeRegistryEntry, REGISTRY_KINDS } from './registryOps.js'
import { normalizeViewProfile, overridePart, overriddenKeys, resolveViewPackage, type ProfileFieldKey } from '../../shared/viewProfile.js'
import { newIndustry, newItem, newRole, newSkill, newViewBase, TEMPLATE_SECTIONS, type TemplateSection } from '../../shared/itemTemplates.js'
import { sameValue, textOrEmpty, valueOrNull, type Patch, type LocalizedString } from '../../shared/agentPatches.js'
import {
  AGENT_LOCALES, FOOTER_FIELDS, HEADER_FIELDS, patchFormat, patchHeaderRows, SECTION_STYLE_FIELDS, VIEW_STYLE_FIELDS,
} from './viewFormat.js'
import { isRec, str, items, why, SINGLE_SECTIONS, type Rec } from './rec.js'
import { detailOf } from './viewScope.js'

export type OpClass = 'add' | 'replace'

export interface ResolvedOp {
  /** The op name the agent sent. */
  op: string
  label: string
  why: string
  cls: OpClass
  patches: Patch[]
}

export type OpResult = { ok: true; resolved: ResolvedOp } | { ok: false; error: string }

export interface OpContext {
  data: Rec
  /** The resume's supported locales — the only slots an agent may write. */
  locales: readonly string[]
  primary: string
  /** Locales this token may write (grant), or null for all supported ones. */
  writableLocales: readonly string[] | null
  /**
   * Items/views this token created in changesets nobody has reviewed yet, each
   * with the value the agent last left it at. Read through `agentOwns`.
   */
  ownUnreviewed: ReadonlyMap<string, Rec>
}

/** Rewritten by a person's drag across the whole section, without touching the item. */
function withoutOrder(r: Rec): Rec {
  const rest = { ...r }
  delete rest.sort_order
  return rest
}

/**
 * Whether `current` is still the agent's own unreviewed addition — which lets
 * it change the item without asking. Only while the item is exactly as the
 * agent left it: once a person has edited it, even without pressing review,
 * the text is theirs, and "only a person may replace" applies to it again.
 */
export function agentOwns(ctx: OpContext, current: Rec): boolean {
  const left = ctx.ownUnreviewed.get(String(current.id))
  return left !== undefined && sameValue(withoutOrder(current), withoutOrder(left))
}

/** View keys a view's section list may name — mirrors `isExportableSection` over SECTIONS. */
export const VIEW_SECTION_KEYS: readonly string[] = [
  'key_qualifications', 'key_competencies', 'projects', 'promoted_projects', 'work_experiences',
  'positions', 'educations', 'courses', 'certifications', 'technology_categories',
  'spoken_languages', 'presentations', 'publications', 'honor_awards', 'recommendations',
  'references', 'skill_matrix',
]

const DETAILS = ['off', 'summary', 'full'] as const


const MAX_ITEMS_IN_SECTION = 500

function norm(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ')
}

function findItem(data: Rec, section: string, id: unknown): Rec | null {
  if (typeof id !== 'string' || !id) return null
  return items(data, section).find((it) => it.id === id) ?? null
}

function canWriteLocale(ctx: OpContext, locale: unknown): locale is string {
  if (typeof locale !== 'string' || !ctx.locales.includes(locale)) return false
  return !ctx.writableLocales || ctx.writableLocales.includes(locale)
}

function localeError(ctx: OpContext, locale: unknown): string {
  return `locale ${JSON.stringify(locale)} is not writable here; writable locales: ${(ctx.writableLocales ?? ctx.locales).join(', ')}`
}

/** "2024-03" | "2024" | {year, month} | null → YearMonth | null, or undefined when invalid. */
export function parseYearMonth(v: unknown): { year: number; month: number | null } | null | undefined {
  if (v === null) return null
  let year: number, month: number | null
  if (typeof v === 'string') {
    const m = /^(\d{4})(?:-(\d{1,2}))?$/.exec(v.trim())
    if (!m) return undefined
    year = Number(m[1])
    month = m[2] ? Number(m[2]) : null
  } else if (isRec(v) && typeof v.year === 'number') {
    year = v.year
    month = typeof v.month === 'number' ? v.month : null
  } else {
    return undefined
  }
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return undefined
  if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) return undefined
  return { year, month }
}


/** A localized value from `string | {locale: text}`, every slot stored via `storedText`. */
function localizedInput(
  ctx: OpContext,
  field: { key: string; rich?: boolean; prose: boolean; multiline?: boolean },
  v: unknown,
): { value: LocalizedString } | { error: string } {
  const out: LocalizedString = {}
  const entries: Array<[string, unknown]> = typeof v === 'string' || (isRec(v) && ('paragraphs' in v || 'bullets' in v))
    ? [[ctx.primary, v]]
    : isRec(v) ? Object.entries(v) : []
  if (!entries.length) return { error: `${field.key}: expected text or {locale: text}` }
  for (const [locale, text] of entries) {
    if (!canWriteLocale(ctx, locale)) return { error: `${field.key}: ${localeError(ctx, locale)}` }
    const r = storedText({ key: field.key, label: field.key, prose: field.prose, rich: field.rich, multiline: field.multiline }, text)
    if ('error' in r) return { error: `${field.key}.${locale}: ${r.error}` }
    out[locale] = r.value
  }
  return { value: out }
}

// ─── Registry interning (project links) ──────────────────────────────────────

const LINK_KINDS = {
  skill: { field: 'skills', registry: 'skills', idKey: 'skill_id' },
  role: { field: 'roles', registry: 'roles', idKey: 'role_id' },
  industry: { field: 'industries', registry: 'industries', idKey: 'industry_id' },
} as const

type LinkKind = keyof typeof LINK_KINDS

/**
 * Every item a registry kind can be attached to, and the field that holds it:
 * a project embeds link objects (`skills`/`roles`/`industries`), the rest
 * keep an id list (`role_ids`, `skill_ids`). Derived from the same table
 * the merge and removal ops rewrite, so a place an agent can attach a role is
 * always a place a merge repoints.
 */
export const LINK_SITES: Readonly<Record<LinkKind, Readonly<Record<string, string>>>> = {
  skill: { projects: 'skills', ...Object.fromEntries(REGISTRY_KINDS.skill.idLists) },
  role: { projects: 'roles', ...Object.fromEntries(REGISTRY_KINDS.role.idLists) },
  industry: { projects: 'industries', ...Object.fromEntries(REGISTRY_KINDS.industry.idLists) },
}

function linkKindOf(v: unknown): LinkKind | null {
  return v === 'skill' || v === 'role' || v === 'industry' ? v : null
}

/** The field of `section` that holds `kind`, or null where it cannot be attached. */
function linkSite(kind: LinkKind, section: string): string | null {
  return Object.hasOwn(LINK_SITES[kind], section) ? LINK_SITES[kind][section] : null
}

function siteList(kind: LinkKind): string {
  return Object.keys(LINK_SITES[kind]).join(', ')
}

function registryEntry(ctx: OpContext, kind: LinkKind, name: string, pendingCount: number): Rec {
  const id = randomUUID()
  const n = { [ctx.primary]: name }
  if (kind === 'skill') return { ...newSkill(id, n, new Date().toISOString()) }
  const order = items(ctx.data, LINK_KINDS[kind].registry).length + pendingCount
  if (kind === 'role') return { ...newRole(id, n, order) }
  return { ...newIndustry(id, n, order) }
}

/** Find a registry entry by any locale of its name, case-insensitively. */
function findRegistry(ctx: OpContext, kind: LinkKind, name: string): Rec | null {
  const key = norm(name)
  for (const e of items(ctx.data, LINK_KINDS[kind].registry)) {
    if (isRec(e.name) && Object.values(e.name).some((v) => typeof v === 'string' && norm(v) === key)) return e
  }
  return null
}

/**
 * The registry entry a name means: an existing one in any of its languages
 * ("Kubernetes" and "kubernetes" are one skill), one created earlier in the
 * same op, or a new one in the primary language (`isNew`).
 */
function internEntry(
  ctx: OpContext, kind: LinkKind, rawName: unknown, created: Map<string, Rec>,
): { entry: Rec; isNew: boolean } | { error: string } {
  const name = str(rawName).replace(/\s+/g, ' ').trim()
  if (!name || name.length > 120) return { error: `${kind} name must be 1-120 characters` }
  // An id from get_registry names its entry as well as its name does.
  const byId = items(ctx.data, LINK_KINDS[kind].registry).find((e) => e.id === name)
  if (byId) return { entry: byId, isNew: false }
  // An id that matches nothing is a stale read, not a name: as a name it
  // would create an entry called after the id.
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(name)) {
    return { error: `no ${kind} with id ${JSON.stringify(name)} (ids from get_registry)` }
  }
  const ck = `${kind}:${norm(name)}`
  const found = findRegistry(ctx, kind, name) ?? created.get(ck)
  if (found) return { entry: found, isNew: false }
  // Only this registry's own new entries come before it in its order.
  const pendingHere = [...created.keys()].filter((k) => k.startsWith(`${kind}:`)).length
  const entry = registryEntry(ctx, kind, name, pendingHere)
  created.set(ck, entry)
  return { entry, isNew: true }
}

function linkPatch(
  ctx: OpContext, project: Rec, kind: LinkKind, rawName: unknown, created: Map<string, Rec>,
): { patch: Extract<Patch, { kind: 'add_link' }> } | { error: string } | { skip: true } {
  const spec = LINK_KINDS[kind]
  const interned = internEntry(ctx, kind, rawName, created)
  if ('error' in interned) return interned
  const entry = interned.entry
  const registry = interned.isNew ? { section: spec.registry, entry } : undefined
  const existing = Array.isArray(project[spec.field]) ? (project[spec.field] as Rec[]) : []
  if (existing.some((l) => isRec(l) && l[spec.idKey] === entry.id)) return { skip: true }
  const link: Rec = kind === 'skill'
    ? { id: randomUUID(), skill_id: entry.id, name: entry.name, sort_order: 0 }
    : kind === 'role'
      ? { id: randomUUID(), role_id: entry.id, name: entry.name, sort_order: 0, disabled: false }
      : { id: randomUUID(), industry_id: entry.id, name: entry.name, sort_order: 0 }
  return {
    patch: {
      kind: 'add_link', section: 'projects', itemId: String(project.id), field: spec.field, link,
      ...(registry ? { registry } : {}),
    },
  }
}

/** The registry kind an id list or link list points into, or null for one that is not a registry. */
function registryKindOf(f: ScalarField): LinkKind | null {
  return f.target === 'skills' ? 'skill' : f.target === 'roles' ? 'role' : f.target === 'industries' ? 'industry' : null
}

/** A list of registry references as an agent may send it: ids or names, or objects carrying one. */
function refList(f: ScalarField, input: unknown): { value: unknown[] } | { error: string } {
  if (input === null) return { value: [] }
  if (!Array.isArray(input) || input.length > 200) return { error: `${f.key}: a list (max 200) of ${f.target} names or ids` }
  return { value: input }
}

/**
 * An id list into a registry (`role_ids`, `skill_ids`), from ids or names: a
 * name reuses its entry in any language or creates one, as `link` does.
 */
function registryIds(
  ctx: OpContext, f: ScalarField, input: unknown, created: Map<string, Rec>,
): { ids: string[]; patches: Patch[] } | { error: string } {
  const kind = registryKindOf(f)!
  const list = refList(f, input)
  if ('error' in list) return list
  const ids: string[] = []
  const patches: Patch[] = []
  for (const v of list.value) {
    const ref = isRec(v) ? (v.id ?? v.name) : v
    const r = internEntry(ctx, kind, ref, created)
    if ('error' in r) return { error: `${f.key}: ${r.error}` }
    if (ids.includes(String(r.entry.id))) continue
    ids.push(String(r.entry.id))
    if (r.isNew) patches.push({ kind: 'insert_item', section: LINK_KINDS[kind].registry, item: r.entry, keepOrder: true })
  }
  return { ids, patches }
}

/**
 * A project's whole skill, role or industry list, in the order given, from
 * names or ids (a role may be `{name, disabled}`). A link the project already
 * has keeps its id and its snapshot name, so re-sending the list unchanged
 * changes nothing; a new one snapshots the registry name now, as the editor does.
 */
function projectLinks(
  ctx: OpContext, project: Rec, f: ScalarField, input: unknown, created: Map<string, Rec>,
): { links: Rec[]; patches: Patch[] } | { error: string } {
  const kind = registryKindOf(f)!
  const spec = LINK_KINDS[kind]
  const list = refList(f, input)
  if ('error' in list) return list
  const existing = Array.isArray(project[spec.field]) ? (project[spec.field] as unknown[]).filter(isRec) : []
  const links: Rec[] = []
  const patches: Patch[] = []
  for (const v of list.value) {
    const ref = isRec(v) ? (v.id ?? v.name) : v
    const r = internEntry(ctx, kind, ref, created)
    if ('error' in r) return { error: `${f.key}: ${r.error}` }
    if (links.some((l) => l[spec.idKey] === r.entry.id)) continue
    if (r.isNew) patches.push({ kind: 'insert_item', section: spec.registry, item: r.entry, keepOrder: true })
    const had = existing.find((l) => l[spec.idKey] === r.entry.id)
    const link: Rec = had
      ? { ...had }
      : { id: randomUUID(), [spec.idKey]: r.entry.id, name: r.entry.name, sort_order: 0, ...(kind === 'role' ? { disabled: false } : {}) }
    if (kind === 'role' && isRec(v) && 'disabled' in v) {
      if (typeof v.disabled !== 'boolean') return { error: `${f.key}: disabled must be true or false` }
      link.disabled = v.disabled
    }
    link.sort_order = links.length
    links.push(link)
  }
  return { links, patches }
}

/**
 * Replacing what is there requires having read it: the rev proves which
 * version the agent is replacing, and a mismatch means someone changed it since.
 */
function requireRev(op: Rec, current: unknown, missing: string, stale: string): string | null {
  if (op.expect_rev === rev(current)) return null
  return op.expect_rev === undefined ? missing : stale
}

/** A removal always says why: it is drawn in red in the inbox with this text. */
function needsWhy(op: Rec, name: string): string | null {
  return why(op).length < 10 ? `${name} needs a "why" a person can judge (10+ characters)` : null
}

// ─── The ops ─────────────────────────────────────────────────────────────────

function setText(ctx: OpContext, op: Rec): OpResult {
  const section = str(op.section)
  if (!isAgentSection(section)) return { ok: false, error: `unknown section ${JSON.stringify(op.section)}` }
  const field = agentFieldOf(section, op.field)
  if (!field) {
    if (scalarFieldOf(section, op.field)) {
      return { ok: false, error: `${String(op.field)} is not a text field: use set_field {section, item_id, field, value}` }
    }
    return { ok: false, error: `unknown field ${JSON.stringify(op.field)} for ${section}; fields: ${agentFieldsOf(section).map((f) => f.key).join(', ')}` }
  }
  const item = findItem(ctx.data, section, op.item_id)
  if (!item) return { ok: false, error: `no ${section} item with id ${JSON.stringify(op.item_id)}` }
  if (!canWriteLocale(ctx, op.locale)) return { ok: false, error: localeError(ctx, op.locale) }
  const locale = op.locale as string

  let index: number | undefined
  let before: string
  if (field.list) {
    if (typeof op.index !== 'number' || !Number.isInteger(op.index)) {
      return { ok: false, error: `${field.key} is a list: give "index" to change an entry, or use add_highlight to append one` }
    }
    const list = Array.isArray(item[field.key]) ? (item[field.key] as unknown[]) : []
    if (op.index < 0 || op.index >= list.length) {
      return { ok: false, error: list.length ? `index ${op.index} is out of range (0-${list.length - 1})` : `${field.key} has no entries yet` }
    }
    index = op.index
    const entry = list[index]
    before = isRec(entry) ? str(entry[locale]) : ''
  } else {
    before = isRec(item[field.key]) ? str((item[field.key] as Rec)[locale]) : ''
  }
  // A blank slot (whitespace, `<p></p>`) is empty to everyone who looks at it:
  // filling it is an addition that needs no expect_rev, like a truly empty one.
  before = textOrEmpty(before)

  const stored = storedText(field.list ? { ...field, rich: false } : field, op.text)
  if ('error' in stored) return { ok: false, error: stored.error }
  if (stored.value === before) return { ok: false, error: 'the text is unchanged' }

  const stale = before !== '' ? requireRev(op, before,
    'this slot already has text; send expect_rev (from get_items) to propose replacing it',
    'stale: the text changed since you read it (expect_rev does not match); read it again') : null
  if (stale) return { ok: false, error: stale }
  if (REGISTRY_SECTIONS.includes(section) && field.key === 'name') {
    const clash = registryClash(ctx, section, String(item.id), stored.value)
    if (clash) return { ok: false, error: clash }
  }

  const own = agentOwns(ctx, item)
  const cls: OpClass = own || (before === '' && field.prose) ? 'add' : 'replace'
  return {
    ok: true,
    resolved: {
      op: 'set_text',
      label: `${before ? 'Rewrite' : 'Fill'} ${field.label} (${locale}${index !== undefined ? `, #${index + 1}` : ''}) — ${itemLabel(section, item, ctx.primary)}`,
      why: why(op),
      cls,
      patches: [{
        kind: 'set_text', section, itemId: String(item.id), field: field.key, locale,
        ...(index !== undefined ? { index } : {}), before, after: stored.value,
      }],
    },
  }
}

function addHighlight(ctx: OpContext, op: Rec): OpResult {
  const project = findItem(ctx.data, 'projects', op.item_id)
  if (!project) return { ok: false, error: `no project with id ${JSON.stringify(op.item_id)}` }
  const r = localizedInput(ctx, { key: 'highlights', prose: true }, op.text)
  if ('error' in r) return { ok: false, error: r.error }
  const existing = Array.isArray(project.highlights) ? (project.highlights as unknown[]) : []
  if (existing.length >= 30) return { ok: false, error: 'this project already has 30 highlights' }
  if (existing.some((h) => sameValue(h, r.value))) return { ok: false, error: 'that highlight already exists' }
  return {
    ok: true,
    resolved: {
      op: 'add_highlight',
      label: `Add highlight — ${itemLabel('projects', project, ctx.primary)}`,
      why: why(op),
      cls: 'add',
      patches: [{ kind: 'add_list_entry', section: 'projects', itemId: String(project.id), field: 'highlights', value: r.value }],
    },
  }
}

/** The project a highlight op names and its highlights, read as the agent last saw them. */
function highlightsOf(ctx: OpContext, op: Rec): { project: Rec; list: LocalizedString[] } | { error: string } {
  const project = findItem(ctx.data, 'projects', op.item_id)
  if (!project) return { error: `no project with id ${JSON.stringify(op.item_id)}` }
  const list = Array.isArray(project.highlights) ? (project.highlights as LocalizedString[]) : []
  // An index means nothing without the list it was read from.
  const stale = requireRev(op, project.highlights ?? [],
    `${str(op.op)} needs expect_rev: the project's highlights_rev from get_items`,
    'stale: the highlights changed since you read them (expect_rev does not match); read them again')
  return stale ? { error: stale } : { project, list }
}

function removeHighlight(ctx: OpContext, op: Rec): OpResult {
  const h = highlightsOf(ctx, op)
  if ('error' in h) return { ok: false, error: h.error }
  const at = op.index
  if (typeof at !== 'number' || !Number.isInteger(at) || at < 0 || at >= h.list.length) {
    return { ok: false, error: h.list.length ? `index must be 0-${h.list.length - 1}` : 'this project has no highlights' }
  }
  const noWhy = needsWhy(op, 'remove_highlight')
  if (noWhy) return { ok: false, error: noWhy }
  const others = h.list.filter((e) => sameValue(e, h.list[at])).length - 1
  return {
    ok: true,
    resolved: {
      op: 'remove_highlight',
      label: `Remove highlight #${at + 1} — ${itemLabel('projects', h.project, ctx.primary)}`,
      why: why(op),
      cls: agentOwns(ctx, h.project) ? 'add' : 'replace',
      patches: [{ kind: 'remove_list_entry', section: 'projects', itemId: String(h.project.id), field: 'highlights', value: h.list[at], at, ...(others > 0 ? { others } : {}) }],
    },
  }
}

function reorderHighlights(ctx: OpContext, op: Rec): OpResult {
  const h = highlightsOf(ctx, op)
  if ('error' in h) return { ok: false, error: h.error }
  const order = Array.isArray(op.order) ? op.order as unknown[] : []
  if (order.length !== h.list.length || new Set(order).size !== order.length || order.some((i) => typeof i !== 'number' || !(i in h.list))) {
    return { ok: false, error: `order must list every index 0-${h.list.length - 1} once, in the new order` }
  }
  if (order.every((x, i) => x === i)) return { ok: false, error: 'that is already the order' }
  return {
    ok: true,
    resolved: {
      op: 'reorder_highlights',
      label: `Reorder highlights — ${itemLabel('projects', h.project, ctx.primary)}`,
      why: why(op),
      cls: agentOwns(ctx, h.project) ? 'add' : 'replace',
      patches: [{
        kind: 'set_value', section: 'projects', itemId: String(h.project.id), field: 'highlights',
        before: h.list, after: order.map((i) => h.list[i as number]),
      }],
    },
  }
}

/** Offer the resume in one more language; its slots start empty. Removing one deletes text everywhere, so that stays in the app. */
function addLanguage(ctx: OpContext, op: Rec): OpResult {
  const locale = str(op.locale)
  if (!AGENT_LOCALES.includes(locale)) return { ok: false, error: `locale must be one of ${AGENT_LOCALES.join(', ')}` }
  if (ctx.writableLocales && !ctx.writableLocales.includes(locale)) return { ok: false, error: localeError(ctx, locale) }
  const header = items(ctx.data, 'resume')[0]
  if (!header) return { ok: false, error: 'this resume has no header' }
  // Read from the document, not `ctx.locales`, which is fixed for the whole call: an earlier op may have added one.
  const stored = Array.isArray(header.supported_locales) ? header.supported_locales.filter((l) => typeof l === 'string') : []
  const current = stored.length ? stored : ctx.locales
  if (current.includes(locale)) return { ok: false, error: `the resume already has ${locale}` }
  return {
    ok: true,
    resolved: {
      op: 'add_language',
      label: `Add language ${locale}`,
      why: why(op),
      cls: 'replace',
      patches: [{
        kind: 'set_value', section: 'resume', itemId: String(header.id), field: 'supported_locales',
        before: header.supported_locales ?? null, after: [...current, locale],
      }],
    },
  }
}

function addItem(ctx: OpContext, op: Rec): OpResult {
  const section = str(op.section)
  const spec = itemSpecOf(section)
  if (!spec || !isAgentSection(section)) return { ok: false, error: `add_item does not support section ${JSON.stringify(op.section)}` }
  if (items(ctx.data, section).length >= MAX_ITEMS_IN_SECTION) return { ok: false, error: `${section} is full` }
  if (!isRec(op.fields)) return { ok: false, error: 'add_item needs "fields": an object of field values' }
  const fields = op.fields

  const id = randomUUID()
  const item: Rec = (TEMPLATE_SECTIONS as readonly string[]).includes(section)
    ? { ...newItem(section as TemplateSection, id) }
    : { id, ...emptyItemOf(spec) }
  const allowed = new Set<string>([
    ...agentFieldsOf(section).map((f) => f.key),
    ...spec.dates,
    ...scalarFieldsOf(section).map((s) => s.key),
    ...(['skill', 'role', 'industry'] as const).filter((k) => linkSite(k, section)).map((k) => LINK_KINDS[k].field),
  ])
  for (const k of Object.keys(fields)) {
    if (!allowed.has(k)) return { ok: false, error: `${section} has no field "${k}"; allowed: ${[...allowed].join(', ')}` }
  }

  for (const f of agentFieldsOf(section)) {
    if (!(f.key in fields)) continue
    if (f.list) {
      const raw = fields[f.key]
      if (!Array.isArray(raw) || raw.length > 30) return { ok: false, error: `${f.key} must be a list (max 30) of text or {locale: text}` }
      const list: LocalizedString[] = []
      for (const entry of raw) {
        const r = localizedInput(ctx, { key: f.key, prose: true }, entry)
        if ('error' in r) return { ok: false, error: r.error }
        list.push(r.value)
      }
      item[f.key] = list
      continue
    }
    const r = localizedInput(ctx, f, fields[f.key])
    if ('error' in r) return { ok: false, error: r.error }
    item[f.key] = r.value
  }

  for (const key of spec.dates) {
    if (!(key in fields)) continue
    const d = parseYearMonth(fields[key])
    if (d === undefined) return { ok: false, error: `${key}: use "YYYY-MM", "YYYY" or null` }
    item[key] = d
  }
  const sctx = scalarCtx(ctx, item)
  const created = new Map<string, Rec>()
  const refPatches: Patch[] = []
  for (const f of scalarFieldsOf(section)) {
    // Project links take names below, with the rest of the link fields.
    if (!(f.key in fields) || f.kind === 'links') continue
    if (f.kind === 'ids' && registryKindOf(f)) {
      const r = registryIds(ctx, f, fields[f.key], created)
      if ('error' in r) return { ok: false, error: r.error }
      item[f.key] = r.ids
      refPatches.push(...r.patches)
      continue
    }
    const r = parseScalar(f, fields[f.key], sctx)
    if ('error' in r) return { ok: false, error: r.error }
    item[f.key] = r.value
  }

  if (!itemName(section, item, ctx.primary)) return { ok: false, error: 'a new item needs at least its name/title field' }
  const label = itemLabel(section, item, ctx.primary)

  // Refuse a duplicate: same name in any language and the same start. An agent
  // retrying a batch is the commonest way the same project gets added twice.
  // A reference or a letter is named by a person's or a job's name, which two
  // of them may share.
  const startKey = JSON.stringify(item.start ?? item.date ?? item.issued ?? null)
  const names = new Set<string>()
  for (const f of agentFieldsOf(section)) {
    if (f.prose || f.list || !isRec(item[f.key])) continue
    for (const v of Object.values(item[f.key] as Rec)) if (typeof v === 'string' && v) names.add(norm(v))
    break
  }
  for (const existing of section === 'references' || section === 'cover_letters' ? [] : items(ctx.data, section)) {
    const first = agentFieldsOf(section).find((f) => !f.prose && !f.list)
    if (!first || !isRec(existing[first.key])) continue
    const theirs = Object.values(existing[first.key] as Rec).filter((v): v is string => typeof v === 'string').map(norm)
    const theirStart = JSON.stringify(existing.start ?? existing.date ?? existing.issued ?? null)
    if (theirStart === startKey && theirs.some((n) => names.has(n))) {
      return { ok: false, error: `looks like a duplicate of existing item ${String(existing.id)} ("${itemLabel(section, existing, ctx.primary)}")` }
    }
  }

  const patches: Patch[] = []
  const linkPatches: Patch[] = [...refPatches]
  if (section === 'projects') {
    for (const kind of ['skill', 'role', 'industry'] as const) {
      const key = LINK_KINDS[kind].field
      if (!(key in fields)) continue
      const names = fields[key]
      if (!Array.isArray(names) || names.length > 40) return { ok: false, error: `${key} must be a list of names (max 40)` }
      // "Kubernetes" and "kubernetes" are one skill: link each entry once.
      const linked = new Set<unknown>()
      for (const n of names) {
        const r = linkPatch(ctx, item, kind, n, created)
        if ('error' in r) return { ok: false, error: r.error }
        if ('skip' in r) continue
        const entryId = r.patch.link[LINK_KINDS[kind].idKey]
        if (linked.has(entryId)) continue
        linked.add(entryId)
        linkPatches.push(r.patch)
      }
    }
  } else {
    // Roles on a job or position, skills on a course or certification: an id
    // list on the item itself, with any new registry entry inserted after it.
    for (const kind of ['skill', 'role', 'industry'] as const) {
      const site = linkSite(kind, section)
      const key = LINK_KINDS[kind].field
      if (!site || !(key in fields)) continue
      const names = fields[key]
      if (!Array.isArray(names) || names.length > 40) return { ok: false, error: `${key} must be a list of names (max 40)` }
      const ids = Array.isArray(item[site]) ? [...(item[site] as unknown[])] : []
      for (const n of names) {
        const r = internEntry(ctx, kind, n, created)
        if ('error' in r) return { ok: false, error: r.error }
        if (ids.includes(r.entry.id)) continue
        ids.push(r.entry.id)
        if (r.isNew) linkPatches.push({ kind: 'insert_item', section: LINK_KINDS[kind].registry, item: r.entry, keepOrder: true })
      }
      item[site] = ids
    }
  }
  patches.push({ kind: 'insert_item', section, item }, ...linkPatches)
  return {
    ok: true,
    resolved: { op: 'add_item', label: `Add ${section.replace(/_/g, ' ')}: ${label}`, why: why(op), cls: 'add', patches },
  }
}

/**
 * Attach a skill, role or industry by NAME to any item that holds one: a
 * project's links, a job's or position's roles, a course's or certification's
 * skills. An addition wherever it lands — it overwrites nothing — so an
 * apply-tier token's role on a position lands like its role on a project.
 */
function link(ctx: OpContext, op: Rec): OpResult {
  const kind = linkKindOf(op.kind)
  if (!kind) return { ok: false, error: 'kind must be skill, role or industry' }
  const section = op.section === undefined ? 'projects' : str(op.section)
  const site = linkSite(kind, section)
  if (!site) return { ok: false, error: `a ${kind} can be linked to: ${siteList(kind)} (not ${JSON.stringify(op.section)})` }
  if (section !== 'projects') return linkToIdList(ctx, op, kind, section, site)
  const project = findItem(ctx.data, 'projects', op.item_id)
  if (!project) return { ok: false, error: `no project with id ${JSON.stringify(op.item_id)}` }
  const r = linkPatch(ctx, project, kind, op.name, new Map())
  if ('error' in r) return { ok: false, error: r.error }
  if ('skip' in r) return { ok: false, error: `the project already has that ${kind}` }
  const added = r.patch.link
  return {
    ok: true,
    resolved: {
      op: 'link',
      label: `Link ${kind} "${linkedName(ctx, op, { id: added[LINK_KINDS[kind].idKey], name: added.name })}" — ${itemLabel('projects', project, ctx.primary)}`,
      why: why(op),
      cls: 'add',
      patches: [r.patch],
    },
  }
}

/** What a person reads as the thing linked: the name the agent wrote, or the entry's when it sent an id. */
function linkedName(ctx: OpContext, op: Rec, entry: Rec): string {
  const sent = str(op.name).replace(/\s+/g, ' ').trim()
  return sent === entry.id ? registryName(entry, ctx.primary) : sent
}

function linkToIdList(ctx: OpContext, op: Rec, kind: LinkKind, section: string, field: string): OpResult {
  const item = findItem(ctx.data, section, op.item_id)
  if (!item) return { ok: false, error: `no ${section} item with id ${JSON.stringify(op.item_id)}` }
  const r = internEntry(ctx, kind, op.name, new Map())
  if ('error' in r) return { ok: false, error: r.error }
  const before = Array.isArray(item[field]) ? (item[field] as unknown[]) : []
  if (before.includes(r.entry.id)) return { ok: false, error: `the item already has that ${kind}` }
  const patches: Patch[] = [{ kind: 'set_value', section, itemId: String(item.id), field, before: item[field] ?? null, after: [...before, r.entry.id] }]
  if (r.isNew) patches.push({ kind: 'insert_item', section: LINK_KINDS[kind].registry, item: r.entry, keepOrder: true })
  return {
    ok: true,
    resolved: {
      op: 'link',
      label: `Link ${kind} "${linkedName(ctx, op, r.entry)}" — ${itemLabel(section, item, ctx.primary)}`,
      why: why(op),
      cls: 'add',
      patches,
    },
  }
}

/**
 * Take ONE skill, role or industry off one item, leaving the registry entry
 * (and every other item's link to it) alone. A removal: always a person's
 * call, with a reason — the narrow alternative to remove_registry_entry.
 */
function unlink(ctx: OpContext, op: Rec): OpResult {
  const kind = linkKindOf(op.kind)
  if (!kind) return { ok: false, error: 'kind must be skill, role or industry' }
  const section = op.section === undefined ? 'projects' : str(op.section)
  const site = linkSite(kind, section)
  if (!site) return { ok: false, error: `a ${kind} is linked only to: ${siteList(kind)} (not ${JSON.stringify(op.section)})` }
  const item = findItem(ctx.data, section, op.item_id)
  if (!item) return { ok: false, error: `no ${section} item with id ${JSON.stringify(op.item_id)}` }
  const registry = LINK_KINDS[kind].registry
  const entry = typeof op.entry_id === 'string'
    ? items(ctx.data, registry).find((e) => e.id === op.entry_id) ?? null
    : findRegistry(ctx, kind, str(op.name))
  if (!entry) return { ok: false, error: `no ${kind} matching ${JSON.stringify(op.entry_id ?? op.name)} (send entry_id from get_registry, or its name)` }
  if (why(op).length < 10) return { ok: false, error: 'unlink needs a "why" a person can judge (10+ characters)' }
  const name = registryName(entry, ctx.primary)
  const label = `Unlink ${kind} "${name}" — ${itemLabel(section, item, ctx.primary)}`
  let patch: Patch
  if (section === 'projects') {
    const idKey = LINK_KINDS[kind].idKey
    const link = (Array.isArray(item[site]) ? (item[site] as unknown[]) : []).find((l): l is Rec => isRec(l) && l[idKey] === entry.id)
    if (!link) return { ok: false, error: `the project has no ${kind} "${name}"` }
    patch = { kind: 'remove_link', section, itemId: String(item.id), field: site, link }
  } else {
    const before = Array.isArray(item[site]) ? (item[site] as unknown[]) : []
    if (!before.includes(entry.id)) return { ok: false, error: `the item has no ${kind} "${name}"` }
    patch = { kind: 'set_value', section, itemId: String(item.id), field: site, before, after: before.filter((x) => x !== entry.id) }
  }
  return { ok: true, resolved: { op: 'unlink', label, why: why(op), cls: 'replace', patches: [patch] } }
}

/** Why `name` cannot be this entry's: another entry of the registry already has it. */
function registryClash(ctx: OpContext, registry: string, id: string, name: string): string | null {
  const clash = items(ctx.data, registry).find((e) => e.id !== id && isRec(e.name)
    && Object.values(e.name).some((v) => typeof v === 'string' && norm(v) === norm(name)))
  if (!clash) return null
  return registry === 'skill_categories'
    ? `another skill category is already called that (${String(clash.id)})`
    : `another entry is already called that (${String(clash.id)}); to make them one, use merge_registry_entries`
}

function registryName(entry: Rec, locale: string): string {
  const n = isRec(entry.name) ? entry.name : {}
  const v = n[locale]
  if (typeof v === 'string' && v.trim()) return v.trim()
  const any = Object.values(n).find((x) => typeof x === 'string' && x.trim())
  return typeof any === 'string' ? any.trim() : String(entry.id ?? '')
}

/**
 * Name a registry entry in one language: fill a missing translation (an
 * addition) or rename it (a replacement, needing the slot's rev from
 * get_registry, like replacing any text). Like a rename in the editor it
 * changes the entry only; a project keeps the name its link was made with.
 * A name another entry already has is refused — that is a merge.
 */
function setRegistryName(ctx: OpContext, op: Rec): OpResult {
  const kind = linkKindOf(op.kind)
  if (!kind) return { ok: false, error: 'kind must be skill, role or industry' }
  const registry = LINK_KINDS[kind].registry
  const entry = items(ctx.data, registry).find((e) => e.id === op.entry_id)
  if (!entry) return { ok: false, error: `no ${kind} with id ${JSON.stringify(op.entry_id)} (ids from get_registry)` }
  if (!canWriteLocale(ctx, op.locale)) return { ok: false, error: localeError(ctx, op.locale) }
  const name = str(op.name).replace(/\s+/g, ' ').trim()
  if (!name || name.length > 120) return { ok: false, error: 'name must be 1-120 characters' }
  if (/[<>]/.test(name)) return { ok: false, error: 'name is plain text: no markup' }
  const slots = isRec(entry.name) ? entry.name : {}
  const before = typeof slots[op.locale] === 'string' ? (slots[op.locale] as string) : ''
  if (before === name) return { ok: false, error: 'the name is unchanged' }
  const stale = before ? requireRev(op, before,
    'this language already has a name; send expect_rev (from get_registry "revs") to propose renaming it',
    'stale: the name changed since you read it (expect_rev does not match); read it again') : null
  if (stale) return { ok: false, error: stale }
  const clash = registryClash(ctx, registry, String(entry.id), name)
  if (clash) return { ok: false, error: clash }
  return {
    ok: true,
    resolved: {
      op: 'set_registry_name',
      label: `${before ? `Rename ${kind}` : `Name ${kind}`} (${op.locale}) — ${registryName(entry, ctx.primary)}`,
      why: why(op),
      cls: before && !agentOwns(ctx, entry) ? 'replace' : 'add',
      patches: [{ kind: 'set_text', section: registry, itemId: String(entry.id), field: 'name', locale: op.locale, before, after: name }],
    },
  }
}

function setStarred(ctx: OpContext, op: Rec): OpResult {
  const section = str(op.section)
  if (!hasStarred(section)) return { ok: false, error: `${JSON.stringify(op.section)} has no starred flag` }
  const item = findItem(ctx.data, section, op.item_id)
  if (!item) return { ok: false, error: `no ${section} item with id ${JSON.stringify(op.item_id)}` }
  if (typeof op.starred !== 'boolean') return { ok: false, error: 'starred must be true or false' }
  const before = item.starred === true
  if (before === op.starred) return { ok: false, error: `already ${op.starred ? 'starred' : 'not starred'}` }
  return {
    ok: true,
    resolved: {
      op: 'set_starred',
      label: `${op.starred ? 'Star' : 'Unstar'} — ${itemLabel(section, item, ctx.primary)}`,
      why: why(op),
      cls: agentOwns(ctx, item) ? 'add' : 'replace',
      patches: [{ kind: 'set_starred', section, itemId: String(item.id), before, after: op.starred }],
    },
  }
}

function setDates(ctx: OpContext, op: Rec): OpResult {
  const section = str(op.section)
  const keys = dateFieldsOf(section)
  if (!keys.length) return { ok: false, error: `${JSON.stringify(op.section)} has no dates` }
  const item = findItem(ctx.data, section, op.item_id)
  if (!item) return { ok: false, error: `no ${section} item with id ${JSON.stringify(op.item_id)}` }
  if (!isRec(op.dates)) return { ok: false, error: `dates must be an object with any of: ${keys.join(', ')}` }
  const before: Rec = {}
  const after: Rec = {}
  for (const [k, v] of Object.entries(op.dates)) {
    if (!keys.includes(k)) return { ok: false, error: `${section} dates are: ${keys.join(', ')}` }
    const d = parseYearMonth(v)
    if (d === undefined) return { ok: false, error: `${k}: use "YYYY-MM", "YYYY" or null` }
    before[k] = item[k] ?? null
    after[k] = d
  }
  if (!Object.keys(after).length || sameValue(before, after)) return { ok: false, error: 'no date changes' }
  return {
    ok: true,
    resolved: {
      op: 'set_dates',
      label: `Change dates — ${itemLabel(section, item, ctx.primary)}`,
      why: why(op),
      cls: agentOwns(ctx, item) ? 'add' : 'replace',
      patches: [{ kind: 'set_dates', section, itemId: String(item.id), before, after }],
    },
  }
}

function removeItem(ctx: OpContext, op: Rec): OpResult {
  const section = str(op.section)
  if (!isAgentSection(section)) return { ok: false, error: `unknown section ${JSON.stringify(op.section)}` }
  if (SINGLE_SECTIONS.includes(section)) return { ok: false, error: `${section} cannot be removed; clear its fields with set_text/set_field instead` }
  const item = findItem(ctx.data, section, op.item_id)
  if (!item) return { ok: false, error: `no ${section} item with id ${JSON.stringify(op.item_id)}` }
  const noWhy = needsWhy(op, 'remove_item')
  if (noWhy) return { ok: false, error: noWhy }
  // A skill, role or industry takes every reference to it along, as the
  // editor's delete does: links left behind print with nothing to edit.
  const kind = section === 'skills' ? 'skill' : section === 'roles' ? 'role' : section === 'industries' ? 'industry' : null
  if (kind) return removeRegistryEntry(ctx, { ...op, kind, entry_id: op.item_id })
  const patches: Patch[] = [{ kind: 'remove_item', section, itemId: String(item.id), before: item }]
  // What else names the item, mirroring the editor's deletes
  // (`removeCompetency`, `deleteSkillCategory`).
  const refs: Array<[string, string]> = section === 'key_competencies'
    ? [['key_qualifications', 'competency_ids']]
    : section === 'skill_categories' ? [['skills', 'category_id']] : []
  for (const [where, field] of refs) {
    for (const it of items(ctx.data, where)) {
      const v = it[field]
      if (Array.isArray(v) && v.includes(item.id)) {
        patches.push({ kind: 'set_value', section: where, itemId: String(it.id), field, before: v, after: v.filter((x) => x !== item.id) })
      } else if (v === item.id) {
        patches.push({ kind: 'set_value', section: where, itemId: String(it.id), field, before: v, after: null })
      }
    }
  }
  return {
    ok: true,
    resolved: {
      op: 'remove_item',
      label: `Remove ${section.replace(/_/g, ' ')}: ${itemLabel(section, item, ctx.primary)}`,
      why: why(op),
      cls: 'replace',
      patches,
    },
  }
}

function sortNum(it: Rec): number {
  return typeof it.sort_order === 'number' ? it.sort_order : 0
}

/** A section's items in their custom order (ties by position in the list). */
function inOrder(list: readonly Rec[]): Rec[] {
  return list.map((it, i) => ({ it, i })).sort((a, b) => sortNum(a.it) - sortNum(b.it) || a.i - b.i).map((x) => x.it)
}

/** The rev of a section's order, which `reorder` echoes as expect_rev; null for a section with no order of its own. */
export function orderRev(data: Rec, section: string): string | null {
  const list = items(data, section)
  if (SINGLE_SECTIONS.includes(section) || !list.some((it) => 'sort_order' in it)) return null
  return rev(inOrder(list).map((it) => String(it.id)))
}

/**
 * Put items of one section in a new order. The listed items are rearranged
 * among the places they hold now, so an item left out keeps its position — the
 * same rule as a drag in the editor, which reorders the rows a person sees.
 */
function reorder(ctx: OpContext, op: Rec): OpResult {
  const section = str(op.section)
  if (section !== 'views' && (!isAgentSection(section) || SINGLE_SECTIONS.includes(section))) return { ok: false, error: `cannot reorder ${JSON.stringify(op.section)}` }
  const list = items(ctx.data, section)
  if (!list.some((it) => 'sort_order' in it)) return { ok: false, error: `${section} has no order of its own` }
  const ids = Array.isArray(op.item_ids) ? op.item_ids.map(String) : null
  if (!ids || ids.length < 2) return { ok: false, error: 'reorder needs item_ids: at least two ids of the section, in the new order' }
  if (new Set(ids).size !== ids.length) return { ok: false, error: 'item_ids lists an item twice' }
  const byId = new Map(list.map((it) => [String(it.id), it]))
  const unknown = ids.filter((id) => !byId.has(id))
  if (unknown.length) return { ok: false, error: `no ${section} item with id ${unknown.slice(0, 3).map((x) => JSON.stringify(x)).join(', ')}` }
  const num = sortNum
  const current = inOrder(list)
  // Reordering replaces the order a person set: the agent must have read it.
  const stale = requireRev(op, current.map((it) => String(it.id)),
    'reorder needs expect_rev: the section\'s order_rev from get_outline',
    'stale: the order changed since you read it (expect_rev does not match); read it again')
  if (stale) return { ok: false, error: stale }
  const chosen = new Set(ids)
  let k = 0
  const next = current.map((it) => (chosen.has(String(it.id)) ? byId.get(ids[k++])! : it))
  const patches: Patch[] = []
  next.forEach((it, i) => {
    if (num(it) === i) return
    patches.push({ kind: 'set_value', section, itemId: String(it.id), field: 'sort_order', before: it.sort_order ?? null, after: i })
  })
  if (next.every((it, i) => it === current[i])) return { ok: false, error: 'that is already the order' }
  return {
    ok: true,
    resolved: {
      op: 'reorder',
      label: `Reorder ${section.replace(/_/g, ' ')} — ${ids.map((id) => (section === 'views' ? str(byId.get(id)!.name) : itemLabel(section, byId.get(id)!, ctx.primary))).join(', ')}`,
      why: why(op),
      cls: 'replace',
      patches,
    },
  }
}

/** Every item id a view could exclude, by section. */
function sectionItemIds(data: Rec, key: string): string[] {
  const store = key === 'promoted_projects' ? 'projects' : key
  return items(data, store).map((it) => String(it.id))
}

/** The view's section list. A listed section keeps the styling, sort and item order `current` has for it. */
function viewSections(input: unknown, current: unknown = []): { value: Rec[] } | { error: string } {
  if (!Array.isArray(input) || !input.length) return { error: 'sections must be a non-empty list of {key, detail}' }
  const seen = new Set<string>()
  const out: Rec[] = []
  const kept = (key: string): Rec => (Array.isArray(current) ? current.filter(isRec).find((c) => c.key === key) : undefined) ?? {}
  for (const s of input) {
    const key = isRec(s) ? str(s.key) : str(s)
    const detail = isRec(s) && s.detail !== undefined ? s.detail : 'full'
    if (!VIEW_SECTION_KEYS.includes(key)) return { error: `unknown view section ${JSON.stringify(key)}; one of ${VIEW_SECTION_KEYS.join(', ')}` }
    if (!(DETAILS as readonly unknown[]).includes(detail)) return { error: `detail must be off, summary or full` }
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ ...kept(key), key, detail, sort_order: out.length })
  }
  // Sections the agent did not list are OFF, said explicitly: left out, the
  // editor would append them with their default detail and show them.
  for (const key of VIEW_SECTION_KEYS) {
    if (!seen.has(key)) out.push({ ...kept(key), key, detail: 'off', sort_order: out.length })
  }
  return { value: out }
}

/** The profile parts a view can word itself, by the name an op uses for them. */
const PROFILE_PARTS: Readonly<Record<string, ProfileFieldKey>> = {
  title: 'tag_line', introduction: 'summary_short', description: 'summary', competency_ids: 'competency_ids',
}

/** What decides the view's profile package once the op's earlier fields are in. */
function viewScope(out: Rec, current: Rec | null): { excluded_item_ids: unknown; profile: unknown } {
  return {
    excluded_item_ids: out.excluded_item_ids ?? current?.excluded_item_ids ?? [],
    profile: 'profile' in out ? out.profile : current?.profile,
  }
}

/** Shared by create_view/update_view: the editable view fields from an op. */
function viewFields(ctx: OpContext, op: Rec, current: Rec | null, base: Rec | null = current): { value: Rec } | { error: string } {
  const out: Rec = {}
  if ('name' in op) {
    const name = str(op.name).replace(/\s+/g, ' ').trim()
    if (!name || name.length > 120) return { error: 'name must be 1-120 characters' }
    out.name = name
  }
  if ('purpose' in op) out.purpose = str(op.purpose).trim().slice(0, 1000)
  if ('sections' in op) {
    const r = viewSections(op.sections, base?.sections)
    if ('error' in r) return { error: r.error }
    out.sections = r.value
  }
  if ('starred_only' in op) {
    if (typeof op.starred_only !== 'boolean') return { error: 'starred_only must be true or false' }
    out.starred_only = op.starred_only
  }
  if ('force_anonymized' in op) {
    if (typeof op.force_anonymized !== 'boolean') return { error: 'force_anonymized must be true or false' }
    out.force_anonymized = op.force_anonymized
  }
  if ('export_locale' in op) {
    if (op.export_locale !== null && !ctx.locales.includes(str(op.export_locale))) return { error: `export_locale must be one of ${ctx.locales.join(', ')} or null` }
    out.export_locale = op.export_locale
  }
  if ('page_limit' in op) {
    const p = op.page_limit
    if (p !== null && !(typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= 20)) return { error: 'page_limit must be 1-20 or null' }
    out.page_limit = p
  }
  const sections = (out.sections ?? base?.sections ?? []) as Rec[]
  const shown = sections.filter((s) => s.detail !== 'off').map((s) => String(s.key))
  if ('include_item_ids' in op || 'profile_id' in op) {
    const include = 'include_item_ids' in op ? op.include_item_ids : null
    if (include !== null && (!Array.isArray(include) || include.some((x) => typeof x !== 'string'))) {
      return { error: 'include_item_ids must be a list of item ids' }
    }
    const keep = new Set(include as string[] | null ?? [])
    const excluded = new Set<string>(Array.isArray(current?.excluded_item_ids) ? (current.excluded_item_ids as string[]) : [])
    if (include) {
      const known = new Set<string>()
      for (const key of shown) {
        if (key === 'key_qualifications') continue
        for (const id of sectionItemIds(ctx.data, key)) {
          known.add(id)
          if (keep.has(id)) excluded.delete(id)
          else excluded.add(id)
        }
      }
      const unknown = [...keep].filter((id) => !known.has(id) && !sectionItemIds(ctx.data, 'key_qualifications').includes(id))
      if (unknown.length) return { error: `include_item_ids names items not in the view's sections: ${unknown.slice(0, 5).join(', ')}` }
    }
    if ('profile_id' in op) {
      const profiles = sectionItemIds(ctx.data, 'key_qualifications')
      if (!profiles.includes(str(op.profile_id))) return { error: `no profile with id ${JSON.stringify(op.profile_id)}` }
      // A view presents the first non-excluded profile, so choosing one is
      // excluding the others.
      for (const id of profiles) {
        if (id === op.profile_id) excluded.delete(id)
        else excluded.add(id)
      }
    }
    out.excluded_item_ids = [...excluded]
  }
  // Title and introduction are parts of the view's profile package: written
  // as this view's own, against whichever profile the view presents once the
  // op's own profile_id has been applied.
  if ('follow_profile' in op) {
    const names = Array.isArray(op.follow_profile) ? op.follow_profile.map(str) : []
    if (!names.length || names.some((n) => !Object.hasOwn(PROFILE_PARTS, n))) {
      return { error: `follow_profile must list parts to take from the profile again: ${Object.keys(PROFILE_PARTS).join(', ')}` }
    }
    const own = normalizeViewProfile(current?.profile)
    if (own) {
      const next: Rec = { ...own, base: { ...own.base } }
      for (const n of names) {
        delete next[PROFILE_PARTS[n]]
        delete (next.base as Rec)[PROFILE_PARTS[n]]
      }
      // A package that overrides nothing is no package.
      out.profile = overriddenKeys(next as never).length ? next : null
    }
  }
  if ('competency_ids' in op) {
    const r = parseScalar({ key: 'competency_ids', label: 'Competencies', kind: 'ids', target: 'key_competencies' }, op.competency_ids ?? [], scalarCtx(ctx))
    if ('error' in r) return { error: r.error }
    const scope = viewScope(out, current)
    out.profile = overridePart(ctx.data, scope, 'competency_ids', r.value as string[], new Date().toISOString())
  }
  const parts: Array<['tag_line' | 'summary_short' | 'summary', string, boolean]> = [
    ['tag_line', 'title', false], ['summary_short', 'introduction', true], ['summary', 'description', true],
  ]
  for (const [part, name, rich] of parts) {
    if (!(name in op)) continue
    const r = localizedInput(ctx, { key: name, prose: rich, rich }, op[name])
    if ('error' in r) return { error: r.error }
    const scope = viewScope(out, current)
    const now = resolveViewPackage(ctx.data, scope)[part]
    out.profile = overridePart(ctx.data, scope, part, { ...now, ...r.value }, new Date().toISOString())
  }
  return { value: out }
}

function createView(ctx: OpContext, op: Rec): OpResult {
  const views = items(ctx.data, 'views')
  if (views.length >= 100) return { ok: false, error: 'this resume already has 100 views' }
  if (!str(op.name).trim()) return { ok: false, error: 'create_view needs a name' }
  const base = 'base_view_id' in op ? views.find((v) => v.id === op.base_view_id) : views[0]
  if ('base_view_id' in op && !base) return { ok: false, error: `no view with id ${JSON.stringify(op.base_view_id)}` }
  const defaults = viewSections(VIEW_SECTION_KEYS.filter((k) => k !== 'promoted_projects' && k !== 'skill_matrix'))
  // The items an op picks are picked from the sections the view will have.
  const sections = base?.sections ?? ('value' in defaults ? defaults.value : [])
  const r = viewFields(ctx, op, null, { sections })
  if ('error' in r) return { ok: false, error: r.error }
  const now = new Date().toISOString()
  const view: Rec = {
    ...newViewBase(randomUUID(), now),
    // At the top of the list, where a view the person creates lands too.
    sort_order: Math.min(0, ...views.map((v) => (typeof v.sort_order === 'number' ? v.sort_order : 0))) - 1,
    purpose: '',
    sections,
    force_anonymized: base?.force_anonymized ?? false,
    template_id: base?.template_id ?? null,
    export_locale: base?.export_locale ?? null,
    // Look and letterhead come from the base view: an agent picks CONTENT, and
    // styling is not something it can see the result of.
    ...(base?.style ? { style: structuredClone(base.style) } : {}),
    ...(base?.header ? { header: structuredClone(base.header) } : {}),
    ...(base?.footer ? { footer: structuredClone(base.footer) } : {}),
    ...r.value,
  }
  // A copy that drops its base's anonymization would print client names unasked.
  const unhides = base?.force_anonymized === true && view.force_anonymized !== true
  return {
    ok: true,
    resolved: {
      op: 'create_view',
      // The label is all the inbox shows of a new view, so it carries why this one waits.
      label: `Create view "${String(view.name)}"${unhides ? ', showing the client names its base view hides' : ''}`,
      why: why(op),
      cls: unhides ? 'replace' : 'add',
      patches: [{ kind: 'insert_view', view }],
    },
  }
}

/** The view an op names, read as the agent last saw it. */
function viewOf(ctx: OpContext, op: Rec): { view: Rec } | { error: string } {
  const view = items(ctx.data, 'views').find((v) => v.id === op.view_id)
  if (!view) return { error: `no view with id ${JSON.stringify(op.view_id)}` }
  // Saved by a build before shape v15: its title and introduction still sit in
  // the old fields, which the app moves on next open. A change written now
  // would be overwritten by that move.
  if ('introduction' in view || (isRec(view.header) && 'title_override' in view.header)) {
    return { error: 'this view was saved by an older version of the app; ask the user to open the resume once, then try again' }
  }
  const stale = requireRev(op, view, `${str(op.op)} needs expect_rev (the view rev from get_view)`, 'stale: the view changed since you read it')
  return stale ? { error: stale } : { view }
}

function updateView(ctx: OpContext, op: Rec): OpResult {
  const v = viewOf(ctx, op)
  if ('error' in v) return { ok: false, error: v.error }
  const r = viewFields(ctx, op, v.view)
  if ('error' in r) return { ok: false, error: r.error }
  return viewChange(ctx, op, v.view, r.value, 'Change')
}

/** The one patch that writes `next`'s keys on a view, keeping only what differs. */
function viewChange(ctx: OpContext, op: Rec, view: Rec, next: Rec, verb: string): OpResult {
  const before: Rec = {}
  const after: Rec = {}
  for (const [k, v] of Object.entries(next)) {
    if (sameValue(view[k] ?? null, v)) continue
    before[k] = view[k] ?? null
    after[k] = v
  }
  if (!Object.keys(after).length) return { ok: false, error: 'no view changes' }
  return {
    ok: true,
    resolved: {
      op: str(op.op),
      label: `${verb} view "${str(view.name)}" (${Object.keys(after).join(', ')})`,
      why: why(op),
      // Turning anonymization off is a person's call even on the agent's own view.
      cls: agentOwns(ctx, view) && !(view.force_anonymized === true && after.force_anonymized === false) ? 'add' : 'replace',
      patches: [{ kind: 'update_view', viewId: String(view.id), before, after }],
    },
  }
}

/**
 * How a view looks: its own style, header and footer, or one section's style,
 * sort and item order. Settings are merged key by key; null clears one.
 */
function setViewStyle(ctx: OpContext, op: Rec): OpResult {
  const v = viewOf(ctx, op)
  if ('error' in v) return { ok: false, error: v.error }
  const { view } = v
  const sctx = scalarCtx(ctx)
  const next: Rec = {}
  if ('style' in op) {
    const r = patchFormat('style', VIEW_STYLE_FIELDS, view.style, op.style, sctx)
    if ('error' in r) return { ok: false, error: r.error }
    next.style = r.value
  }
  if ('header' in op) {
    if (!isRec(op.header)) return { ok: false, error: 'header must be an object' }
    const { fields, ...rest } = op.header
    let header: Rec = isRec(view.header) ? { ...view.header } : {}
    if (Object.keys(rest).length || fields === undefined) {
      const r = patchFormat('header', HEADER_FIELDS, header, rest, sctx)
      if ('error' in r) return { ok: false, error: r.error }
      header = r.value
    }
    if (fields !== undefined) {
      const r = patchHeaderRows(header.fields, fields, sctx)
      if ('error' in r) return { ok: false, error: r.error }
      header.fields = r.value
    }
    next.header = header
  }
  if ('footer' in op) {
    const r = patchFormat('footer', FOOTER_FIELDS, view.footer, op.footer, sctx)
    if ('error' in r) return { ok: false, error: r.error }
    next.footer = r.value
  }
  if ('section' in op) {
    const r = styledSections(ctx, op, view)
    if ('error' in r) return { ok: false, error: r.error }
    next.sections = r.value
  } else if ('section_style' in op || 'sort' in op || 'item_order' in op) {
    return { ok: false, error: 'section_style, sort and item_order need "section": the view section they are for' }
  }
  if (!Object.keys(next).length) return { ok: false, error: 'set_view_style needs style, header, footer, or section with section_style, sort or item_order' }
  const r = viewChange(ctx, op, view, next, 'Style')
  // Contact details and pictures are facts in an export, like the header's own.
  if (r.ok && isRec(op.header) && Object.keys(op.header).some((k) => k.endsWith('_override'))) r.resolved.cls = 'replace'
  return r
}

const SECTION_SORTS = ['custom', 'alpha', 'alpha_desc', 'start', 'start_asc', 'end', 'end_asc', 'date', 'date_asc'] as const

function styledSections(ctx: OpContext, op: Rec, view: Rec): { value: Rec[] } | { error: string } {
  const key = str(op.section)
  if (!VIEW_SECTION_KEYS.includes(key)) return { error: `unknown view section ${JSON.stringify(op.section)}; one of ${VIEW_SECTION_KEYS.join(', ')}` }
  const list = Array.isArray(view.sections) ? view.sections.filter(isRec) : []
  // A section the view does not list still prints (in full, for most): styling
  // it must not be what switches it off.
  const current = list.find((s) => s.key === key) ?? { key, detail: detailOf(view, key), sort_order: list.length }
  const section: Rec = { ...current }
  if ('section_style' in op) {
    const r = patchFormat('section_style', SECTION_STYLE_FIELDS, current.style, op.section_style, scalarCtx(ctx), key)
    if ('error' in r) return r
    if (Object.keys(r.value).length) section.style = r.value
    else delete section.style
  }
  if ('sort' in op) {
    if (op.sort !== null && !(SECTION_SORTS as readonly unknown[]).includes(op.sort)) return { error: `sort must be one of ${SECTION_SORTS.join(', ')} or null (item_order arranges by hand)` }
    if (op.sort === null || op.sort === 'custom') delete section.sort
    else section.sort = op.sort
  }
  if ('item_order' in op) {
    if (key === 'key_qualifications' || key === 'key_competencies' || key === 'skill_matrix') return { error: `${key} has no item order of its own in a view` }
    if ('sort' in op) return { error: 'send sort or item_order, not both' }
    const known = sectionItemIds(ctx.data, key)
    const ids = Array.isArray(op.item_order) ? [...new Set(op.item_order.map(String))] : []
    const unknown = ids.filter((id) => !known.includes(id))
    if (!ids.length || unknown.length) return { error: `item_order must list ids of ${key} items${unknown.length ? `; not found: ${unknown.slice(0, 5).join(', ')}` : ''}` }
    section.sort = 'view'
    section.order = [...ids, ...known.filter((id) => !ids.includes(id))]
  }
  return { value: list.includes(current) ? list.map((s) => (s === current ? section : s)) : [...list, section] }
}

function removeView(ctx: OpContext, op: Rec): OpResult {
  const v = viewOf(ctx, op)
  if ('error' in v) return { ok: false, error: v.error }
  const noWhy = needsWhy(op, 'remove_view')
  if (noWhy) return { ok: false, error: noWhy }
  return {
    ok: true,
    resolved: {
      op: 'remove_view',
      label: `Remove view "${str(v.view.name)}"`,
      why: why(op),
      cls: 'replace',
      patches: [{ kind: 'remove_view', viewId: String(v.view.id), before: v.view }],
    },
  }
}

/** What the plain-field parser needs from an op's context. */
function scalarCtx(ctx: OpContext, current?: unknown): ScalarCtx {
  return {
    data: ctx.data,
    current,
    localize: (key, input) => localizedInput(ctx, { key, prose: false }, input),
  }
}

/**
 * The verb of a set_field label. A linked list (roles, skills, competencies)
 * says what it gains or loses — adding a second role is not "changing" the
 * first — and a value says whether it was empty.
 */
function setFieldVerb(kind: string, current: unknown, next: unknown): string {
  if (kind === 'ids' || kind === 'links') {
    const ids = (v: unknown) => (Array.isArray(v) ? v.map((x) => (isRec(x) ? String(x.skill_id ?? x.role_id ?? x.industry_id) : String(x))) : [])
    const b = ids(current)
    const a = ids(next)
    const added = a.some((x) => !b.includes(x))
    const removed = b.some((x) => !a.includes(x))
    if (added && removed) return 'Change'
    if (added) return 'Add to'
    if (removed) return 'Remove from'
    return 'Reorder'
  }
  return valueOrNull(next) === null ? 'Clear' : valueOrNull(current) === null ? 'Set' : 'Change'
}

/**
 * Set one plain (non-localized) field of an existing item: a URL, a category,
 * a type, a number, a country, an id list, a project's contacts. ALWAYS a
 * person's call, filled or not (see scalars.ts) — unless the item is this
 * token's own unreviewed addition. Replacing a value that is there requires
 * the field's rev from get_items, as replacing text does.
 *
 * A project's skills, roles and industries are set here as a WHOLE list of
 * names or ids, so one op adds, removes, replaces and reorders them, like the
 * \`role_ids\` of a job; a name not in the registry creates the entry.
 */
function setField(ctx: OpContext, op: Rec): OpResult {
  const section = str(op.section)
  if (!isAgentSection(section)) return { ok: false, error: `unknown section ${JSON.stringify(op.section)}` }
  const field = scalarFieldOf(section, op.field)
  if (!field) {
    const keys = scalarFieldsOf(section).map((f) => f.key)
    const hint = agentFieldOf(section, op.field)
      ? 'that is a text field: use set_text'
      : dateFieldsOf(section).includes(str(op.field)) ? 'that is a date: use set_dates' : `fields: ${keys.join(', ') || '(none)'}`
    return { ok: false, error: `set_field: ${section} has no plain field ${JSON.stringify(op.field)}; ${hint}` }
  }
  if (!('value' in op)) return { ok: false, error: 'set_field needs "value" (null clears the field)' }
  const item = findItem(ctx.data, section, op.item_id)
  if (!item) return { ok: false, error: `no ${section} item with id ${JSON.stringify(op.item_id)}` }

  const current = item[field.key] ?? null
  let value: unknown
  const extra: Patch[] = []
  const created = new Map<string, Rec>()
  if (field.kind === 'links') {
    const r = projectLinks(ctx, item, field, op.value, created)
    if ('error' in r) return { ok: false, error: r.error }
    // The same links in the same order, re-sent: nothing to propose, whatever
    // sort_order numbers the stored list happens to carry.
    const key = (ls: unknown) => (Array.isArray(ls) ? ls.filter(isRec).map((l) => `${String(l.id)}:${l.disabled === true}`).join() : '')
    value = key(r.links) === key(current) ? current : r.links
    extra.push(...r.patches)
  } else if (field.kind === 'ids' && registryKindOf(field)) {
    const r = registryIds(ctx, field, op.value, created)
    if ('error' in r) return { ok: false, error: r.error }
    value = r.ids
    extra.push(...r.patches)
  } else {
    const r = parseScalar(field, op.value, scalarCtx(ctx, item))
    if ('error' in r) return { ok: false, error: r.error }
    value = r.value
  }
  if (sameValue(valueOrNull(value), valueOrNull(current))) return { ok: false, error: 'the value is unchanged' }
  const stale = valueOrNull(current) !== null ? requireRev(op, current,
    'this field already has a value; send expect_rev (from get_items "values") to propose replacing it',
    'stale: the value changed since you read it (expect_rev does not match); read it again') : null
  if (stale) return { ok: false, error: stale }
  // A confirmation is dated, as the editor dates it when a person sets it.
  if (section === 'references' && field.key === 'consent_status' && value === 'confirmed') {
    extra.push({ kind: 'set_value', section, itemId: String(item.id), field: 'consent_confirmed_at', before: item.consent_confirmed_at ?? null, after: new Date().toISOString() })
  }
  return {
    ok: true,
    resolved: {
      op: 'set_field',
      label: `${setFieldVerb(field.kind, current, value)} ${field.label} — ${itemLabel(section, item, ctx.primary)}`,
      why: why(op),
      cls: agentOwns(ctx, item) ? 'add' : 'replace',
      patches: [{ kind: 'set_value', section, itemId: String(item.id), field: field.key, before: current, after: value }, ...extra],
    },
  }
}

const OPS: Record<string, (ctx: OpContext, op: Rec) => OpResult> = {
  set_text: setText,
  set_field: setField,
  add_highlight: addHighlight,
  remove_highlight: removeHighlight,
  reorder_highlights: reorderHighlights,
  add_item: addItem,
  link,
  unlink,
  set_registry_name: setRegistryName,
  set_starred: setStarred,
  set_dates: setDates,
  remove_item: removeItem,
  reorder,
  remove_registry_entry: removeRegistryEntry,
  merge_registry_entries: mergeRegistryEntries,
  create_view: createView,
  update_view: updateView,
  set_view_style: setViewStyle,
  remove_view: removeView,
  add_language: addLanguage,
}

export const OP_NAMES = Object.keys(OPS)

export function resolveOp(ctx: OpContext, op: unknown): OpResult {
  if (!isRec(op)) return { ok: false, error: 'each op must be an object' }
  const name = str(op.op)
  if (!Object.hasOwn(OPS, name)) return { ok: false, error: `unknown op ${JSON.stringify(op.op)}; one of ${OP_NAMES.join(', ')}` }
  return OPS[name](ctx, op)
}
