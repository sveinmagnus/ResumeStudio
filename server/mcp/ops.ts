/**
 * Agent ops: validate, resolve into patches, classify. Pure.
 *
 * THE RULE (plans/mcp-server.md §3): an agent may ADD; only a person may
 * REPLACE or REMOVE. Every op is resolved against the resume as it stands and
 * classified:
 *
 *  - `add` — fills an EMPTY prose slot, appends a highlight, creates an item,
 *    a link or a view, or edits something this same token added that nobody
 *    has reviewed yet.
 *  - `replace` — overwrites non-empty text, touches an identity field or a
 *    date, stars/unstars, removes, merges registry entries, or edits an
 *    existing view.
 *
 * The tier (`policy.ts`) decides what each class may do; this module never
 * writes anything. A malformed op is an ERROR with a message the model can act
 * on — never silently ignored, because an agent that thinks its edit landed
 * will build on it.
 */

import { randomUUID } from 'node:crypto'
import { agentFieldOf, agentFieldsOf, dateFieldsOf, hasStarred, isAgentSection } from './fields.js'
import { itemSpecOf } from './itemSpecs.js'
import { parseScalar, scalarFieldOf, scalarFieldsOf, type ScalarCtx } from './scalars.js'
import { rev, storedText, itemLabel, itemName } from './digest.js'
import { mergeRegistryEntries, removeRegistryEntry, REGISTRY_KINDS } from './registryOps.js'
import { overridePart, resolveViewPackage } from '../../shared/viewProfile.js'
import { sameValue, textOrEmpty, valueOrNull, type Patch, type LocalizedString } from '../../shared/agentPatches.js'

type Rec = Record<string, unknown>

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
  /** Item/view ids this token created in changesets nobody has reviewed yet. */
  ownUnreviewed: ReadonlySet<string>
}

/** View keys a view's section list may name — mirrors `isExportableSection` over SECTIONS. */
export const VIEW_SECTION_KEYS: readonly string[] = [
  'key_qualifications', 'key_competencies', 'projects', 'promoted_projects', 'work_experiences',
  'positions', 'educations', 'courses', 'certifications', 'technology_categories', 'industries',
  'spoken_languages', 'presentations', 'publications', 'honor_awards', 'recommendations',
  'references', 'skill_matrix',
]

const DETAILS = ['off', 'summary', 'full'] as const

/**
 * Fields of a view an agent may change, and nothing else (no style, header,
 * images). `profile` is reached only through the op's `title` and
 * `introduction`: the view's own versions of those two parts of its profile.
 */
export const VIEW_EDITABLE = ['name', 'purpose', 'profile', 'sections', 'excluded_item_ids', 'starred_only', 'page_limit'] as const

const MAX_ITEMS_IN_SECTION = 500

