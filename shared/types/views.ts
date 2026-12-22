/** Resume Views (what a targeted export selects and how it looks) and cover letters. */
import type { LocalizedString } from './content'

/**
 * How much of a section's content the view renders.
 *  - 'off'     — omit the section entirely (sidebar shows it but greyed)
 *  - 'summary' — identifiers + dates only, one line per item, no descriptions
 *  - 'full'    — every field that section's renderer knows about
 */
export type SectionDetail = 'off' | 'summary' | 'full'

/** Visual density preset that scales line-height and inter-item spacing. */
export type Density = 'compact' | 'normal' | 'spacious'

/** Body text size preset — drives both HTML pt sizes and DOCX half-points. */
export type BodySize = 'small' | 'normal' | 'large'

/**
 * Heading typeface family. 'condensed' is the Cartavio default (Open Sans
 * Condensed). 'sans' and 'serif' are fallback choices for variation across
 * views without a full template system.
 */
export type HeadingFont = 'condensed' | 'sans' | 'serif'

/** Page padding preset. */
export type PageMargin = 'tight' | 'normal' | 'generous'

/** Skill / tag rendering: chip pills vs. inline comma-separated list. */
export type TagStyle = 'chips' | 'inline'

/**
 * Order of the three summary-line slots — Title, Organization, Date — on a
 * section rendered at `summary` detail (HTML/PDF). "Organization" is the item's
 * secondary descriptor (employer / publisher / school / event / role); "Date"
 * is its date or start–end range. Only affects the one-line summary layout.
 */
export type SummaryLayout =
  | 'title-org-date' | 'title-date-org'
  | 'org-title-date' | 'org-date-title'
  | 'date-title-org' | 'date-org-title'
  /**
   * A four-slot order, for sections whose items carry a separate ROLE part
   * (projects: name / role / client / date). Any order of the four slot
   * names; validated by `itemLayout.slotsFor`, which falls back on junk.
   * A three-slot value places the role directly before the org.
   */
  | `${SummarySlot}-${SummarySlot}-${SummarySlot}-${SummarySlot}`

/** The groups a summary line is built from. */
export type SummarySlot = 'title' | 'role' | 'org' | 'date'

/**
 * Layout of a `full`-detail item's title vs. its details line (HTML preview).
 * Two orthogonal axes folded into one enum:
 *  - title position — `title-*` = title first, then the details line;
 *    `lead-*` = the details line above the title.
 *  - meta order within the details line — `*-org-date` = organisation then date;
 *    `*-date-org` = date then organisation.
 * (The description/body always follows the head block, whichever order.)
 * Legacy values `'default'`/`'leading'` are normalised via
 * `viewStyle.normalizeFullLayout` (→ `title-org-date` / `lead-org-date`).
 */
export type FullLayout =
  | 'title-org-date' | 'title-date-org'
  | 'lead-org-date'  | 'lead-date-org'

/**
 * How a month-precision date renders in an exported view. The month is either a
 * word ("Mar") or a zero-padded number ("03"); the year can lead or trail:
 *  - 'month-year'     — "Mar 2021" (the default)
 *  - 'month-year-full' — "March 2021"
 *  - 'year-month'     — "2021 Mar"
 *  - 'month-year-num' — "03/2021"
 *  - 'month-year-dot' — "03.2021"
 *  - 'year-month-num' — "2021/03"
 *  - 'year-only'      — "2021" (month suppressed even when known)
 */
export type DateFormat =
  | 'month-year' | 'month-year-full' | 'year-month'
  | 'month-year-num' | 'month-year-dot' | 'year-month-num'
  | 'year-only'

/**
 * Visual treatment of the hairline drawn between items in a section (HTML/PDF).
 *  - line   — full-width hairline (the default)
 *  - thick  — heavier full-width rule
 *  - dashed / dotted / double — patterned full-width rules
 *  - short  — a short left-aligned rule
 *  - space  — no line, gap only
 */
export type DividerStyle = 'line' | 'thick' | 'dashed' | 'dotted' | 'double' | 'short' | 'space'

