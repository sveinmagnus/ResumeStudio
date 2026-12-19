import type {
  ResumeStore, ResumeView, LocalizedString, SectionDetail,
  KeyQualification, KeyCompetency,
} from '../../../shared/types'
import { SECTIONS, localizedSectionHeading, canStarSection } from '../core/sections'
import { resolve, bcp47 } from '../core/locales'
import { SECTION_CATALOG, isEmptyItemView, type AnyItem, type CatalogCtx, type SummaryView, type ItemLink, type TextRun, summaryRuns } from './sectionCatalog'
import type { SummaryLayout } from '../../../shared/types'
import {
  headingSep,
  tabulatedColumns, columnChunks, SUMMARY_COLUMN_GAP_EM, fullItemLayout, lineSegments, gridColumns, isTextColumn, blockOrderOf,
  segmentColumns, TAB_GAP_EM, attributionRuns,
  type Slot, type DrawBlock, type SummarySegment,
} from './itemLayout'

import { skillMatrixRows, fmtLastUsed, fmtProficiency, matrixRowStyle } from './skillMatrix'
import { xs, fmtYears } from '../export/exportStrings'
import { renderRichHtml, renderRichInlineHtml, parseRichBlocks } from '../core/richText'
import { withFitStep, NO_FIT, type SpillFit } from './pageBreaks'
import { deriveTokens, resolveSectionStyle, sectionHeadingText, sectionNote, type SectionNote, kqVisibility, bulletGlyph, withDefaults, withResolvedFonts, resolveFontCss, dividerSpec, type ResolvedSectionStyle, type StyleTokens, type DividerSpec } from './viewStyle'
import type { GlobalFonts } from './fonts'
import { SECTION_ICON_INNER } from '../../generated/sectionIcons'
import { withHeaderDefaults, withFooterDefaults, buildHeaderLines, buildCopyrightLine, footerLines } from './viewHeader'
import {
  planViewSections, sectionItems, renderKeyFor,
  
} from './viewSectionPlan'
import { quoteRich } from './itemParts'

/**
 * Build a section's `<h2>` heading, optionally prefixed with the section's
 * icon (the same lucide glyph as the app sidebar). Icon markup comes from a
 * generated static map — never user data — so it's safe to inline unescaped.
 */
function sectionHeadingHtml(
  resolved: ResolvedSectionStyle, key: string, iconName: string, locale: string, note: SectionNote | null = null,
): string {
  if (resolved.hide_heading) return ''
  const text = escapeHtml(sectionHeadingText(resolved, localizedSectionHeading(key, locale), locale))
  const inner = resolved.show_icon ? lookup(SECTION_ICON_INNER, iconName, '') : ''
  const icon = inner
    ? `<svg class="ve-sec-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`
    : ''
  const aside = note?.position === 'beside'
    ? `<span class="ve-sec-note ve-sec-note-beside">${escapeHtml(note.text)}</span>`
    : ''
  return `<h2>${icon}${text}${aside}</h2>`
}

/** A section note placed below the heading or after the items; '' elsewhere. */
function sectionNoteHtml(note: SectionNote | null, position: 'below' | 'after'): string {
  if (note?.position !== position) return ''
  return `<p class="ve-sec-note${position === 'after' ? ' ve-sec-note-after' : ''}">${escapeHtml(note.text)}</p>`
}

// ─── Section helpers ──────────────────────────────────────────────────────────
//
// The section PLAN (which sections a view renders, in what order, with which
// items) lives in lib/views/viewSectionPlan.ts so all four render adapters share one
// copy. Re-exported here because these were part of viewFilter's public API
// long before the split, and a great many call sites and tests import them
// from this module.
export {
  isExportableSection, defaultViewDetail, promotedProjectItems,
  buildViewSections, normalizeViewSections, reorderViewSections,
} from './viewSectionPlan'
import { lookup } from '../../../shared/lookup'
import { homeCountryCode, applyCountryDisplay, normalizeCountryDisplay } from '../core/countries'
import { resolveViewPackage, selectedMasterOf, withViewProfile } from '../../../shared/viewProfile'

/**
 * Redact a person's name to initials: "Kari Nordmann" → "K. N.". Used for
 * references on force-anonymized views — enough to show a reference exists
 * without identifying anyone. Empty input stays empty.
 */
export function redactPersonName(name: string | null | undefined): string {
  if (!name) return ''
  return name
    .trim()
    .split(/\s+/)
    .map((part) => `${part.charAt(0).toUpperCase()}.`)
    .join(' ')
}

// ─── Item display helpers ─────────────────────────────────────────────────────
// Section knowledge lives in lib/views/sectionCatalog.ts (roadmap A5); these are
// thin reads of the catalog so the View editor and both render paths agree.

export function getItemTitle(sectionKey: string, item: unknown, locale: string): string {
  const it = item as AnyItem
  const desc = SECTION_CATALOG[renderKeyFor(sectionKey)]
  return desc ? desc.title(it, locale) : String(it.id || 'Item')
}

export function getItemSubtitle(sectionKey: string, item: unknown, locale: string): string {
  const desc = SECTION_CATALOG[renderKeyFor(sectionKey)]
  return desc?.subtitle?.(item as AnyItem, locale) ?? ''
}

// ─── View detail / section helpers ──────────────────────────────────────────

/** Resolve a section's detail level — defaults to 'full' if the view doesn't list it. */
function sectionDetail(view: ResumeView, key: string): SectionDetail {
  return view.sections.find((s) => s.key === key)?.detail ?? 'full'
}

/**
 * The single profile a view presents — the FIRST non-disabled, non-excluded
 * `key_qualification` (the one the single-select profile section renders). This
 * is THE bundle for the view: its `competency_ids` decide which competencies
 * the view shows (see `applyView`), and its tag line is the default resume
 * title. Undefined when the view has no profile to show. Computed from the
 * store's profiles (not the filtered copy) so it holds even when the profile
 * SECTION itself is turned off but competencies are still wanted.
 */
export function selectedViewProfile(store: ResumeStore, view: ResumeView): KeyQualification | undefined {
  const master = selectedMasterProfile(store, view)
  // The view's own copy, when it has one for this master (shared/viewProfile).
  return master ? withViewProfile(master, view.profile) : undefined
}

/** The MASTER profile a view presents, before any customization for the view. */
export function selectedMasterProfile(store: ResumeStore, view: ResumeView): KeyQualification | undefined {
  return selectedMasterOf(store.key_qualifications, view.excluded_item_ids)
}

/**
 * The title under the name: the view's profile package title (its own, else
 * the profile's tag line), else the resume's legacy master title — kept only
 * as a last fallback for imported data. Every header render path reads this.
 */
export function viewTitle(store: ResumeStore, view: ResumeView, locale: string): string {
  return resolve(resolveViewPackage(store, view).tag_line, locale) || resolve(store.resume?.title, locale)
}

/** The introduction that opens a view's document (rich text), in every language. */
export function viewIntroduction(store: ResumeStore, view: ResumeView): LocalizedString {
  return resolveViewPackage(store, view).summary_short
}

/**
 * The introduction as the paragraphs a renderer prints, in `locale`. It is
 * rich text (it is the profile's introduction), set in the document's
 * introduction style, so it is read as paragraphs: a list item keeps its
 * bullet, inline formatting gives way to that style.
 */