function isRec(v: unknown): v is Rec {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function norm(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ')
}

function items(data: Rec, section: string): Rec[] {
  const v = data[section]
  return Array.isArray(v) ? (v as Rec[]).filter(isRec) : []
}

function findItem(data: Rec, section: string, id: unknown): Rec | null {
  if (typeof id !== 'string' || !id) return null
  return items(data, section).find((it) => it.id === id) ?? null
}

function why(op: Rec): string {
  return str(op.why).replace(/\s+/g, ' ').trim().slice(0, 400)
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
  field: { key: string; rich?: boolean; prose: boolean },
  v: unknown,
): { value: LocalizedString } | { error: string } {
  const out: LocalizedString = {}
  const entries: Array<[string, unknown]> = typeof v === 'string' || (isRec(v) && ('paragraphs' in v || 'bullets' in v))
    ? [[ctx.primary, v]]
    : isRec(v) ? Object.entries(v) : []
  if (!entries.length) return { error: `${field.key}: expected text or {locale: text}` }
  for (const [locale, text] of entries) {
    if (!canWriteLocale(ctx, locale)) return { error: `${field.key}: ${localeError(ctx, locale)}` }
    const r = storedText({ key: field.key, label: field.key, prose: field.prose, rich: field.rich }, text)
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
  const resumeId = isRec(ctx.data.resume) ? str(ctx.data.resume.id) : ''
  const id = randomUUID()
  const n = { [ctx.primary]: name }
  if (kind === 'skill') {
    return {
      id, resume_id: resumeId, name: n, category_id: null, total_duration_in_years: 0,
      proficiency: 0, is_highlighted: false, created_at: new Date().toISOString(),
    }
  }
  const order = items(ctx.data, LINK_KINDS[kind].registry).length + pendingCount
  if (kind === 'role') {
    return {
      id, resume_id: resumeId, name: n, years_of_experience: 0, years_of_experience_offset: 0,
      starred: false, sort_order: order, disabled: false,
    }
  }
  return { id, resume_id: resumeId, name: n, sort_order: order, disabled: false }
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
): { patch: Patch } | { error: string } | { skip: true } {
  const spec = LINK_KINDS[kind]
  const interned = internEntry(ctx, kind, rawName, created)
  if ('error' in interned) return interned
  const entry = interned.entry
  const registry = interned.isNew ? { section: spec.registry, entry } : undefined
  const existing = Array.isArray(project[spec.field]) ? (project[spec.field] as Rec[]) : []
  if (existing.some((l) => isRec(l) && l[spec.idKey] === entry.id)) return { skip: true }
  const link: Rec = kind === 'skill'
    ? { id: randomUUID(), skill_id: entry.id, name: entry.name, duration_in_years: 0, offset_in_years: 0, total_duration_in_years: 0, sort_order: 0 }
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
    if (op.index < 0 || op.index >= list.length) return { ok: false, error: `index ${op.index} is out of range (0-${list.length - 1})` }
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

  // Replacing text requires having read it: the rev proves which version the
  // agent is replacing, and a mismatch means someone changed it since.
  if (before !== '' && op.expect_rev !== rev(before)) {
    return {
      ok: false,
      error: op.expect_rev === undefined
        ? 'this slot already has text; send expect_rev (from get_items) to propose replacing it'
        : 'stale: the text changed since you read it (expect_rev does not match); read it again',
    }
  }

  const own = ctx.ownUnreviewed.has(String(item.id))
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

function addItem(ctx: OpContext, op: Rec): OpResult {
  const section = str(op.section)
  const spec = itemSpecOf(section)
  if (!spec || !isAgentSection(section)) return { ok: false, error: `add_item does not support section ${JSON.stringify(op.section)}` }
  if (items(ctx.data, section).length >= MAX_ITEMS_IN_SECTION) return { ok: false, error: `${section} is full` }
  if (!isRec(op.fields)) return { ok: false, error: 'add_item needs "fields": an object of field values' }
  const fields = op.fields

  const resumeId = isRec(ctx.data.resume) ? str(ctx.data.resume.id) : ''
  const item: Rec = { id: randomUUID(), resume_id: resumeId, ...structuredClone(spec.template) }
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
  for (const f of scalarFieldsOf(section)) {
    if (!(f.key in fields)) continue
    const r = parseScalar(f, fields[f.key], sctx)
    if ('error' in r) return { ok: false, error: r.error }
    item[f.key] = r.value
  }

  if (!itemName(section, item, ctx.primary)) return { ok: false, error: 'a new item needs at least its name/title field' }
  const label = itemLabel(section, item, ctx.primary)

  // Refuse a duplicate: same name in any language and the same start. An agent
  // retrying a batch is the commonest way the same project gets added twice.
  const startKey = JSON.stringify(item.start ?? item.date ?? item.issued ?? null)
  const names = new Set<string>()
  for (const f of agentFieldsOf(section)) {
    if (f.prose || f.list || !isRec(item[f.key])) continue
    for (const v of Object.values(item[f.key] as Rec)) if (typeof v === 'string' && v) names.add(norm(v))
    break
  }
  for (const existing of items(ctx.data, section)) {
    const first = agentFieldsOf(section).find((f) => !f.prose && !f.list)
    if (!first || !isRec(existing[first.key])) continue
    const theirs = Object.values(existing[first.key] as Rec).filter((v): v is string => typeof v === 'string').map(norm)
    const theirStart = JSON.stringify(existing.start ?? existing.date ?? existing.issued ?? null)
    if (theirStart === startKey && theirs.some((n) => names.has(n))) {
      return { ok: false, error: `looks like a duplicate of existing item ${String(existing.id)} ("${itemLabel(section, existing, ctx.primary)}")` }
    }
  }

  const patches: Patch[] = []
  const linkPatches: Patch[] = []
  if (section === 'projects') {
    const created = new Map<string, Rec>()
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
        if (!('patch' in r) || r.patch.kind !== 'add_link') continue
        const entryId = r.patch.link[LINK_KINDS[kind].idKey]
        if (linked.has(entryId)) continue
        linked.add(entryId)
        linkPatches.push(r.patch)
      }
    }
  } else {
    // Roles on a job or position, skills on a course or certification: an id
    // list on the item itself, with any new registry entry inserted after it.
    const created = new Map<string, Rec>()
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
  return {
    ok: true,
    resolved: {
      op: 'link',
      label: `Link ${kind} "${str(op.name).trim()}" — ${itemLabel('projects', project, ctx.primary)}`,
      why: why(op),
      cls: 'add',
      patches: [r.patch],
    },
  }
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
      label: `Link ${kind} "${str(op.name).replace(/\s+/g, ' ').trim()}" — ${itemLabel(section, item, ctx.primary)}`,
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
  if (before && op.expect_rev !== rev(before)) {
    return {
      ok: false,
      error: op.expect_rev === undefined
        ? 'this language already has a name; send expect_rev (from get_registry "revs") to propose renaming it'
        : 'stale: the name changed since you read it (expect_rev does not match); read it again',
    }
  }
  const clash = items(ctx.data, registry).find((e) => e.id !== entry.id && isRec(e.name)
    && Object.values(e.name).some((v) => typeof v === 'string' && norm(v) === norm(name)))
  if (clash) {
    return { ok: false, error: `another ${kind} is already called that (${String(clash.id)}); to make them one, use merge_registry_entries` }
  }
  return {
    ok: true,
    resolved: {
      op: 'set_registry_name',
      label: `${before ? `Rename ${kind}` : `Name ${kind}`} (${op.locale}) — ${registryName(entry, ctx.primary)}`,
      why: why(op),
      cls: before && !ctx.ownUnreviewed.has(String(entry.id)) ? 'replace' : 'add',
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
      cls: ctx.ownUnreviewed.has(String(item.id)) ? 'add' : 'replace',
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
      cls: ctx.ownUnreviewed.has(String(item.id)) ? 'add' : 'replace',
      patches: [{ kind: 'set_dates', section, itemId: String(item.id), before, after }],
    },
  }
}

function removeItem(ctx: OpContext, op: Rec): OpResult {
  const section = str(op.section)
  if (!isAgentSection(section)) return { ok: false, error: `unknown section ${JSON.stringify(op.section)}` }
  const item = findItem(ctx.data, section, op.item_id)
  if (!item) return { ok: false, error: `no ${section} item with id ${JSON.stringify(op.item_id)}` }
  // A removal always says why: it is drawn in red in the inbox with this text.
  if (why(op).length < 10) return { ok: false, error: 'remove_item needs a "why" a person can judge (10+ characters)' }
  return {
    ok: true,
    resolved: {
      op: 'remove_item',
      label: `Remove ${section.replace(/_/g, ' ')}: ${itemLabel(section, item, ctx.primary)}`,
      why: why(op),
      cls: 'replace',
      patches: [{ kind: 'remove_item', section, itemId: String(item.id), before: item }],
    },
  }
}

/** Every item id a view could exclude, by section. */
function sectionItemIds(data: Rec, key: string): string[] {
  const store = key === 'promoted_projects' ? 'projects' : key
  return items(data, store).map((it) => String(it.id))
}

function viewSections(input: unknown): { value: Rec[] } | { error: string } {
  if (!Array.isArray(input) || !input.length) return { error: 'sections must be a non-empty list of {key, detail}' }
  const seen = new Set<string>()
  const out: Rec[] = []
  for (const s of input) {
    const key = isRec(s) ? str(s.key) : str(s)
    const detail = isRec(s) && s.detail !== undefined ? s.detail : 'full'
    if (!VIEW_SECTION_KEYS.includes(key)) return { error: `unknown view section ${JSON.stringify(key)}; one of ${VIEW_SECTION_KEYS.join(', ')}` }
    if (!(DETAILS as readonly unknown[]).includes(detail)) return { error: `detail must be off, summary or full` }
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ key, detail, sort_order: out.length })
  }
  // Sections the agent did not list are OFF, said explicitly: left out, the
  // editor would append them with their default detail and show them.
  for (const key of VIEW_SECTION_KEYS) {
    if (!seen.has(key)) out.push({ key, detail: 'off', sort_order: out.length })
  }
  return { value: out }
}

