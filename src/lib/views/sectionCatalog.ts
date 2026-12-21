/**
 * PURE: the section-descriptor catalog. One entry per content
 * section declaring how its items present as *data* — editor title/subtitle,
 * one-line summary, and the full item view. Every render adapter
 * (`viewHtml.renderItem`, `itemTitle.getItemTitle/getItemSubtitle`,
 * `exporter.renderSection`) reads this catalog rather than enumerating sections
 * in a switch of its own.
 *
 * SECURITY: descriptors return plain text or allowlisted rich-text *strings* —
 * never HTML/XML markup. The two render adapters own the escape boundary:
 * `export/viewHtml.ts` (escapeHtml / renderRichHtml) for the HTML path and
 * `exporter.ts` (TextRun, which XML-escapes) for DOCX. Do not concatenate
 * markup in this file.
 *
 * Descriptors do not know which adapter is asking: what an item says and how
 * its parts are arranged is the same for every target. Layout hints that only
 * the paged targets draw (`titleStyle`, `spacingBefore`) are carried for all
 * of them; the preview and the text simply do not read them.
 */

import type { LocalizedString, SectionDetail } from '../../../shared/types'
import { kqVisibility, type ResolvedSectionStyle } from './viewStyle'
import { publicationTypeLabel } from '../editor/publicationTypes'
import { positionTypeLabel } from '../editor/positionTypes'
import { resolve, fmtRange, fmtDate, bcp47, type DateFormat } from '../core/locales'
import { xs, xt, teamText, ongoingText, linkLeadText } from '../export/exportStrings'
import { durationSuffix, type DurationStyle } from './duration'
import { cefrLines, type CefrMap } from '../editor/cefr'
import { isNoCountry, isMultinational } from '../core/countries'
import { exportHref, displayUrl } from './safeUrl'
import { splitContacts, contactLine } from '../core/projectContacts'
import {
  buildFull, buildSummary, defaultFullParts, defaultSummaryParts,
  type PartLayout, type PartValues, type PartValue, type RangeValue, type FullBase, type BlockKind,
} from './itemParts'

export type AnyItem = Record<string, unknown>
type YM = { year: number; month: number | null } | null

export interface CatalogCtx {
  locale: string
  /** Resolved date format for the section (default 'month-year'). */
  dateFormat?: DateFormat
  /**
   * Optional content groups this view switched on for the section
   * (lib/views/sectionExtras). Absent = none: every group is opt-in.
   */
  extras?: ReadonlySet<string>
  /**
   * Which detail mode is asking for this summary — 'plain' for a free-flowing
   * line, 'tabulated' for the column grid. Almost every descriptor ignores it:
   * the same parts serve both, and the renderer decides the arrangement.
   *
   * Languages is the exception. Its Europass levels belong in their own COLUMN
   * when tabulated, but would bloat a plain summary line, so its descriptor
   * emits them only when the grid asks. Absent → 'plain'.
   */
  detail?: 'plain' | 'tabulated'
  /**
   * Joiner between a project's roles (resolved + sanitised by viewStyle). The
   * `'{and}'` token asks for a natural list in `locale`. Absent → ', '.
   */
  roleSep?: string
  /** Heading joiner (viewStyle.normalizeHeadingSeparator). Absent → ' • '. */
  headSep?: string
  /** Team-size wording (viewStyle.normalizeTeamFormat). Absent → "Team of 5". */
  teamFormat?: string
  /** Ongoing-end wording (viewStyle.normalizeOngoingLabel). Absent → "Present". */
  ongoing?: string
  /** The link lines' lead-in and emphasis. Absent → plain, no lead-in. */
  linkLine?: LinkLine
  /** Duration written after a date range (lib/views/duration). Absent → none. */
  duration?: DurationStyle
  /** Professional-summary (key_qualifications) part visibility. Only the KQ
   *  descriptor reads this; absent → its documented defaults. */
  kq?: { tagline: boolean }
  /**
   * The detail the section is set to. Only an always-full descriptor needs it
   * (its summary detail still renders through `full()`); absent → 'full'.
   */
  itemMode?: 'summary' | 'full'
  /**
   * The view's part lists for this section (lib/views/itemParts), resolved by the
   * adapter from the section style. Absent → derived from `extras` and the
   * descriptor's defaults, which reproduces the pre-parts rendering.
   */
  fullParts?: PartLayout
  summaryParts?: PartLayout
}

/**
 * A section's catalog context, from its resolved style. Every adapter builds it
 * here so none can pass the descriptors a setting the others leave out.
 * `tabulated` asks for the grid's summaries.
 */
