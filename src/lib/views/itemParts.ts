/**
 * Item parts — what a section's item is made of, and how a view lays it out.
 *
 * Every exportable section declares its PARTS (`SECTION_PARTS`): the facts an
 * item can show. A view stores, per section and per mode, an ordered list of
 * those parts, each shown or hidden and bold or not, split by a FOLD:
 *
 *   full      — above the fold is the heading row; below it the details line
 *               (the remaining inline parts, in order) and then the blocks.
 *   summary   — above the fold is the one-line summary; below it line two.
 *   tabulated — every shown inline part is a column, in order.
 *
 * This replaced a dozen separate controls that each described a slice of the
 * same thing (slot order, bold slots, optional-field groups, hide dates,
 * short-description placement, title/date placement). A section nobody has
 * edited has no stored list: its list is DERIVED from those older settings
 * (`defaultFullParts` / `defaultSummaryParts`), so every view saved before
 * renders exactly as it did. The first edit stores the whole list.
 *
 * A stored list is untrusted (it arrives in imported views): `normalizeParts`
 * keeps only the section's own keys, each once, and appends any part the list
 * does not mention with its default setting.
 *
 * The builders (`buildFull`, `buildSummary`) turn a descriptor's part VALUES
 * plus a resolved list into the ItemView / SummaryView every adapter already
 * renders. Pure module — no React, no DOM, no markup.
 */

import type { SectionStyle, ViewStyle, SummaryLayout, SummarySlot, FullGroupId, SizeStep } from '../../../shared/types'
import type { ItemView, ItemPoint, ItemLink, ItemRow, SummaryView, SummaryPart, SummaryRow, TextRun } from './sectionCatalog'
import { slotsFor, DEFAULT_HEADING_SEPARATOR } from './itemLayout'
import { lookup } from '../../../shared/lookup'
import { hasPart } from '../../../shared/viewProfile'
import { plainToRich } from '../../../shared/plainText'

// ─── Part declarations ──────────────────────────────────────────────────────

/**
 * `inline` parts are short facts that share a line; the rest are BLOCKS that
 * take lines of their own, and can never sit above the fold.
 */
export type PartKind = 'inline' | 'lead' | 'body' | 'points' | 'tags' | 'links' | 'lines'
export type BlockKind = Exclude<PartKind, 'inline'>

export interface PartDef {
  key: string
  /** Editor-facing name (English-only UI chrome). */
  label: string
  kind: PartKind
  /** The summary slot this part filled before parts existed — drives the
   *  derived summary order and the legacy bold/hidden slot settings. */
  slot?: SummarySlot
  /** Optional-field group that gated it (lib/views/sectionExtras) — off by default. */
  group?: string
  /** In the full heading row by default. */
  head?: boolean
  /** Hidden in full mode by default even without a group. */
  fullOff?: boolean
  /** Offered in summary mode (slot parts and the short description are). */
  summary?: boolean
  /** Joined to the previous shown inline part with this text instead of a
   *  separator ("Jan 2024 (expires Jan 2027)"). */
  glue?: string
  /** As `glue`, in summary mode only. */
  summaryGlue?: string
  /** The only part `glue` attaches to; next to anything else it stands alone. */
  glueTo?: string
  /** The style field this part's row edits (shown as an option on the row). */
  option?: 'date_format' | 'role_separator' | 'tag_style' | 'team_format' | 'country_display' | 'link_lead' | 'highlights_lead'
  /** Shown by default in a tabulated summary only — a column of its own there,
   *  too long for a plain summary line until the view turns it on. */
  gridOnly?: boolean
}

/** The heading anchor: which parts can stand in for an empty first one, and
 *  whether a localized "Untitled" stands in when none has a value. */
export interface Anchor { chain: string[]; untitled?: boolean }

export interface SectionParts {
  parts: PartDef[]
  /** Full-mode render shape. */
  shape?: 'default' | 'quote' | 'inline'
  fullAnchor?: Anchor
  summaryAnchor?: Anchor
  /** Summary title separator: ' — ' (default) or ': ' (skill showcase). */
  sep?: '—' | ':'
  /**
   * A section whose Summary detail is drawn in the full shape (the profile, a
   * recommendation) takes its default summary list FROM the full one — same
   * order, fold and weight — with these parts' visibility changed. Two
   * defaults derived separately drifted: the same name line read differently
   * in the two details.
   */
  summaryFromFull?: Record<string, boolean>
}

const short = (summary = true): PartDef =>
  ({ key: 'short', label: 'Short description', kind: 'lead', summary, fullOff: true })
const dates: PartDef = { key: 'dates', label: 'Dates', kind: 'inline', slot: 'date', summary: true, option: 'date_format' }
const date: PartDef = { key: 'date', label: 'Date', kind: 'inline', slot: 'date', summary: true, option: 'date_format' }
const description = (label = 'Description'): PartDef => ({ key: 'description', label, kind: 'body' })

/**
 * The parts of every section that renders items, keyed by RENDER key (a
 * synthetic section such as promoted_projects uses the section it renders as).
 * Declaration order is the default full-mode order: heading parts, then the
 * details line in the order the exports always printed it (date last), then
 * the blocks in the order every adapter drew them.
 */