export function viewIntroParagraphs(store: ResumeStore, view: ResumeView, locale: string): string[] {
  const html = resolve(viewIntroduction(store, view), locale)
  return parseRichBlocks(html)
    .map((b) => {
      const text = b.runs.map((r) => r.text).join('').trim()
      if (!text || b.kind === 'paragraph') return text
      return `${'  '.repeat(b.level)}${b.ordered ? `${b.index}.` : '•'} ${text}`
    })
    .filter(Boolean)
}

/**
 * Whether a section shows only starred items: its own override wins, else the
 * view-wide `starred_only`. An explicit `false` on the section is a real
 * choice ("every course, even in a starred-only view"), so it must beat the
 * view default — hence `??` and not `||`.
 */
export function sectionStarredOnly(view: ResumeView, key: string): boolean {
  if (!canStarSection(key)) return false
  return view.sections.find((s) => s.key === key)?.style?.starred_only ?? !!view.starred_only
}

// ─── View filter ──────────────────────────────────────────────────────────────

/**
 * Return a copy of the store with disabled / excluded items removed and any
 * section whose detail is 'off' emptied. Items in 'summary' sections are
 * KEPT — the renderer decides how to display them.
 */
export function applyView(store: ResumeStore, view: ResumeView): ResumeStore {
  const excluded = new Set(view.excluded_item_ids)
  const filtered = { ...store }

  for (const sec of SECTIONS) {
    if (!sec.storeKey || sec.key === 'views') continue
    // Virtual sections (promoted_projects) don't own a store array — they're
    // derived at render time, so skip them here to avoid clobbering the real
    // section that shares their storeKey.
    if (sec.virtual) continue
    // Key competencies aren't picked per-item: a view shows the SELECTED
    // profile's bundle, in bundle order. Handled explicitly below.
    if (sec.key === 'key_competencies') continue
    const detail = sectionDetail(view, sec.key)
    const starredOnly = sectionStarredOnly(view, sec.key)
    const items = store[sec.storeKey] as Array<{ id: string; disabled?: boolean; starred?: boolean }>

    if (detail === 'off') {
      ;(filtered as Record<string, unknown>)[sec.storeKey] = []
    } else {
      ;(filtered as Record<string, unknown>)[sec.storeKey] = items.filter((item) => {
        if (item.disabled) return false
        if (excluded.has(item.id)) return false
        if (starredOnly && !item.starred) return false
        return true
      })
    }
  }

  // The Profile section is single-select: a view shows exactly ONE profile (the
  // editor renders its item list as radios). Enforce that here so the RENDER
  // agrees with the UI — otherwise a freshly-added profile (not yet in any
  // view's excluded list) would surface as a surprise second block. Keep the
  // first surviving profile, matching the editor radio's `includedIds[0]`.
  // Stryker disable next-line ConditionalExpression,EqualityOperator: the guard
  // is a shortcut, not a rule. `slice(0, 1)` is idempotent at length 0 and 1, so
  // running it unconditionally produces the same array — no test can separate
  // them.
  if (filtered.key_qualifications.length > 1) {
    filtered.key_qualifications = filtered.key_qualifications.slice(0, 1)
  }
  // The view's own copy of that profile, when it was customized for the view.
  filtered.key_qualifications = filtered.key_qualifications.map((k) => withViewProfile(k, view.profile))

  // Key Competencies are scoped to the selected profile's bundle (shape v12):
  // the view shows exactly that profile's `competency_ids`, IN BUNDLE ORDER,
  // minus any individually excluded / disabled / (when starred-only) unstarred
  // members. No selected profile — or the section turned off — shows none.
  // Computed from the store's profiles so it holds even with the profile
  // section off.
  const compDetail = sectionDetail(view, 'key_competencies')
  const bundleProfile = selectedViewProfile(store, view)
  if (compDetail === 'off' || !bundleProfile) {
    filtered.key_competencies = []
  } else {
    const compById = new Map<string, KeyCompetency>(store.key_competencies.map((c) => [c.id, c]))
    const starredOnly = sectionStarredOnly(view, 'key_competencies')
    filtered.key_competencies = (bundleProfile.competency_ids ?? [])
      // Stryker disable next-line ArrayDeclaration: whatever stands in for the
      // empty fallback is looked up by id on the next line and drops out, so the
      // result is [] either way.
      .map((id) => compById.get(id))
      .filter((c): c is KeyCompetency =>
        !!c && !c.disabled && !excluded.has(c.id) && (!starredOnly || !!c.starred))
  }

  // An item with no country of its own is taken to be at home: the copies take
  // the home country, so a view's Country part prints one for every item — or,
  // when the section asks, only the countries that are NOT home.
  const home = homeCountryCode(store.resume?.place_of_residence)
  const countryDisplay = (key: string) => normalizeCountryDisplay(
    view.sections.find((s) => s.key === key)?.style?.country_display)
  filtered.projects = applyCountryDisplay(filtered.projects, home, countryDisplay('projects'))
  filtered.work_experiences = applyCountryDisplay(filtered.work_experiences, home, countryDisplay('work_experiences'))
  filtered.educations = applyCountryDisplay(filtered.educations, home, countryDisplay('educations'))

  // View-wide anonymization (F5): rewrite the filtered COPIES so both render
  // paths (and the live preview) pick it up without per-renderer logic. The
  // catalog's projectCustomer() never falls back to the real name, so a
  // project without an alias renders its description instead of leaking.
  if (view.force_anonymized) {
    filtered.projects = filtered.projects.map((p) => ({ ...p, use_anonymized: true }))
    filtered.references = filtered.references.map((r) => ({ ...r, name: redactPersonName(r.name) }))
  }

  return filtered
}

// ─── HTML export ─────────────────────────────────────────────────────────────

/**
 * Escape a string for safe interpolation into HTML text or attribute context.
 *
 * Why: every value rendered by buildViewHtml below comes from imported CV
 * data or user input. Without escaping, a name, description, or introduction
 * containing `<script>` runs in the same-origin preview iframe / print popup
 * — which would let a malicious imported file drive the API as the user (the
 * HttpOnly session cookie auto-authenticates same-origin requests) and read
 * the resume caches in localStorage. The generated document also carries a
 * restrictive CSP, but escape-at-render is the primary defence.
 */
export function escapeHtml(s: string | null | undefined): string {
  if (!s) return ''
  return String(s).replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&': return '&amp;'
      case '<': return '&lt;'
      case '>': return '&gt;'
      case '"': return '&quot;'
      case "'": return '&#39;'
      default:  return c
    }
  })
}

/**
 * Guard: only embed images that are base64 data URLs of a known *raster*
 * format. The generated document's CSP allows `img-src 'self' data:`, so an
 * external http(s) URL is blocked regardless — and we never trust an arbitrary
 * attribute value.
 *
 * SECURITY: SVG is excluded deliberately. `data:image/svg+xml` can carry markup
 * /script; while a browser doesn't execute script in an SVG loaded via <img>
 * (and the CSP would block it), restricting to raster formats removes the
 * question entirely. Uploads are re-encoded to PNG/JPEG via canvas (lib/core/image),
 * so this never rejects a legitimately-uploaded photo or logo.
 */
export function isDataImage(src: string | null | undefined): src is string {
  return !!src && /^data:image\/(png|jpe?g|gif|bmp|webp)[;,]/i.test(src)
}

