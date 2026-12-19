/**
 * PURE: ATS-friendly plain-text and Markdown exports (roadmap F6).
 *
 * A third render adapter over the section catalog (lib/views/sectionCatalog.ts),
 * beside the HTML and DOCX paths: same applyView filtering, same enabled-
 * section order, but emitting clean UTF-8 text / Markdown — no tables, no
 * columns — the shapes ATS parsers and online application forms want. Also
 * the paste-into-LinkedIn/email format.
 *
 * Output is text, not HTML: nothing here is interpolated into markup, so no
 * escaping applies. Do not repurpose these strings into an HTML context.
 */

import type { ResumeStore, ResumeView, FullLayout } from '../../../shared/types'
import { localizedSectionHeading } from '../core/sections'
import { applyView, viewIntroParagraphs, viewTitle } from '../views/viewFilter'
import { planViewSections, sectionItems, renderKeyFor } from '../views/viewSectionPlan'
import { SECTION_CATALOG, type CatalogCtx, type ItemView, type ItemLink, summaryRuns } from '../views/sectionCatalog'
import { displayUrl } from '../views/safeUrl'
import { fullItemLayout, headingSep, lineSegments, blockOrderOf, attributionRuns, type SummarySegment } from '../views/itemLayout'
import { skillMatrixRows, fmtLastUsed, fmtProficiency } from '../views/skillMatrix'
import { xs, fmtYears } from './exportStrings'
import { resolveSectionStyle, sectionHeadingText, sectionNote, kqVisibility, bulletGlyph, withDefaults } from '../views/viewStyle'
import { withHeaderDefaults, withFooterDefaults, buildHeaderLines, buildCopyrightLine } from '../views/viewHeader'
import { parseRichBlocks, type RichRun } from '../core/richText'
import { resolve } from '../core/locales'
import { quoteRich } from '../views/itemParts'

type Format = 'text' | 'markdown'

// ─── Rich text → lines ────────────────────────────────────────────────────────

function runText(r: RichRun, fmt: Format): string {
  if (fmt === 'text') return r.text
  let t = r.text
  if (r.bold) t = `**${t}**`
  if (r.italic) t = `*${t}*`
  return t
}

/**
 * Flatten allowlisted rich text into plain/markdown lines (lists become
 * dashes). Blocks are separated by a BLANK line — consecutive list items
 * excepted — because that is what a paragraph break looks like in a plain-text
 * CV, and because Markdown merges two adjacent lines into one paragraph
 * otherwise (the text export said "two paragraphs", the rendered Markdown
 * showed one).
 */
function richToLines(html: string, fmt: Format): string[] {
  const out: string[] = []
  let prevWasItem = false
  for (const b of parseRichBlocks(html)) {
    const text = b.runs.map((r) => runText(r, fmt)).join('')
    if (!text.trim()) continue
    const isItem = b.kind === 'list-item'
    if (out.length && !(isItem && prevWasItem)) out.push('')
    if (isItem) {
      const indent = '  '.repeat(b.level ?? 0)
      out.push(`${indent}${b.ordered ? `${b.index}. ` : '- '}${text.replace(/\n/g, ' ')}`)
    } else {
      // A newline inside a paragraph run survives only from a list item's
      // <br>; anywhere else it is already a block boundary.
      out.push(...text.split('\n'))
    }
    prevWasItem = isItem
  }
  return out
}

// ─── Item rendering ───────────────────────────────────────────────────────────

function summaryLine(segments: SummarySegment[], trail: string, sep: string, fmt: Format, bullet: string | null = null): string {
  const body = segments
    .map((g) => `${g.joiner}${fmt === 'markdown' && g.bold ? `**${g.text}**` : g.text}`)
    .join('')
  // Markdown keeps its own list marker; plain text uses the view's glyph.
  const mark = bullet && fmt === 'text' ? `${bullet} ` : '- '
  if (!trail) return `${mark}${body}`
  return `${mark}${body}${body ? sep : ''}${trail}`
}

/**
 * A link in a linear export: Markdown's own link syntax; in plain text the
 * address as the preview shows it (an ATS reads text, and a printed page
 * cannot be clicked), after the link text when there is one.
 */
function linkText(l: ItemLink, fmt: Format): string {
  if (fmt === 'markdown') return `[${l.text.replace(/[[\]]/g, '')}](${l.href})`
  const shown = displayUrl(l.href)
  return l.text === shown ? shown : `${l.text}: ${shown}`
}