export const SECTION_PARTS: Record<string, SectionParts> = {
  projects: {
    parts: [
      { key: 'name', label: 'Project name', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'customer', label: 'Customer', kind: 'inline', slot: 'org', summary: true },
      { key: 'roles', label: 'Roles', kind: 'inline', slot: 'role', summary: true, option: 'role_separator' },
      { key: 'industries', label: 'Industries', kind: 'inline', summary: true },
      { key: 'location', label: 'Country', kind: 'inline', group: 'location', summary: true, option: 'country_display' },
      { key: 'team', label: 'Team size', kind: 'inline', group: 'metrics', summary: true, option: 'team_format' },
      { key: 'allocation', label: 'Allocation', kind: 'inline', group: 'metrics', summary: true },
      dates,
      { key: 'short', label: 'Short description', kind: 'lead', group: 'lead', summary: true },
      description(),
      { key: 'highlights', label: 'Highlights', kind: 'points', group: 'highlights', option: 'highlights_lead' },
      { key: 'skills', label: 'Skills', kind: 'tags', option: 'tag_style' },
      { key: 'link', label: 'Further-reading link', kind: 'links', group: 'links', option: 'link_lead' },
      { key: 'contact', label: 'Primary contact person', kind: 'lines', group: 'contacts' },
      { key: 'other_contacts', label: 'Other contact persons', kind: 'lines', group: 'contacts' },
    ],
    fullAnchor: { chain: ['name', 'customer'], untitled: true },
    summaryAnchor: { chain: ['name', 'roles', 'customer'], untitled: true },
  },
  work_experiences: {
    parts: [
      { key: 'employer', label: 'Employer', kind: 'inline', head: true, slot: 'org', summary: true },
      { key: 'title', label: 'Position title', kind: 'inline', slot: 'title', summary: true },
      { key: 'employment_type', label: 'Employment type', kind: 'inline', group: 'employment_type', summary: true },
      { key: 'location', label: 'Country', kind: 'inline', group: 'location', summary: true, option: 'country_display' },
      dates,
      short(),
      description(),
      { key: 'company_size', label: 'Company size', kind: 'lines', group: 'company_size' },
      { key: 'link', label: 'Company website', kind: 'links', group: 'links', option: 'link_lead' },
    ],
    fullAnchor: { chain: ['employer', 'title'], untitled: true },
    summaryAnchor: { chain: ['title', 'employer'], untitled: true },
  },
  educations: {
    parts: [
      { key: 'school', label: 'School', kind: 'inline', head: true, slot: 'org', summary: true },
      { key: 'degree', label: 'Degree', kind: 'inline', slot: 'title', summary: true },
      { key: 'exchange', label: 'Study abroad', kind: 'inline', group: 'exchange', summary: true },
      { key: 'location', label: 'Country', kind: 'inline', group: 'location', summary: true, option: 'country_display' },
      dates,
      short(),
      description(),
      { key: 'grade', label: 'Grade', kind: 'lines', group: 'grade' },
    ],
    fullAnchor: { chain: ['school', 'degree'], untitled: true },
    summaryAnchor: { chain: ['degree', 'school'], untitled: true },
  },
  courses: {
    parts: [
      { key: 'name', label: 'Course name', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'program', label: 'Provider', kind: 'inline', slot: 'org', summary: true },
      dates,
      short(),
      description(),
    ],
    fullAnchor: { chain: ['name', 'program'], untitled: true },
    summaryAnchor: { chain: ['name', 'program'], untitled: true },
  },
  certifications: {
    parts: [
      { key: 'name', label: 'Certification', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'organiser', label: 'Issuer', kind: 'inline', slot: 'org', summary: true },
      { ...date, label: 'Issued' },
      { key: 'expiry', label: 'Expires', kind: 'inline', group: 'expiry', glue: ' ', glueTo: 'date', summary: true },
      short(),
      description(),
      { key: 'link', label: 'Credential link', kind: 'links', group: 'links', option: 'link_lead' },
    ],
    fullAnchor: { chain: ['name', 'organiser'], untitled: true },
    summaryAnchor: { chain: ['name', 'organiser'], untitled: true },
  },
  positions: {
    parts: [
      { key: 'organisation', label: 'Organisation', kind: 'inline', head: true, slot: 'org', summary: true },
      { key: 'name', label: 'Role', kind: 'inline', slot: 'title', summary: true },
      dates,
      short(),
      description(),
    ],
    fullAnchor: { chain: ['organisation', 'name'], untitled: true },
    summaryAnchor: { chain: ['name', 'organisation'], untitled: true },
  },
  presentations: {
    parts: [
      { key: 'title', label: 'Title', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'event', label: 'Event', kind: 'inline', slot: 'org', summary: true },
      dates,
      short(),
      description('Abstract'),
      { key: 'link', label: 'Talk or slides link', kind: 'links', group: 'links', option: 'link_lead' },
    ],
    fullAnchor: { chain: ['title', 'event'], untitled: true },
    summaryAnchor: { chain: ['title', 'event'], untitled: true },
  },
  honor_awards: {
    parts: [
      { key: 'name', label: 'Award', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'issuer', label: 'Issuer', kind: 'inline', slot: 'org', summary: true },
      { key: 'for_work', label: 'Awarded for', kind: 'inline', group: 'for_work', summary: true },
      date,
      short(),
      description(),
    ],
    fullAnchor: { chain: ['name', 'issuer'], untitled: true },
    summaryAnchor: { chain: ['name', 'issuer'], untitled: true },
  },
  publications: {
    parts: [
      { key: 'title', label: 'Title', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'publisher', label: 'Publisher', kind: 'inline', slot: 'org', summary: true },
      { key: 'coauthors', label: 'Co-authors', kind: 'inline', summary: true },
      date,
      short(),
      description('Abstract'),
      { key: 'link', label: 'Publication link', kind: 'links', group: 'links', option: 'link_lead' },
    ],
    fullAnchor: { chain: ['title', 'publisher'], untitled: true },
    summaryAnchor: { chain: ['title', 'publisher'], untitled: true },
  },
  references: {
    parts: [
      { key: 'name', label: 'Name', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'person_title', label: 'Their title', kind: 'inline', slot: 'org', summary: true },
      { key: 'company', label: 'Their company', kind: 'inline', slot: 'org', summary: true, glue: ', ', glueTo: 'person_title' },
      // Who they are to you, beside their title — the same fact a
      // recommendation prints there. Still gated with the contact details.
      { key: 'relationship', label: 'Relationship', kind: 'inline', slot: 'role', group: 'contact', summary: true },
      { key: 'email', label: 'Email', kind: 'lines', group: 'contact' },
      { key: 'phone', label: 'Phone', kind: 'lines', group: 'contact' },
      { key: 'link', label: 'LinkedIn', kind: 'links', group: 'links', option: 'link_lead' },
    ],
    fullAnchor: { chain: ['name'], untitled: true },
    summaryAnchor: { chain: ['name'], untitled: true },
  },
  recommendations: {
    shape: 'quote',
    parts: [
      { key: 'recommender', label: 'Recommender', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'title_company', label: 'Their title and company', kind: 'inline', head: true, slot: 'org', summary: true },
      { key: 'relationship', label: 'Relationship', kind: 'inline', slot: 'org', summary: true, glue: ' ', glueTo: 'title_company' },
      { ...date, label: 'Date received' },
      { key: 'short', label: 'Key extract', kind: 'lead', summary: true, fullOff: true },
      { ...description('Testimonial'), summary: true },
      { key: 'link', label: 'Link', kind: 'links', group: 'links', option: 'link_lead' },
    ],
    // No stand-in: a quote without a name prints without an attribution.
    // Full quotes the testimonial, Summary the key extract.
    summaryFromFull: { short: true, description: false },
  },
  spoken_languages: {
    shape: 'inline',
    parts: [
      { key: 'name', label: 'Language', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'level', label: 'Level', kind: 'inline', slot: 'role', summary: true },
      { key: 'cefr', label: 'Europass levels', kind: 'inline', slot: 'org', summary: true, gridOnly: true },
    ],
    fullAnchor: { chain: ['name'], untitled: true },
    summaryAnchor: { chain: ['name'], untitled: true },
  },
  technology_categories: {
    sep: ':',
    parts: [
      { key: 'name', label: 'Category', kind: 'inline', head: true, slot: 'title', summary: true },
      { key: 'skills', label: 'Skills', kind: 'tags', slot: 'org', summary: true, option: 'tag_style' },
    ],
    summaryAnchor: { chain: ['name'], untitled: true },
  },
  key_competencies: {
    parts: [
      { key: 'title', label: 'Competency', kind: 'inline', head: true, slot: 'title', summary: true },
      short(),
      description(),
    ],
    fullAnchor: { chain: ['title'], untitled: true },
    summaryAnchor: { chain: ['title'], untitled: true },
  },
  // Summary is drawn in the full shape: the description, and — when the view
  // turns them on — the key points by name only.
  key_qualifications: {
    parts: [
      { key: 'tagline', label: 'Title', kind: 'inline', head: true, fullOff: true, summary: true },
      { key: 'text', label: 'Profile description', kind: 'body', summary: true },
      { key: 'points', label: 'Key points', kind: 'points', summary: true },
    ],
    summaryFromFull: { points: false },
  },
}

/** A section's part declarations, or none (the skill matrix, registries). */
export function sectionParts(renderKey: string): SectionParts | null {
  return lookup<SectionParts | null>(SECTION_PARTS, renderKey, null)
}

// ─── Stored settings ────────────────────────────────────────────────────────

/**
 * One part's place in a view's list. `head` = above the fold. `tab` (summary
 * line one only) sets a tab stop after the part: what follows starts in a
 * column that lines up down the section. Display only — off unless set.
 */
export interface PartSetting {
  key: string
  show: boolean
  bold?: boolean
  /** Italic. In a full item's details groups and fact lines it is on unless the view turned it off. */
  italic?: boolean
  head?: boolean
  tab?: boolean
  /** The group the part is drawn in, where the section has groups (`groupKind`). */
  group?: FullGroupId
  /** The part starts a new line of its group. */
  br?: boolean
}

/** A part as a resolved list holds it: every flag decided except the optional ones. */
export type ResolvedPart = Required<Omit<PartSetting, 'tab' | 'group' | 'br' | 'italic'>> & { tab?: boolean; group?: FullGroupId; br?: boolean; italic?: boolean }

/** A full item's group as resolved: everything decided but a separator left to its default. */
export interface ResolvedGroup { id: FullGroupId; show: boolean; sep?: string; size: SizeStep }

/** A resolved list: every part of the section, in order, fully specified. */
export interface PartLayout {
  parts: Array<ResolvedPart>
  /** Full mode: draw the details line above the heading row. Superseded by `groups` where they exist. */
  detailsFirst: boolean
  /** The groups, in drawing order, where the section has them. Every part then carries its `group`. */
  groups?: ResolvedGroup[]
}

// ─── Groups ─────────────────────────────────────────────────────────────────

export const FULL_GROUP_IDS: readonly FullGroupId[] = ['heading', 'details', 'details2', 'content']

export const FULL_GROUP_LABELS: Record<FullGroupId, string> = {
  heading: 'Heading', details: 'Details', details2: 'More details', content: 'Content',
}

/** Each group's default text size, in steps from the body size (the preview's long-standing sizes). */
export const DEFAULT_GROUP_SIZE: Record<FullGroupId, SizeStep> = { heading: 0, details: -2, details2: -2, content: -1 }

/** A summary's: line one a step under the body, whatever follows it two. */
export const SUMMARY_GROUP_SIZE: Record<FullGroupId, SizeStep> = { heading: -1, details: -2, details2: -2, content: -2 }