export function catalogCtx(
  style: ResolvedSectionStyle, locale: string, detail: SectionDetail, tabulated = false,
): CatalogCtx {
  return {
    locale, dateFormat: style.date_format,
    extras: style.extras, roleSep: style.role_separator, headSep: style.heading_separator,
    teamFormat: style.team_format, ongoing: style.ongoing_label, duration: style.duration,
    linkLine: { lead: linkLeadText(style.link_lead, locale), bold: style.link_bold, italic: style.link_italic },
    ...(tabulated ? { detail: 'tabulated' as const } : {}),
    kq: kqVisibility(style),
    itemMode: tabulated || detail === 'summary' ? 'summary' : 'full',
    fullParts: style.full_parts ?? undefined,
    summaryParts: style.summary_parts ?? undefined,
  }
}

/**
 * How a section's items print: the aligned grid, one summary line each, or the
 * full item. An always-full section prints full in either detail. Every
 * renderer asks here, so the preview, PDF, Word and text cannot disagree.
 */
export function sectionShape(
  desc: SectionDescriptor | undefined, detail: SectionDetail, tabulate: boolean | undefined,
): 'tabulated' | 'summary' | 'full' {
  if (detail !== 'summary' || !desc?.summary || desc.alwaysFull) return 'full'
  return tabulate ? 'tabulated' : 'summary'
}

/** One bullet point under an item. `label` is plain text, `body` is rich text. */
export interface ItemPoint { label: string; body: string }

/**
 * A link the exports draw as a real hyperlink — the CV is mostly read on a
 * screen. `href` has passed `safeUrl.exportHref` (http(s) only); `text` is
 * plain, the user's own link text or the URL as a reader sees it.
 */
export interface ItemLink { text: string; href: string }

/** A view's styling of an item's link lines. `lead` is plain text, '' for none. */
export interface LinkLine { lead: string; bold: boolean; italic: boolean }

/**
 * The full-detail data view of one item. All strings are data (plain unless
 * noted rich); the adapters decide markup, escaping, fonts and spacing.
 */
export interface ItemView {
  /** The item it draws, so the editor's preview can find it (lib/views/previewJump). */
  itemId?: string
  layout: 'default' | 'inline' | 'quote'
  /** Plain title. Empty string = the adapter skips the title block. */
  title: string
  /** Plain date string kept SEPARATE from `meta`: every adapter composes it
   *  into the details line at the end `dateFirst` names (itemLayout.fullItemLayout). */
  date: string
  /** Plain meta segments, joined with ' · ' by the adapters. */
  meta: string[]
  /** Rich-text main body (allowlisted markup from lib/core/richText). */
  body: string
  /** Plain lead-in paragraph (a short description) — the 'lead' block. */
  plainBody: string
  /** Plain secondary lines (grades, contact details) — subtle styling. */
  extraLines: string[]
  /** Links (case study, company site, credential, …), drawn as hyperlinks. */
  links: ItemLink[]
  /** How the full item's link lines read: a lead-in and emphasis. Absent → plain, no lead-in. */
  linkLine?: LinkLine
  /** Plain tag names (skills). Suppressed in summary mode by the adapters. */
  tags: string[]
  /** Label prefixed to a tags line written as text ('Skills: ' on projects, '' on tech categories). */
  tagsLabel: string
  points: ItemPoint[]
  /** quote layout: plain attribution ("Name, Title, Company"). */
  attribution: string
  /** quote layout: plain trailing segments ("(relationship)", date). */
  attributionMeta: string[]
  /** quote layout: the attribution's parts with their own weight (see attributionRuns). */
  attributionSegs?: TextRun[]
  /** quote layout: each trailing segment's weight, index-aligned with attributionMeta. */
  attributionMetaBold?: boolean[]
  /**
   * quote layout: the quote comes before the attribution. Set where the
   * quoted text sits above the fold in the view's part list, so the order the
   * list shows is the order every target prints.
   */
  quoteFirst?: boolean
  /** Paged title sizing (DOCX, PDF): 'large' = h3+1pt (projects/work), 'body' = body-size bold. */
  titleStyle: 'large' | 'body'
  /** Paged spacing before the title (DOCX, PDF), in twips. 0 = library default. */
  spacingBefore: number
  /** Bold flags for `meta`, index for index (the view's per-part bold). */
  metaBold?: boolean[]
  /** The date's own bold flag. */
  dateBold?: boolean
  /** The date leads the details line (else it ends it). */
  dateFirst?: boolean
  /** The details line sits above the title. */
  metaFirst?: boolean
  /**
   * The order the blocks are drawn in. Absent → the classic order: lead-in,
   * body, points, tags, extra lines, links. Each 'facts' entry draws the next
   * of `factLines`.
   */
  blockOrder?: Array<BlockKind | 'facts'>
  /** Lines of inline facts placed BETWEEN blocks, each a run of parts with its bold. */
  factLines?: Array<Array<{ text: string; bold: boolean }>>
  /** The heading's parts with their weight, present only when one is NOT bold. */
  titleSegs?: Array<{ text: string; bold: boolean }>
  /** The joiner between heading parts (and an inline item's title and meta). Absent → ' • '. */
  headSep?: string
  /**
   * A full item drawn in groups (plans/full-part-groups.md): what every
   * adapter draws, in order, in place of title / meta / factLines / blockOrder.
   * Present for the default shape in full mode; absent elsewhere.
   */
  rows?: ItemRow[]
}