interface RenderCtx {
  locale: string
  detail: SectionDetail
  style: ResolvedSectionStyle
}

/**
 * Skills are either chips (default) or an inline italic comma list.
 * `names` are plain text from the catalog; escaping happens here.
 *
 * The INLINE form carries the label, the chips do not. A chip is a visual
 * affordance — the reader can see those words are tags — but an inline comma
 * list is just a run of words, exactly like the linear exports, and there it
 * needs something saying what they are. Dropping the label from the inline
 * form left the preview showing "Go, Kubernetes" while the same view's PDF
 * said "Skills: Go, Kubernetes".
 */
function renderTagsHtml(names: string[], label: string, style: ResolvedSectionStyle): string {
  if (!names.length) return ''
  if (style.tag_style === 'inline') {
    return `<div class="ve-tags-inline">${escapeHtml(label)}${escapeHtml(names.join(', '))}</div>`
  }
  return `<div class="ve-tags">${names.map((n) => `<span class="ve-tag">${escapeHtml(n)}</span>`).join('')}</div>`
}

// ─── Summary item layout (ordering + tabulation) ───────────────────────
// The slot order and the tabulation columns come from lib/summaryLayout, which
// every adapter shares; only the markup below is the HTML adapter's own.

/**
 * Render a summary as a single free-flowing line, slots in the chosen order.
 * An optional `short` description is appended inline or placed on its own line
 * below (per `shortLine`).
 */
/**
 * A link as HTML. `href` already passed safeUrl.exportHref (http(s) only), and
 * both halves are still escaped here: the adapter owns the escape boundary.
 */
function linkHtml(l: ItemLink): string {
  return `<a class="ve-link" href="${escapeHtml(l.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l.text)}</a>`
}

function linksInlineHtml(links: readonly ItemLink[]): string {
  return links.map(linkHtml).join(' · ')
}

/** A tag list as chips — the full item's `.ve-tag` look, inline in a line or a cell. */
function chipsHtml(list: readonly string[]): string {
  return `<span class="ve-tags ve-tags-run">${list.map((n) => `<span class="ve-tag">${escapeHtml(n)}</span>`).join('')}</span>`
}

function renderSummaryInline(
  s: SummaryView, layout: SummaryLayout, hidden?: ReadonlySet<Slot>, bullet: string | null = null,
  chips = false,
): string {
  const segments = lineSegments(s, layout, hidden)
  const trail = (s.trail ?? '').trim()
  const below = (s.below ?? '').trim()
  if (!segments.length && !trail && !below) return ''
  const segsHtml = (segs: readonly SummarySegment[]) => segs
    .map((g) => {
      if (chips && g.list) return `${escapeHtml(g.joiner)}${chipsHtml(g.list)}`
      const cls = g.anchor ? '' : ' class="ve-meta-inline"'
      const tag = g.bold ? 'strong' : 'span'
      return `${escapeHtml(g.joiner)}<${tag}${cls}>${escapeHtml(g.text)}</${tag}>`
    })
    .join('')
  const runsHtml = (runs: readonly TextRun[]) => runs
    .map((r) => (r.bold ? `<strong>${escapeHtml(r.text)}</strong>` : escapeHtml(r.text)))
    .join('')
  const trailHtml = (before: string) => (trail
    ? `${before ? escapeHtml(headingSep(s)) : ''}<span class="ve-summary-short">${runsHtml(summaryRuns(trail, s.trailSegs))}</span>`
    : '')
  const belowHtml = below
    ? `<div class="ve-summary-short ve-summary-short-below">${runsHtml(summaryRuns(below, s.belowSegs))}</div>`
    : ''
  const glyph = bullet ? `<span class="ve-bullet ve-bullet-line" aria-hidden="true">${escapeHtml(bullet)}</span>` : ''
  // Tab stops: one cell per column, laid into the section's grid (see
  // `.ve-tabstops`), so every item's columns start at the same place.
  const cols = segmentColumns(s, segments)
  if (cols) {
    const cells = cols.map((c, i) => {
      let html = segsHtml(c)
      if (i === cols.length - 1) html += trailHtml(html)
      // The bullet rides the first column, so every item's columns still line up.
      return `<span class="ve-tcol">${i === 0 ? glyph : ''}${html}</span>`
    }).join('')
    return `<div class="ve-item ve-item-line ve-tabbed">${cells}${belowHtml}</div>`
  }
  let html = segsHtml(segments)
  html += trailHtml(html)
  if (glyph) {
    return `<div class="ve-item ve-item-line ve-bulleted">${glyph}<div class="ve-item-main">${html}${belowHtml}</div></div>`
  }
  return `<div class="ve-item ve-item-line">${html}${belowHtml}</div>`
}

/**
 * The column count of a summary section's tab stops (1 = none). Asked of the
 * summaries themselves, so it agrees with what renderSummaryInline draws.
 */
function sectionTabCols(renderKey: string, items: readonly unknown[], ctx: RenderCtx): number {
  const desc = SECTION_CATALOG[renderKey]
  if (ctx.detail !== 'summary' || !desc?.summary || desc.alwaysFull) return 1
  const cctx = htmlCtx(ctx)
  let n = 1
  for (const it of items) n = Math.max(n, desc.summary(it as AnyItem, cctx)?.tabCols ?? 1)
  return Math.min(n, 24)
}

/** The catalog context for a section, with the view's part lists. */
function htmlCtx(ctx: RenderCtx, detail?: 'tabulated'): CatalogCtx {
  return {
    locale: ctx.locale, hideDates: !!ctx.style.hide_dates, dateFormat: ctx.style.date_format,
    target: 'html', extras: ctx.style.extras, roleSep: ctx.style.role_separator, headSep: ctx.style.heading_separator, teamFormat: ctx.style.team_format, ongoing: ctx.style.ongoing_label, duration: ctx.style.duration,
    ...(detail ? { detail } : {}),
    kq: kqVisibility(ctx.style),
    itemMode: detail || ctx.detail === 'summary' ? 'summary' : 'full',
    fullParts: ctx.style.full_parts ?? undefined,
    summaryParts: ctx.style.summary_parts ?? undefined,
  }
}

/**
 * Render a summary-detail section as an aligned column grid — one column per
 * present part (title · role · org · start · end / date). The heading stays
 * OUTSIDE the grid (the grid is its own element), so it isn't pulled into a
 * column. Every value goes through escapeHtml; the grid template is a computed
 * integer count, never user data.
 */