/**
 * Which groups a section's list has in a mode. `item` = a full item (heading
 * row, details, blocks); `line` = a summary, whose every part is a run of
 * text; `block` = a summary drawn as a full item (the profile). Only `item`
 * has More details. Null = none: a quote, a language's full line.
 */
export type GroupKind = 'item' | 'block' | 'line'

export function groupKind(renderKey: string, mode: 'full' | 'summary'): GroupKind | null {
  const sp = sectionParts(renderKey)
  if (!sp || sp.shape === 'quote') return null
  if (mode === 'summary') return sp.summaryFromFull ? 'block' : 'line'
  return (sp.shape ?? 'default') === 'default' ? 'item' : null
}

/** A group's default size in a list of that kind. */
export const groupSizeOf = (kind: GroupKind, id: FullGroupId): SizeStep =>
  (kind === 'line' ? SUMMARY_GROUP_SIZE : DEFAULT_GROUP_SIZE)[id]

/** The details groups' default separator; the heading's is the heading separator. */
export const DETAILS_SEPARATOR = ' · '

const SIZE_STEPS: ReadonlySet<number> = new Set([-2, -1, 0, 1, 2])

/** A stored size step made safe: one of the five, else undefined (the default). */
export function normalizeSizeStep(v: unknown): SizeStep | undefined {
  return typeof v === 'number' && SIZE_STEPS.has(v) ? v as SizeStep : undefined
}

/** A stored group separator made safe: control characters dropped, length capped. */
export function normalizeGroupSep(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const clean = v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 12)
  return clean ? clean : undefined
}

/** The groups as they stood before groups existed: details above the heading or below it. */
export function defaultGroups(detailsFirst: boolean, kind: GroupKind = 'item'): ResolvedGroup[] {
  const order: FullGroupId[] = detailsFirst
    ? ['details', 'heading', 'details2', 'content']
    : ['heading', 'details', 'details2', 'content']
  return order.filter((id) => kind === 'item' || id !== 'details2')
    .map((id) => ({ id, show: id !== 'details2', size: groupSizeOf(kind, id) }))
}

/**
 * A stored group list made safe: known ids once each, in the stored order,
 * missing ones appended in their default place; show, separator and size
 * normalised. Null when nothing usable was stored.
 */
export function normalizeGroups(raw: unknown, kind: GroupKind = 'item'): ResolvedGroup[] | null {
  if (!Array.isArray(raw)) return null
  const seen = new Set<string>()
  const out: ResolvedGroup[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const id = (r as { id?: unknown }).id
    if (typeof id !== 'string' || !(FULL_GROUP_IDS as readonly string[]).includes(id) || seen.has(id)) continue
    if (id === 'details2' && kind !== 'item') continue
    seen.add(id)
    const o = r as Record<string, unknown>
    const gid = id as FullGroupId
    const sep = gid === 'content' ? undefined : normalizeGroupSep(o.sep)
    out.push({
      id: gid,
      show: gid === 'details2' ? o.show === true : o.show !== false,
      ...(sep !== undefined ? { sep } : {}),
      size: normalizeSizeStep(o.size) ?? groupSizeOf(kind, gid),
    })
  }
  if (!out.length) return null
  for (const g of defaultGroups(false, kind)) if (!seen.has(g.id)) out.push(g)
  return out
}

/**
 * Every part's group and italic: the stored ones where valid, else read from the
 * fold as it stood — heading parts in Heading, the facts before the first
 * shown block in Details, the rest in Content. A block is in Content unless
 * the view moved it to a details group, and never in the heading; a heading
 * part keeps `head` in step so older readers agree.
 */
export function assignGroups(renderKey: string, parts: readonly ResolvedPart[]): ResolvedPart[] {
  const sp = sectionParts(renderKey)
  if (!sp) return [...parts]
  let blockSeen = false
  return parts.map((p) => {
    const block = isBlock(lookupDef(sp, p.key))
    const group = groupFor(p, block, blockSeen)
    if (block && p.show) blockSeen = true
    const { br, ...rest } = p
    // A fact off the heading has always printed italic (the details line and
    // a fact line between blocks); the view may turn that off per part.
    const italic = p.italic ?? (!block && group !== 'heading')
    return { ...rest, group, head: group === 'heading', ...(italic ? { italic: true } : { italic: false }), ...(br && !block ? { br: true } : {}) }
  })
}

/** The group of a full item's part or role: the stored one where it can go there, else read from the fold. */
export function groupFor(p: { group?: FullGroupId; head?: boolean }, block: boolean, blockSeen: boolean): FullGroupId {
  if (p.group && FULL_GROUP_IDS.includes(p.group) && !(block && p.group === 'heading')) return p.group
  if (block) return 'content'
  return p.head ? 'heading' : blockSeen ? 'content' : 'details'
}

/**
 * A summary's parts in their groups. A list stored before a summary had groups
 * is read from its fold, so it prints as it did: line one is the Heading (a
 * short description trailing it), line two the Details, and a short
 * description that had line two to itself the Content.
 */
export function assignSummaryGroups<P extends { head: boolean; show: boolean; group?: FullGroupId }>(
  parts: readonly P[], isLead: (p: P) => boolean,
  factsBelow = parts.some((p) => p.show && !p.head && !isLead(p)),
): P[] {
  const stored = (p: P): FullGroupId | null =>
    p.group === 'details2' ? 'details' : p.group && FULL_GROUP_IDS.includes(p.group) ? p.group : null
  const place = (p: P): P => {
    const group = stored(p) ?? (p.head ? 'heading' : isLead(p) && !factsBelow ? 'content' : 'details')
    return { ...p, group, head: group === 'heading' }
  }
  if (parts.some((p) => p.group)) return parts.map(place)
  return [
    ...parts.filter((p) => p.head && !isLead(p)), ...parts.filter((p) => p.head && isLead(p)),
    ...parts.filter((p) => !p.head && isLead(p)), ...parts.filter((p) => !p.head && !isLead(p)),
  ].map(place)
}

/** A summary's groups before any were stored, at the sizes its two lines had. */
function summaryGroupsFromLines(style: SectionStyle | undefined, view: ViewStyle | undefined): ResolvedGroup[] {
  const size = (line: 'line1' | 'line2') =>
    normalizeSizeStep(style?.summary_sizes?.[line]) ?? normalizeSizeStep(view?.default_summary_sizes?.[line])
  return defaultGroups(false, 'line')
    .map((g) => ({ ...g, size: size(g.id === 'heading' ? 'line1' : 'line2') ?? g.size }))
}

/** The view-wide default groups of a summary, as its editor shows them. */
export const viewSummaryGroups = (view: ViewStyle): ResolvedGroup[] =>
  normalizeGroups(view.default_summary_groups, 'line') ?? summaryGroupsFromLines(undefined, view)

const isBlock = (d: PartDef | undefined): boolean => !!d && d.kind !== 'inline'

/**
 * Normalise a stored list against the section's parts: unknown keys and
 * repeats dropped, missing parts appended (hidden, below the fold, so a part a
 * newer build adds does not silently appear in a view already arranged), a
 * block never above the fold. Returns null when nothing usable was stored —
 * the caller then derives the default.
 */
export function normalizeParts(raw: unknown, renderKey: string, mode: 'full' | 'summary'): PartSetting[] | null {
  const sp = sectionParts(renderKey)
  if (!sp || !Array.isArray(raw)) return null
  const defs = offered(sp, mode)
  const kind = groupKind(renderKey, mode)
  const byKey = new Map(defs.map((d) => [d.key, d]))
  const seen = new Set<string>()
  const out: PartSetting[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const key = (r as { key?: unknown }).key
    if (typeof key !== 'string' || !byKey.has(key) || seen.has(key)) continue
    seen.add(key)
    const o = r as Record<string, unknown>
    // A block never joins a heading. A summary line has no blocks: whatever
    // it offers (a short description, a showcase's skills) is text on it.
    const d = byKey.get(key)
    // …and a quote's text, whose side of the fold says whether the quote or
    // the name comes first. Dropping it here put every arranged testimonial
    // below the name for good.
    const head = o.head === true
      && (!isBlock(d) || quoteBlock(sp, d!) || kind === 'line')
    out.push({
      key,
      show: o.show !== false,
      // A heading part is bold unless the view un-bolded it: a list stored
      // before a heading part COULD be un-bolded carries no bold flag on its
      // heading parts, and they rendered bold. A quote's attribution printed
      // plain, so there bold is only what the view set.
      bold: head && mode === 'full' && sp.shape !== 'quote' ? o.bold !== false : o.bold === true,
      head,
      ...(typeof o.italic === 'boolean' && d?.kind !== 'body' ? { italic: o.italic } : {}),
      ...(mode === 'summary' && head && o.tab === true ? { tab: true } : {}),
      ...(kind && typeof o.group === 'string' && (FULL_GROUP_IDS as readonly string[]).includes(o.group) ? { group: o.group as FullGroupId } : {}),
      ...(kind && o.br === true && (kind === 'line' || !isBlock(d)) ? { br: true } : {}),
    })
  }
  if (!out.length) return null
  for (const d of defs) if (!seen.has(d.key)) out.push({ key: d.key, show: false, bold: false, head: false })
  return sp.shape === 'quote' ? settleQuote(sp, out, mode) : out
}