/**
 * One row of a grouped full item. A heading or details row holds one or more
 * LINES (a part set to start a new line breaks it), each a run of parts with
 * their weight, joined with `sep`. `size` is a step from the body size (the
 * heading's from the item-heading size), turned into points by
 * `viewStyle.stepPt`.
 */
export type ItemRow =
  | { kind: 'heading'; lines: TextRun[][]; sep: string; size: number }
  | { kind: 'details'; lines: TextRun[][]; sep: string; size: number; second?: boolean }
  | { kind: 'block'; block: BlockKind; size: number }
  | { kind: 'facts'; segs: TextRun[]; sep: string; size: number }

/**
 * One-line summary, expressed as ordered semantic parts rather than a fixed
 * title + meta. Every adapter orders these through lib/summaryLayout per the
 * view's item-layout config; the HTML one additionally column-tabulates them.
 *
 *  - title — the item's primary name (anchor; always present)
 *  - role  — a role / degree / position-type descriptor
 *  - org   — the organisation / publisher / school / event / issuer
 *  - start / end — a date range, split so tabulate can column each
 *  - date  — a single date (sections without a range)
 */
export type SummaryPartKey = 'title' | 'role' | 'org' | 'date' | 'start' | 'end' | (string & {})
/**
 * `value` is PLAIN TEXT — never markup (adapters own escaping). A '\n' in it
 * means a hard line break within that part: the tabulated grid renders one per
 * line inside the cell (Languages' Europass column is the only user today).
 * Plain summary lines flatten it back to a space.
 */
export interface SummaryPart {
  key: SummaryPartKey
  value: string
  /** The item part this came from (lib/views/itemParts); dates split into start/end share one. */
  part?: string
  bold?: boolean
  /** The line's anchor: a following segment is introduced with the title separator. */
  anchor?: boolean
  /** Which tab column of line one this part sits in (0 when absent). */
  col?: number
  /** A tag list's members ('value' is them joined), for targets that draw chips. */
  list?: string[]
}
/** A run of text with its own weight. */
export interface TextRun { text: string; bold: boolean }

/** A summary's `trail` or `below` as runs: its bold runs, else the one plain run. */
export function summaryRuns(text: string | undefined, segs: readonly TextRun[] | undefined): TextRun[] {
  if (segs?.length) return [...segs]
  const t = (text ?? '').trim()
  return t ? [{ text: t, bold: false }] : []
}

/**
 * The parts arrive in final order (the view's part list was applied), with
 * `trail` appended to the line and `below` as line two. `sep` ':' joins the
 * anchor to what follows with a colon rather than the heading separator.
 */
export interface SummaryView {
  /** The item it draws, so the editor's preview can find it (lib/views/previewJump). */
  itemId?: string
  parts: SummaryPart[]
  sep: '—' | ':'
  trail?: string
  below?: string
  /**
   * `trail` and `below` as runs that each keep their part's bold, joiners
   * included as plain runs, so their text joins to exactly the string. Present
   * only when some part in them is bold, like `ItemView.titleSegs`, so a plain
   * line stays one string for the adapters. A part moved below the fold kept
   * its bold setting but lost the bold, because line two was only a string.
   */
  trailSegs?: TextRun[]
  belowSegs?: TextRun[]
  /** The joiner after the title, and before `trail`. Absent → ' • '. */
  headSep?: string
  /**
   * Line one's column count when the view set tab stops in it (absent = one
   * flowing line). Every item of a section carries the same count, so the
   * paged adapters can line the columns up across items.
   */
  tabCols?: number
}

/**
 * Does this item view carry anything a reader would see?
 *
 * A descriptor can legitimately return a view with every slot empty — a profile
 * in Summary mode whose short summary was never written, say. The paged and
 * text adapters then emit no paragraphs and their section disappears, but the
 * HTML adapter built a `<div class="ve-item">` of whitespace, which is truthy,
 * so its section survived as a heading with a blank under it. The preview
 * showed a section the exports did not have. Adapters ask this instead of each
 * inventing an emptiness rule.
 */