/**
 * The glyph drawn before each item heading when item bullets are on. Purely
 * cosmetic; the concrete character each maps to lives in lib/views/viewStyle.ts
 * (`bulletGlyph`) so every render path uses the same one.
 *  - disc   — • (default)
 *  - dash   — –
 *  - arrow  — ›
 *  - square — ▪
 */
export type BulletStyle = 'disc' | 'dash' | 'arrow' | 'square'

/** View-wide styling defaults — applied unless a section overrides. */
export interface ViewStyle {
  density: Density
  body_size: BodySize
  /**
   * Heading font — a font-catalog id (`lib/views/fonts.ts`) or the sentinel
   * `'inherit'` (use the app-wide default). The legacy `HeadingFont` ids
   * (`condensed`/`sans`/`serif`) are kept in the catalog so old views resolve
   * unchanged. Widened from the old `HeadingFont` enum.
   */
  heading_font: string
  /**
   * Body font — a font-catalog id or `'inherit'`. Additive/optional; absent
   * reads as the brand body font (Ubuntu). Previously the body font was fixed.
   */
  body_font?: string
  /** CSS hex color (with leading '#') for the ACCENT — section-heading
   *  underline, icons, dividers, tags. Defaults to Cartavio navy. */
  accent_color: string
  /**
   * CSS hex color for HEADING TEXT (name + all section/item headings). Additive/
   * optional — when absent it falls back to `accent_color`, so existing views
   * are unchanged. Lets headings use a different colour from the accent.
   */
  heading_color?: string
  page_margin: PageMargin
  tag_style: TagStyle
  /** Draw dividers between items view-wide (default true). Additive — consumers default to true. */
  item_divider?: boolean
  /** View-wide divider style (default 'line'). Additive — consumers default to 'line'. */
  divider_style?: DividerStyle
  /** View-wide default order of a summary line's slots (default 'title-org-date'). */
  /**
   * The view-wide default item parts, by ROLE (title, organisation, dates,
   * description…): the order, fold and bold every section takes until it is
   * arranged itself. See lib/views/itemParts → partsFromRoles. Untrusted-import
   * surface, normalised at the render boundary (normalizeRoles).
   */
  default_full_parts?: Array<{ role: string; show: boolean; bold?: boolean; italic?: boolean; head?: boolean; group?: FullGroupId; br?: boolean }>
  /** As `default_full_parts`, for summary lines. */
  default_summary_parts?: Array<{ role: string; show: boolean; bold?: boolean; italic?: boolean; head?: boolean; group?: FullGroupId; br?: boolean }>
  /** View-wide default for "details line above the heading". Read only while no group order is stored. */
  default_details_first?: boolean
  /** The view-wide default order, visibility, separator and size of a full item's groups. */
  default_full_groups?: FullGroupSetting[]
  /** As `default_full_groups`, for a summary: `details2` is never one of them. */
  default_summary_groups?: FullGroupSetting[]
  /** The view-wide size of a summary's two lines, from before it had groups. Seeds their sizes. */
  default_summary_sizes?: SummarySizes
  summary_layout?: SummaryLayout
  /** View-wide default placement of a full item's date block (default 'default'). */
  date_position?: FullLayout
  /** View-wide default: lay summary items out as aligned columns (HTML/PDF). */
  tabulate?: boolean
  /** View-wide default: how many columns summary items flow into (1–3; default 1). */
  summary_columns?: number
  /** View-wide default date format (default 'month-year'). */
  date_format?: DateFormat
  /** View-wide default wording of an ongoing end date ('{present}' default,
   *  '{today}', '{ongoing}', '{open}', or the user's own text). A section's own
   *  choice wins. Untrusted: normalised at the render boundary. */
  ongoing_label?: string
  /** View-wide default: write each dated item's duration after its dates —
   *  'compact' (3y 2m), 'mid' (3 yrs 2 mths) or 'full'; absent = none. A
   *  section's own setting wins. Untrusted: normalised at the render boundary. */
  duration?: string
  /** View-wide default separator between a project's roles (default ', ');
   *  a section's own choice wins. Untrusted: normalised at the render boundary. */
  role_separator?: string
  /** View-wide default joiner between the parts of an item's heading (and
   *  before a summary's trailing short description); default ' • '. A
   *  section's own choice wins. Untrusted: normalised at the render boundary. */
  heading_separator?: string
  /** Show the section's icon before its heading, view-wide (default false). */
  section_icons?: boolean
  /**
   * Draw a bullet glyph before each item heading, view-wide, with the item's
   * content hang-indented to line up under the heading (default false).
   * Additive — absent reads as off, so existing exports are unchanged.
   */
  item_bullets?: boolean
  /** View-wide bullet glyph (default 'disc'). Additive. */
  bullet_style?: BulletStyle
  /**
   * View-wide default item sort applied to every section (default 'custom' =
   * each section's arranged `sort_order`). A per-section `ViewSection.sort`
   * overrides this; the section editor's own sort never affects a view.
   * Additive/optional — absent reads as 'custom'.
   */
  sort?: SortMode
}