/**
 * A quote section always quotes something, from one side of the name: the
 * quoted texts share one placement, and a list that hides all of them shows
 * the one this detail quotes by default. A recommendation with no quote is a
 * name and a job title, which is not what the section is for.
 */
function settleQuote(sp: SectionParts, parts: PartSetting[], mode: 'full' | 'summary'): PartSetting[] {
  const isQuote = (p: PartSetting) => { const d = lookupDef(sp, p.key); return !!d && quoteBlock(sp, d) }
  const quotes = parts.filter(isQuote)
  if (!quotes.length) return parts
  const lead = quotes.find((p) => p.show) ?? quotes.find((p) => lookupDef(sp, p.key)!.kind === (mode === 'full' ? 'body' : 'lead')) ?? quotes[0]
  const anyShown = quotes.some((p) => p.show)
  return parts.map((p) => {
    if (!isQuote(p)) return p
    const show = anyShown ? p.show : p.key === lead.key
    return { ...p, show, head: !!lead.head, bold: false }
  })
}

// ─── The quote of a quote-shaped section ────────────────────────────────────

/** Which text a quote section quotes: the long one, the short one, or both. */
export type QuoteText = 'body' | 'lead' | 'both'

/** A quote section's two choices, read off (and written into) its part list. */
export interface QuoteChoice {
  text: QuoteText
  /** The quote comes before the name. */
  first: boolean
}

/** The quoted texts a section offers, keyed by kind. Null outside a quote shape. */
export function quoteParts(renderKey: string, mode: 'full' | 'summary'): { body?: PartDef; lead?: PartDef } | null {
  const sp = sectionParts(renderKey)
  if (sp?.shape !== 'quote') return null
  const defs = offered(sp, mode).filter((d) => quoteBlock(sp, d))
  return { body: defs.find((d) => d.kind === 'body'), lead: defs.find((d) => d.kind === 'lead') }
}

/** What a resolved list quotes, and where. */
export function quoteChoice(renderKey: string, parts: ReadonlyArray<Pick<ResolvedPart, 'key' | 'show' | 'head'>>): QuoteChoice | null {
  const sp = sectionParts(renderKey)
  if (sp?.shape !== 'quote') return null
  const kindOf = (key: string) => lookupDef(sp, key)?.kind
  const shown = parts.filter((p) => { const d = lookupDef(sp, p.key); return !!d && quoteBlock(sp, d) && p.show })
  const body = shown.some((p) => kindOf(p.key) === 'body')
  const lead = shown.some((p) => kindOf(p.key) === 'lead')
  const anyQuote = parts.find((p) => { const d = lookupDef(sp, p.key); return !!d && quoteBlock(sp, d) })
  return {
    text: body && lead ? 'both' : lead ? 'lead' : 'body',
    first: !!(shown[0] ?? anyQuote)?.head,
  }
}

/**
 * A list with the quote set as chosen: the chosen texts shown and the others
 * hidden, all on the chosen side of the name, listed first (the short text
 * before the long, the order they print in).
 */
export function withQuoteChoice<P extends PartSetting>(renderKey: string, parts: readonly P[], choice: QuoteChoice): P[] {
  const sp = sectionParts(renderKey)
  if (sp?.shape !== 'quote') return [...parts]
  const quoteKind = (p: P) => { const d = lookupDef(sp, p.key); return d && quoteBlock(sp, d) ? d.kind : null }
  const set = (p: P): P => {
    const kind = quoteKind(p)
    const show = choice.text === 'both' || choice.text === kind
    return { ...p, show, head: choice.first, bold: false }
  }
  const quotes = parts.filter((p) => quoteKind(p) !== null)
    .sort((a, b) => (quoteKind(a) === 'lead' ? 0 : 1) - (quoteKind(b) === 'lead' ? 0 : 1))
    .map(set)
  return [...quotes, ...parts.filter((p) => quoteKind(p) === null)]
}

/** The parts a mode offers: summary mode offers the summary-capable ones. */
export function offered(sp: SectionParts, mode: 'full' | 'summary'): PartDef[] {
  return mode === 'summary' ? sp.parts.filter((d) => d.summary) : sp.parts
}

/** What the older settings said about a section, for deriving its default list. */
export interface LegacyInputs {
  extras?: ReadonlySet<string>
  hideDates?: boolean
  summaryLayout?: SummaryLayout
  boldSlots?: ReadonlySet<string>
  hiddenSlots?: ReadonlySet<string>
  shortDescLine?: 'inline' | 'below' | 'off'
  /** `date_position` resolved: title-*-* or lead-*-*, date before or after org. */
  datePosition?: string
  /** Profile: show the tag line. */
  kqTagline?: boolean
  /** The summary prints as a grid (the section's or the view's setting). */
  tabulate?: boolean
}

/**
 * A part the old "Hide dates" switch blanked: the date itself and what is
 * glued to it (a certificate's expiry printed only beside its issue date).
 */
const datePart = (d: PartDef): boolean => d.slot === 'date' || d.glueTo === 'date'

const groupOn = (d: PartDef, legacy: LegacyInputs): boolean =>
  !d.group || !!legacy.extras?.has(d.group)

/**
 * The full-mode list a section gets when the view has not arranged one: the
 * declaration order with optional groups off, dates last — or first among the
 * details when the old full-item layout put the date before the organisation.
 */
export function defaultFullParts(renderKey: string, legacy: LegacyInputs = {}): PartLayout | null {
  const sp = sectionParts(renderKey)
  if (!sp) return null
  const pos = legacy.datePosition ?? ''
  const dateFirst = pos.endsWith('date-org')
  const parts: Array<ResolvedPart> = sp.parts.map((d) => {
    let show = groupOn(d, legacy) && !d.fullOff
    if (legacy.hideDates && datePart(d)) show = false
    if (d.key === 'tagline') show = !!legacy.kqTagline
    // A quote has always been printed above its attribution: say so in the list.
    const head = !!d.head || quoteBlock(sp, d)
    // A quote's attribution has always printed plain.
    return { key: d.key, show, bold: !!d.head && sp.shape !== 'quote', head }
  })
  // …and first in the list, where it prints.
  if (sp.shape === 'quote') {
    const isQuote = (p: ResolvedPart) => quoteBlock(sp, lookupDef(sp, p.key)!)
    parts.splice(0, parts.length, ...parts.filter(isQuote), ...parts.filter((p) => !isQuote(p)))
  }
  if (dateFirst) {
    const i = parts.findIndex((p) => lookupDef(sp, p.key)?.slot === 'date')
    const firstDetail = parts.findIndex((p) => !p.head && !isBlock(lookupDef(sp, p.key)))
    if (i > firstDetail && firstDetail >= 0) parts.splice(firstDetail, 0, parts.splice(i, 1)[0])
  }
  return { parts, detailsFirst: pos.startsWith('lead') }
}

/**
 * The summary list a section gets when the view has not arranged one: the
 * slots in the old summary-layout order (role directly before org, as it sat
 * when it was part of the org slot), the old bold and hidden slot choices,
 * and the short description where the old placement put it.
 */