export function isEmptyItemView(v: ItemView): boolean {
  return !v.title && !v.date && !v.body && !v.plainBody && !v.attribution
    && !v.meta.some(Boolean) && !v.extraLines.some(Boolean) && !v.links.length && !v.tags.length
    && !v.points.some((p) => p.label || p.body) && !v.attributionMeta.some(Boolean)
}

export interface SectionDescriptor {
  /** Editor-facing title (View editor item list). Shows raw data — no anonymization. */
  title(it: AnyItem, locale: string): string
  /** Editor-facing subtitle. */
  subtitle?(it: AnyItem, locale: string): string
  /** Render data for detail='summary'. null = skip this item. */
  summary?(it: AnyItem, ctx: CatalogCtx): SummaryView | null
  /** Render data for detail='full'. null = skip this item. */
  full?(it: AnyItem, ctx: CatalogCtx): ItemView | null
  /** Render the full layout even when the view says summary (spoken languages). */
  alwaysFull?: boolean
}

// ─── Field helpers ────────────────────────────────────────────────────────────

const ls = (it: AnyItem, field: string, locale: string): string =>
  resolve(it[field] as LocalizedString | undefined, locale)

const range = (it: AnyItem, ctx: CatalogCtx): string => {
  const r = fmtRange(it.start as YM, it.end as YM, ctx.dateFormat, ctx.locale, ongoingText(ctx.ongoing, ctx.locale))
  return r ? r + durationSuffix(it.start, it.end, ctx.duration, ctx.locale) : ''
}

const dateAt = (it: AnyItem, field: string, ctx: CatalogCtx): string =>
  fmtDate(it[field] as YM, ctx.dateFormat, ctx.locale)

/** Split a start/end range into separately-formatted parts (for tabulation). */
const rangeParts = (it: AnyItem, ctx: CatalogCtx): { start: string; end: string } => {
  const start = fmtDate(it.start as YM, ctx.dateFormat, ctx.locale)
  const end = it.end ? fmtDate(it.end as YM, ctx.dateFormat, ctx.locale) : (start ? ongoingText(ctx.ongoing, ctx.locale) : '')
  // In columns the duration closes the range, after the end date.
  const dur = durationSuffix(it.start, it.end, ctx.duration, ctx.locale)
  return { start, end: end && dur ? `${end}${dur}` : end || dur.trim() }
}

const rawRange = (it: AnyItem): string => fmtRange(it.start as YM, it.end as YM)

/** A plain string field, trimmed. Empty for anything that isn't one. */
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/**
 * The link for a stored URL, or none: an unsafe or unparseable URL is not
 * printed at all rather than printed unlinked, since a link that does not
 * work reads as a mistake in the CV. `text` defaults to the URL as written.
 */
function linkOf(url: unknown, text = ''): ItemLink[] {
  const href = exportHref(url)
  return href ? [{ href, text: text.trim() || displayUrl(href) }] : []
}

/**
 * A country code as its name in the reader's language, via Intl — so the
 * fifteen offered locales need no country table of their own. Falls back to
 * the code itself: "NO" is still information, a blank line is not.
 */
const countryName = (code: unknown, locale: string): string => {
  const c = str(code)
  if (isNoCountry(c)) return ''
  if (isMultinational(c)) return xs('multinational', locale)
  if (c.length !== 2) return c
  try {
    return new Intl.DisplayNames([bcp47(locale)], { type: 'region' }).of(c.toUpperCase()) ?? c
  } catch {
    return c
  }
}

/** Publication publisher with its type in parentheses, e.g. "IEEE (Research Publication)". */
const publisherWithType = (it: AnyItem, locale: string): string => {
  const pub = ls(it, 'publisher', locale)
  const type = publicationTypeLabel(it.publication_type as string | undefined, locale)
  if (pub && type) return `${pub} (${type})`
  return pub || (type ? `(${type})` : '')
}

/** Comma-joined co-author names for a publication, or '' when none. */
const coAuthorsLine = (it: AnyItem): string => {
  const authors = Array.isArray(it.co_authors) ? (it.co_authors as string[]).filter(Boolean) : []
  return authors.length ? `With ${authors.join(', ')}` : ''
}

/**
 * The exported customer name for a project: the anonymized alias when the
 * project asks for it, and never the real name as a fallback. Every export
 * uses this — the editor title() below deliberately does not, so the
 * consultant always recognizes the real client in the View editor's item list.
 */
export function projectCustomer(
  it: { use_anonymized?: boolean; customer?: LocalizedString; customer_anonymized?: LocalizedString },
  locale: string,
): string {
  const anon = it.use_anonymized ? resolve(it.customer_anonymized, locale) : ''
  return anon || (it.use_anonymized ? '' : resolve(it.customer, locale))
}

function projectRoleNames(it: AnyItem, locale: string): string[] {
  return ((it.roles as Array<AnyItem & { disabled?: boolean }> | undefined) ?? [])
    .filter((role) => !role.disabled)
    .map((role) => ls(role, 'name', locale))
    .filter(Boolean)
}