/**
 * The groups a full item is drawn in (.claude/architecture/views-and-exports.md): the heading,
 * two details lines and the content. Their order is the view's to choose.
 */
export type FullGroupId = 'heading' | 'details' | 'details2' | 'content'

/** A text size as steps from the view's body size (one point per step). */
export type SizeStep = -2 | -1 | 0 | 1 | 2

/** One group's place in a full item: order is the array's; the rest optional. */
export interface FullGroupSetting {
  id: FullGroupId
  show?: boolean
  /** Joiner between the group's parts on a line (heading and details groups). */
  sep?: string
  size?: SizeStep
}

/** The text size of a summary's line one and line two. */
export interface SummarySizes { line1?: SizeStep; line2?: SizeStep }

/** Where a section's note sits — see `SectionStyle.note_position`. */
export type SectionNotePosition = 'below' | 'beside' | 'after'
/** A section note's alignment on a line of its own. */
export type SectionNoteAlign = 'left' | 'center' | 'right'
/** The space around a section note, relative to the section's density. */
export type SectionNoteSpace = 'tight' | 'normal' | 'loose'

/**
 * Per-section style overrides. All optional — anything left undefined falls
 * back to the parent ViewStyle. Keep this set small and high-value; the
 * editor needs to expose every field.
 */