function renderTabulatedSummary(sectionKey: string, items: unknown[], ctx: RenderCtx): string {
  const desc = SECTION_CATALOG[sectionKey]
  if (!desc?.summary) return ''
  const cctx = htmlCtx(ctx, 'tabulated')
  const summaries = items
    .map((it) => desc.summary!(it as AnyItem, cctx))
    .filter((s): s is SummaryView => !!s)
  if (!summaries.length) return ''
  const gridCols = gridColumns(summaries, ctx.style.summary_layout, ctx.style.hidden_slots)
  if (!gridCols.length) return ''
  const boldCol = new Set(gridCols.filter((c) => c.bold).map((c) => c.key))
  const cols = tabulatedColumns(gridCols.map((c) => c.key))
  // Text columns flex and wrap so no row runs past the page edge; the short
  // date columns hug their content. Computed from column KINDS only — never
  // user data — so it's safe to inline.
  const flexes = isTextColumn
  const template = cols.map((c) => (flexes(c) ? 'minmax(0, max-content)' : 'max-content')).join(' ')
  const rows = summaries
    .map((s) => {
      const map = new Map(s.parts.map((p) => [p.key, p.value]))
      const lists = new Map(s.parts.filter((p) => p.list?.length).map((p) => [p.key, p.list!]))
      const cells = cols
        .map((c) => {
          if (c === 'sep') {
            const both = !!(map.get('start') && map.get('end'))
            return `<span class="ve-tab-sep">${both ? '·' : ''}</span>`
          }
          const base = c === 'title' ? 've-tab-title' : flexes(c) ? 've-tab-text' : 've-tab-date'
          const cls = boldCol.has(c) ? `${base} ve-tab-bold` : base
          // A part may carry '\n' line breaks (Languages' Europass column).
          // Escape each line, THEN join with our own <br> — never the reverse.
          const list = ctx.style.tag_style === 'chips' ? lists.get(c) : undefined
          const cell = list ? chipsHtml(list) : escapeHtml(map.get(c) ?? '').split('\n').join('<br>')
          return `<span class="${cls}">${cell}</span>`
        })
        .join('')
      return `<div class="ve-tab-row">${cells}</div>`
    })
    .join('')
  return `<div class="ve-tab-grid" style="grid-template-columns:${template}">${rows}</div>`
}

/**
 * The HTML render adapter (roadmap A5): turns a section descriptor's data view
 * into markup. This function and renderTagsHtml are the ONLY places item data
 * becomes HTML — every interpolation below goes through escapeHtml or
 * renderRichHtml (which escapes via the same callback). Section semantics live
 * in lib/views/sectionCatalog.ts; only layout lives here.
 */
function renderItem(sectionKey: string, item: unknown, ctx: RenderCtx): string {
  const desc = SECTION_CATALOG[sectionKey]
  if (!desc) return ''
  const cctx = htmlCtx(ctx)

  if (ctx.detail === 'summary' && !desc.alwaysFull) {
    const s = desc.summary?.(item as AnyItem, cctx)
    if (!s) return ''
    return renderSummaryInline(
      s, ctx.style.summary_layout, ctx.style.hidden_slots,
      ctx.style.item_bullets ? bulletGlyph(ctx.style) : null,
      ctx.style.tag_style === 'chips',
    )
  }

  const v = desc.full?.(item as AnyItem, cctx)
  if (!v) return ''
  // An all-empty view renders as nothing in the paged and text exports; the
  // preview must agree, or it shows a section heading they will not have.
  if (isEmptyItemView(v)) return ''

  if (v.layout === 'inline') {
    const metaTxt = v.meta.filter(Boolean).join(' · ')
    // extraLines drop below the line (Languages' split Europass passport).
    const extra = v.extraLines.filter(Boolean)
      .map((l) => `<div class="ve-inline-extra">${escapeHtml(l)}</div>`).join('')
    return `<div class="ve-item ve-inline"><div><strong>${escapeHtml(v.title)}</strong>${
      metaTxt ? `${escapeHtml(headingSep(v))}${escapeHtml(metaTxt)}` : ''
    }</div>${extra}</div>`
  }

  if (v.layout === 'quote') {
    const name = attributionRuns(v)
    const linkTail = v.links.length
      ? `${name.length ? ' · ' : ''}<span class="ve-meta-inline">${linksInlineHtml(v.links)}</span>` : ''
    const quoted = quoteRich(v)
    const quoteHtml = quoted ? `<div class="ve-rec-quote">${renderRichHtml(quoted, escapeHtml)}</div>` : ''
    // An attribution after the quote is signed with a dash; one that leads
    // the item stands as its heading line, without one.
    const attrib = `${name.map((r) => (r.bold ? `<strong>${escapeHtml(r.text)}</strong>` : escapeHtml(r.text))).join('')}${linkTail}`
    return v.quoteFirst
      ? `<div class="ve-item ve-rec">${quoteHtml}<div class="ve-rec-attrib">— ${attrib}</div></div>`
      : `<div class="ve-item ve-rec"><div class="ve-rec-attrib ve-rec-lead">${attrib}</div>${quoteHtml}</div>`
  }

  // Compose the details line from the organisation meta + the (separate) date,
  // in the order the full-item layout asks for. `date` is '' when hidden.
  const { metaSegs, metaFirst } = fullItemLayout(v, ctx.style.date_position)
  const metaHtml = metaSegs
    .map((m) => (m.bold ? `<strong>${escapeHtml(m.text)}</strong>` : escapeHtml(m.text)))
    .join(' · ')
  const pointsHtml = v.points.length
    ? `<ul class="ve-points">${v.points
        .map((p) => `<li>${p.label ? `<strong>${escapeHtml(p.label)}</strong>: ` : ''}${renderRichInlineHtml(p.body, escapeHtml)}</li>`)
        .join('')}</ul>`
    : ''
  // A heading part the view un-bolded drops to the body weight in place.
  const titleHtml = !v.title ? ''
    : v.titleSegs
      ? `<h3>${v.titleSegs.map((t) => (t.bold ? escapeHtml(t.text) : `<span class="ve-light">${escapeHtml(t.text)}</span>`)).join(escapeHtml(headingSep(v)))}</h3>`
      : `<h3>${escapeHtml(v.title)}</h3>`
  const metaLine = metaHtml ? `<div class="ve-meta">${metaHtml}</div>` : ''
  // `lead-*` puts the details line above the title.
  const head = metaFirst ? `${metaLine}${titleHtml}` : `${titleHtml}${metaLine}`
  // The lead-in paragraph and the secondary lines are plain text, not rich —
  // escaped here, never passed through the rich renderer.
  let factIdx = 0
  const factHtml = (): string => {
    const segs = v.factLines?.[factIdx++] ?? []
    return segs.length
      ? `<div class="ve-meta">${segs.map((m) => (m.bold ? `<strong>${escapeHtml(m.text)}</strong>` : escapeHtml(m.text))).join(' · ')}</div>`
      : ''
  }
  const blockHtml: Record<Exclude<DrawBlock, 'facts'>, string> = {
    lead: v.plainBody ? `<div class="ve-lead">${escapeHtml(v.plainBody)}</div>` : '',
    body: v.body ? `<div class="ve-desc">${renderRichHtml(v.body, escapeHtml)}</div>` : '',
    points: pointsHtml,
    tags: renderTagsHtml(v.tags, v.tagsLabel, ctx.style),
    lines: v.extraLines.filter(Boolean).map((l) => `<div class="ve-extra">${escapeHtml(l)}</div>`).join(''),
    links: v.links.map((l) => `<div class="ve-extra">${linkHtml(l)}</div>`).join(''),
  }
  // The blocks in the order the view's part list put them.
  const inner = `${head}
        ${blockOrderOf(v).map((b) => (b === 'facts' ? factHtml() : blockHtml[b])).join('\n        ')}`
  // Bullets (default layout only): a two-column flex row places the glyph in
  // its own column so every content line aligns under the heading, not the
  // bullet. Off by default, so the plain `.ve-item` markup is unchanged.
  if (ctx.style.item_bullets) {
    return `<div class="ve-item ve-bulleted">
        <span class="ve-bullet" aria-hidden="true">${escapeHtml(bulletGlyph(ctx.style))}</span>
        <div class="ve-item-main">${inner}</div>
      </div>`
  }
  return `<div class="ve-item">
        ${inner}
      </div>`
}