function renderItemLines(
  v: ItemView, fmt: Format, layout: FullLayout, bullet: string | null = null,
): string[] {
  const md = fmt === 'markdown'
  const lines: string[] = []
  // Where the date sits among the details is a view choice, and the order
  // facts are stated in survives being read as plain text — so the linear
  // exports follow the same control as the paged ones.
  const { metaSegs, metaFirst } = fullItemLayout(v, layout)
  const metaTxt = metaSegs.map((m) => (md && m.bold ? `**${m.text}**` : m.text)).join(' · ')

  if (v.layout === 'inline') {
    lines.push(`${md ? `**${v.title}**` : v.title}${metaTxt ? `${headingSep(v)}${metaTxt}` : ''}`)
    for (const l of v.extraLines) if (l) lines.push(l)
    return lines
  }

  if (v.layout === 'quote') {
    const quote = richToLines(quoteRich(v), fmt).map((l) => (md ? `> ${l}` : `"${l}"`))
    const name = attributionRuns(v).map((r) => (md && r.bold && r.text.trim() ? `**${r.text}**` : r.text)).join('')
    const tail = [name, ...v.links.map((l) => linkText(l, fmt))].filter(Boolean).join(' · ')
    if (v.quoteFirst) {
      lines.push(...quote)
      if (tail) lines.push(`— ${tail}`)
    } else {
      if (tail) lines.push(tail)
      lines.push(...quote)
    }
    return lines
  }

  const titleLine = v.title ? [md ? `### ${v.title}` : v.title] : []
  const metaLine = metaTxt ? [md ? `*${metaTxt}*` : metaTxt] : []
  lines.push(...(metaFirst ? [...metaLine, ...titleLine] : [...titleLine, ...metaLine]))
  // The blocks, in the order the view's part list put them.
  let factIdx = 0
  for (const block of blockOrderOf(v)) {
    switch (block) {
      case 'lead': if (v.plainBody) lines.push(v.plainBody); break
      case 'body': lines.push(...richToLines(v.body, fmt)); break
      case 'points':
        for (const p of v.points) {
          // A point is one bullet line: the blank separators between paragraphs
          // collapse away when the body is folded into it.
          const body = richToLines(p.body, 'text').filter(Boolean).join(' ')
          const label = p.label ? (md ? `**${p.label}**: ` : `${p.label}: `) : ''
          lines.push(`- ${label}${body}`)
        }
        break
      case 'tags': if (v.tags.length) lines.push(`${v.tagsLabel || ''}${v.tags.join(', ')}`); break
      case 'lines': for (const l of v.extraLines) if (l) lines.push(l); break
      case 'links': for (const l of v.links) lines.push(linkText(l, fmt)); break
      case 'facts': {
        const segs = v.factLines?.[factIdx++] ?? []
        const txt = segs.map((m) => (md && m.bold ? `**${m.text}**` : m.text)).join(' · ')
        if (txt) lines.push(md ? `*${txt}*` : txt)
        break
      }
    }
  }

  // Plain-text bullets: prefix the first line with the glyph and hang-indent the
  // rest so they line up under the heading. Markdown keeps its own structure
  // (a glyph before `### Title` would break the heading), so it's text-only.
  if (bullet && fmt === 'text' && lines.length) {
    return [`${bullet} ${lines[0]}`, ...lines.slice(1).map((l) => `  ${l}`)]
  }
  return lines
}

// ─── Document assembly ────────────────────────────────────────────────────────