export interface SectionStyle {
  density?: Density
  /** Suppress the section heading entirely (renders items only). */
  hide_heading?: boolean
  /**
   * Replace the section heading with custom localized text (e.g. show Projects
   * under "Selected engagements"). Empty/absent → the canonical section label.
   * Ignored when hide_heading is set. Untrusted-import surface — resolved and
   * escaped at the render boundary like any other localized string.
   */
  heading_text?: LocalizedString
  /**
   * A short localized note printed with the section — on Promoted Projects,
   * e.g. "Full descriptions follow under Projects". Empty/absent → no note.
   * Untrusted-import surface, resolved and escaped at the render boundary.
   */
  note_text?: LocalizedString
  /**
   * Where the note sits: 'below' the heading (default), 'beside' it on the
   * heading line, or 'after' the section's items. With the heading hidden a
   * 'beside' note draws below. Normalised by `viewStyle.normalizeNotePosition`.
   */
  note_position?: SectionNotePosition
  /** The note in bold. Absent → not bold. */
  note_bold?: boolean
  /** The note in italics. Absent → italic (the note's long-standing look); only `false` turns it off. */
  note_italic?: boolean
  /** The note's alignment when on a line of its own. Absent → left. Normalised by `viewStyle.normalizeNoteAlign`. */
  note_align?: SectionNoteAlign
  /** The space around the note, as a share of the section's density gap. Absent → 'normal'. */
  note_space?: SectionNoteSpace
  /**
   * The words before an item's link line ("Read more:"): a preset token,
   * localized per export locale, or the user's own text. Absent → none.
   * Untrusted-import surface — normalised by `viewStyle.normalizeLinkLead`.
   */
  link_lead?: string
  /** The link line (lead-in and link) in bold. */
  link_bold?: boolean
  /** The link line (lead-in and link) in italics. */
  link_italic?: boolean
  /** The lead-in alone in bold, whatever the link does. */
  link_lead_bold?: boolean
  /** The lead-in alone in italics, whatever the link does. */
  link_lead_italic?: boolean
  /**
   * The line above an item's highlights ("Results:"): a preset token, localized
   * per export locale, or the user's own text. Absent → none. Untrusted-import
   * surface — normalised by `viewStyle.normalizeHighlightsLead`.
   */
  highlights_lead?: string
  /** That line in bold, whatever the highlights are. */
  highlights_lead_bold?: boolean
  /** That line in italics, whatever the highlights are. */
  highlights_lead_italic?: boolean
  /**
   * The old "Hide dates" switch. A section with a part list only reads it to
   * DERIVE that list when the view never arranged one (the date part starts
   * hidden); once arranged, the Dates part alone decides. The skill matrix,
   * which has no part list, reads it as its "last used" column switch.
   */
  hide_dates?: boolean
  /**
   * Start this section on a new page — in the PDF, the Word file and a printed
   * HTML view. The text exports have no pages and ignore it.
   */
  page_break_before?: boolean
  /**
   * With `page_break_before`: when the sections before the break spill onto
   * one more page than they need, tighten their spacing until they fit back
   * (lib/views/pageBreaks.ts). Spacing only — never the text, never the font size.
   * Absent = on; only an explicit `false` turns it off.
   */
  spill_fit?: boolean
  /** How a project's team size reads: '{team_of}' (default), '{team_size}',
   *  '{people}', or the user's own text with `{n}` for the number. */
  team_format?: string
  /** This section's wording of an ongoing end date (see ViewStyle.ongoing_label). */
  ongoing_label?: string
  /** This section's duration after dates (see ViewStyle.duration); 'off' overrides a view default. */
  duration?: string
  /** When an item's country prints: 'always' (default) or only when it is
   *  not the home country ('foreign'). Untrusted: normalised at the boundary. */
  country_display?: 'always' | 'foreign'
  /**
   * Show only starred items in THIS section, overriding the view-wide
   * `starred_only`. Lets one view list every course but only the featured
   * projects. Undefined = inherit the view default.
   *
   * A content filter rather than styling, but it lives here because the
   * per-section override surface is `SectionStyle` — the style panel's left
   * column is where content choices go.
   */
  starred_only?: boolean
  /**
   * Optional content groups switched ON for this section — the keys declared
   * by `lib/views/sectionExtras.ts` (e.g. 'links', 'metrics', 'contact'). Absent or
   * empty = the core facts only, which is the default for every section.
   *
   * A content choice living on `SectionStyle` for the same reason as
   * `starred_only`: this is the per-section override surface every render
   * adapter already resolves, so a group added here reaches the preview, the
   * PDF, the Word file and the ATS text through one path instead of four.
   *
   * Untrusted-import surface — normalised against the section's declared keys
   * at the render boundary (`normalizeExtras`), never trusted as stored.
   * Additive/optional: data written before this shipped simply has no groups on.
   */
  extras?: string[]
  /** Override the global tag chip / inline choice for projects + tech cats. */
  tag_style?: TagStyle
  /** Override whether a divider is drawn between items in this section. Undefined = inherit the view default. */
  item_divider?: boolean
  /** Override the divider style for this section. Undefined = inherit the view default. */
  divider_style?: DividerStyle
  /** Override item bullets for this section. Undefined = inherit the view default. */
  item_bullets?: boolean
  /** Override the bullet glyph for this section. Undefined = inherit the view default. */
  bullet_style?: BulletStyle
  /** Order of a summary line's slots for this section (overrides the view default). */
  summary_layout?: SummaryLayout
  /**
   * Where the date/details block sits on a full item (overrides the view
   * default). See {@link FullLayout}.
   */
  date_position?: FullLayout
  /**
   * Lay the section's SUMMARY items out as aligned columns (one column per
   * field — title, role, organization, start, end) instead of free-flowing
   * lines. HTML/PDF only. Overrides the view default.
   */
  tabulate?: boolean
  /**
   * In plain SUMMARY mode, flow the items into this many side-by-side columns
   * (1–3), reading down each column then across — compact for a list of
   * headings. Ignored in Tabulated and Full mode and in the ATS text, which
   * stays one list. Overrides the view default. Untrusted-import surface:
   * normalised by `viewStyle.normalizeSummaryColumns`.
   */
  summary_columns?: number
  /** Override the date format for this section. Undefined = inherit the view default. */
  date_format?: DateFormat
  /**
   * In SUMMARY mode, where an item's `short_description` sits relative to the
   * core one-line summary: `'below'` on its own line (default), `'inline'`
   * appended to the summary line, or `'off'`. In the tabulated grid a shown
   * short description is a column of its own. Undefined → 'below'.
   */
  short_desc_line?: 'inline' | 'below' | 'off'
  /**
   * Which summary slots are set in bold — any of title / org / date. Absent →
   * the title alone (the long-standing look). An empty array is a real choice:
   * nothing bold. Untrusted-import surface — filtered against the three slot
   * names at the render boundary (`viewStyle.normalizeBoldSlots`).
   */
  bold_slots?: Array<'title' | 'role' | 'org' | 'date'>
  /**
   * Summary slots left OUT of the line (and of the tabulated grid). Absent or
   * empty: every slot shows. Untrusted-import surface, filtered against the
   * slot names at the render boundary (`viewStyle.normalizeHiddenSlots`).
   */
  hidden_slots?: Array<'title' | 'role' | 'org' | 'date'>
  /**
   * The section's item parts as this view arranges them in FULL mode — order,
   * show/hide, bold and the fold (`head` = in the heading row). Absent: the
   * list is derived from the older settings, so a view saved before parts
   * existed renders unchanged. See lib/views/itemParts. Untrusted-import surface,
   * normalised against the section's parts at the render boundary.
   */
  full_parts?: Array<{ key: string; show: boolean; bold?: boolean; italic?: boolean; head?: boolean; group?: FullGroupId; br?: boolean }>
  /**
   * The full item's groups as this view arranges them: order, show/hide,
   * separator and text size. Absent: read from `details_first` and the
   * heading separator, so a view arranged before groups renders unchanged.
   * Untrusted-import surface, normalised by `itemParts.normalizeGroups`.
   */
  full_groups?: FullGroupSetting[]
  /**
   * As `full_groups`, for summary mode: heading, details and content, never
   * `details2`. Absent: read from the old fold and `summary_sizes`.
   */
  summary_groups?: FullGroupSetting[]
  /** The size of a summary's two lines, from before it had groups. Read only while no `summary_groups` is stored. */
  summary_sizes?: SummarySizes
  /** As `full_parts`, for summary and tabulated mode (`head` = line one). */
  summary_parts?: Array<{ key: string; show: boolean; bold?: boolean; italic?: boolean; head?: boolean; tab?: boolean; group?: FullGroupId; br?: boolean }>
  /** Full mode: draw the details line above the heading row. */
  details_first?: boolean
  /**
   * How a project's several roles are joined. Absent → ', '. The token
   * `'{and}'` means a natural list in the EXPORT locale ("A, B og C" /
   * "A, B and C"); anything else is literal text placed between every pair.
   * Untrusted-import surface — sanitised in `viewStyle.normalizeRoleSeparator`.
   */
  role_separator?: string
  /** Joiner between the parts of an item's heading — "Name • Customer" — and
   *  between a summary's title and what follows it. Absent → the view's, then
   *  ' • '. Untrusted — sanitised in `viewStyle.normalizeHeadingSeparator`. */
  heading_separator?: string
  /** Show/hide the section icon before its heading (overrides the view default). */
  show_icon?: boolean
  // ── Professional-summary (key_qualifications) part toggles ──
  // Only the tag-line toggle is live. Short-vs-long is the section MODE.
  /** @deprecated A profile's identity is its tag line; there is no per-item
   *  "label". Kept for parse tolerance on old views; never read. */
  kq_show_label?: boolean
  /** Show the tag line in the profile body. Default FALSE — the tag line
   *  doubles as the resume title, so it's hidden unless a view opts in. */
  kq_show_tagline?: boolean
  /** @deprecated Owned by the section MODE (Summary → short). Never read. */
  kq_show_short?: boolean
  /** @deprecated Owned by the section MODE (Full → long). Never read. */
  kq_show_long?: boolean
}