export function defaultSummaryParts(renderKey: string, legacy: LegacyInputs = {}): PartLayout | null {
  const sp = sectionParts(renderKey)
  if (!sp) return null
  const defs = offered(sp, 'summary')
  if (sp.summaryFromFull) {
    const override = sp.summaryFromFull
    const keys = new Set(defs.map((d) => d.key))
    const full = defaultFullParts(renderKey, legacy)!
    const parts = full.parts.filter((p) => keys.has(p.key))
      .map((p) => (hasPart(override, p.key) ? { ...p, show: override[p.key] } : p))
    return { parts, detailsFirst: false }
  }
  const bold = legacy.boldSlots ?? new Set(['title'])
  const hidden = legacy.hiddenSlots ?? new Set<string>()
  const head: Array<ResolvedPart> = []
  for (const slot of slotsFor(legacy.summaryLayout)) {
    for (const d of defs.filter((x) => x.slot === slot)) {
      let show = groupOn(d, legacy) && !hidden.has(slot)
      if (legacy.hideDates && datePart(d)) show = false
      if (d.gridOnly && !legacy.tabulate) show = false
      head.push({ key: d.key, show, bold: bold.has(slot), head: true })
    }
  }
  const placed = new Set(head.map((p) => p.key))
  const below: Array<ResolvedPart> = []
  for (const d of defs) {
    if (placed.has(d.key)) continue
    if (quoteBlock(sp, d)) {
      head.unshift({ key: d.key, show: true, bold: false, head: true })
      continue
    }
    if (d.kind === 'lead') {
      const line = legacy.shortDescLine ?? 'below'
      // Inline = after the core line, on it: a lead above the fold.
      const entry = { key: d.key, show: line !== 'off' && groupOnForSummary(d), bold: false, head: line === 'inline' }
      if (line === 'inline') head.push(entry)
      else below.push(entry)
      continue
    }
    // Facts the summary line never carried (industries, location…) are
    // offered, but start hidden.
    below.push({ key: d.key, show: false, bold: false, head: false })
  }
  return { parts: [...head, ...below], detailsFirst: false }
}

/**
 * A quoted text in a quote-shaped section: the one block that may sit on
 * either side of the fold — above it the quote comes first, below it the
 * attribution does.
 */
export function quoteBlock(sp: SectionParts, d: PartDef): boolean {
  return sp.shape === 'quote' && (d.kind === 'body' || d.kind === 'lead')
}

// The short description always showed in summary mode whatever the full-mode
// lead-in group said — the group only promoted it in FULL items.
const groupOnForSummary = (d: PartDef): boolean => d.kind === 'lead' || !d.group

function lookupDef(sp: SectionParts, key: string): PartDef | undefined {
  return sp.parts.find((d) => d.key === key)
}

/**
 * The list a section renders with: the stored one when the view arranged it,
 * else the default derived from the older settings.
 */
export function resolveParts(
  renderKey: string, mode: 'full' | 'summary',
  style: SectionStyle | undefined, view: ViewStyle | undefined, legacy: LegacyInputs,
): PartLayout | null {
  const layout = resolvePartList(renderKey, mode, style, view, legacy)
  const kind = groupKind(renderKey, mode)
  if (!layout || !kind) return layout
  if (mode === 'summary') {
    const own = normalizeGroups(style?.summary_groups, kind)
    const fromView = own ? null : normalizeGroups(view?.default_summary_groups, kind)
    if (kind === 'block') {
      return {
        ...layout,
        parts: assignGroups(renderKey, layout.parts).map((p) => (p.group === 'details2' ? { ...p, group: 'details' as const } : p)),
        groups: own ?? (style?.summary_parts === undefined ? fromView : null) ?? defaultGroups(false, kind),
      }
    }
    const lines = summaryGroupsFromLines(style, view)
    // The view's sizes reach a section arranged before groups too, as the
    // view-wide line sizes always did; a size the section set itself wins.
    const sized = (g: ResolvedGroup, size: SizeStep | undefined): ResolvedGroup =>
      ({ ...g, size: normalizeSizeStep(style?.summary_sizes?.[g.id === 'heading' ? 'line1' : 'line2']) ?? size ?? g.size })
    const inherited = !fromView ? lines
      : style?.summary_parts === undefined ? fromView.map((g) => sized(g, g.size))
      : lines.map((g) => sized(g, fromView.find((x) => x.id === g.id)?.size))
    return { ...layout, parts: summaryPartsGrouped(renderKey, layout.parts), groups: own ?? inherited }
  }
  // The groups: the section's own, else the view's, else read from the old
  // "details first" switch, so an item arranged before groups draws as it did.
  const groups = normalizeGroups(style?.full_groups)
    ?? (style?.full_parts === undefined ? normalizeGroups(view?.default_full_groups) : null)
    ?? defaultGroups(layout.detailsFirst)
  return { ...layout, parts: assignGroups(renderKey, layout.parts), groups }
}

const summaryPartsGrouped = (renderKey: string, parts: readonly ResolvedPart[]): ResolvedPart[] => {
  const sp = sectionParts(renderKey)!
  return assignSummaryGroups(parts, (p) => lookupDef(sp, p.key)?.kind === 'lead')
}

function resolvePartList(
  renderKey: string, mode: 'full' | 'summary',
  style: SectionStyle | undefined, view: ViewStyle | undefined, legacy: LegacyInputs,
): PartLayout | null {
  const stored = normalizeParts(mode === 'full' ? style?.full_parts : style?.summary_parts, renderKey, mode)
  if (stored) {
    return {
      parts: stored.map((p) => ({
        key: p.key, show: p.show, bold: !!p.bold, head: !!p.head,
        ...(p.italic !== undefined ? { italic: p.italic } : {}),
        ...(p.tab ? { tab: true } : {}), ...(p.group ? { group: p.group } : {}), ...(p.br ? { br: true } : {}),
      })),
      detailsFirst: mode === 'full' && style?.details_first === true,
    }
  }
  const derived = mode === 'summary'
    ? defaultSummaryParts(renderKey, { ...legacy, summaryLayout: legacy.summaryLayout ?? view?.summary_layout })
    : defaultFullParts(renderKey, legacy)
  if (!derived) return null
  // The view-wide role list, when the view has one, arranges every section
  // that has not been arranged itself.
  const roles = normalizeRoles(mode === 'full' ? view?.default_full_parts : view?.default_summary_parts, mode)
  const fromView = roles ? partsFromRoles(renderKey, mode, roles, derived) : null
  const out = fromView ?? derived
  if (mode === 'summary') return out
  // The switch can be flipped before the list is ever rearranged: the
  // section's own choice, else the view's.
  const first = style?.details_first ?? (roles ? view?.default_details_first : undefined)
  return first != null ? { ...out, detailsFirst: first } : out
}

// ─── Part roles: the view-wide default ──────────────────────────────────────
//
// Sections do not share parts — a project has a client and roles, an education
// a school and a degree — so a view-wide default cannot list parts. It lists
// the ROLE each part plays instead, which every section has: the title, the
// organisation, a sub-title, the dates, other facts, and the kinds of block.
// A section that has not been arranged takes its order, fold and bold from the
// view's role list; its own list, once arranged, still wins.

export type PartRole =
  | 'title' | 'org' | 'role' | 'date' | 'other'
  | 'short' | 'body' | 'points' | 'tags' | 'lines' | 'links'

export interface RoleDef { role: PartRole; label: string; block: boolean; summary: boolean }

/** Every role, in the order a fresh default lists them. */
export const PART_ROLES: RoleDef[] = [
  { role: 'title', label: 'Title (project name, degree, position, course…)', block: false, summary: true },
  { role: 'org', label: 'Organisation (client, school, employer, issuer…)', block: false, summary: true },
  { role: 'role', label: 'Sub-title (a project\u2019s roles, a language level)', block: false, summary: true },
  { role: 'date', label: 'Dates', block: false, summary: true },
  { role: 'other', label: 'Other facts (industries, country, study abroad…)', block: false, summary: true },
  { role: 'short', label: 'Short description', block: true, summary: true },
  { role: 'body', label: 'Description', block: true, summary: false },
  { role: 'points', label: 'Highlights and key points', block: true, summary: false },
  { role: 'tags', label: 'Skills', block: true, summary: false },
  { role: 'lines', label: 'Detail lines (grade, company size, contact)', block: true, summary: false },
  { role: 'links', label: 'Links', block: true, summary: false },
]

/** The role a part plays. */
export function roleOf(d: PartDef): PartRole {
  switch (d.kind) {
    case 'lead': return 'short'
    case 'body': return 'body'
    case 'points': return 'points'
    case 'tags': return 'tags'
    case 'lines': return 'lines'
    case 'links': return 'links'
    default: return d.slot ?? 'other'
  }
}

/** One role's place in a view's default list. */
export interface RoleSetting { role: PartRole; show: boolean; bold?: boolean; italic?: boolean; head?: boolean; group?: FullGroupId; br?: boolean }

/** The roles a mode offers. */
export function offeredRoles(mode: 'full' | 'summary'): RoleDef[] {
  return mode === 'summary' ? PART_ROLES.filter((r) => r.summary) : PART_ROLES
}