function buildViewDoc(store: ResumeStore, view: ResumeView, locale: string, fmt: Format): string {
  const md = fmt === 'markdown'
  const r = store.resume
  if (!r) return ''

  const viewStyle = withDefaults(view.style)
  const header = withHeaderDefaults(view.header)
  const footer = withFooterDefaults(view.footer)
  const filtered = applyView(store, view)
  const out: string[] = []

  // ── Identity + contact ────────────────────────────────────────────────────
  out.push(md ? `# ${r.full_name}` : r.full_name.toUpperCase())
  const title = viewTitle(store, view, locale)
  if (title) out.push(md ? `*${title}*` : title)
  for (const line of buildHeaderLines(header, r, store, locale)) {
    out.push(line.map((s) => `${s.label ?? ''}${s.value}`).join(header.separator))
  }
  out.push('')

  // ── Introduction ──────────────────────────────────────────────────────────
  const introParas = viewIntroParagraphs(store, view, locale)
  if (introParas.length) {
    introParas.forEach((p, i) => { if (i) out.push(''); out.push(p) })
    out.push('')
  }

  // ── Sections in the view's order (same walk as the HTML/DOCX adapters) ────
  for (const s of planViewSections(view)) {
    if (!s.storeKey) continue
    // Synthetic skill matrix: rows, not items. Markdown gets a real table;
    // plain text gets dash lines (ATS parsers dislike column art).
    if (s.key === 'skill_matrix') {
      const resolved = resolveSectionStyle(viewStyle, s.sectionStyle)
      const rows = skillMatrixRows(store, view, locale, { highlightedOnly: s.detail === 'summary', sort: s.sort })
      if (!rows.length) continue
      const showCategory = rows.some((r) => r.category)
      const showDates = !resolved.hide_dates
      const heading = resolved.hide_heading ? '' : sectionHeadingText(resolved, localizedSectionHeading(s.key, locale), locale)
      if (md) {
        if (heading) out.push(`## ${heading}`)
        const cols = [
          xs('matrix_skill', locale),
          ...(showCategory ? [xs('matrix_category', locale)] : []),
          xs('matrix_experience', locale),
          xs('matrix_proficiency', locale),
          ...(showDates ? [xs('matrix_last_used', locale)] : []),
        ]
        out.push(`| ${cols.join(' | ')} |`)
        out.push(`| ${cols.map(() => '---').join(' | ')} |`)
        for (const r of rows) {
          const cells = [r.name, ...(showCategory ? [r.category] : []), fmtYears(r.years, locale), fmtProficiency(r.proficiency), ...(showDates ? [fmtLastUsed(r, locale, resolved.date_format)] : [])]
          out.push(`| ${cells.join(' | ')} |`)
        }
      } else {
        if (heading) { out.push(heading.toUpperCase()); out.push('-'.repeat(Math.max(4, heading.length))) }
        for (const r of rows) {
          out.push(['- ' + r.name, showCategory ? r.category : '', fmtYears(r.years, locale), fmtProficiency(r.proficiency), showDates ? fmtLastUsed(r, locale, resolved.date_format) : '']
            .filter(Boolean).join(' — '))
        }
      }
      out.push('')
      continue
    }
    // Item source + the view's per-section sort — see lib/views/viewSectionPlan.
    const items = sectionItems(store, view, filtered, s, locale)
    if (!items.length) continue
    const renderKey = renderKeyFor(s.key)
    const desc = SECTION_CATALOG[renderKey]
    if (!desc || (!desc.full && !desc.summary)) continue
    const resolved = resolveSectionStyle(viewStyle, s.sectionStyle, renderKeyFor(s.key))
    const cctx: CatalogCtx = {
      locale, hideDates: !!resolved.hide_dates, dateFormat: resolved.date_format, target: 'docx',
      extras: resolved.extras, roleSep: resolved.role_separator, headSep: resolved.heading_separator, teamFormat: resolved.team_format, ongoing: resolved.ongoing_label, duration: resolved.duration,
      kq: kqVisibility(resolved),
      itemMode: s.detail === 'summary' ? 'summary' : 'full',
      fullParts: resolved.full_parts ?? undefined,
      summaryParts: resolved.summary_parts ?? undefined,
    }

    const body: string[] = []
    for (const item of items as Array<Record<string, unknown>>) {
      if (s.detail === 'summary' && !desc.alwaysFull) {
        const sum = desc.summary?.(item, cctx)
        if (sum) {
          const segments = lineSegments(sum, resolved.summary_layout, resolved.hidden_slots)
          const trail = summaryRuns(sum.trail, sum.trailSegs)
            .map((r) => (fmt === 'markdown' && r.bold ? `**${r.text}**` : r.text)).join('')
          body.push(summaryLine(segments, trail, headingSep(sum), fmt, resolved.item_bullets ? bulletGlyph(resolved) : null))
          const below = summaryRuns(sum.below, sum.belowSegs)
            .map((r) => (fmt === 'markdown' && r.bold ? `**${r.text}**` : r.text)).join('')
          if (below) body.push(`  ${below}`)
        }
        continue
      }
      const v = desc.full?.(item, cctx)
      if (!v) continue
      const lines = renderItemLines(
        v, fmt, resolved.date_position, resolved.item_bullets ? bulletGlyph(resolved) : null,
      )
      if (lines.length) { body.push(...lines); body.push('') }
    }
    while (body.length && body[body.length - 1] === '') body.pop()
    if (!body.length) continue

    const heading = resolved.hide_heading ? '' : sectionHeadingText(resolved, localizedSectionHeading(s.key, locale), locale)
    if (md) {
      if (heading) out.push(`## ${heading}`)
    } else if (heading) {
      out.push(heading.toUpperCase())
      out.push('-'.repeat(Math.max(4, heading.length)))
    }
    // Text has no heading line to share, so a 'beside' note reads as 'below'.
    const note = sectionNote(resolved, locale)
    const noteLine = note ? (md ? `*${note.text}*` : note.text) : ''
    if (note && note.position !== 'after') out.push(noteLine, '')
    out.push(...body)
    if (note?.position === 'after') out.push('', noteLine)
    out.push('')
  }

  // ── Footer ────────────────────────────────────────────────────────────────
  const copyright = buildCopyrightLine(footer, r, new Date().getFullYear(), locale)
  const note = resolve(footer.note, locale)
  const footerText = [copyright, note].filter(Boolean).join(' · ')
  if (footerText) out.push(md ? `---\n${footerText}` : footerText)

  while (out.length && out[out.length - 1] === '') out.pop()
  return out.join('\n') + '\n'
}

/** Plain-text export — UPPERCASE section headings, dash underlines, dash bullets. */
export function buildViewText(store: ResumeStore, view: ResumeView, locale: string): string {
  return buildViewDoc(store, view, locale, 'text')
}

/** Markdown export — #/##/### headings, bold/italic preserved from rich text. */
export function buildViewMarkdown(store: ResumeStore, view: ResumeView, locale: string): string {
  return buildViewDoc(store, view, locale, 'markdown')
}