/**
 * How a section's items are ordered — the persisted order is always `sort_order`
 * ("custom"); the rest are computed views (see `lib/editor/sectionSort.ts`). Defined
 * here (a pure type) so `ViewSection.sort` can reference it; `sectionSort.ts`
 * re-exports it.
 */
export type SortMode =
  | 'custom' | 'alpha'
  /** Z–A and creation date: offered for the Resume Views list only. */
  | 'alpha_desc' | 'created' | 'created_asc'
  | 'start' | 'start_asc'
  | 'end' | 'end_asc'
  | 'date' | 'date_asc'
  /** A view section's own hand-arranged order (`ViewSection.order`); views only. */
  | 'view'

export interface ViewSection {
  key: string
  detail: SectionDetail
  sort_order: number
  /** Optional per-section styling override. Sparse — only set fields override the view default. */
  style?: SectionStyle
  /**
   * Per-view item sort for this section (independent of the editor's own sort
   * mode). Absent = 'custom' (the resume's arranged `sort_order`). Lets one view
   * list e.g. courses newest-first while the master order stays hand-tuned.
   */
  sort?: SortMode
  /**
   * The section's items in this view's own order, read when `sort` is 'view'
   * (lib/views/viewOrder). Every item's id, excluded ones included, so re-including
   * one restores its place. Untrusted: normalised at the render boundary.
   */
  order?: string[]
}