/**
 * A stored role list made safe: known roles only, each once, blocks never above
 * the fold, missing roles appended shown and below it (a role a newer build
 * adds should appear, since roles hold the facts every section already shows).
 * Null when nothing usable was stored.
 */
export type ResolvedRole = Required<Omit<RoleSetting, 'group' | 'br' | 'italic'>> & { group?: FullGroupId; br?: boolean; italic?: boolean }

export function normalizeRoles(raw: unknown, mode: 'full' | 'summary'): ResolvedRole[] | null {
  if (!Array.isArray(raw)) return null
  const defs = new Map(offeredRoles(mode).map((r) => [r.role as string, r]))
  const seen = new Set<string>()
  const out: ResolvedRole[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const role = (r as { role?: unknown }).role
    if (typeof role !== 'string' || !defs.has(role) || seen.has(role)) continue
    seen.add(role)
    const o = r as Record<string, unknown>
    const head = o.head === true && (mode === 'summary' || !defs.get(role)!.block)
    out.push({
      role: role as PartRole,
      show: o.show !== false,
      bold: head && mode === 'full' ? o.bold !== false : o.bold === true,
      head,
      ...(typeof o.italic === 'boolean' && role !== 'body' ? { italic: o.italic } : {}),
      ...(mode === 'summary' && head && o.tab === true ? { tab: true } : {}),
      ...(typeof o.group === 'string' && (FULL_GROUP_IDS as readonly string[]).includes(o.group) ? { group: o.group as FullGroupId } : {}),
      ...(o.br === true && (mode === 'summary' || !defs.get(role)!.block) ? { br: true } : {}),
    })
  }
  if (!out.length) return null
  for (const d of offeredRoles(mode)) {
    if (!seen.has(d.role)) out.push({ role: d.role, show: true, bold: false, head: false })
  }
  return out
}

/**
 * The view's role list as it stands before anyone arranged it: derived from
 * the view-wide summary layout and full-item layout, the settings it replaced.
 */
export function defaultRoles(mode: 'full' | 'summary', view: ViewStyle | undefined): ResolvedRole[] {
  const roles = offeredRoles(mode)
  if (mode === 'summary') {
    const order = slotsFor(view?.summary_layout)
    const head = order.map((slot) => ({ role: slot as PartRole, show: true, bold: slot === 'title', head: true }))
    const rest = roles.filter((r) => !order.includes(r.role as SummarySlot))
      .map((r) => ({ role: r.role, show: true, bold: false, head: false }))
    return [...head, ...rest]
  }
  const pos = view?.date_position ?? ''
  const inline: PartRole[] = pos.endsWith('date-org')
    ? ['title', 'date', 'role', 'org', 'other']
    : ['title', 'org', 'role', 'other', 'date']
  return [
    ...inline.map((role) => ({ role, show: true, bold: role === 'title', head: role === 'title' })),
    ...roles.filter((r) => r.block).map((r) => ({ role: r.role, show: true, bold: false, head: false })),
  ]
}

/**
 * A section's list from the view's role list. Order, fold and bold come from
 * the roles (parts sharing a role keep the section's own order). Visibility is
 * the role's AND the section's: a hidden role hides it everywhere, but a role
 * shown here never switches ON a fact the section keeps off — the optional
 * facts (a team size, a referee's phone number) stay chosen per section.
 */
export function partsFromRoles(
  renderKey: string, mode: 'full' | 'summary', roles: ResolvedRole[], base: PartLayout,
): PartLayout | null {
  const sp = sectionParts(renderKey)
  if (!sp) return null
  const baseShow = new Map(base.parts.map((p) => [p.key, p.show]))
  const baseHead = new Map(base.parts.map((p) => [p.key, p.head]))
  const defs = offered(sp, mode)
  const grouped = groupKind(renderKey, mode) !== null
  const parts: Array<ResolvedPart> = []
  for (const r of roles) {
    for (const d of defs.filter((x) => roleOf(x) === r.role)) {
      // A short description on line one of a summary trails the line; in a
      // full item it is a block, so it stays below the fold there.
      // A quote keeps the section's own side of the fold: the view-wide
      // "description below the heading" is about headings, not quotes.
      const head = quoteBlock(sp, d)
        ? (baseHead.get(d.key) ?? true)
        : r.head && (d.kind === 'inline' || (mode === 'summary' && d.kind === 'lead'))
      parts.push({
        key: d.key, show: r.show && (baseShow.get(d.key) ?? false), bold: r.bold, head,
        ...(r.italic !== undefined && d.kind !== 'body' ? { italic: r.italic } : {}),
        ...(grouped && r.group ? { group: r.group } : {}), ...(grouped && r.br ? { br: true } : {}),
      })
    }
  }
  // A summary offers fewer roles than its sections have parts for (a
  // showcase's skills): one no role speaks for keeps the section's own place.
  const placed = new Set(parts.map((p) => p.key))
  parts.push(...base.parts.filter((p) => !placed.has(p.key)))
  return { parts, detailsFirst: base.detailsFirst }
}

// ─── Values ─────────────────────────────────────────────────────────────────

/** A date range, kept in pieces so a grid can column its ends. */
export interface RangeValue { range: string; start: string; end: string }

/** A part's value, as a descriptor produces it. Empty = absent. */
export type PartValue = string | string[] | ItemPoint[] | ItemLink[] | RangeValue

export type PartValues = Record<string, PartValue | undefined>

const isRange = (v: PartValue | undefined): v is RangeValue =>
  !!v && typeof v === 'object' && !Array.isArray(v) && 'range' in v

/** A value as one line of text ('' when absent). Lists join with ", ". */
function textOf(v: PartValue | undefined): string {
  if (v == null) return ''
  if (typeof v === 'string') return v
  if (isRange(v)) return v.range
  return (v as unknown[])
    .map((x) => (typeof x === 'string' ? x : ''))
    .filter(Boolean).join(', ')
}

const hasValue = (v: PartValue | undefined): boolean =>
  isRange(v) ? !!v.range : Array.isArray(v) ? v.length > 0 : !!v

// ─── Building the views ─────────────────────────────────────────────────────

/**
 * Apply the anchor rule: when the first anchor part is SHOWN but empty, the
 * next shown, non-empty part of the chain takes its place in the order (and
 * leaves its own); when every one is empty, the placeholder stands in. A part
 * the view HID is never promoted — hiding the name means no name.
 */
function anchored(
  order: Array<ResolvedPart>, values: PartValues, anchor: Anchor | undefined, untitled: string,
): { order: Array<ResolvedPart>; values: PartValues; anchorKey: string | null } {
  if (!anchor?.chain.length) return { order, values, anchorKey: null }
  const first = order.find((p) => p.key === anchor.chain[0])
  if (!first?.show) return { order, values, anchorKey: null }
  if (hasValue(values[first.key])) return { order, values, anchorKey: first.key }
  for (const k of anchor.chain.slice(1)) {
    const cand = order.find((p) => p.key === k)
    if (!cand?.show || !hasValue(values[k])) continue
    // The stand-in takes the anchor's place, its bold and its side of the fold.
    const moved = order.filter((p) => p.key !== k)
      .map((p) => (p.key === first.key ? { ...p, key: k } : p))
    return { order: moved, values, anchorKey: k }
  }
  if (anchor.untitled && untitled) {
    return { order, values: { ...values, [first.key]: untitled }, anchorKey: first.key }
  }
  return { order, values, anchorKey: first.key }
}

interface InlineOut { key: string; text: string; bold: boolean; italic: boolean; value: PartValue | undefined }

/** A run's emphasis, italic only when on, so a plain run keeps its old shape. */
const emph = (x: { bold: boolean; italic?: boolean }) => ({ bold: x.bold, ...(x.italic ? { italic: true } : {}) })

/** Shown inline parts with a value, glue applied (merged into the part before). */
function inlineRun(
  sp: SectionParts, parts: Array<ResolvedPart>, values: PartValues, mode: 'full' | 'summary',
  /** On a summary line, where a short description is text like the rest. */
  leads = false,
): InlineOut[] {
  const out: InlineOut[] = []
  for (const p of parts) {
    const d = lookupDef(sp, p.key)
    if (!d || d.kind !== 'inline' && !(mode === 'summary' && d.kind === 'tags') && !(leads && d.kind === 'lead')) continue
    if (!p.show) continue
    const v = values[p.key]
    const text = textOf(v)
    if (!text && !(Array.isArray(v) && v.length)) continue
    const glue = mode === 'summary' ? d.summaryGlue ?? d.glue : d.glue
    const prev = out[out.length - 1]
    if (glue != null && prev && prev.key === d.glueTo && prev.text && typeof prev.value !== 'object') {
      prev.text = `${prev.text}${glue}${text}`
      continue
    }
    out.push({ key: p.key, text, bold: p.bold, italic: !!p.italic, value: v })
  }
  return out
}

