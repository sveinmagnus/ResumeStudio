/**
 * The HTML render path: a Resume View as one HTML document, for the live
 * preview, the pop-out window, print and the standalone .html export.
 *
 * SECURITY-CRITICAL: built by string concatenation, so every interpolated
 * value goes through escapeHtml (or renderRichHtml for rich text). See the
 * security-review skill.
 */
import type { ResumeStore, ResumeView, LocalizedString } from '../../../shared/types'
import { localizedSectionHeading } from '../core/sections'
import { resolve, bcp47 } from '../core/locales'
import { type ItemView, type ItemRow, type SummaryView, type SummaryRow, type ItemLink, type LinkLine, type TextRun } from '../views/sectionCatalog'
import {
  headingSep,
  tabulatedColumns, columnChunks, SUMMARY_COLUMN_GAP_EM, fullItemLayout, orderedSegments, orderedColumns, isTextColumn, blockOrderOf,
  segmentColumns, TAB_GAP_EM, attributionRuns, summaryRows, lineView, joinedRuns,
  type DrawBlock, type SummarySegment,
} from '../views/itemLayout'
import { matrixCells, matrixRowStyle } from '../views/skillMatrix'
import { renderRichHtml, renderRichInlineHtml } from '../core/richText'
import { NO_FIT, type SpillFit } from '../views/pageBreaks'
import { deriveTokens, sectionHeadingText, sectionNote, type SectionNote, NOTE_SPACE_SCALE, stepPt, bulletGlyph, withDefaults, withResolvedFonts, resolveFontCss, dividerSpec, type ResolvedSectionStyle, type StyleTokens, type DividerSpec } from '../views/viewStyle'
import type { GlobalFonts } from '../views/fonts'
import { SECTION_ICON_INNER } from '../../generated/sectionIcons'
import { withHeaderDefaults, withFooterDefaults, buildHeaderLines, buildCopyrightLine, footerLines } from '../views/viewHeader'
import { planViewSections } from '../views/viewSectionPlan'
import { planSectionBody, unhandledBody, type SectionBody } from '../views/sectionBody'
import { quoteRich, DEFAULT_GROUP_SIZE, SUMMARY_GROUP_SIZE, type PartLayout } from '../views/itemParts'
import { lookup } from '../../../shared/lookup'
import { escapeHtml } from '../../../shared/plainText'
import { SECTION_ANCHOR_ATTR, ITEM_ANCHOR_ATTR } from '../views/previewJump'
import { applyView, viewTitle, viewIntroParagraphs } from '../views/viewFilter'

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
    ? `<span class="${noteClass(note)} ve-sec-note-beside">${escapeHtml(note.text)}</span>`
    : ''
  return `<h2>${icon}${text}${aside}</h2>`
}

/** The note's classes: its emphasis and, on a line of its own, its alignment. */
function noteClass(note: SectionNote): string {
  return ['ve-sec-note', note.bold ? 've-b' : '', note.italic ? '' : 've-upright',
    note.position !== 'beside' && note.align !== 'left' ? `ve-al-${note.align}` : ''].filter(Boolean).join(' ')
}

/** A section note placed below the heading or after the items; '' elsewhere. */
function sectionNoteHtml(note: SectionNote | null, position: 'below' | 'after'): string {
  if (note?.position !== position) return ''
  return `<p class="${noteClass(note)}${position === 'after' ? ' ve-sec-note-after' : ''}">${escapeHtml(note.text)}</p>`
}

/** Mark an item's outer element with its id, for the editor's preview jump. */
function withItemAnchor(html: string, id: string | undefined): string {
  const end = html.startsWith('<div ') ? html.indexOf('>') : -1
  return id && end > 0 ? `${html.slice(0, end)} ${ITEM_ANCHOR_ATTR}="${escapeHtml(id)}"${html.slice(end)}` : html
}

/** An item's link line: the view's lead-in, then the link, each with its own emphasis. */
function linkLineHtml(l: ItemLink, line: LinkLine | undefined): string {
  const lead = line?.lead
    ? `<span class="ve-link-lead${lookCls({ bold: !!line.leadBold, italic: line.leadItalic })}">${escapeHtml(line.lead)}</span> `
    : ''
  return `<div class="ve-extra ve-linkline${lookCls(line)}">${lead}${linkHtml(l)}</div>`
}