// ─── View header & footer configuration ──────────────────────────────────────

/**
 * A single contact / detail row in a view header. The field's value is pulled
 * from the resume (or, for `languages`, summarised from spoken_languages).
 */
export type HeaderFieldKey =
  | 'phone' | 'email' | 'location' | 'nationality' | 'date_of_birth'
  | 'linkedin' | 'website' | 'personal_website' | 'twitter' | 'languages'

export interface HeaderField {
  key: HeaderFieldKey
  /** Whether this field is rendered in the header at all. */
  show: boolean
  /** Localized descriptor prefix, e.g. {no: 'Telefon: ', en: 'Phone: '}. Empty string = no prefix. */
  label: LocalizedString
  /** True = join the previous field's line (separated by ViewHeaderConfig.separator). False = start a new line. */
  same_line: boolean
  sort_order: number
}

/**
 * Where the profile photo sits relative to the identity block.
 *  - left/right/above/below — beside/around the whole identity (name, title, contact)
 *  - left_of_name / right_of_name — beside the NAME + TITLE only, so the contact
 *    details drop below and use the full page width
 */
export type PhotoPlacement = 'none' | 'left' | 'right' | 'above' | 'below' | 'left_of_name' | 'right_of_name'

/**
 * How the profile photo is rendered in a Resume View — a square (the raw
 * cropped image), a square with rounded corners, or a circular mask. HTML/PDF
 * exports apply this via CSS border-radius; the DOCX exporter has to pre-mask
 * the embedded image since Word can't apply a CSS mask to an `ImageRun`.
 */
export type ProfileImageShape = 'square' | 'rounded' | 'circle'

/** Where the company logo sits in the top banner. */
export type LogoPlacement = 'none' | 'left' | 'center' | 'right'

/** Typography for a single header text element (the name or the title). */
export interface HeaderTextStyle {
  /** Explicit point size; null = derive from the view's body-size scale. */
  size_pt: number | null
  /** Font family — a font-catalog id (`lib/views/fonts.ts`) or the sentinel `'body'`
   *  (use the view's body font). Widened from the old `HeadingFont` enum. */
  font: string
}