/**
 * Build the per-section style classes that the global CSS targets.
 * Each section gets a unique class — `ve-sec-{key}` — so we can override
 * dividers/density without touching the global rules.
 */
function sectionStyleCss(secKey: string, resolved: ResolvedSectionStyle, baseTokens: StyleTokens): string {
  const tokens = deriveTokens(resolved)
  const spec = dividerSpec(resolved, baseTokens.accentHex)
  // 'Space only' keeps the gap and draws no rule, so the padding follows the
  // divider being ON, not the rule being visible.
  const showDivider = resolved.item_divider
  const rule = dividerRule(spec)
  // Tabulated rows are subgrid boxes (see the base .ve-tab-row rule), so the
  // SAME density (row gap + line height) and divider style apply to them too.
  const rowGap = Math.max(2, Math.round(tokens.itemGapPx / 2))
  const rowPad = showDivider ? Math.max(1, Math.round(rowGap / 2)) : 0
  return `
    .ve-sec-${secKey} .ve-item {
      margin-bottom: ${tokens.itemGapPx}px;
      padding-bottom: ${showDivider ? tokens.itemGapPx : 0}px;
      border-bottom: ${rule.border};
      line-height: ${tokens.lineHeight};
      ${rule.extra}
    }
    .ve-sec-${secKey} .ve-item:last-child { border-bottom: none; background-image: none; padding-bottom: 0; margin-bottom: 0; }
    .ve-sec-${secKey} .ve-tab-grid { row-gap: ${rowGap}px; }
    .ve-sec-${secKey} .ve-tab-row {
      line-height: ${tokens.lineHeight};
      padding-bottom: ${rowPad}px;
      border-bottom: ${rule.border};
      ${rule.extra}
    }
    .ve-sec-${secKey} .ve-tab-row:last-child { border-bottom: none; background-image: none; padding-bottom: 0; }
  `
}

/**
 * CSS for a between-items divider. The rule itself (kind, weight, width,
 * colour) comes from `dividerSpec`, which the PDF and DOCX adapters read too;
 * only the way CSS expresses it lives here. A width-limited rule can't be a
 * border, so the short one is drawn as a bottom-left background line.
 */
/** The matrix's row padding and row rule (lib/views/skillMatrix → matrixRowStyle). */
function matrixCss(resolved: ResolvedSectionStyle, tokens: StyleTokens): string {
  const { padPt, rule } = matrixRowStyle(resolved, tokens)
  const border = rule.kind === 'none' ? 'none' : `${rule.weightPt}px ${rule.kind} ${rule.colorCss}`
  return `.ve-sec-skill_matrix .ve-matrix td { padding-top: ${padPt}pt; padding-bottom: ${padPt}pt; border-bottom: ${border}; }`
}

function dividerRule(spec: DividerSpec): { border: string; extra: string } {
  if (spec.kind === 'none') return { border: 'none', extra: '' }
  if (spec.widthPt !== null) {
    return {
      border: 'none',
      extra: `background-image: linear-gradient(${spec.colorCss}, ${spec.colorCss}); background-repeat: no-repeat; background-position: left bottom; background-size: ${spec.widthPt}px ${spec.weightPt}px;`,
    }
  }
  return { border: `${spec.weightPt}px ${spec.kind} ${spec.colorCss}`, extra: '' }
}

/**
 * `fit` is the spill fit from the PDF layout (lib/views/pageBreaks), so the preview
 * and a printed page carry the same tightening the PDF does.
 */