/**
 * A quote item's quoted text as ONE rich value: the key extract (plain, so
 * escaped into paragraphs) then the testimonial — what every target sets in
 * its quote style, so a key extract reads exactly like the testimonial does.
 */
export function quoteRich(v: Pick<ItemView, 'plainBody' | 'body'>): string {
  return plainToRich(v.plainBody) + v.body
}

/**
 * A full item's description when it has none: the short description stands
 * in, unless the view prints that as well. Without it, an item written only in
 * short form printed a bare heading in Full while its Summary said something.
 */
function withBodyFallback(sp: SectionParts, layout: PartLayout, values: PartValues, shape: string): PartValues {
  if (shape !== 'default') return values
  const body = sp.parts.find((d) => d.kind === 'body')
  const lead = sp.parts.find((d) => d.kind === 'lead')
  if (!body || !lead) return values
  const isShown = (key: string) => layout.parts.some((p) => p.key === key && p.show)
  if (!isShown(body.key) || isShown(lead.key) || hasValue(values[body.key])) return values
  const short = textOf(values[lead.key]).trim()
  if (!short) return values
  return { ...values, [body.key]: plainToRich(short) }
}

/** The layout of a full item, independent of the content descriptor. */
export interface FullBase {
  titleStyle?: ItemView['titleStyle']
  spacingBefore?: number
  tagsLabel?: string
  /** The localized stand-in for a heading with nothing to say ('' = none). */
  untitled?: string
}

/**
 * A full item from its part values and a resolved list. The heading row is the
 * shown parts above the fold; the details line the shown inline parts below
 * it, in order, with the date carried in ItemView.date when it sits at either
 * end of that line (so every adapter's date styling still applies) and inline
 * otherwise; the blocks follow in the list's order.
 */
export function buildFull(
  renderKey: string, values: PartValues, layout: PartLayout, base: FullBase = {},
  headSep: string = DEFAULT_HEADING_SEPARATOR,
  /** The detail asking — a summary drawn in the full shape keeps the summary's glue. */
  mode: 'full' | 'summary' = 'full',
): ItemView {
  const sp = sectionParts(renderKey)!
  const shape = sp.shape ?? 'default'
  const a = anchored(layout.parts, withBodyFallback(sp, layout, values, shape), sp.fullAnchor, base.untitled ?? '')
  // A heading row with nothing to say (its parts empty or hidden) takes the
  // first anchor candidate that has a value — with the client as the heading
  // and no client recorded, the project name leads rather than nothing.
  const headHasValue = a.order.some((p) => p.head && p.show && hasValue(a.values[p.key]))
  if (!headHasValue && sp.fullAnchor) {
    const cand = sp.fullAnchor.chain
      .map((k) => a.order.find((p) => p.key === k))
      .find((p) => p?.show && hasValue(a.values[p.key]))
    if (cand) a.order = a.order.map((p) => (p.key === cand.key ? { ...p, head: true, bold: true, ...(p.group ? { group: 'heading' as const } : {}) } : p))
  }
  const headParts = a.order.filter((p) => p.head)
  const belowParts = a.order.filter((p) => !p.head)
  const head = inlineRun(sp, headParts, a.values, mode)
  const below = inlineRun(sp, belowParts, a.values, mode)
  // Where the drawn blocks fall in the list splits the inline facts: the run
  // before the first block is the details line; a run AFTER a block is a line
  // of its own at that point (consecutive facts share it).
  const drawn = (p: ResolvedPart) => {
    const d = lookupDef(sp, p.key)
    return !!d && d.kind !== 'inline' && p.show && hasValue(a.values[p.key])
  }
  const runs: Array<Array<ResolvedPart>> = [[]]
  for (const p of belowParts) {
    if (drawn(p)) runs.push([])
    else runs[runs.length - 1].push(p)
  }

  const view: ItemView = {
    layout: shape, title: '', date: '', meta: [], body: '', plainBody: '',
    extraLines: [], links: [], tags: [], tagsLabel: base.tagsLabel ?? '', points: [],
    attribution: '', attributionMeta: [], titleStyle: base.titleStyle ?? 'body',
    spacingBefore: base.spacingBefore ?? 0,
  }

  // A quote: the quoted text (a key extract and/or the testimonial, from
  // either side of the fold) and one attribution line of the shown facts.
  if (shape === 'quote') {
    let quoteFirst = false
    for (const p of a.order) {
      const d = lookupDef(sp, p.key)
      if (!d || !drawn(p)) continue
      const v = a.values[p.key]
      if (d.kind === 'lead') view.plainBody = textOf(v)
      else if (d.kind === 'body') view.body = textOf(v)
      else if (d.kind === 'links') view.links = [...view.links, ...(v as ItemLink[])]
      if (p.head && quoteBlock(sp, d)) quoteFirst = true
    }
    // The chosen text is empty on this item: the other stands in rather than
    // a name with nothing quoted under it. It takes the chosen one's place.
    if (!view.plainBody && !view.body) {
      const chosen = a.order.find((p) => { const d = lookupDef(sp, p.key); return !!d && quoteBlock(sp, d) && p.show })
      for (const d of sp.parts.filter((x) => quoteBlock(sp, x))) {
        const v = textOf(a.values[d.key])
        if (!v) continue
        if (d.kind === 'lead') view.plainBody = v
        else view.body = v
        if (chosen?.head) quoteFirst = true
        break
      }
    }
    view.quoteFirst = quoteFirst
    view.attribution = head.map((h) => h.text).join(', ')
    view.attributionMeta = below.map((b) => b.text)
    view.attributionSegs = head.map((h) => ({ text: h.text, ...emph(h) }))
    view.attributionMetaBold = below.map((b) => b.bold)
    if (below.some((b) => b.italic)) view.attributionMetaItalic = below.map((b) => b.italic)
    return view
  }

  // Blocks, in list order, with any later run of facts as a line between them.
  const order: Array<BlockKind | 'facts'> = []
  const factLines: Array<Array<{ text: string; bold: boolean }>> = []
  // Which of the detail lines each part put there, so a group draws its own.
  const linesOf = new Map<string, [number, number]>()
  let run = 0
  for (const p of belowParts) {
    const d = lookupDef(sp, p.key)
    if (!d || !drawn(p)) continue
    const v = a.values[p.key]
    run += 1
    // A block part's own bold and italic (the description has none).
    const look = p.bold || p.italic ? emph(p) : null
    if (look && (d.kind === 'lead' || d.kind === 'points' || d.kind === 'tags')) {
      view.blockLook = { ...view.blockLook, [d.kind]: look }
    }
    switch (d.kind) {
      case 'lead': view.plainBody = textOf(v); break
      case 'body': view.body = textOf(v); break
      case 'points': view.points = v as ItemPoint[]; break
      case 'tags': view.tags = v as string[]; break
      case 'links': view.links = [...view.links, ...(v as ItemLink[])]; break
      case 'lines': {
        const lines = Array.isArray(v) ? v as string[] : [textOf(v)]
        if (look || view.lineLooks) {
          view.lineLooks = [...(view.lineLooks ?? view.extraLines.map(() => null)), ...lines.map(() => look)]
        }
        linesOf.set(p.key, [view.extraLines.length, view.extraLines.length + lines.length])
        view.extraLines = [...view.extraLines, ...lines]
        break
      }
    }
    if (d.kind !== 'inline' && !order.includes(d.kind)) order.push(d.kind)
    const facts = shape === 'default' ? inlineRun(sp, runs[run], a.values, 'full') : []
    if (facts.length) {
      factLines.push(facts.map((x) => ({ text: x.text, ...emph(x) })))
      order.push('facts')
    }
  }
  view.blockOrder = order
  if (factLines.length) view.factLines = factLines

  // An inline part whose value is a LIST of lines (a language's split
  // Europass passport) drops below the line rather than joining it.
  const details = shape === 'default' ? inlineRun(sp, runs[0], a.values, 'full') : below
  const asLines = (r: InlineOut[]) => r.filter((x) => Array.isArray(x.value) && (x.value as unknown[]).length > 1)
  for (const x of asLines(details)) view.extraLines = [...view.extraLines, ...(x.value as string[])]
  const onLine = details.filter((x) => !asLines(details).includes(x))

  view.title = head.map((h) => h.text).join(headSep)
  view.headSep = headSep
  if (shape === 'inline') {
    view.meta = onLine.map((x) => x.text)
    view.metaBold = onLine.map((x) => x.bold)
    return view
  }
  // The heading's own per-part weight — carried only when some part of it is
  // NOT bold, so an ordinary heading stays one plain string for the adapters.
  if (head.some((h) => !h.bold || h.italic)) view.titleSegs = head.map((h) => ({ text: h.text, ...emph(h) }))

  const isDate = (x: InlineOut) => lookupDef(sp, x.key)?.slot === 'date'
  const di = onLine.findIndex(isDate)
  const rest = onLine.filter((_, i) => i !== di)
  if (di >= 0 && (di === 0 || di === onLine.length - 1)) {
    view.date = onLine[di].text
    view.dateBold = onLine[di].bold
    view.dateFirst = di === 0 && onLine.length > 1
    view.meta = rest.map((x) => x.text)
    view.metaBold = rest.map((x) => x.bold)
  } else {
    view.meta = onLine.map((x) => x.text)
    view.metaBold = onLine.map((x) => x.bold)
  }
  view.metaFirst = layout.detailsFirst
  if (layout.groups && shape === 'default') {
    view.rows = groupRows(sp, a.order, a.values, layout.groups, headSep, linesOf)
  }
  return view
}