export interface ViewHeaderConfig {
  /** Configurable detail rows, in display order. */
  fields: HeaderField[]
  /** Separator string for fields sharing a line, e.g. ' | ' or ' · '. */
  separator: string
  name_style: HeaderTextStyle
  title_style: HeaderTextStyle
  /**
   * Override the contact email for this view — a role that wants its own
   * communication channel (a board seat, an agency submission) shows this
   * address instead of the master one. Empty/absent → the resume's email.
   * Plain string (contact values aren't localized). Additive/optional.
   */
  email_override?: string | null
  /** Override the contact phone for this view — see {@link email_override}. */
  phone_override?: string | null
  photo_placement: PhotoPlacement
  /** Override the master profile photo for this view (base64 data URL). null = use the master photo. */
  photo_override: string | null
  /**
   * Visual shape of the rendered profile photo. Defaults to 'square'. HTML/PDF
   * paths apply this via CSS border-radius on the <img>; the DOCX exporter
   * pre-masks the bytes to a PNG with the appropriate alpha so Word renders
   * the same shape inside an `ImageRun`.
   */
  photo_shape: ProfileImageShape
  logo_placement: LogoPlacement
  /** Override the master company logo for this view (base64 data URL). null = use the master logo. */
  logo_override: string | null
}

/** A closing visual separator drawn at the end of the document. */
export type FooterSeparator = 'none' | 'line' | 'double' | 'dotted' | 'dashed' | 'thick'

/**
 * Whose name appears in the optional footer copyright line.
 *  - 'person'  — the resume's full_name
 *  - 'company' — the resume's company_name
 *  - 'custom'  — a per-view override string (copyright_custom)
 */
export type CopyrightHolder = 'none' | 'person' | 'company' | 'custom'

/**
 * Where the footer note sits relative to the copyright line.
 *  - 'after'  — same line, after the copyright (the default; how it has always
 *               rendered, so an older view without the field is unchanged)
 *  - 'before' — same line, ahead of the copyright
 *  - 'above'  — its own line, above the copyright
 *  - 'below'  — its own line, below the copyright
 */
export type FooterNotePlacement = 'after' | 'before' | 'above' | 'below'

export interface ViewFooterConfig {
  separator: FooterSeparator
  copyright: CopyrightHolder
  /** Per-view copyright holder text, used when copyright === 'custom'. Localized. */
  copyright_custom: LocalizedString
  /** Optional localized note shown with the copyright line. */
  note: LocalizedString
  /** Where {@link note} sits relative to the copyright. Absent = 'after'. */
  note_placement?: FooterNotePlacement
}

export interface ResumeView {
  id: string
  name: string
  /**
   * Why this view exists — "built for the Equinor lead-architect posting",
   * "board-level, keep it to one page". A note to self that answers, months
   * later, what a view was FOR and whether it can be reused or should be
   * cloned.
   *
   * Deliberately NOT a LocalizedString and never exported: it is editor
   * chrome, on the English side of the boundary in CLAUDE.md §12, so it takes
   * a plain textarea rather than a DualField. Optional/additive — older views
   * simply lack it; no shape bump (CLAUDE.md §8).
   */
  purpose?: string
  sections: ViewSection[]
  excluded_item_ids: string[]
  starred_only: boolean
  /**
   * Anonymize the whole export. Every project renders its
   * anonymized customer alias and references render with initials only.
   * Audience property, so it lives on the view — for agency/broker
   * submissions where client names must not leak. Optional (additive field):
   * older saved views simply lack it; consumers treat undefined as false.
   */
  force_anonymized?: boolean
  page_limit: number | null
  /** Last applied export template (lib/views/viewTemplates.ts), or null when fully custom. Informational — manual tweaks don't clear it. */
  template_id: string | null
  /**
   * Persisted default export locale for this view. A Board CV is
   * always Norwegian, a partner CV always English. Optional/additive — when
   * absent or no longer supported, the editor falls back to the resume's first
   * locale. Set when the user picks an export language in the view editor.
   */
  export_locale?: string | null
  /** View-wide styling. Required on new views — older builds may not set it; consumers must tolerate undefined and use DEFAULT_VIEW_STYLE. */
  style: ViewStyle
  /** Header layout & content config. Required on new views; consumers tolerate undefined via withHeaderDefaults. */
  header: ViewHeaderConfig
  /** Footer / closing visual config. Required on new views; consumers tolerate undefined via withFooterDefaults. */
  footer: ViewFooterConfig
  /**
   * The view's own versions of its profile's parts — title, introduction,
   * description, competencies — each overridden on its own (a bid, a board
   * seat); a part not overridden follows the profile the view presents. The
   * title and introduction used to be separate view fields (`header.title_override`,
   * `introduction`); shape v15 moved them here. Absent = the profile as
   * written. Untrusted-import surface: read only through
   * `shared/viewProfile.ts → normalizeViewProfile`.
   */
  profile?: ViewProfile
  last_exported_at: string | null
  /**
   * Position in the hand-arranged ("Custom order") Resume Views list. Optional:
   * views made before the list could be arranged keep their stored position.
   */
  sort_order?: number
  created_at: string
  updated_at: string
}