export function buildViewHtml(
  store: ResumeStore, view: ResumeView, locale: string, globalFonts?: GlobalFonts, fit: SpillFit = NO_FIT,
): string {
  const r = store.resume
  if (!r) return '<p>No resume data</p>'

  const viewStyle = withResolvedFonts(withDefaults(view.style), globalFonts)
  const tokens = deriveTokens(viewStyle)

  const filtered = applyView(store, view)
  const lc = (ls_: LocalizedString | undefined) => resolve(ls_, locale)

  const perSectionCss: string[] = []
  const sectionsHtml = planViewSections(view)
    .map((s) => {
      if (!s.storeKey) return ''
      // Synthetic skill matrix: a table over the registry, not item markup.
      // All cell values are escaped right here — keep it that way.
      if (s.key === 'skill_matrix') {
        const resolved = withFitStep(resolveSectionStyle(viewStyle, s.sectionStyle), fit, s.key)
        const rows = skillMatrixRows(store, view, locale, { highlightedOnly: s.detail === 'summary', sort: s.sort })
        if (!rows.length) return ''
        perSectionCss.push(matrixCss(resolved, deriveTokens(resolved)))
        const heading = sectionHeadingHtml(resolved, s.key, s.icon, locale)
        const showDates = !resolved.hide_dates
        // Show the Category column only if at least one row has a category.
        const showCategory = rows.some((row) => row.category)
        const head = `<tr><th>${escapeHtml(xs('matrix_skill', locale))}</th>${showCategory ? `<th>${escapeHtml(xs('matrix_category', locale))}</th>` : ''}<th>${escapeHtml(xs('matrix_experience', locale))}</th><th>${escapeHtml(xs('matrix_proficiency', locale))}</th>${showDates ? `<th>${escapeHtml(xs('matrix_last_used', locale))}</th>` : ''}</tr>`
        const body = rows.map((row) =>
          `<tr><td>${escapeHtml(row.name)}</td>${showCategory ? `<td>${escapeHtml(row.category)}</td>` : ''}<td>${escapeHtml(fmtYears(row.years, locale))}</td><td>${escapeHtml(fmtProficiency(row.proficiency))}</td>${showDates ? `<td>${escapeHtml(fmtLastUsed(row, locale, resolved.date_format))}</td>` : ''}</tr>`,
        ).join('\n')
        return `<section class="ve-section ve-sec-skill_matrix${heading ? '' : ' ve-section-noheading'}${resolved.page_break_before ? ' ve-break' : ''}">
  ${heading}
  <table class="ve-matrix"><thead>${head}</thead><tbody>${body}</tbody></table>
</section>`
      }
      // Item source + the view's per-section sort — see lib/views/viewSectionPlan.
      const items = sectionItems(store, view, filtered, s, locale)
      if (!items.length) return ''
      const resolved = withFitStep(resolveSectionStyle(viewStyle, s.sectionStyle, renderKeyFor(s.key)), fit, s.key)
      const ctx: RenderCtx = { locale, detail: s.detail, style: resolved }
      const renderKey = renderKeyFor(s.key)
      const desc = SECTION_CATALOG[renderKey]
      // Tabulation only applies to the one-line summary layout (never full or
      // always-full sections like spoken languages).
      const tabulated = resolved.tabulate && s.detail === 'summary' && !!desc?.summary && !desc?.alwaysFull
      // Per-section density/divider CSS applies to BOTH the regular item list and
      // the tabulated grid (the rules target `.ve-item` and `.ve-tab-row`).
      perSectionCss.push(sectionStyleCss(s.key, resolved, tokens))
      const tabCols = tabulated ? 1 : sectionTabCols(renderKey, items, ctx)
      // A summary line with tab stops is a row of the section's own grid: the
      // columns before the last size to their widest entry, the last takes
      // what is left. `tabCols` is a bounded integer from the code, not data.
      const itemList = (list: unknown[]): string => {
        const lines = list.map((item) => renderItem(renderKey, item, ctx)).filter(Boolean).join('\n')
        return tabCols > 1 && lines
          ? `<div class="ve-tabstops" style="grid-template-columns:repeat(${tabCols - 1}, max-content) minmax(0, 1fr)">${lines}</div>`
          : lines
      }
      // Plain summary items can flow into 2–3 side-by-side columns
      // (lib/views/itemLayout → columnChunks; the count is normalised to 1–3).
      const sumCols = s.detail === 'summary' && !tabulated && !!desc?.summary && !desc?.alwaysFull
        ? resolved.summary_columns : 1
      const itemsHtml = tabulated
        ? renderTabulatedSummary(renderKey, items, ctx)
        : sumCols > 1
          ? (() => {
              const cols = columnChunks(items, sumCols).map(itemList)
              return cols.some(Boolean)
                ? `<div class="ve-sumcols" style="grid-template-columns:repeat(${cols.length}, minmax(0, 1fr))">${cols.map((c) => `<div class="ve-sumcol">${c}</div>`).join('')}</div>`
                : ''
            })()
          : itemList(items)
      if (!itemsHtml) return ''
      // s.label is a hardcoded constant from SECTIONS; the custom heading is
      // untrusted view config. Both go through escapeHtml here.
      const note = sectionNote(resolved, locale)
      const heading = sectionHeadingHtml(resolved, s.key, s.icon, locale, note)
      // The section's top spacing normally rides on the <h2>'s margin-top. With
      // the heading hidden there is no <h2>, so tag the section to carry that
      // top margin itself — otherwise it butts up against the previous section.
      const noHeading = heading ? '' : ' ve-section-noheading'
      const brk = resolved.page_break_before ? ' ve-break' : ''
      return `<section class="ve-section ve-sec-${s.key}${noHeading}${brk}">
  ${heading}${sectionNoteHtml(note, 'below')}
  ${itemsHtml}${sectionNoteHtml(note, 'after')}
</section>`
    })
    .filter(Boolean)
    .join('\n')

  // The intro is a plain-text field, but its newlines have to mean the same
  // thing as a description's — paragraphs, one-and-a-half lines apart.
  const intro = viewIntroParagraphs(store, view, locale)
    .map((p) => `<p>${escapeHtml(p)}</p>`).join('')

  // ── Header (configurable identity block) ──────────────────────────────────
  const header = withHeaderDefaults(view.header)
  const footer = withFooterDefaults(view.footer)

  const photoSrc = header.photo_override ?? r.profile_photo ?? null
  const logoSrc = header.logo_override ?? r.company_logo ?? null
  const showPhoto = header.photo_placement !== 'none' && isDataImage(photoSrc)
  const showLogo = header.logo_placement !== 'none' && isDataImage(logoSrc)

  const nameSizePt = header.name_style.size_pt ?? tokens.h1Pt
  const titleSizePt = header.title_style.size_pt ?? tokens.smallFontSizePt + 1
  const nameStyleCss = `font-family:${resolveFontCss(header.name_style.font, tokens.bodyFontId)};font-size:${nameSizePt}pt;`
  const titleStyleCss = `font-family:${resolveFontCss(header.title_style.font, tokens.bodyFontId)};font-size:${titleSizePt}pt;`

  const lines = buildHeaderLines(header, r, store, locale)
  const sep = escapeHtml(header.separator)
  const contactHtml = lines
    .map((line) => {
      const segs = line
        .map((s) => `${s.label ? `<span class="ve-hlabel">${escapeHtml(s.label)}</span>` : ''}${escapeHtml(s.value)}`)
        .join(`<span class="ve-hsep">${sep}</span>`)
      return `<div class="ve-hline">${segs}</div>`
    })
    .join('\n')

  // Title/headline resolution: the view's explicit override wins, else the
  // selected profile's tag line (the per-view default), else the resume's
  // legacy master title (kept only as a final fallback for imported data).
  const titleText = escapeHtml(viewTitle(store, view, locale))
  // photo_shape is sanitised by withHeaderDefaults — only ever 'square' /
  // 'rounded' / 'circle' here, so it's safe to interpolate as a class name.
  const photoImg = showPhoto
    ? `<img class="ve-photo ve-photo-shape-${header.photo_shape}" src="${escapeHtml(photoSrc!)}" alt="">`
    : ''
  const nameTitleHtml = `<h1 class="ve-name" style="${nameStyleCss}">${escapeHtml(r.full_name)}</h1>
    ${titleText ? `<div class="ve-header-title" style="${titleStyleCss}">${titleText}</div>` : ''}`
  const contactBlockHtml = contactHtml ? `<div class="ve-header-contact">${contactHtml}</div>` : ''
  // "…_of_name" placements sit the photo beside the NAME+TITLE only, with the
  // contact details on their own full-width row below.
  const photoBesideName = header.photo_placement === 'left_of_name' || header.photo_placement === 'right_of_name'
  let headerInner: string
  if (photoBesideName) {
    headerInner = `<div class="ve-nametitle-row">${photoImg}<div class="ve-identity">${nameTitleHtml}</div></div>${contactBlockHtml}`
  } else {
    const identityHtml = `<div class="ve-identity">${nameTitleHtml}${contactBlockHtml}</div>`
    headerInner = header.photo_placement === 'below'
      ? `${identityHtml}${photoImg}`
      : `${photoImg}${identityHtml}`
  }
  const logoHtml = showLogo
    ? `<div class="ve-logo-banner ve-logo-${header.logo_placement}"><img class="ve-logo" src="${escapeHtml(logoSrc!)}" alt=""></div>`
    : ''

  // ── Footer (closing visual) ───────────────────────────────────────────────
  // Compose from the PLAIN values, then escape each finished line — the
  // placement joins with our own separators, so escaping last would mangle
  // them and escaping the parts first would double-escape.
  const footLines = footerLines(
    footer,
    buildCopyrightLine(footer, r, new Date().getFullYear(), locale),
    lc(footer.note),
  )
  const footerText = footLines.map((l) => `<div class="ve-copyright">${escapeHtml(l)}</div>`).join('')
  const showFooter = footer.separator !== 'none' || !!footLines.length
  const footerHtml = showFooter
    ? `<footer class="ve-footer ve-footer-${footer.separator}">${footerText}</footer>`
    : ''

  // Restrictive CSP: blocks any script execution inside the generated document
  // (defence in depth — the escape-at-render above is the primary defence).
  // Both consumers tolerate it: the preview iframe/pop-out never needs to run
  // scripts, and printing from the pop-out is browser chrome, not page script.
  const csp = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    // Fonts are self-hosted (/fonts/*). 'self' resolves to the app origin in
    // every context this document renders in: the srcdoc preview iframe and
    // the about:blank print/pop-out windows all inherit the opener's origin.
    "font-src 'self'",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')

  return `<!DOCTYPE html>
<html lang="${escapeHtml(bcp47(locale))}">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <title>${escapeHtml(view.name)} — ${escapeHtml(r.full_name)}</title>
  <style>
    /* Self-hosted brand fonts — same files the app shell uses. */
    @font-face { font-family: 'Open Sans Condensed'; font-style: normal; font-weight: 300; font-display: swap;
      src: url('/fonts/open-sans-condensed-300-latin.woff2') format('woff2');
      unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
    @font-face { font-family: 'Open Sans Condensed'; font-style: normal; font-weight: 300; font-display: swap;
      src: url('/fonts/open-sans-condensed-300-latin-ext.woff2') format('woff2');
      unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF; }
    @font-face { font-family: 'Ubuntu'; font-style: normal; font-weight: 400; font-display: swap;
      src: url('/fonts/ubuntu-400-latin.woff2') format('woff2');
      unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
    @font-face { font-family: 'Ubuntu'; font-style: normal; font-weight: 400; font-display: swap;
      src: url('/fonts/ubuntu-400-latin-ext.woff2') format('woff2');
      unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF; }
    @font-face { font-family: 'Ubuntu'; font-style: normal; font-weight: 500; font-display: swap;
      src: url('/fonts/ubuntu-500-latin.woff2') format('woff2');
      unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
    @font-face { font-family: 'Ubuntu'; font-style: normal; font-weight: 500; font-display: swap;
      src: url('/fonts/ubuntu-500-latin-ext.woff2') format('woff2');
      unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: ${tokens.bodyFontCss}; font-size: ${tokens.bodyFontSizePt}pt; color: #111111; line-height: ${tokens.lineHeight};
           padding: ${tokens.pagePadCss}; max-width: 820px; margin: 0 auto; }
    h1  { font-family: ${tokens.headingFontCss}; font-weight: 300; font-size: ${tokens.h1Pt}pt;
           color: ${tokens.headingCss}; margin-bottom: 4px; }
    h2  { font-family: ${tokens.headingFontCss}; font-weight: 300; font-size: ${tokens.h2Pt}pt;
           color: ${tokens.headingCss}; border-bottom: 1.5px solid ${tokens.accentCss}33; padding-bottom: 5px;
           margin: ${tokens.itemGapPx * 2}px 0 ${tokens.sectionHeadingAfterPx}px; }
    h3  { font-size: ${tokens.h3Pt}pt; font-weight: 600; color: ${tokens.headingCss}; margin-bottom: 3px; }
    /* Optional section icon before the heading — sized to the text, coloured
       with the accent (icons/underline share the accent colour). */
    .ve-sec-icon { width: 1em; height: 1em; vertical-align: -0.13em; margin-right: 0.42em; color: ${tokens.accentCss}; }
    .ve-header-title  { color: #374151; margin: 3px 0 8px; }
    .ve-header-contact { font-size: ${tokens.metaFontSizePt}pt; color: #6B7280; }
    .ve-hline { margin: 1px 0; }
    .ve-hlabel { color: #9097A1; }
    .ve-hsep { color: #C2C7CE; padding: 0 2px; }
    /* Logo banner */
    .ve-logo-banner { margin-bottom: 10px; display: flex; }
    .ve-logo-banner.ve-logo-left { justify-content: flex-start; }
    .ve-logo-banner.ve-logo-center { justify-content: center; }
    .ve-logo-banner.ve-logo-right { justify-content: flex-end; }
    .ve-logo { max-height: 52px; max-width: 240px; width: auto; height: auto; object-fit: contain; }
    /* Identity + photo layout */
    .ve-header { margin-bottom: 6px; }
    .ve-header.ve-photo-left  { display: flex; gap: 18px; align-items: flex-start; }
    .ve-header.ve-photo-right { display: flex; gap: 18px; align-items: flex-start; flex-direction: row-reverse; }
    .ve-header.ve-photo-above { display: flex; gap: 12px; flex-direction: column; align-items: flex-start; }
    .ve-header.ve-photo-below { display: flex; gap: 12px; flex-direction: column; align-items: flex-start; }
    /* Photo beside the name+title only — contact details full-width below. */
    .ve-header.ve-photo-left_of_name, .ve-header.ve-photo-right_of_name { display: block; }
    .ve-photo-left_of_name .ve-nametitle-row,
    .ve-photo-right_of_name .ve-nametitle-row { display: flex; gap: 18px; align-items: center; margin-bottom: 6px; }
    .ve-photo-right_of_name .ve-nametitle-row { flex-direction: row-reverse; }
    .ve-identity { min-width: 0; }
    .ve-photo {
      width: 112px; height: 112px; object-fit: cover;
      flex-shrink: 0; border: 1px solid ${tokens.accentCss}22;
    }
    /* Profile photo shape — picked per view (square / rounded / circle). */
    .ve-photo-shape-square  { border-radius: 0; }
    .ve-photo-shape-rounded { border-radius: 18px; }
    .ve-photo-shape-circle  { border-radius: 50%; }
    /* Footer */
    .ve-footer { margin-top: 28px; padding-top: 12px; }
    .ve-footer-line   { border-top: 1px solid ${tokens.accentCss}66; }
    .ve-footer-double { border-top: 3px double ${tokens.accentCss}88; }
    .ve-footer-dotted { border-top: 2px dotted ${tokens.accentCss}66; }
    .ve-footer-dashed { border-top: 2px dashed ${tokens.accentCss}66; }
    .ve-footer-thick  { border-top: 3px solid ${tokens.accentCss}; }
    .ve-copyright { text-align: center; font-size: ${tokens.metaFontSizePt}pt; color: #9097A1; margin-top: 8px; }
    /* Intro reads like the profile/summary prose — same body size and colour,
       no callout box — so a view's introduction and its professional summary
       share one look and feel. */
    .ve-intro { margin: 14px 0 18px; font-size: ${tokens.bodyFontSizePt}pt;
                line-height: ${tokens.lineHeight}; color: #1f2937; }
    .ve-section { margin-bottom: 8px; }
    /* Heading hidden → the section carries the top margin the <h2> would have,
       so it doesn't crowd the previous section (margin collapses like the h2). */
    .ve-section-noheading { margin-top: ${tokens.itemGapPx * 2}px; }
    /* Section note: a quiet line of the section's own, below the heading or
       after the items; beside the heading it rides on the <h2>'s line. */
    .ve-sec-note { font-family: ${tokens.bodyFontCss}; font-size: ${tokens.metaFontSizePt}pt; font-weight: 400;
                   font-style: italic; color: #6B7280; margin: 0 0 ${tokens.itemGapPx}px; }
    .ve-sec-note-after { margin: ${tokens.itemGapPx}px 0 0; }
    h2 .ve-sec-note-beside { margin: 0 0 0 0.75em; }
    .ve-item { margin-bottom: ${tokens.itemGapPx}px; padding-bottom: ${tokens.itemGapPx}px; border-bottom: 1px solid ${tokens.accentCss}1A; }
    /* Item bullets (opt-in): the glyph sits in its own column and the content
       column carries everything else, so every wrapped line aligns under the
       heading rather than under the bullet (a hanging indent). */
    .ve-item.ve-bulleted { display: flex; gap: 0.5em; }
    .ve-bullet { flex: 0 0 auto; color: ${tokens.headingCss}; font-weight: 600; line-height: ${tokens.h3Pt}pt; }
    /* On a summary line the glyph sits on the line's own baseline. */
    .ve-bullet-line { line-height: inherit; }
    .ve-tcol > .ve-bullet-line { margin-right: 0.5em; }
    .ve-item-main { flex: 1 1 auto; min-width: 0; }
    /* Tabulated summary: an aligned column grid holding just the item rows (the
       section heading stays outside it). Each part — title, role, org, start,
       (separator,) end — lands in its own column, sized to the widest entry.
       The grid is capped at the page width; the title column is the flexible one
       (minmax 0), so a very long title wraps instead of pushing the row past the
       page edge. */
    .ve-tab-grid { display: grid; column-gap: 12px; row-gap: ${Math.max(2, Math.round(tokens.itemGapPx / 2))}px;
                   font-size: ${tokens.smallFontSizePt}pt; margin-top: 2px; max-width: 100%; }
    /* Each row is a subgrid box spanning all columns, so it stays column-aligned
       AND can carry a per-section divider + density padding (unlike display:contents). */
    .ve-tab-row { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: baseline; }
    /* Text columns wrap (min-width:0) so a long title/employer stays on the
       page; the short date columns never wrap. */
    .ve-tab-title { min-width: 0; overflow-wrap: anywhere; }
    .ve-tab-bold { font-weight: 600; }
    .ve-tab-text { color: #4B5563; min-width: 0; overflow-wrap: anywhere; }
    .ve-tab-date { color: #4B5563; white-space: nowrap; }
    /* Date-range separator gets its own narrow column so the marks line up.
       Negative side margins pull the from/to dates tight around the dot (like
       the summary view), independent of the density's column gap. */
    .ve-tab-sep { color: #9CA3AF; text-align: center; white-space: nowrap; margin: 0 -8px; }
    .ve-item:last-child { border-bottom: none; margin-bottom: 0; padding-bottom: 0; }
    /* Tab stops in a summary line: the section's lines share one grid, each a
       subgrid row, so a column starts at the same place in every item. */
    .ve-tabstops { display: grid; column-gap: ${TAB_GAP_EM}em; }
    .ve-sumcols { display: grid; column-gap: ${SUMMARY_COLUMN_GAP_EM}em; align-items: start; }
    .ve-sumcol { min-width: 0; }
    .ve-tabstops > .ve-tabbed { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: baseline; }
    .ve-tcol { white-space: nowrap; }
    .ve-tcol:last-of-type { white-space: normal; min-width: 0; overflow-wrap: anywhere; }
    .ve-tabbed > .ve-summary-short-below { grid-column: 1 / -1; }
    .ve-item-line { padding-bottom: 0; border-bottom: none; margin-bottom: 4px; font-size: ${tokens.smallFontSizePt}pt; }
    .ve-summary-short { color: #6B7280; }
    .ve-summary-short-below { margin-top: 1px; font-size: ${tokens.metaFontSizePt}pt; }
    .ve-meta-inline { color: #6B7280; }
    .ve-light { font-weight: 400; }
    .ve-link { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
    /* Languages' FULL mode: one line per language (its Europass passport may
       drop onto lines below it, so these can't flow side by side). */
    .ve-inline { display: block; }
    .ve-inline-extra { font-size: ${tokens.metaFontSizePt}pt; color: #6B7280; margin-left: 12px; }
    /* Languages' SUMMARY mode: the compact scan line — every language flows
       side by side and wraps. Scoped to the section; every other section's
       summary stays one item per line. */
    .ve-sec-spoken_languages .ve-item-line { display: inline-block; margin-right: 20px; }
    .ve-sec-spoken_languages .ve-item-line:last-child { margin-right: 0; }
    .ve-meta { font-size: ${tokens.metaFontSizePt}pt; color: #6B7280; margin: 2px 0 5px; }
    .ve-desc { font-size: ${tokens.smallFontSizePt}pt; color: #374151; margin-top: 5px; }
    .ve-lead { font-size: ${tokens.smallFontSizePt}pt; color: #374151; margin-top: 5px; }
    .ve-extra { font-size: ${tokens.metaFontSizePt}pt; color: #6B7280; margin-top: 3px; }
    .ve-desc ul, .ve-desc ol { margin: ${tokens.paraGapEm}em 0 ${tokens.paraGapEm}em 18px; }
    .ve-desc li { margin-bottom: 2px; }
    /* ONE paragraph gap for every prose block, whatever the field or the
       target: half a line of air, so paragraphs sit 1.5 lines apart. The em
       unit keeps it proportional to each block's own font size. */
    .ve-intro p, .ve-desc p, .ve-rec-quote p, .ve-points li p {
      margin: 0 0 ${tokens.paraGapEm}em;
    }
    .ve-intro p:last-child, .ve-desc p:last-child,
    .ve-rec-quote p:last-child, .ve-points li p:last-child { margin-bottom: 0; }
    .ve-points { margin: 8px 0 0 18px; font-size: ${tokens.smallFontSizePt}pt; color: #374151; }
    .ve-points li { margin-bottom: 3px; }
    .ve-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 7px; }
    .ve-tags.ve-tags-run { display: inline-flex; margin-top: 0; vertical-align: baseline; }
    .ve-tag { background: ${tokens.accentCss}14; color: ${tokens.accentCss}; font-size: ${tokens.metaFontSizePt}pt;
              padding: 2px 8px; border-radius: 10px; }
    .ve-tags-inline { font-style: italic; color: #6B7280; font-size: ${tokens.metaFontSizePt}pt; margin-top: 6px; }
    .ve-rec-quote { font-style: italic; color: #374151; font-size: ${tokens.smallFontSizePt}pt;
                    border-left: 3px solid ${tokens.accentCss}33; padding-left: 12px; }
    .ve-rec-attrib { font-size: ${tokens.metaFontSizePt}pt; color: #6B7280; margin-top: 5px; padding-left: 12px; }
    .ve-rec-attrib.ve-rec-lead { margin: 0 0 5px; }
    .ve-matrix { width: 100%; border-collapse: collapse; font-size: ${tokens.smallFontSizePt}pt; }
    .ve-matrix th { text-align: left; color: ${tokens.accentCss}; font-weight: 600;
                    border-bottom: 1.5px solid ${tokens.accentCss}55; padding: 3px 10px 3px 0; }
    .ve-matrix td { border-bottom: 1px solid ${tokens.accentCss}1A; padding: 3px 10px 3px 0; color: #374151; }
    .ve-matrix tr:last-child td { border-bottom: none; }
    ${perSectionCss.join('\n')}
    /* A section that starts on a new page: a real break in print, and a
       dashed rule on screen so the preview shows where the page turns. */
    .ve-break { break-before: page; }
    @media screen {
      .ve-break { border-top: 1px dashed ${tokens.accentCss}66; margin-top: ${tokens.itemGapPx * 2}px; padding-top: 2px; }
    }
    @media print {
      body { padding: 0; }
      .ve-item { break-inside: avoid; }
      h2 { break-before: auto; }
    }
  </style>
</head>
<body>
  ${logoHtml}
  <div class="ve-header${showPhoto ? ` ve-photo-${header.photo_placement}` : ''}">
    ${headerInner}
  </div>

  ${intro ? `<div class="ve-intro">${intro}</div>` : ''}

  ${sectionsHtml}

  ${footerHtml}
</body>
</html>`
}
