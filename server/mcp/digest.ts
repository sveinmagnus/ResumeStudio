/**
 * How a resume is shown to an agent, and how an agent's text becomes stored
 * text. Pure.
 *
 * READS use the RAW locale slots, never a fallback chain — the reason
 * `buildBilingualDigest` gives on the client: an agent asked to fill the
 * Norwegian column must see that the Norwegian slot is EMPTY, not the English
 * text the fallback would put there.
 *
 * WRITES take plain text only. A rich field's canonical HTML is built HERE,
 * from escaped text, so no agent-supplied markup ever reaches storage and the
 * server never needs an HTML sanitiser (which would need a DOM). A `<script>`
 * in a model's output becomes visible characters in a field.
 */

import { createHash } from 'node:crypto'
import { agentFieldsOf, dateFieldsOf, type AgentField } from './fields.js'
import { MAX_LINE, scalarFieldsOf } from './scalars.js'

type Rec = Record<string, unknown>

/** Short content hash. Equal values give equal revs; that is all it promises. */
export function rev(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value ?? null), 'utf8').digest('hex').slice(0, 12)
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ',
}

/**
 * Flatten stored rich HTML to readable text: block boundaries become newlines,
 * list items get a bullet, tags go, the common entities are decoded. Stored
 * values are already sanitised to `<p>`/`<ul>`/`<ol>`/inline formatting, so a
 * regex walk is sufficient for READING; nothing here ever produces markup.
 */
export function richToText(html: string): string {
  return html
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\n{2,}/g, '\n')
    .trim()
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Longest stored value an agent may write into one slot. */
export const MAX_TEXT = 8000
export { MAX_LINE }


function cleanLine(s: string): string {
  // Control characters (bar tab/newline handled by callers) never belong in a CV.
  // eslint-disable-next-line no-control-regex -- matching control characters is the whole point of this line
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim()
}

function linesOf(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > 60) return null
  const out: string[] = []
  for (const x of v) {
    if (typeof x !== 'string') return null
    const c = cleanLine(x)
    if (c) out.push(c)
  }
  return out
}

/**
 * Turn an agent's text into the value stored for `field`, or an error message.
 *
 * Rich fields get `<p>` per paragraph (a bare string splits on newlines) or one
 * `<ul>`; plain fields must be one line — a paragraph break in a tag line or a
 * short description is a sign the model put text in the wrong field.
 */
export function storedText(field: AgentField, input: unknown): { value: string } | { error: string } {
  let paragraphs: string[] | null = null
  let bullets: string[] | null = null
  if (typeof input === 'string') {
    paragraphs = input.replace(/\r\n?/g, '\n').split('\n').map(cleanLine).filter(Boolean)
  } else if (input && typeof input === 'object' && !Array.isArray(input)) {
    const o = input as Rec
    if ('paragraphs' in o) paragraphs = linesOf(o.paragraphs)
    else if ('bullets' in o) bullets = linesOf(o.bullets)
  }
  if (!paragraphs && !bullets) return { error: 'text must be a string, {paragraphs: string[]} or {bullets: string[]}' }

  if (field.multiline) {
    if (bullets) return { error: `${field.key} is plain paragraphs; bullets are not allowed` }
    const v = paragraphs!.join('\n\n')
    if (!v) return { error: 'text is empty' }
    if (v.length > MAX_TEXT) return { error: `${field.key} is limited to ${MAX_TEXT} characters` }
    return { value: v }
  }
  if (!field.rich) {
    if (bullets) return { error: `${field.key} is a single line; bullets are not allowed` }
    if (paragraphs!.length > 1) return { error: `${field.key} is a single line; send one paragraph` }
    const v = paragraphs![0] ?? ''
    if (!v) return { error: 'text is empty' }
    if (v.length > MAX_LINE) return { error: `${field.key} is limited to ${MAX_LINE} characters` }
    return { value: v }
  }
  const html = bullets
    ? (bullets.length ? `<ul>${bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>` : '')
    : paragraphs!.map((p) => `<p>${escapeHtml(p)}</p>`).join('')
  if (!html) return { error: 'text is empty' }
  if (html.length > MAX_TEXT) return { error: `${field.key} is limited to ${MAX_TEXT} characters` }
  return { value: html }
}