// ─── HTML export ─────────────────────────────────────────────────────────────

/**
 * The one HTML escaper (shared/plainText), re-exported for the render path's
 * callers. Every value buildViewHtml prints from CV data goes through it — or
 * through renderRichHtml, which escapes with it.
 */
export { escapeHtml }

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


/**
 * Skills are either chips (default) or an inline comma list behind an italic
 * label, as the paged exports print it.
 * `names` are plain text from the catalog; escaping happens here.
 *
 * The INLINE form carries the label, the chips do not. A chip is a visual
 * affordance — the reader can see those words are tags — but an inline comma
 * list is just a run of words, exactly like the linear exports, and there it
 * needs something saying what they are. Dropping the label from the inline
 * form left the preview showing "Go, Kubernetes" while the same view's PDF
 * said "Skills: Go, Kubernetes".
 */
function renderTagsHtml(names: string[], label: string, style: ResolvedSectionStyle, look = ''): string {
  if (!names.length) return ''
  if (style.tag_style === 'inline') {
    const lead = label ? `<span class="ve-tags-label">${escapeHtml(label)}</span>` : ''
    return `<div class="ve-tags-inline${look}">${lead}${escapeHtml(names.join(', '))}</div>`
  }
  return `<div class="ve-tags${look}">${names.map((n) => `<span class="ve-tag">${escapeHtml(n)}</span>`).join('')}</div>`
}

// ─── Summary item layout (ordering + tabulation) ───────────────────────
// The segment order and the tabulation columns come from lib/views/itemLayout,
// which every adapter shares; only the markup below is the HTML adapter's own.

/**
 * A link as HTML. `href` already passed safeUrl.exportHref (http(s) only), and
 * both halves are still escaped here: the adapter owns the escape boundary.
 */
function linkHtml(l: ItemLink): string {
  return `<a class="ve-link" href="${escapeHtml(l.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l.text)}</a>`
}

function linksInlineHtml(links: readonly ItemLink[], line?: LinkLine): string {
  if (!line || (!line.lead && !line.bold && !line.italic)) return links.map(linkHtml).join(' · ')
  const lead = line.lead
    ? `<span class="ve-link-lead${lookCls({ bold: !!line.leadBold, italic: line.leadItalic })}">${escapeHtml(line.lead)}</span> `
    : ''
  return links.map((l) => `<span class="ve-linkline${lookCls(line)}">${lead}${linkHtml(l)}</span>`).join(' · ')
}

/** A run of text, escaped, in bold and/or italics when it is. */
function runHtml(r: TextRun): string {
  const t = r.italic ? `<em>${escapeHtml(r.text)}</em>` : escapeHtml(r.text)
  return r.bold ? `<strong>${t}</strong>` : t
}

/**
 * Runs joined with `sep`. When every run is italic the whole line is, joiners
 * included, as the paged exports set a line of facts; otherwise each run
 * carries its own.
 */
function lineHtml(line: readonly TextRun[], sep: string): string {
  if (line.length && line.every((r) => r.italic)) {
    return `<em>${line.map((r) => runHtml({ text: r.text, bold: r.bold })).join(escapeHtml(sep))}</em>`
  }
  return line.map(runHtml).join(escapeHtml(sep))
}

/** The view's emphasis on a block, as classes (' ve-b ve-i'), or ''. */
const lookCls = (look: { bold: boolean; italic?: boolean } | null | undefined): string =>
  `${look?.bold ? ' ve-b' : ''}${look?.italic ? ' ve-i' : ''}`

/** A tag list as chips — the full item's `.ve-tag` look, inline in a line or a cell. */
function chipsHtml(list: readonly string[]): string {
  return `<span class="ve-tags ve-tags-run">${list.map((n) => `<span class="ve-tag">${escapeHtml(n)}</span>`).join('')}</span>`
}