/** A project's roles joined the way the view asked (see CatalogCtx.roleSep). */
function projectRoles(it: AnyItem, ctx: CatalogCtx): string {
  const names = projectRoleNames(it, ctx.locale)
  const sep = ctx.roleSep ?? ', '
  if (sep !== '{and}') return names.join(sep)
  if (names.length < 2) return names.join('')
  return `${names.slice(0, -1).join(', ')} ${xs('list_and', ctx.locale)} ${names[names.length - 1]}`
}

function projectIndustryNames(it: AnyItem, locale: string): string[] {
  return ((it.industries as AnyItem[] | undefined) ?? [])
    .map((pi) => ls(pi, 'name', locale))
    .filter(Boolean)
}

function skillNames(it: AnyItem, locale: string): string[] {
  return ((it.skills as AnyItem[] | undefined) ?? [])
    .map((s) => ls(s, 'name', locale))
    .filter(Boolean)
}

// ─── The catalog ──────────────────────────────────────────────────────────────
//
// Every section declares its PART VALUES; `lib/views/itemParts` turns them into the
// full and summary views through the view's part list (or the default derived
// from the older settings, which reproduces exactly what each descriptor
// rendered before parts existed). What a part IS lives here; how a view
// arranges parts lives there.

type Mode = 'full' | 'summary'

/** The resolved part list for this call: the view's, or the derived default. */
function layoutFor(key: string, mode: Mode, ctx: CatalogCtx): PartLayout {
  const given = mode === 'full' ? ctx.fullParts : ctx.summaryParts
  if (given) return given
  const legacy = { extras: ctx.extras, kqTagline: ctx.kq?.tagline, tabulate: ctx.detail === 'tabulated' }
  return (mode === 'full' ? defaultFullParts(key, legacy) : defaultSummaryParts(key, legacy))!
}

const shown = (layout: PartLayout, key: string): boolean =>
  layout.parts.some((p) => p.key === key && p.show)

const rangeValue = (it: AnyItem, ctx: CatalogCtx): RangeValue =>
  ({ range: range(it, ctx), ...rangeParts(it, ctx) })

/** A section's short description as the summary line two uses it. */
const shortOf = (it: AnyItem, locale: string): string => ls(it, 'short_description', locale).trim()

interface PartsSection {
  title: SectionDescriptor['title']
  subtitle?: SectionDescriptor['subtitle']
  values(it: AnyItem, ctx: CatalogCtx, mode: Mode, layout: PartLayout): PartValues
  base?(ctx: CatalogCtx): FullBase
  /** null = skip the item in this mode (an unexported reference, an empty block). */
  skip?(it: AnyItem, values: PartValues, mode: Mode): boolean
  alwaysFull?: boolean
  /**
   * Summary detail renders the full SHAPE (a quote) from the SUMMARY part
   * list — the same look reading the shorter text. Implies alwaysFull.
   */
  summaryAsFull?: boolean
}

/** A descriptor whose summary and full views come from its part values. */
function partsDescriptor(key: string, s: PartsSection): SectionDescriptor {
  return {
    title: s.title,
    subtitle: s.subtitle,
    alwaysFull: s.alwaysFull || s.summaryAsFull,
    summary: s.alwaysFull || s.summaryAsFull ? undefined : (it, ctx) => {
      const layout = layoutFor(key, 'summary', ctx)
      const values = s.values(it, ctx, 'summary', layout)
      if (s.skip?.(it, values, 'summary')) return null
      return buildSummary(key, values, layout, ctx.detail === 'tabulated', ctx.headSep, xs('untitled', ctx.locale))
    },
    full(it, ctx) {
      const mode: Mode = s.summaryAsFull && ctx.itemMode === 'summary' ? 'summary' : 'full'
      const layout = layoutFor(key, mode, ctx)
      const values = s.values(it, ctx, mode, layout)
      if (s.skip?.(it, values, mode)) return null
      const view = buildFull(key, values, layout, { untitled: xs('untitled', ctx.locale), ...s.base?.(ctx) }, ctx.headSep, mode)
      return ctx.linkLine && view.links.length ? { ...view, linkLine: ctx.linkLine } : view
    },
  }
}

