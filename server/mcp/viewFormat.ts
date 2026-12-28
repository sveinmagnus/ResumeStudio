/**
 * How a view LOOKS, as an agent may propose it: view-wide style, one section's
 * style, the header and the footer. Pure.
 *
 * The tables are keyed by the shared types, so a new style field fails the
 * typecheck here until it is offered or listed as left out. Values are checked
 * on the way in so an agent hears about a typo; the render boundary still
 * normalises everything it draws. The font, part and locale lists are copies of
 * the editor's, kept equal by `tests/mcpMirrors.test.ts`.
 */

import type { LocalizedString, SectionStyle, ViewFooterConfig, ViewHeaderConfig, ViewStyle } from '../../shared/types/index.js'
import { parseScalar, type ScalarCtx, type ScalarField, type ScalarKind } from './scalars.js'
import { isRec, str, type Rec } from './rec.js'

/** Every language the app offers. */
export const AGENT_LOCALES: readonly string[] = ['en', 'no', 'se', 'dk', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl', 'fi', 'is', 'ru', 'uk']

export const FONT_IDS: readonly string[] = [
  'condensed', 'sans', 'serif', 'times', 'cambria', 'garamond', 'palatino',
  'arial', 'helvetica', 'calibri', 'verdana', 'tahoma', 'trebuchet', 'courier',
]

/** The parts an item is made of, by section; `promoted_projects` uses the projects'. */
export const PART_KEYS: Readonly<Record<string, readonly string[]>> = {
  projects: ['name', 'customer', 'roles', 'industries', 'location', 'team', 'allocation', 'dates', 'short', 'description', 'highlights', 'skills', 'link', 'contact', 'other_contacts'],
  work_experiences: ['employer', 'title', 'employment_type', 'location', 'dates', 'short', 'description', 'company_size', 'link'],
  educations: ['school', 'degree', 'exchange', 'location', 'dates', 'short', 'description', 'grade'],
  courses: ['name', 'program', 'dates', 'short', 'description'],
  certifications: ['name', 'organiser', 'date', 'expiry', 'short', 'description', 'link'],
  positions: ['organisation', 'name', 'dates', 'short', 'description'],
  presentations: ['title', 'event', 'dates', 'short', 'description', 'link'],
  honor_awards: ['name', 'issuer', 'for_work', 'date', 'short', 'description'],
  publications: ['title', 'publisher', 'coauthors', 'date', 'short', 'description', 'link'],
  references: ['name', 'person_title', 'company', 'relationship', 'email', 'phone', 'link'],
  recommendations: ['recommender', 'title_company', 'relationship', 'date', 'short', 'description', 'link'],
  spoken_languages: ['name', 'level', 'cefr'],
  technology_categories: ['name', 'skills'],
  key_competencies: ['title', 'short', 'description'],
  key_qualifications: ['tagline', 'text', 'points'],
}
export const PART_ROLE_KEYS: readonly string[] = ['title', 'org', 'role', 'date', 'other', 'short', 'body', 'points', 'tags', 'lines', 'links']

const GROUPS = ['heading', 'details', 'details2', 'content']

type Kind = Extract<ScalarKind, 'line' | 'enum' | 'bool' | 'int' | 'email' | 'image'> | 'text' | 'color' | 'localized' | 'parts' | 'roles' | 'groups' | 'textStyle'
export interface FormatField {
  kind: Kind
  values?: readonly string[]
  min?: number
  max?: number
  /** groups / parts: a summary has no `details2`. */
  summary?: boolean
}

const bool: FormatField = { kind: 'bool' }
const oneOf = (...values: string[]): FormatField => ({ kind: 'enum', values })
const text = (max: number): FormatField => ({ kind: 'text', max })
const localized: FormatField = { kind: 'localized' }

const DENSITY = oneOf('compact', 'normal', 'spacious')
const DIVIDER = oneOf('line', 'thick', 'dashed', 'dotted', 'double', 'short', 'space')
const BULLET = oneOf('disc', 'dash', 'arrow', 'square')
const DATES = oneOf('month-year', 'month-year-full', 'year-month', 'month-year-num', 'month-year-dot', 'year-month-num', 'year-only')
const TAGS = oneOf('chips', 'inline')
const COLUMNS: FormatField = { kind: 'int', min: 1, max: 3 }
const DURATION = oneOf('off', 'compact', 'mid', 'full')

/** Superseded by the part lists and groups, read only for views never arranged since. */
type LegacyViewKey = 'default_details_first' | 'default_summary_sizes' | 'summary_layout' | 'date_position' | 'sort'

export const VIEW_STYLE_FIELDS: Readonly<Record<Exclude<keyof ViewStyle, LegacyViewKey>, FormatField>> = {
  density: DENSITY,
  body_size: oneOf('small', 'normal', 'large'),
  heading_font: oneOf('inherit', ...FONT_IDS),
  body_font: oneOf('inherit', ...FONT_IDS),
  accent_color: { kind: 'color' },
  heading_color: { kind: 'color' },
  page_margin: oneOf('tight', 'normal', 'generous'),
  tag_style: TAGS,
  item_divider: bool,
  divider_style: DIVIDER,
  tabulate: bool,
  summary_columns: COLUMNS,
  date_format: DATES,
  ongoing_label: text(24),
  duration: DURATION,
  role_separator: text(12),
  heading_separator: text(12),
  section_icons: bool,
  item_bullets: bool,
  bullet_style: BULLET,
  default_full_parts: { kind: 'roles' },
  default_summary_parts: { kind: 'roles', summary: true },
  default_full_groups: { kind: 'groups' },
  default_summary_groups: { kind: 'groups', summary: true },
}

/** `extras` and the rest seed the part lists of a view that never arranged them; `full_parts` replaces them. */
type LegacySectionKey =
  | 'extras' | 'summary_layout' | 'date_position' | 'short_desc_line' | 'bold_slots' | 'hidden_slots'
  | 'summary_sizes' | 'details_first' | 'kq_show_label' | 'kq_show_tagline' | 'kq_show_short' | 'kq_show_long'

export const SECTION_STYLE_FIELDS: Readonly<Record<Exclude<keyof SectionStyle, LegacySectionKey>, FormatField>> = {
  heading_text: localized,
  hide_heading: bool,
  note_text: localized,
  note_position: oneOf('below', 'beside', 'after'),
  note_bold: bool,
  note_italic: bool,
  note_align: oneOf('left', 'center', 'right'),
  note_space: oneOf('tight', 'normal', 'loose'),
  page_break_before: bool,
  spill_fit: bool,
  starred_only: bool,
  show_icon: bool,
  density: DENSITY,
  item_divider: bool,
  divider_style: DIVIDER,
  item_bullets: bool,
  bullet_style: BULLET,
  tabulate: bool,
  summary_columns: COLUMNS,
  tag_style: TAGS,
  date_format: DATES,
  hide_dates: bool,
  ongoing_label: text(24),
  duration: DURATION,
  team_format: text(40),
  country_display: oneOf('always', 'foreign'),
  role_separator: text(12),
  heading_separator: text(12),
  link_lead: text(40),
  link_bold: bool,
  link_italic: bool,
  link_lead_bold: bool,
  link_lead_italic: bool,
  highlights_lead: text(40),
  highlights_lead_bold: bool,
  highlights_lead_italic: bool,
  full_parts: { kind: 'parts' },
  summary_parts: { kind: 'parts', summary: true },
  full_groups: { kind: 'groups' },
  summary_groups: { kind: 'groups', summary: true },
}

export const HEADER_FIELDS: Readonly<Record<Exclude<keyof ViewHeaderConfig, 'fields'>, FormatField>> = {
  separator: text(5),
  name_style: { kind: 'textStyle' },
  title_style: { kind: 'textStyle' },
  email_override: { kind: 'email' },
  phone_override: { kind: 'line' },
  photo_placement: oneOf('none', 'left', 'right', 'above', 'below', 'left_of_name', 'right_of_name'),
  photo_override: { kind: 'image' },
  photo_shape: oneOf('square', 'rounded', 'circle'),
  logo_placement: oneOf('none', 'left', 'center', 'right'),
  logo_override: { kind: 'image' },
}
/** Stored as null when cleared; every other header key goes back to its default when absent. */
const NULLABLE_HEADER = ['email_override', 'phone_override', 'photo_override', 'logo_override']
export const HEADER_ROWS: readonly string[] = [
  'phone', 'email', 'location', 'nationality', 'date_of_birth', 'linkedin', 'website', 'personal_website', 'twitter', 'languages',
]

/**
 * The rows a view with none stored prints, in order: the client's defaults
 * (`lib/views/viewHeader → defaultHeaderFields`; tests/mcpMirrors.test.ts pins
 * the two equal). A header that stores only the row an agent named would have
 * every other row read as hidden.
 */
export const DEFAULT_HEADER_ROWS: ReadonlyArray<{ key: string; show: boolean; same_line: boolean }> = [
  { key: 'phone', show: true, same_line: false },
  { key: 'email', show: true, same_line: true },
  { key: 'location', show: true, same_line: false },
  { key: 'languages', show: true, same_line: false },
  { key: 'nationality', show: false, same_line: false },
  { key: 'date_of_birth', show: false, same_line: false },
  { key: 'linkedin', show: false, same_line: false },
  { key: 'website', show: false, same_line: true },
  { key: 'personal_website', show: false, same_line: true },
  { key: 'twitter', show: false, same_line: true },
]

export const FOOTER_FIELDS: Readonly<Record<keyof ViewFooterConfig, FormatField>> = {
  separator: oneOf('none', 'line', 'double', 'dotted', 'dashed', 'thick'),
  copyright: oneOf('none', 'person', 'company', 'custom'),
  copyright_custom: localized,
  note: localized,
  note_placement: oneOf('after', 'before', 'above', 'below'),
}

type Parsed<T> = { value: T } | { error: string }

/** Text whose outer spaces count (a separator), with control characters refused. */
function parseText(key: string, v: unknown, max: number): Parsed<string> {
  if (typeof v !== 'string' || !v || v.length > max) return { error: `${key}: text of 1-${max} characters, or null` }
  const control = Array.from(v).some((ch) => { const c = ch.charCodeAt(0); return c < 0x20 || (c >= 0x7f && c < 0xa0) })
  if (control) return { error: `${key}: one line of plain text` }
  return { value: v }
}

const FLAGS = ['show', 'bold', 'italic', 'br', 'tab']

/**
 * An arranged part list. Parts left out are stored hidden: dropped, the
 * render boundary would add them back with their defaults and print facts the
 * agent believed it had removed.
 */
function parseParts(key: string, input: unknown, idKey: 'key' | 'role', known: readonly string[], summary: boolean): Parsed<Rec[]> {
  const shape = `${key}: a list of {${idKey}, group, show?, bold?, italic?, br?}`
  if (!Array.isArray(input) || !input.length || input.length > known.length) return { error: `${shape}; ${idKey} is one of ${known.join(', ')}` }
  const out: Rec[] = []
  for (const p of input) {
    if (!isRec(p) || !known.includes(str(p[idKey]))) return { error: `${shape}; ${idKey} is one of ${known.join(', ')}` }
    if (out.some((x) => x[idKey] === p[idKey])) return { error: `${key}: ${str(p[idKey])} is listed twice` }
    const groups = summary ? GROUPS.filter((g) => g !== 'details2') : GROUPS
    if (!groups.includes(str(p.group))) return { error: `${key}: every part needs a group, one of ${groups.join(', ')}` }
    const entry: Rec = { [idKey]: p[idKey], show: true, group: p.group, head: p.group === 'heading' }
    for (const f of FLAGS) {
      if (p[f] === undefined) continue
      if (typeof p[f] !== 'boolean') return { error: `${key}: ${f} is true or false` }
      entry[f] = p[f]
    }
    out.push(entry)
  }
  for (const k of known) if (!out.some((x) => x[idKey] === k)) out.push({ [idKey]: k, show: false, group: 'content', head: false })
  return { value: out }
}

function parseGroups(key: string, input: unknown, summary: boolean): Parsed<Rec[]> {
  const ids = summary ? GROUPS.filter((g) => g !== 'details2') : GROUPS
  const shape = `${key}: a list of {id: ${ids.join('|')}, show?, sep?, size?: -2 to 2}, in order`
  if (!Array.isArray(input) || !input.length) return { error: shape }
  const out: Rec[] = []
  for (const g of input) {
    if (!isRec(g) || !ids.includes(str(g.id)) || out.some((x) => x.id === g.id)) return { error: shape }
    const entry: Rec = { id: g.id }
    if (g.show !== undefined) {
      if (typeof g.show !== 'boolean') return { error: shape }
      entry.show = g.show
    }
    if (g.sep !== undefined) {
      const r = parseText(`${key}.sep`, g.sep, 12)
      if ('error' in r) return r
      entry.sep = r.value
    }
    if (g.size !== undefined) {
      if (![-2, -1, 0, 1, 2].includes(g.size as number)) return { error: shape }
      entry.size = g.size
    }
    out.push(entry)
  }
  return { value: out }
}

function parseOne(key: string, f: FormatField, input: unknown, ctx: ScalarCtx, section: string | null): Parsed<unknown> {
  switch (f.kind) {
    case 'text': return parseText(key, input, f.max ?? 40)
    case 'color':
      return typeof input === 'string' && /^#[0-9a-fA-F]{6}$/.test(input) ? { value: input } : { error: `${key}: a colour "#RRGGBB", or null` }
    case 'localized': return ctx.localize(key, input)
    case 'roles': return parseParts(key, input, 'role', PART_ROLE_KEYS, !!f.summary)
    case 'parts': {
      const render = section === 'promoted_projects' ? 'projects' : section ?? ''
      if (!Object.hasOwn(PART_KEYS, render)) return { error: `${key}: ${render} has no parts to arrange` }
      return parseParts(key, input, 'key', PART_KEYS[render], !!f.summary)
    }
    case 'groups': return parseGroups(key, input, !!f.summary)
    case 'textStyle': {
      const ok = isRec(input) && ['body', ...FONT_IDS].includes(str(input.font))
        && (input.size_pt === null || (typeof input.size_pt === 'number' && input.size_pt >= 6 && input.size_pt <= 72))
      return ok ? { value: { size_pt: input.size_pt, font: input.font } } : { error: `${key}: {size_pt: 6-72 or null, font: body|${FONT_IDS.join('|')}}` }
    }
    default: {
      const scalar: ScalarField = { ...f, key, label: key, kind: f.kind }
      return parseScalar(scalar, input, ctx)
    }
  }
}

/**
 * Merge `{key: value}` into the stored settings. null takes a key out, which
 * is "back to the default" everywhere the editor offers one. A localized value
 * is merged by language, so sending Norwegian leaves the English alone.
 */
export function patchFormat(
  what: string, fields: Readonly<Record<string, FormatField>>, current: unknown, input: unknown,
  ctx: ScalarCtx, section: string | null = null,
): Parsed<Rec> {
  if (!isRec(input) || !Object.keys(input).length) return { error: `${what}: an object with any of ${Object.keys(fields).join(', ')}` }
  const next: Rec = isRec(current) ? { ...current } : {}
  for (const [key, v] of Object.entries(input)) {
    if (!Object.hasOwn(fields, key)) return { error: `${what} has no setting ${JSON.stringify(key)}; one of ${Object.keys(fields).join(', ')}` }
    if (v === null) {
      if (what === 'header' && NULLABLE_HEADER.includes(key)) next[key] = null
      else if (fields[key].kind === 'localized' && what === 'footer') next[key] = {}
      else delete next[key]
      continue
    }
    const r = parseOne(`${what}.${key}`, fields[key], v, ctx, section)
    if ('error' in r) return r
    next[key] = fields[key].kind === 'localized' && isRec(next[key])
      ? { ...(next[key] as LocalizedString), ...(r.value as LocalizedString) }
      : r.value
  }
  return { value: next }
}

/**
 * The header's detail rows: listed rows are changed and take, in the order
 * given, the places they hold now; the rest stay where they are.
 */
export function patchHeaderRows(current: unknown, input: unknown, ctx: ScalarCtx): Parsed<Rec[]> {
  const stored = Array.isArray(current) ? current.filter(isRec) : []
  // A view that stores no rows prints the defaults, so those are what "the rest stay" means.
  const rows = (stored.length ? stored.slice() : DEFAULT_HEADER_ROWS.map((r, i): Rec => ({ ...r, label: {}, sort_order: i })))
    .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
  const shape = `header.fields: a list of {key: ${HEADER_ROWS.join('|')}, show?, same_line?, label?: {locale: text}}`
  if (!Array.isArray(input) || !input.length) return { error: shape }
  const changed: Rec[] = []
  for (const f of input) {
    if (!isRec(f) || !HEADER_ROWS.includes(str(f.key)) || changed.some((c) => c.key === f.key)) return { error: shape }
    let row = rows.find((r) => r.key === f.key)
    if (!row) {
      row = { key: f.key, show: true, label: {}, same_line: false }
      rows.push(row)
    }
    const next: Rec = { ...row }
    for (const flag of ['show', 'same_line']) {
      if (f[flag] === undefined) continue
      if (typeof f[flag] !== 'boolean') return { error: shape }
      next[flag] = f[flag]
    }
    if (f.label !== undefined) {
      const r = ctx.localize('header.fields.label', f.label)
      if ('error' in r) return r
      // A label is printed straight before its value: "Phone: +47 …".
      const spaced = Object.fromEntries(Object.entries(r.value).map(([l, t]) => [l, t ? `${t} ` : '']))
      next.label = { ...(isRec(row.label) ? row.label : {}), ...spaced }
    }
    changed.push(next)
  }
  const listed = new Set(changed.map((c) => c.key))
  let k = 0
  return { value: rows.map((r, i) => ({ ...(listed.has(r.key) ? changed[k++] : r), sort_order: i })) }
}

/** One line per setting, for `describe_ops`. */
export function formatDoc(fields: Readonly<Record<string, FormatField>>): string {
  const say = (f: FormatField): string => {
    switch (f.kind) {
      case 'enum': return (f.values ?? []).join('|')
      case 'bool': return 'true|false'
      case 'int': return `${f.min}-${f.max}`
      case 'text': return `text, max ${f.max}`
      case 'color': return '"#RRGGBB"'
      case 'localized': return 'text or {locale: text}'
      case 'parts': return '[{key, group, show?, bold?, italic?, br?}] in order; parts left out are hidden'
      case 'roles': return `[{role: ${PART_ROLE_KEYS.join('|')}, group, show?, bold?, italic?, br?}] in order; roles left out are hidden`
      case 'groups': return '[{id, show?, sep?, size?: -2 to 2}] in order'
      case 'textStyle': return '{size_pt: 6-72 or null, font: "body" or a font id}'
      case 'image': return 'data:image/png|jpeg|webp|gif;base64,... URL'
      case 'email': return 'email address'
      default: return 'text'
    }
  }
  return Object.entries(fields).map(([k, f]) => `  ${k}: ${say(f)}`).join('\n')
}

/** A view's header as an agent reads it: a picture is no use to read back and would fill the reply. */
export function readableHeader(header: unknown): unknown {
  if (!isRec(header)) return null
  const out: Rec = { ...header }
  for (const k of ['photo_override', 'logo_override']) if (typeof out[k] === 'string' && out[k]) out[k] = '(image)'
  return out
}