/** A summary's heading line, and the lines of its other groups, in the view's group order. */
function renderSummaryInline(s: SummaryView, bullet: string | null = null, chips = false): string {
  const rows = summaryRows(s)
  if (!rows.length) return ''
  const segsHtml = (segs: readonly SummarySegment[]) => segs
    .map((g) => {
      if (chips && g.list) return `${escapeHtml(g.joiner)}${chipsHtml(g.list)}`
      const cls = g.anchor ? '' : ` class="${g.trail ? 've-summary-short' : 've-meta-inline'}"`
      const tag = g.bold ? 'strong' : 'span'
      const text = g.italic ? `<em>${escapeHtml(g.text)}</em>` : escapeHtml(g.text)
      return `${escapeHtml(g.joiner)}<${tag}${cls}>${text}</${tag}>`
    })
    .join('')
  const textHtml = (r: Extract<SummaryRow, { kind: 'text' }>) =>
    `<div class="${r.group === 'content' ? 've-sum-content ' : ''}ve-summary-short ve-summary-short-below">${joinedRuns(r.segs, r.sep).map(runHtml).join('')}</div>`
  const glyph = bullet ? `<span class="ve-bullet ve-bullet-line" aria-hidden="true">${escapeHtml(bullet)}</span>` : ''
  // Tab stops: one cell per column, laid into the section's grid (see
  // `.ve-tabstops`), so every item's columns start at the same place. Any
  // other line spans the grid.
  if ((s.tabCols ?? 1) > 1) {
    let mark = glyph
    const bulleted = (html: string) => { const out = `${mark}${html}`; mark = ''; return out }
    const inner = rows.map((r) => {
      if (r.kind === 'text') return textHtml(r)
      const v = lineView(s, r)
      const cols = segmentColumns(v, orderedSegments(v))
      if (!cols) return `<div class="ve-sum-line">${bulleted(segsHtml(orderedSegments(v)))}</div>`
      return cols.map((c, i) => `<span class="ve-tcol">${i === 0 ? bulleted(segsHtml(c)) : segsHtml(c)}</span>`).join('')
    }).join('')
    return `<div class="ve-item ve-item-line ve-tabbed">${inner}</div>`
  }
  const html = rows.map((r, i) => r.kind === 'text' ? textHtml(r)
    : `${i && rows[i - 1].kind === 'line' ? '<br>' : ''}${segsHtml(orderedSegments(lineView(s, r)))}`).join('')
  if (glyph) {
    return `<div class="ve-item ve-item-line ve-bulleted">${glyph}<div class="ve-item-main">${html}</div></div>`
  }
  return `<div class="ve-item ve-item-line">${html}</div>`
}

/**
 * The column count of a summary-line section's tab stops (1 = none). Asked of
 * the summaries themselves, so it agrees with what renderSummaryInline draws.
 */
function sectionTabCols(lines: readonly SummaryView[]): number {
  let n = 1
  for (const l of lines) n = Math.max(n, l.tabCols ?? 1)
  return Math.min(n, 24)
}

/**
 * Render a summary-detail section as an aligned column grid — one column per
 * present part (title · role · org · start · end / date). The heading stays
 * OUTSIDE the grid (the grid is its own element), so it isn't pulled into a
 * column. Every value goes through escapeHtml; the grid template is a computed
 * integer count, never user data.
 */
function renderTabulatedSummary(summaries: readonly SummaryView[], style: ResolvedSectionStyle): string {
  if (!summaries.length) return ''
  const gridCols = orderedColumns(summaries)
  if (!gridCols.length) return ''
  const boldCol = new Set(gridCols.filter((c) => c.bold).map((c) => c.key))
  const italicCol = new Set(gridCols.filter((c) => c.italic).map((c) => c.key))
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
          const cls = `${base}${boldCol.has(c) ? ' ve-tab-bold' : ''}${italicCol.has(c) ? ' ve-i' : ''}`
          // A part may carry '\n' line breaks (Languages' Europass column).
          // Escape each line, THEN join with our own <br> — never the reverse.
          const list = style.tag_style === 'chips' ? lists.get(c) : undefined
          const cell = list ? chipsHtml(list) : escapeHtml(map.get(c) ?? '').split('\n').join('<br>')
          return `<span class="${cls}">${cell}</span>`
        })
        .join('')
      return withItemAnchor(`<div class="ve-tab-row">${cells}</div>`, s.itemId)
    })
    .join('')
  return `<div class="ve-tab-grid" style="grid-template-columns:${template}">${rows}</div>`
}