export const SECTION_CATALOG: Record<string, SectionDescriptor> = {
  projects: partsDescriptor('projects', {
    title: (it, locale) =>
      ls(it, 'customer', locale) || ls(it, 'description', locale) || 'Untitled project',
    subtitle: (it) => rawRange(it),
    values(it, ctx, mode, layout) {
      const { locale } = ctx
      const shortDesc = ls(it, 'short_description', locale)
      const longDesc = ls(it, 'long_description', locale)
      // Full mode: the lead-in is the short description promoted above the
      // long one; hidden, it still stands in for a missing long description,
      // or a project written only in short form renders as a bare title.
      const leadOn = shown(layout, 'short')
      const lead = mode === 'full'
        ? (leadOn && shortDesc && shortDesc !== longDesc ? shortDesc : '')
        : shortDesc.trim()
      // A client contact names the client, so an anonymized project (its own
      // flag, or the view's force_anonymized, which sets it on the copies)
      // prints none — the alias would be pointless beside kari@client.no. The
      // case-study link goes for the same reason: its address or its words
      // usually name the client.
      const anon = it.use_anonymized === true
      const contacts = anon ? { primary: null, others: [] } : splitContacts(it)
      return {
        name: ls(it, 'description', locale),
        customer: projectCustomer(it as Parameters<typeof projectCustomer>[0], locale),
        roles: projectRoles(it, ctx),
        industries: projectIndustryNames(it, locale).join(', '),
        location: countryName(it.location_country_code, locale),
        team: it.team_size ? teamText(ctx.teamFormat, it.team_size as number, locale) : '',
        allocation: it.percent_allocated ? xt('allocation', locale, { n: it.percent_allocated as number }) : '',
        dates: rangeValue(it, ctx),
        short: lead,
        description: lead ? longDesc : (longDesc || shortDesc),
        highlights: ((it.highlights as LocalizedString[] | undefined) ?? [])
          .map((h) => resolve(h, locale)).filter(Boolean).map((h) => ({ label: '', body: h })),
        skills: skillNames(it, locale),
        link: anon ? [] : linkOf(it.external_url, ls(it, 'external_url_label', locale)),
        contact: contacts.primary ? contactLine(contacts.primary, locale) : '',
        other_contacts: contacts.others.map((c) => contactLine(c, locale)),
      }
    },
    base: (ctx) => ({
      titleStyle: 'large',
      spacingBefore: 200,
      // Read by every adapter that writes tags as TEXT (DOCX, PDF, ATS); the
      // HTML renderer draws chips and ignores it. It is a fact about the tags,
      // so it is carried unconditionally — leaving it off one shape printed
      // the skills as a bare comma list with nothing saying what they were.
      tagsLabel: `${xs('skills', ctx.locale)}: `,
    }),
  }),

  key_qualifications: partsDescriptor('key_qualifications', {
    // Profile blocks are prose, not a one-line summary, so BOTH details draw
    // the full shape, each from its own part list (summaryAsFull). Summary's
    // key points, when the view turns them on, are their names only. The
    // introduction is not part of the block: it is the view's, printed above
    // the sections.
    //
    // The tag line is the profile's identity. In an export it is HIDDEN by
    // default (it doubles as the resume title, set from the header); a view
    // shows it by turning its part on.
    summaryAsFull: true,
    title: (it, locale) => ls(it, 'tag_line', locale) || 'Untitled profile',
    values(it, ctx, mode) {
      const { locale } = ctx
      const points = ((it.key_points as Array<AnyItem & { disabled?: boolean }> | undefined) ?? [])
        .filter((kp) => !kp.disabled)
        .map((kp) => ({
          label: ls(kp, 'name', locale),
          body: mode === 'summary' ? '' : ls(kp, 'long_description', locale),
        }))
        .filter((p) => p.label || p.body)
      return {
        tagline: ls(it, 'tag_line', locale),
        text: ls(it, 'summary', locale),
        points,
      }
    },
  }),

  key_competencies: partsDescriptor('key_competencies', {
    title: (it, locale) => ls(it, 'title', locale) || 'Untitled competency',
    values: (it, ctx) => ({
      title: ls(it, 'title', ctx.locale),
      short: shortOf(it, ctx.locale),
      description: ls(it, 'description', ctx.locale),
    }),
    skip: (_it, v, mode) => mode === 'full' && !v.title && !v.description,
    base: () => ({ spacingBefore: 60 }),
  }),

  // A quote in both details: Full quotes the testimonial, Summary the key
  // extract, each from its own part list — so the two read alike and the
  // testimonial's side of the fold decides whether the quote comes first.
  recommendations: partsDescriptor('recommendations', {
    summaryAsFull: true,
    title: (it) => (it.recommender_name as string) || 'Recommendation',
    subtitle: (it, locale) =>
      [ls(it, 'recommender_title', locale), it.recommender_company].filter(Boolean).join(', '),
    values(it, ctx) {
      const rel = ls(it, 'relationship', ctx.locale)
      return {
        recommender: String(it.recommender_name ?? ''),
        title_company: [ls(it, 'recommender_title', ctx.locale), it.recommender_company as string]
          .filter(Boolean).join(', '),
        // In parentheses wherever it appears — trailing the title and company
        // on a summary line, or the attribution of a full quote.
        relationship: rel ? `(${rel})` : '',
        date: dateAt(it, 'date', ctx),
        short: shortOf(it, ctx.locale),
        description: ls(it, 'text', ctx.locale),
        link: linkOf(it.contact_url),
      }
    },
  }),

  work_experiences: partsDescriptor('work_experiences', {
    title: (it, locale) => ls(it, 'employer', locale) || 'Untitled employer',
    subtitle: (it, locale) => {
      const r = rawRange(it)
      return `${ls(it, 'role_title', locale)}${r ? ' · ' + r : ''}`
    },
    values(it, ctx) {
      const { locale } = ctx
      // Headcounts read as one line rather than three: the qualifier belongs to
      // its number, and three separate lines for one fact crowds the item.
      const sizes = ([
        [str(it.company_size_local) || str(it.company_size), 'size_local'],
        [str(it.company_size_national), 'size_national'],
        [str(it.company_size_global), 'size_global'],
      ] as const).filter(([v]) => v).map(([v, key]) => `${v} (${xs(key, locale)})`)
      return {
        employer: ls(it, 'employer', locale),
        title: ls(it, 'role_title', locale),
        employment_type: it.employment_type ? String(it.employment_type).replace('_', ' ') : '',
        location: countryName(it.location_country_code, locale),
        dates: rangeValue(it, ctx),
        short: shortOf(it, locale),
        description: ls(it, 'long_description', locale) || ls(it, 'description', locale),
        company_size: sizes.length ? `${xs('company_size', locale)}: ${sizes.join(' · ')}` : '',
        link: linkOf(it.company_url),
      }
    },
    base: () => ({ titleStyle: 'large', spacingBefore: 180 }),
  }),

  educations: partsDescriptor('educations', {
    title: (it, locale) => ls(it, 'school', locale) || 'Untitled school',
    subtitle: (it, locale) => {
      const r = rawRange(it)
      return `${ls(it, 'degree', locale)}${r ? ' · ' + r : ''}`
    },
    values: (it, ctx) => ({
      school: ls(it, 'school', ctx.locale),
      degree: ls(it, 'degree', ctx.locale),
      exchange: it.exchange ? xs('study_abroad', ctx.locale) : '',
      location: countryName(it.location_country_code, ctx.locale),
      dates: rangeValue(it, ctx),
      short: shortOf(it, ctx.locale),
      description: ls(it, 'description', ctx.locale),
      grade: it.grade ? `${xs('grade', ctx.locale)}: ${it.grade as string}` : '',
    }),
    base: () => ({ spacingBefore: 140 }),
  }),

  courses: partsDescriptor('courses', {
    title: (it, locale) => ls(it, 'name', locale) || 'Untitled',
    subtitle: (it) => rawRange(it),
    values: (it, ctx) => ({
      name: ls(it, 'name', ctx.locale),
      program: ls(it, 'program', ctx.locale),
      dates: rangeValue(it, ctx),
      short: shortOf(it, ctx.locale),
      description: ls(it, 'description', ctx.locale),
    }),
  }),

  certifications: partsDescriptor('certifications', {
    title: (it, locale) => ls(it, 'name', locale) || 'Untitled',
    subtitle: (it, locale) => ls(it, 'organiser', locale),
    values(it, ctx) {
      const { locale } = ctx
      const issued = dateAt(it, 'issued', ctx)
      // Localized, unlike the English "(expires …)" this replaced — it lands in
      // a client's PDF, so it is export chrome like any other. Only beside an
      // issue date: on its own it reads as the date the certificate was earned.
      const expiry = issued && it.expires
        ? `(${xs('expires', locale).toLocaleLowerCase(bcp47(locale))} ${fmtDate(it.expires as YM, ctx.dateFormat, locale)})`
        : ''
      return {
        name: ls(it, 'name', locale),
        organiser: ls(it, 'organiser', locale),
        date: issued,
        expiry,
        short: shortOf(it, locale),
        description: ls(it, 'description', locale),
        link: linkOf(it.credential_url),
      }
    },
  }),

  positions: partsDescriptor('positions', {
    // The ORGANISATION is the heading, with the role name on the line below.
    // The position TYPE is an editor-only organizing field and never exported.
    title: (it, locale) => ls(it, 'organisation', locale) || ls(it, 'name', locale) || 'Untitled',
    subtitle: (it, locale) => {
      const r = rawRange(it)
      const role = [ls(it, 'name', locale), positionTypeLabel(it.position_type as string | undefined, locale)].filter(Boolean).join(' · ')
      return `${role}${r ? ' · ' + r : ''}`
    },
    values: (it, ctx) => ({
      organisation: ls(it, 'organisation', ctx.locale),
      name: ls(it, 'name', ctx.locale),
      dates: rangeValue(it, ctx),
      short: shortOf(it, ctx.locale),
      description: ls(it, 'description', ctx.locale),
    }),
  }),

  // Languages is a deliberate special case: a language and its level is a
  // fact, not a story, so no mode gives it a block of prose. The modes are
  // three densities of the same line (see the .ve-sec-spoken_languages rules
  // in viewFilter for the summary flow):
  //
  //   summary   — "Norwegian — Native", every language flowing side by side on
  //               one wrapped line. The scan line; no passport detail.
  //   full      — one line per language, WITH the Europass levels: appended to
  //               the line when they're a single value, split onto their own
  //               lines when understanding/spoken/written disagree (cefrLines).
  //   tabulated — name | level | Europass, each its own column.
  spoken_languages: partsDescriptor('spoken_languages', {
    title: (it, locale) => ls(it, 'name', locale) || 'Untitled',
    values(it, ctx, mode) {
      const lines = cefrLines((it as AnyItem).cefr as CefrMap | undefined, ctx.locale)
      // Full: one value stays on the line, a split passport drops below it.
      // A grid cell takes one level per line ('\n' — see SummaryPart); a
      // plain summary line, when the view shows them, all of them in a row.
      const cefr: PartValue = mode === 'full'
        ? (lines.length === 1 ? lines[0] : lines)
        : lines.join(ctx.detail === 'tabulated' ? '\n' : ' · ')
      return { name: ls(it, 'name', ctx.locale), level: ls(it, 'level', ctx.locale), cefr }
    },
  }),

  // Skills Showcase — items are `ShowcaseGroup`s (lib/views/showcase.ts), a
  // projection of the skill-category system: `name` is the category's
  // localized name, `skills` its highlighted members.
  technology_categories: partsDescriptor('technology_categories', {
    title: (it, locale) => ls(it, 'name', locale) || 'Untitled',
    values: (it, ctx) => ({ name: ls(it, 'name', ctx.locale), skills: skillNames(it, ctx.locale) }),
    skip: (_it, v, mode) => mode === 'full' && !v.name && !(v.skills as string[]).length,
    base: () => ({ tagsLabel: '' }),
  }),

  presentations: partsDescriptor('presentations', {
    title: (it, locale) => ls(it, 'title', locale) || 'Untitled',
    subtitle: (it, locale) => ls(it, 'event', locale),
    values: (it, ctx) => ({
      title: ls(it, 'title', ctx.locale),
      event: ls(it, 'event', ctx.locale),
      dates: rangeValue(it, ctx),
      short: shortOf(it, ctx.locale),
      description: ls(it, 'description', ctx.locale),
      link: linkOf(it.url),
    }),
  }),

  honor_awards: partsDescriptor('honor_awards', {
    title: (it, locale) => ls(it, 'name', locale) || 'Untitled',
    values: (it, ctx) => ({
      name: ls(it, 'name', ctx.locale),
      issuer: ls(it, 'issuer', ctx.locale),
      for_work: ls(it, 'for_work', ctx.locale),
      date: dateAt(it, 'date', ctx),
      short: shortOf(it, ctx.locale),
      description: ls(it, 'description', ctx.locale),
    }),
  }),

  publications: partsDescriptor('publications', {
    title: (it, locale) => ls(it, 'title', locale) || 'Untitled',
    subtitle: (it, locale) => publisherWithType(it, locale),
    values: (it, ctx) => ({
      title: ls(it, 'title', ctx.locale),
      publisher: publisherWithType(it, ctx.locale),
      coauthors: coAuthorsLine(it),
      date: dateAt(it, 'date', ctx),
      short: shortOf(it, ctx.locale),
      description: ls(it, 'abstract', ctx.locale),
      link: linkOf(it.url),
    }),
  }),

  references: partsDescriptor('references', {
    title: (it) => (it.name as string) || 'Unnamed',
    // A referee's phone number and inbox are someone ELSE's personal data, so
    // they ship only when the view turns those parts on.
    values: (it, ctx) => ({
      name: String(it.name ?? ''),
      person_title: str(it.title),
      company: str(it.company),
      relationship: ls(it, 'relationship', ctx.locale),
      email: str(it.email),
      phone: str(it.phone),
      link: linkOf(it.linkedin_url),
    }),
    skip: (it) => !it.include_in_exports,
  }),

  // Registries — present for editor / search titles only, never rendered as sections.
  skills:     { title: (it, locale) => ls(it, 'name', locale) || 'Unnamed skill' },
  roles:      { title: (it, locale) => ls(it, 'name', locale) || 'Unnamed role' },
  industries: { title: (it, locale) => ls(it, 'name', locale) || 'Unnamed industry' },
}