// ─── Cover letter ─────────────────────────────────────────────────────────────

/**
 * A cover letter that accompanies a specific Resume View when applying for a
 * role (shape v10). It is its OWN entity, not part of a view, because a letter
 * is per-APPLICATION while a view is per-AUDIENCE — you send several letters
 * against one "Consultant CV" view. It references the view whose CV it
 * accompanies (`view_id`), and its export reuses that view's letterhead
 * (contact block + fonts) so letter and CV look like one submission.
 *
 * The substance is `body`; everything else is letter chrome. Every reader-
 * facing text field is a `LocalizedString` (the master-CV multi-language
 * invariant — a letter can ship NO and EN), edited through `DualField`. The
 * signature is the resume's `full_name`; the dateline is generated at export
 * unless `place_dated` overrides it.
 */
export interface CoverLetter {
  id: string
  /** Internal label for the list/picker — never printed. */
  name: string
  /** The view this letter accompanies (letterhead + fonts reused); null = standalone letterhead from the resume. */
  view_id: string | null
  /** The organisation applied to (drives the AI draft + the inside address). */
  company: LocalizedString
  /** Recipient / addressee block, e.g. "Hiring Manager". */
  recipient: LocalizedString
  /** The role applied for — used in the subject line and the AI prompt. */
  role_applied: LocalizedString
  /** Salutation, e.g. "Dear Hiring Manager,". */
  greeting: LocalizedString
  /** The letter body — the substance. Plain multiline prose (paragraphs split on blank lines); a letter needs no lists/markup, which keeps every export path simple. */
  body: LocalizedString
  /** Sign-off, e.g. "Yours sincerely,". */
  closing: LocalizedString
  /** Optional "Place, date" override for the dateline; null = generated at export from today. */
  place_dated: string | null
  /** The job posting the letter targets — kept for re-drafting; never exported. */
  posting?: string
  created_at: string
  updated_at: string
}

/**
 * The parts of a profile a view can make its own — one package, because they
 * are read together: the title under the name, the introduction that opens
 * the document, the profile description, and the competencies.
 */
export interface ProfileFields {
  /** The title under the name (a profile's "tag line"). */
  tag_line: LocalizedString
  /** The profile description (rich text). */
  summary: LocalizedString
  /** The introduction that opens the document (rich text). */
  summary_short: LocalizedString
  /** The competency bundle, in order (ids into `key_competencies`). */
  competency_ids: string[]
}

/**
 * A view's overrides of its profile, PER PART: a part present here is the
 * view's own (an empty value included — "no introduction in this view"), a part
 * absent follows the profile. `base` holds what the profile said for each
 * overridden part when it was overridden, so a later change to the profile is
 * shown and taken part by part instead of silently lost or overwritten.
 */
export interface ViewProfile extends Partial<ProfileFields> {
  /**
   * The master profile (`key_qualifications` id) the overrides were written
   * against; they apply only while the view presents it. null = a view-only
   * package, for a CV with no profile at all: it applies while the view
   * presents none.
   */
  source_id: string | null
  /** ISO time the package was started. */
  copied_at: string
  base: Partial<ProfileFields>
}