/**
 * The HTML render adapter: turns a section descriptor's data view
 * into markup. This function and renderTagsHtml are the ONLY places item data
 * becomes HTML — every interpolation below goes through escapeHtml or
 * renderRichHtml (which escapes via the same callback). Section semantics live
 * in lib/views/sectionCatalog.ts; only layout lives here.
 */
function renderFullItem(v: ItemView, style: ResolvedSectionStyle): string {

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
      ? `${name.length ? ' · ' : ''}<span class="ve-meta-inline">${linksInlineHtml(v.links, v.linkLine)}</span>` : ''
    const quoted = quoteRich(v)
    const quoteHtml = quoted ? `<div class="ve-rec-quote">${renderRichHtml(quoted, escapeHtml)}</div>` : ''
    // An attribution after the quote is signed with a dash; one that leads
    // the item stands as its heading line, without one.
    const attrib = `${name.map(runHtml).join('')}${linkTail}`
    return v.quoteFirst
      ? `<div class="ve-item ve-rec">${quoteHtml}<div class="ve-rec-attrib">— ${attrib}</div></div>`
      : `<div class="ve-item ve-rec"><div class="ve-rec-attrib ve-rec-lead">${attrib}</div>${quoteHtml}</div>`
  }

  // Compose the details line from the organisation meta + the (separate) date,
  // in the order the full-item layout asks for. `date` is '' when hidden.
  const { metaSegs, metaFirst } = fullItemLayout(v)
  const metaHtml = metaSegs.map(runHtml).join(' · ')
  const pointsHtml = v.points.length
    ? `${v.pointsLead ? `<div class="ve-points-lead${lookCls(v.pointsLead)}">${escapeHtml(v.pointsLead.text)}</div>` : ''}<ul class="ve-points${lookCls(v.blockLook?.points)}">${v.points
        .map((p) => `<li>${p.label ? `<strong>${escapeHtml(p.label)}</strong>: ` : ''}${renderRichInlineHtml(p.body, escapeHtml)}</li>`)
        .join('')}</ul>`
    : ''
  // A heading part the view un-bolded drops to the body weight in place.
  const titleHtml = !v.title ? ''
    : v.titleSegs
      ? `<h3>${v.titleSegs.map(headingRunHtml).join(escapeHtml(headingSep(v)))}</h3>`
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
      ? `<div class="ve-meta">${lineHtml(segs, ' · ')}</div>`
      : ''
  }
  const linesHtml = (from: number, to: number): string => v.extraLines
    .map((l, i) => (l && i >= from && i < to ? `<div class="ve-extra${lookCls(v.lineLooks?.[i])}">${escapeHtml(l)}</div>` : '')).join('')
  const blockHtml: Record<Exclude<DrawBlock, 'facts'>, string> = {
    lead: v.plainBody ? `<div class="ve-lead${lookCls(v.blockLook?.lead)}">${escapeHtml(v.plainBody)}</div>` : '',
    body: v.body ? `<div class="ve-desc">${renderRichHtml(v.body, escapeHtml)}</div>` : '',
    points: pointsHtml,
    tags: renderTagsHtml(v.tags, v.tagsLabel, style, lookCls(v.blockLook?.tags)),
    lines: linesHtml(0, v.extraLines.length),
    links: v.links.map((l) => linkLineHtml(l, v.linkLine)).join(''),
  }
  // Grouped items draw their rows; the others keep the heading / details /
  // blocks order the view's part list put them in.
  const inner = v.rows ? rowsHtml(v.rows, blockHtml, linesHtml) : `${head}
        ${blockOrderOf(v).map((b) => (b === 'facts' ? factHtml() : blockHtml[b])).join('\n        ')}`
  // Bullets (default layout only): a two-column flex row places the glyph in
  // its own column so every content line aligns under the heading, not the
  // bullet. Off by default, so the plain `.ve-item` markup is unchanged.
  if (style.item_bullets) {
    return `<div class="ve-item ve-bulleted">
        <span class="ve-bullet" aria-hidden="true">${escapeHtml(bulletGlyph(style))}</span>
        <div class="ve-item-main">${inner}</div>
      </div>`
  }
  return `<div class="ve-item">
        ${inner}
      </div>`
}