/**
 * A full item's rows, group by group in the view's order. A heading is one or
 * more lines; the other groups are lines of facts split by the blocks among
 * them, each block on lines of its own.
 */
function groupRows(
  sp: SectionParts, order: readonly ResolvedPart[], values: PartValues, groups: readonly ResolvedGroup[], headSep: string,
  linesOf: ReadonlyMap<string, [number, number]>,
): ItemRow[] {
  const seg = (x: InlineOut): TextRun => ({ text: x.text, ...emph(x) })
  const rows: ItemRow[] = []
  for (const g of groups) {
    if (!g.show) continue
    const content = g.id === 'content'
    const sep = g.sep ?? (g.id === 'heading' ? headSep : DETAILS_SEPARATOR)
    let lines: TextRun[][] = []
    let line: ResolvedPart[] = []
    const flushLine = () => {
      const segs = inlineRun(sp, line, values, 'full').map(seg)
      if (segs.length) {
        if (content) rows.push({ kind: 'facts', segs, sep, size: g.size })
        else lines.push(segs)
      }
      line = []
    }
    const flush = () => {
      flushLine()
      if (lines.length) {
        rows.push(g.id === 'heading'
          ? { kind: 'heading', lines, sep, size: g.size }
          : { kind: 'details', lines, sep, size: g.size, ...(g.id === 'details2' ? { second: true } : {}) })
      }
      lines = []
    }
    for (const p of order.filter((x) => x.group === g.id)) {
      const d = lookupDef(sp, p.key)
      if (!d) continue
      if (d.kind === 'inline') {
        if (p.br) flushLine()
        line.push(p)
        continue
      }
      if (!p.show || !hasValue(values[p.key])) continue
      flush()
      const at = linesOf.get(p.key)
      const last = rows[rows.length - 1]
      if (at && last?.kind === 'block' && last.group === g.id && last.lines?.[1] === at[0]) {
        last.lines = [last.lines[0], at[1]]
        continue
      }
      rows.push({
        kind: 'block', block: d.kind, group: g.id, size: g.size,
        // Content's small print sits a step under it; a details group is one size.
        small: content ? g.size - 1 : g.size,
        ...(at ? { lines: at } : {}),
      })
    }
    flush()
  }
  return rows
}

/**
 * A summary from part values and a resolved list, group by group in the view's
 * order. The Heading is the summary line: its parts in order, each its own
 * segment with its own bold. Details and Content are lines of text under (or
 * over) it; in Content a short description takes a line of its own. In a
 * tabulated grid every shown part is a column, in list order.
 */
export function buildSummary(
  renderKey: string, values: PartValues, layout: PartLayout, tabulated: boolean,
  headSep: string = DEFAULT_HEADING_SEPARATOR,
  /** The localized stand-in for a line with nothing to say ('' = none). */
  untitled = '',
): SummaryView {
  const sp = sectionParts(renderKey)!
  const listed = layout.groups ? layout.parts : summaryPartsGrouped(renderKey, layout.parts)
  const groups = layout.groups ?? defaultGroups(false, 'line')
  const a = anchored(listed, values, sp.summaryAnchor, untitled)
  // A stand-in for an empty anchor takes the anchor's slot, so a grid still
  // columns it under the title and a reader of the parts finds the title.
  const anchorDef = sp.summaryAnchor ? lookupDef(sp, sp.summaryAnchor.chain[0]) : undefined
  const partsOf = (line: ResolvedPart[], colOf?: ReadonlyMap<string, number>): SummaryPart[] =>
    inlineRun(sp, line, a.values, 'summary', true).flatMap((x): SummaryPart[] => {
      const col = colOf?.get(x.key)
      const rest = { part: x.key, ...emph(x), ...(col ? { col } : {}) }
      const d = x.key === a.anchorKey && anchorDef ? anchorDef : lookupDef(sp, x.key)
      if (d?.slot === 'date') {
        const v = x.value
        if (!isRange(v)) return [{ key: 'date', value: x.text, ...rest }]
        if (!v.start && !v.end) return v.range ? [{ key: 'date', value: v.range, ...rest }] : []
        return [
          ...(v.start ? [{ key: 'start', value: v.start, ...rest }] : []),
          ...(v.end ? [{ key: 'end', value: v.end, ...rest }] : []),
        ]
      }
      return [{
        key: d?.slot ?? x.key, value: x.text, ...rest,
        anchor: x.key === a.anchorKey,
        ...(d?.kind === 'lead' && !tabulated ? { trail: true } : {}),
        // A tag list keeps its members, so a target can draw them as chips.
        ...(d?.kind === 'tags' && Array.isArray(x.value) ? { list: x.value as string[] } : {}),
      }]
    })
  const base = { sep: sp.sep ?? '—' as const, headSep }
  if (tabulated) return { ...base, parts: partsOf(a.order) }

  // The view's lines, before anything is known about which parts have a value.
  const linesOf = (id: FullGroupId): ResolvedPart[][] => {
    const lines: ResolvedPart[][] = [[]]
    let afterLead = false
    for (const p of a.order.filter((x) => x.group === id)) {
      const lead = id === 'content' && p.show && lookupDef(sp, p.key)?.kind === 'lead'
      if (lines[lines.length - 1].length && (p.br || lead || afterLead)) lines.push([])
      lines[lines.length - 1].push(p)
      afterLead = lead
    }
    return lines
  }
  const [first, ...more] = linesOf('heading')
  // Tab stops: each part's column, decided by the LIST, not by which parts
  // this item happens to have — an item missing a part still puts the next
  // one in the column the other items put it in.
  const colOf = new Map<string, number>()
  let col = 0
  let lastCol = 0
  for (const p of first) {
    if (!p.show) continue
    colOf.set(p.key, col)
    lastCol = col
    if (p.tab) col += 1
  }
  const heading = groups.find((g) => g.id === 'heading')
  const parts = heading?.show === false ? [] : partsOf(first, colOf)
  const rows: SummaryRow[] = groups.filter((g) => g.show).flatMap((g): SummaryRow[] => {
    if (g.id === 'heading') {
      return [parts, ...more.map((l) => partsOf(l))].filter((l) => l.some((p) => p.value))
        .map((l) => ({ kind: 'line', parts: l, size: g.size, ...(l === parts && lastCol > 0 ? { tabCols: lastCol + 1 } : {}) }))
    }
    return linesOf(g.id)
      .map((l) => inlineRun(sp, l, a.values, 'summary', true).filter((x) => x.text).map((x) => ({ text: x.text, ...emph(x) })))
      .filter((segs) => segs.length)
      .map((segs) => ({ kind: 'text', group: g.id as 'details' | 'content', segs, sep: g.sep ?? DETAILS_SEPARATOR, size: g.size }))
  })
  return {
    ...base, parts, rows,
    ...(heading?.sep !== undefined ? { lineSep: heading.sep } : {}),
    ...(lastCol > 0 && heading?.show !== false ? { tabCols: lastCol + 1 } : {}),
  }
}