/** The displayable text of one stored slot. */
export function slotText(field: AgentField, raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return field.rich ? richToText(raw) : raw
}

function localized(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, string> = {}
  for (const [k, s] of Object.entries(v as Rec)) if (typeof s === 'string') out[k] = s
  return out
}

/** One field of one item, per locale: the readable text and the rev to echo on replace. */
export interface SlotView { text: string; rev: string }

function fieldView(field: AgentField, raw: unknown, locales: readonly string[]): unknown {
  if (field.list) {
    const arr = Array.isArray(raw) ? raw : []
    return arr.map((entry) => {
      const ls = localized(entry)
      const out: Record<string, SlotView> = {}
      for (const l of locales) out[l] = { text: ls[l] ?? '', rev: rev(ls[l] ?? '') }
      return out
    })
  }
  const ls = localized(raw)
  const out: Record<string, SlotView> = {}
  for (const l of locales) out[l] = { text: slotText(field, ls[l]), rev: rev(ls[l] ?? '') }
  return out
}

function linkNames(raw: unknown, locale: string): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const l of raw) {
    const name = localized((l as Rec | null)?.name)
    const v = name[locale] || Object.values(name).find(Boolean)
    if (v) out.push(v)
  }
  return out
}

/** Sections named by a plain field before any text: a person, a letter, the header. */
const PLAIN_NAME_FIRST: Readonly<Record<string, string>> = { references: 'name', cover_letters: 'name', resume: 'full_name' }

/** An item's name from its identity text fields (never prose); '' when it has none. */
export function itemName(section: string, item: Rec, locale: string): string {
  const plain = Object.hasOwn(PLAIN_NAME_FIRST, section) ? item[PLAIN_NAME_FIRST[section]] : undefined
  if (typeof plain === 'string' && plain.trim()) return plain.trim()
  for (const f of agentFieldsOf(section)) {
    if (f.prose || f.list) continue
    const ls = localized(item[f.key])
    const v = ls[locale] || Object.values(ls).find(Boolean)
    if (v) return v
  }
  return ''
}

/** Plain fields that name an item whose identity text is empty — a recommendation is its recommender. */
const PLAIN_NAME_KEYS = ['recommender_name', 'recommender_company'] as const

const LABEL_CLIP = 60

/**
 * What a person reads an item as: in the inbox, in an op's label, in a search
 * hit. Its name; failing that a plain name field, then the start of its prose;
 * the id only for an item with no text at all. A recommendation with no title
 * or a profile with no title line is still recognisable by what it says — the
 * id is not, and the inbox would otherwise head a proposal with one.
 */