/** A heading part: the heading's own weight, lighter when un-bolded, italic when set. */
function headingRunHtml(t: TextRun): string {
  const text = t.italic ? `<em>${escapeHtml(t.text)}</em>` : escapeHtml(t.text)
  return t.bold ? text : `<span class="ve-light">${text}</span>`
}

/**
 * A grouped full item's rows (lib/views/itemParts → buildFull). Heading and
 * details rows run straight on, as the heading and details line always did;
 * each block or fact line starts on a line of the markup of its own. A
 * part set to start a new line breaks its row with <br>, so a two-line heading
 * stays one heading. Sizes other than the defaults come from the section's CSS.
 */
function rowsHtml(
  rows: readonly ItemRow[], blockHtml: Record<Exclude<DrawBlock, 'facts'>, string>, linesHtml: (from: number, to: number) => string,
): string {
  const runs = lineHtml
  // A heading part the view un-bolded drops to the body weight in place.
  const headingLine = (line: readonly TextRun[], sep: string) => line.every((t) => t.bold && !t.italic)
    ? escapeHtml(line.map((t) => t.text).join(sep))
    : line.map(headingRunHtml).join(escapeHtml(sep))
  let out = ''
  for (const r of rows) {
    switch (r.kind) {
      case 'heading': out += `<h3>${r.lines.map((l) => headingLine(l, r.sep)).join('<br>')}</h3>`; break
      case 'details': out += `<div class="ve-meta${r.second ? ' ve-meta2' : ''}">${r.lines.map((l) => runs(l, r.sep)).join('<br>')}</div>`; break
      case 'facts': out += `\n        <div class="ve-meta ve-facts">${runs(r.segs, r.sep)}</div>`; break
      case 'block': {
        const html = r.lines ? linesHtml(...r.lines) : blockHtml[r.block]
        // Its group's size reaches a block among the details through the wrapper.
        out += `\n        ${r.group === 'content' ? html : `<div class="ve-in-${r.group}">${html}</div>`}`
        break
      }
    }
  }
  return out
}

/**
 * A section's text sizes that differ from the defaults the global CSS already
 * sets (lib/views/itemParts → DEFAULT_GROUP_SIZE; summary lines -1 / -2), as
 * rules scoped to the section. Nothing for a section left at the defaults.
 */
function sectionSizeCss(secKey: string, layout: PartLayout | null, asLine: boolean, tokens: StyleTokens): string {
  const sec = `.ve-sec-${secKey}`
  const rules: string[] = []
  const rule = (sel: string, pt: number) => rules.push(`${sel} { font-size: ${pt}pt; }`)
  for (const g of layout?.groups ?? []) {
    if (asLine) {
      if (g.size === SUMMARY_GROUP_SIZE[g.id]) continue
      rule(g.id === 'heading' ? `${sec} .ve-item-line`
        : `${sec} .ve-summary-short-below${g.id === 'content' ? '.ve-sum-content' : ':not(.ve-sum-content)'}`, stepPt(tokens, g.size))
      continue
    }
    if ((g.id === 'details' || g.id === 'details2') && layout?.parts.some((p) => p.show && p.group === g.id)) {
      const at = `${sec} .ve-in-${g.id}`
      rule(['.ve-lead', '.ve-desc', '.ve-points', '.ve-points-lead', '.ve-extra', '.ve-tag', '.ve-tags-inline'].map((c) => `${at} ${c}`).join(', '), stepPt(tokens, g.size))
    }
    if (g.size === DEFAULT_GROUP_SIZE[g.id]) continue
    if (g.id === 'heading') rule(`${sec} .ve-item h3`, stepPt(tokens, g.size, true))
    else if (g.id === 'details') rule(`${sec} .ve-meta:not(.ve-meta2):not(.ve-facts)`, stepPt(tokens, g.size))
    else if (g.id === 'details2') rule(`${sec} .ve-meta2`, stepPt(tokens, g.size))
    else {
      rule(`${sec} .ve-lead, ${sec} .ve-desc, ${sec} .ve-points, ${sec} .ve-points-lead`, stepPt(tokens, g.size))
      rule(`${sec} .ve-extra, ${sec} .ve-tag, ${sec} .ve-tags-inline, ${sec} .ve-facts`, stepPt(tokens, g.size - 1))
    }
  }
  return rules.join('\n    ')
}