/** Shared by create_view/update_view: the editable view fields from an op. */
function viewFields(ctx: OpContext, op: Rec, current: Rec | null): { value: Rec } | { error: string } {
  const out: Rec = {}
  if ('name' in op) {
    const name = str(op.name).replace(/\s+/g, ' ').trim()
    if (!name || name.length > 120) return { error: 'name must be 1-120 characters' }
    out.name = name
  }
  if ('purpose' in op) out.purpose = str(op.purpose).trim().slice(0, 1000)
  if ('sections' in op) {
    const r = viewSections(op.sections)
    if ('error' in r) return { error: r.error }
    out.sections = r.value
  }
  if ('starred_only' in op) {
    if (typeof op.starred_only !== 'boolean') return { error: 'starred_only must be true or false' }
    out.starred_only = op.starred_only
  }
  if ('page_limit' in op) {
    const p = op.page_limit
    if (p !== null && !(typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= 20)) return { error: 'page_limit must be 1-20 or null' }
    out.page_limit = p
  }
  const sections = (out.sections ?? current?.sections ?? []) as Rec[]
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
  const parts: Array<['tag_line' | 'summary_short', string, boolean]> = [['tag_line', 'title', false], ['summary_short', 'introduction', true]]
  for (const [part, name, rich] of parts) {
    if (!(name in op)) continue
    const r = localizedInput(ctx, { key: name, prose: rich, rich }, op[name])
    if ('error' in r) return { error: r.error }
    const scope = {
      excluded_item_ids: out.excluded_item_ids ?? current?.excluded_item_ids ?? [],
      profile: out.profile ?? current?.profile,
    }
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
  const r = viewFields(ctx, op, null)
  if ('error' in r) return { ok: false, error: r.error }
  const now = new Date().toISOString()
  const defaults = viewSections(VIEW_SECTION_KEYS.filter((k) => k !== 'promoted_projects' && k !== 'skill_matrix'))
  const view: Rec = {
    id: randomUUID(),
    name: '',
    purpose: '',
    sections: base?.sections ?? ('value' in defaults ? defaults.value : []),
    excluded_item_ids: [],
    include_photo: base?.include_photo ?? false,
    starred_only: false,
    force_anonymized: base?.force_anonymized ?? false,
    page_limit: null,
    template_id: base?.template_id ?? null,
    export_locale: base?.export_locale ?? null,
    // Look and letterhead come from the base view: an agent picks CONTENT, and
    // styling is not something it can see the result of.
    ...(base?.style ? { style: structuredClone(base.style) } : {}),
    ...(base?.header ? { header: structuredClone(base.header) } : {}),
    ...(base?.footer ? { footer: structuredClone(base.footer) } : {}),
    last_exported_at: null,
    created_at: now,
    updated_at: now,
    ...r.value,
  }
  return {
    ok: true,
    resolved: { op: 'create_view', label: `Create view "${String(view.name)}"`, why: why(op), cls: 'add', patches: [{ kind: 'insert_view', view }] },
  }
}

function updateView(ctx: OpContext, op: Rec): OpResult {
  const view = items(ctx.data, 'views').find((v) => v.id === op.view_id)
  if (!view) return { ok: false, error: `no view with id ${JSON.stringify(op.view_id)}` }
  // Saved by a build before shape v15: its title and introduction still sit in
  // the old fields, which the app moves on next open. A change written now
  // would be overwritten by that move.
  if ('introduction' in view || (isRec(view.header) && 'title_override' in view.header)) {
    return { ok: false, error: 'this view was saved by an older version of the app; ask the user to open the resume once, then try again' }
  }
  if (op.expect_rev !== rev(view)) {
    return { ok: false, error: op.expect_rev === undefined ? 'update_view needs expect_rev (the view rev from get_view)' : 'stale: the view changed since you read it' }
  }
  const r = viewFields(ctx, op, view)
  if ('error' in r) return { ok: false, error: r.error }
  const before: Rec = {}
  const after: Rec = {}
  for (const [k, v] of Object.entries(r.value)) {
    if (sameValue(view[k] ?? null, v)) continue
    before[k] = view[k] ?? null
    after[k] = v
  }
  if (!Object.keys(after).length) return { ok: false, error: 'no view changes' }
  return {
    ok: true,
    resolved: {
      op: 'update_view',
      label: `Change view "${str(view.name)}" (${Object.keys(after).join(', ')})`,
      why: why(op),
      cls: ctx.ownUnreviewed.has(String(view.id)) ? 'add' : 'replace',
      patches: [{ kind: 'update_view', viewId: String(view.id), before, after }],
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
  if (kind === 'ids') {
    const ids = (v: unknown) => (Array.isArray(v) ? v.map(String) : [])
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

  const r = parseScalar(field, op.value, scalarCtx(ctx, item))
  if ('error' in r) return { ok: false, error: r.error }
  const current = item[field.key] ?? null
  if (sameValue(valueOrNull(r.value), valueOrNull(current))) return { ok: false, error: 'the value is unchanged' }
  if (valueOrNull(current) !== null && op.expect_rev !== rev(current)) {
    return {
      ok: false,
      error: op.expect_rev === undefined
        ? 'this field already has a value; send expect_rev (from get_items "values") to propose replacing it'
        : 'stale: the value changed since you read it (expect_rev does not match); read it again',
    }
  }
  const own = ctx.ownUnreviewed.has(String(item.id))
  return {
    ok: true,
    resolved: {
      op: 'set_field',
      label: `${setFieldVerb(field.kind, current, r.value)} ${field.label} — ${itemLabel(section, item, ctx.primary)}`,
      why: why(op),
      cls: own ? 'add' : 'replace',
      patches: [{ kind: 'set_value', section, itemId: String(item.id), field: field.key, before: current, after: r.value }],
    },
  }
}

const OPS: Record<string, (ctx: OpContext, op: Rec) => OpResult> = {
  set_text: setText,
  set_field: setField,
  add_highlight: addHighlight,
  add_item: addItem,
  link,
  unlink,
  set_registry_name: setRegistryName,
  set_starred: setStarred,
  set_dates: setDates,
  remove_item: removeItem,
  remove_registry_entry: removeRegistryEntry,
  merge_registry_entries: mergeRegistryEntries,
  create_view: createView,
  update_view: updateView,
}

export const OP_NAMES = Object.keys(OPS)

export function resolveOp(ctx: OpContext, op: unknown): OpResult {
  if (!isRec(op)) return { ok: false, error: 'each op must be an object' }
  const name = str(op.op)
  if (!Object.hasOwn(OPS, name)) return { ok: false, error: `unknown op ${JSON.stringify(op.op)}; one of ${OP_NAMES.join(', ')}` }
  return OPS[name](ctx, op)
}