export function itemLabel(section: string, item: Rec, locale: string): string {
  const name = itemName(section, item, locale)
  if (name) return name
  for (const k of PLAIN_NAME_KEYS) {
    const v = item[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  for (const f of agentFieldsOf(section)) {
    if (!f.prose || f.list) continue
    const ls = localized(item[f.key])
    const raw = ls[locale] || Object.values(ls).find(Boolean)
    const t = raw ? slotText(f, raw).replace(/\s+/g, ' ').trim() : ''
    if (t) return t.length > LABEL_CLIP ? `${t.slice(0, LABEL_CLIP - 1).trimEnd()}…` : t
  }
  return String(item.id ?? '')
}

/**
 * The names behind a linked plain field (a ref or an id list), so an agent
 * reading `role_ids` sees which roles they are without a second lookup.
 * An id nothing carries any more is left out.
 */
function refNames(data: Rec, target: string, ids: readonly unknown[], locale: string): string[] {
  const list = Array.isArray(data[target]) ? (data[target] as Rec[]) : []
  const out: string[] = []
  for (const id of ids) {
    const hit = list.find((x) => x && x.id === id)
    if (!hit) continue
    const ls = localized(hit.name)
    const n = ls[locale] || Object.values(ls).find(Boolean) || itemLabel(target, hit, locale)
    if (n) out.push(n)
  }
  return out
}

/** An item as an agent reads it. `fields` narrows which text fields come back. */
export function itemView(
  section: string,
  item: Rec,
  locales: readonly string[],
  opts: { fields?: readonly string[]; primary: string; data?: Rec } = { primary: 'en' },
): Rec {
  const out: Rec = {
    id: item.id,
    label: itemLabel(section, item, opts.primary),
    rev: rev(item),
  }
  if (typeof item.starred === 'boolean') out.starred = item.starred
  if (item.disabled === true) out.disabled = true
  for (const d of dateFieldsOf(section)) out[d] = item[d] ?? null
  const fields: Rec = {}
  for (const f of agentFieldsOf(section)) {
    if (opts.fields && !opts.fields.includes(f.key)) continue
    fields[f.key] = fieldView(f, item[f.key], locales)
  }
  out.fields = fields
  // Plain fields: the stored value as it is, and the rev set_field echoes to
  // replace one. Every field the section has, unset ones as null, so an agent
  // can tell "not set" from "not offered".
  const values: Rec = {}
  for (const f of scalarFieldsOf(section)) {
    if (opts.fields && !opts.fields.includes(f.key)) continue
    // A view-scoped read has the notes removed from the data: absent, not null.
    if (f.key === 'internal_notes' && !(f.key in item)) continue
    const v = item[f.key] ?? null
    const entry: Rec = { value: v, rev: rev(v) }
    if (f.kind === 'links') {
      entry.names = linkNames(v, opts.primary)
    } else if (f.kind === 'image' && typeof v === 'string') {
      // The picture itself is no use to read back and would fill the reply.
      entry.value = `(image, ${v.length} characters)`
    } else if (opts.data && f.target && (f.kind === 'ids' || f.kind === 'ref') && v !== null) {
      const names = refNames(opts.data, f.target, Array.isArray(v) ? v : [v], opts.primary)
      if (f.kind === 'ids') entry.names = names
      else if (names.length) entry.name = names[0]
    }
    values[f.key] = entry
  }
  if (Object.keys(values).length) out.values = values
  if (section === 'projects') {
    out.highlights_rev = rev(item.highlights ?? [])
    out.skills = linkNames(item.skills, opts.primary)
    out.roles = linkNames(item.roles, opts.primary)
    out.industries = linkNames(item.industries, opts.primary)
  }
  return out
}

/** Plain-text search across an item's text fields. Case-insensitive substring. */
export function itemMatches(section: string, item: Rec, query: string): string[] {
  const q = query.toLowerCase()
  const hits: string[] = []
  for (const f of agentFieldsOf(section)) {
    const raw = item[f.key]
    const values = f.list
      ? (Array.isArray(raw) ? raw.flatMap((e) => Object.values(localized(e))) : [])
      : Object.values(localized(raw)).map((s) => slotText(f, s))
    if (values.some((v) => v.toLowerCase().includes(q))) hits.push(f.key)
  }
  for (const f of scalarFieldsOf(section)) {
    const v = item[f.key]
    const texts = typeof v === 'string'
      ? [v]
      : f.kind === 'strings' && Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    if (texts.some((t) => t.toLowerCase().includes(q))) hits.push(f.key)
  }
  if (section === 'projects') {
    for (const k of ['skills', 'roles', 'industries']) {
      const names = Array.isArray(item[k])
        ? (item[k] as unknown[]).flatMap((l) => Object.values(localized((l as Rec | null)?.name)))
        : []
      if (names.some((n) => n.toLowerCase().includes(q))) hits.push(k)
    }
  }
  return hits
}