/**
 * Build the per-section style classes that the global CSS targets.
 * Each section gets a unique class — `ve-sec-{key}` — so we can override
 * dividers/density without touching the global rules.
 */
function sectionStyleCss(plan: Exclude<SectionBody, { kind: 'matrix' }>, baseTokens: StyleTokens): string {
  const { section: { key: secKey, detail }, resolved } = plan
  // The list this body prints from: the profile's Summary is a full item
  // drawn from the summary list.
  const layout = plan.kind === 'full' && detail !== 'summary' ? resolved.full_parts : resolved.summary_parts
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
  const noteGap = Math.round(tokens.itemGapPx * lookup(NOTE_SPACE_SCALE, resolved.note_space, 1))
  return `
    ${sectionSizeCss(secKey, layout, plan.kind !== 'full', tokens)}
    .ve-sec-${secKey} p.ve-sec-note { margin: 0 0 ${noteGap}px; }
    .ve-sec-${secKey} p.ve-sec-note-after { margin: ${noteGap}px 0 0; }
    .ve-sec-${secKey} .ve-linkline { margin: ${tokens.paraGapPt}pt 0 ${tokens.paraGapPt / 2}pt; }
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

/** The matrix's row padding and row rule (lib/views/skillMatrix → matrixRowStyle). */
function matrixCss(resolved: ResolvedSectionStyle, tokens: StyleTokens): string {
  const { padPt, rule } = matrixRowStyle(resolved, tokens)
  const border = rule.kind === 'none' ? 'none' : `${rule.weightPt}px ${rule.kind} ${rule.colorCss}`
  return `.ve-sec-skill_matrix .ve-matrix td { padding-top: ${padPt}pt; padding-bottom: ${padPt}pt; border-bottom: ${border}; }`
}

/**
 * CSS for a between-items divider. The rule itself (kind, weight, width,
 * colour) comes from `dividerSpec`, which the PDF and DOCX adapters read too;
 * only the way CSS expresses it lives here. A width-limited rule can't be a
 * border, so the short one is drawn as a bottom-left background line.
 */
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
      const plan = planSectionBody(store, view, filtered, s, locale, viewStyle, { fit })
      if (!plan) return ''
      const { resolved } = plan
      const brk = resolved.page_break_before ? ' ve-break' : ''
      // The editor jumps its preview to a section by this (lib/views/previewJump);
      // inert in the exported file.
      const anchor = `${SECTION_ANCHOR_ATTR}="${escapeHtml(s.key)}"`
      if (plan.kind === 'matrix') {
        // All cell values are escaped right here — keep it that way.
        perSectionCss.push(matrixCss(resolved, deriveTokens(resolved)))
        const heading = sectionHeadingHtml(resolved, s.key, s.icon, locale)
        const { header, cells } = matrixCells(plan.rows, locale, !resolved.hide_dates, resolved.date_format)
        const head = `<tr>${header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr>`
        const body = cells.map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('\n')
        return `<section class="ve-section ve-sec-skill_matrix${heading ? '' : ' ve-section-noheading'}${brk}" ${anchor}>
  ${heading}
  <table class="ve-matrix"><thead>${head}</thead><tbody>${body}</tbody></table>
</section>`
      }
      // Per-section density/divider CSS applies to BOTH the regular item list and
      // the tabulated grid (the rules target `.ve-item` and `.ve-tab-row`).
      perSectionCss.push(sectionStyleCss(plan, tokens))
      let itemsHtml: string
      switch (plan.kind) {
        case 'tabulated':
          itemsHtml = renderTabulatedSummary(plan.summaries, resolved)
          break
        case 'summary': {
          const bullet = resolved.item_bullets ? bulletGlyph(resolved) : null
          const chips = resolved.tag_style === 'chips'
          // A summary line with tab stops is a row of the section's own grid:
          // the columns before the last size to their widest entry, the last
          // takes what is left. `tabCols` is a bounded integer from the code,
          // not data.
          const tabCols = sectionTabCols(plan.lines)
          const lineList = (list: readonly SummaryView[]): string => {
            const lines = list.map((l) => withItemAnchor(renderSummaryInline(l, bullet, chips), l.itemId)).filter(Boolean).join('\n')
            return tabCols > 1 && lines
              ? `<div class="ve-tabstops" style="grid-template-columns:repeat(${tabCols - 1}, max-content) minmax(0, 1fr)">${lines}</div>`
              : lines
          }
          // Plain summary items can flow into 2–3 side-by-side columns
          // (lib/views/itemLayout → columnChunks; the count is normalised to 1–3).
          if (plan.columns > 1) {
            const cols = columnChunks(plan.lines, plan.columns).map(lineList)
            itemsHtml = cols.some(Boolean)
              ? `<div class="ve-sumcols" style="grid-template-columns:repeat(${cols.length}, minmax(0, 1fr))">${cols.map((c) => `<div class="ve-sumcol">${c}</div>`).join('')}</div>`
              : ''
          } else {
            itemsHtml = lineList(plan.lines)
          }
          break
        }
        case 'full':
          itemsHtml = plan.items.map((v) => withItemAnchor(renderFullItem(v, resolved), v.itemId)).filter(Boolean).join('\n')
          break
        default: return unhandledBody(plan)
      }
      if (!itemsHtml) return ''
      // s.label is a hardcoded constant from SECTIONS; the custom heading is
      // untrusted view config. Both go through escapeHtml here.
      const note = sectionNote(resolved, locale)
      const heading = sectionHeadingHtml(resolved, s.key, s.icon, locale, note)
      // The section's top spacing normally rides on the <h2>'s margin-top. With
      // the heading hidden there is no <h2>, so tag the section to carry that
      // top margin itself — otherwise it butts up against the previous section.
      const noHeading = heading ? '' : ' ve-section-noheading'
      return `<section class="ve-section ve-sec-${s.key}${noHeading}${brk}" ${anchor}>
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

  const lines = buildHeaderLines(header, r, store, locale, view.excluded_item_ids)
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
    /* A long unbroken token (a URL, an e-mail) wraps instead of running out of
       the page; the PDF and Word wrap it on their own. */
    body { font-family: ${tokens.bodyFontCss}; font-size: ${tokens.bodyFontSizePt}pt; color: #111111; line-height: ${tokens.lineHeight};
           padding: ${tokens.pagePadCss}; max-width: 820px; margin: 0 auto; overflow-wrap: break-word; }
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
    .ve-b { font-weight: 700; }
    .ve-sec-note.ve-upright { font-style: normal; }
    .ve-i { font-style: italic; }
    /* A lead-in keeps its own look inside a line the link set bold or italic. */
    .ve-linkline .ve-link-lead { font-weight: 400; font-style: normal; }
    .ve-linkline .ve-link-lead.ve-b { font-weight: 700; }
    .ve-linkline .ve-link-lead.ve-i { font-style: italic; }
    .ve-al-center { text-align: center; }
    .ve-al-right { text-align: right; }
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
    .ve-tabbed > .ve-summary-short-below, .ve-tabbed > .ve-sum-line { grid-column: 1 / -1; }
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
    .ve-points-lead { margin: 8px 0 0; font-size: ${tokens.smallFontSizePt}pt; color: #374151; break-after: avoid; }
    .ve-points-lead + .ve-points { margin-top: 3px; }
    .ve-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 7px; }
    .ve-tags.ve-tags-run { display: inline-flex; margin-top: 0; vertical-align: baseline; }
    .ve-tag { background: ${tokens.accentCss}14; color: ${tokens.accentCss}; font-size: ${tokens.metaFontSizePt}pt;
              padding: 2px 8px; border-radius: 10px; }
    .ve-tags-inline { color: #6B7280; font-size: ${tokens.metaFontSizePt}pt; margin-top: 6px; }
    .ve-tags-label { font-style: italic; }
    /* In a summary line the chips are the line's size, as the paged exports draw them. */
    .ve-item-line .ve-tags-run .ve-tag { font-size: inherit; }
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
