/**
 * PURE: ATS-friendly plain-text and Markdown exports.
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

import type { ResumeStore, ResumeView } from '../../../shared/types'
import { localizedSectionHeading } from '../core/sections'
import { applyView, viewIntroParagraphs, viewTitle } from '../views/viewFilter'
import { planViewSections } from '../views/viewSectionPlan'
import { planSectionBody, unhandledBody } from '../views/sectionBody'
import type { ItemView, ItemLink, LinkLine, SummaryView } from '../views/sectionCatalog'
import { displayUrl } from '../views/safeUrl'
import { fullItemLayout, headingSep, orderedSegments, blockOrderOf, attributionRuns, summaryRows, lineView, joinedRuns, POINT_LABEL_SEP, type DrawBlock } from '../views/itemLayout'
import { matrixCells } from '../views/skillMatrix'
import { sectionHeadingText, sectionNote, bulletGlyph, withDefaults } from '../views/viewStyle'
import { withHeaderDefaults, withFooterDefaults, buildHeaderLines, buildCopyrightLine, footerLines } from '../views/viewHeader'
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

/** A run of text, in Markdown bold when it is bold. */
const strong = (r: { text: string; bold?: boolean; italic?: boolean }, fmt: Format): string => {
  if (fmt !== 'markdown') return r.text
  const mark = `${r.bold ? '**' : ''}${r.italic ? '*' : ''}`
  return mark ? `${mark}${r.text}${[...mark].reverse().join('')}` : r.text
}

/** A summary's lines in the view's group order, the first behind the item's mark. */
function summaryLines(s: SummaryView, fmt: Format, bullet: string | null = null): string[] {
  // Markdown keeps its own list marker; plain text uses the view's glyph.
  const mark = bullet && fmt === 'text' ? `${bullet} ` : '- '
  return summaryRows(s).map((r, i) => {
    const line = r.kind === 'text'
      ? joinedRuns(r.segs, r.sep).map((x) => strong(x, fmt)).join('')
      : orderedSegments(lineView(s, r)).map((g) => `${g.joiner}${strong(g, fmt)}`).join('')
    return `${i ? '  ' : mark}${line}`
  })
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

/** One link as the view words it: its lead-in, then the link, each emphasised in Markdown as it prints. */
function linkLineText(l: ItemLink, line: LinkLine | undefined, fmt: Format): string {
  const lead = line?.lead ? strong({ text: line.lead, bold: line.leadBold, italic: line.leadItalic }, fmt) : ''
  return [lead, strong({ text: linkText(l, fmt), bold: line?.bold, italic: line?.italic }, fmt)].filter(Boolean).join(' ')
}

function renderItemLines(v: ItemView, fmt: Format, bullet: string | null = null): string[] {
  const md = fmt === 'markdown'
  const lines: string[] = []
  // Where the date sits among the details is a view choice, and the order
  // facts are stated in survives being read as plain text — so the linear
  // exports follow the same control as the paged ones.
  const { metaSegs, metaFirst } = fullItemLayout(v)
  const metaTxt = metaSegs.map((m) => strong(m, fmt)).join(' · ')

  if (v.layout === 'inline') {
    lines.push(`${md ? `**${v.title}**` : v.title}${metaTxt ? `${headingSep(v)}${metaTxt}` : ''}`)
    for (const l of v.extraLines) if (l) lines.push(l)
    return lines
  }

  if (v.layout === 'quote') {
    const quote = richToLines(quoteRich(v), fmt).map((l) => (md ? `> ${l}` : `"${l}"`))
    const name = attributionRuns(v).map((r) => (r.text.trim() ? strong(r, fmt) : r.text)).join('')
    const tail = [name, ...v.links.map((l) => linkLineText(l, v.linkLine, fmt))].filter(Boolean).join(' · ')
    if (v.quoteFirst) {
      lines.push(...quote)
      if (tail) lines.push(`— ${tail}`)
    } else {
      if (tail) lines.push(tail)
      lines.push(...quote)
    }
    return lines
  }

  // A line of facts reads italic in Markdown as it prints: as a whole when
  // every part is (the default), else part by part.
  const factLine = (segs: ReadonlyArray<{ text: string; bold: boolean; italic?: boolean }>, sep = ' · ', legacy = false) => {
    const whole = legacy || (segs.length > 0 && segs.every((m) => m.italic))
    const txt = segs.map((m) => strong(whole ? { text: m.text, bold: m.bold } : m, fmt)).join(sep)
    if (txt) lines.push(md && whole ? `*${txt}*` : txt)
  }
  const drawBlock = (block: Exclude<DrawBlock, 'facts'>, [from, to]: [number, number] = [0, v.extraLines.length]) => {
    switch (block) {
      case 'lead': if (v.plainBody) lines.push(strong({ text: v.plainBody, ...v.blockLook?.lead }, fmt)); break
      case 'body': lines.push(...richToLines(v.body, fmt)); break
      case 'points':
        if (v.pointsLead) lines.push(strong(v.pointsLead, fmt))
        for (const p of v.points) {
          // A point is one bullet line: the blank separators between paragraphs
          // collapse away when the body is folded into it.
          const body = richToLines(p.body, 'text').filter(Boolean).join(' ')
          const label = p.label ? (md ? `**${p.label}**${POINT_LABEL_SEP}` : `${p.label}${POINT_LABEL_SEP}`) : ''
          lines.push(`- ${label}${body}`)
        }
        break
      case 'tags': if (v.tags.length) lines.push(`${v.tagsLabel || ''}${v.tags.join(', ')}`); break
      case 'lines': v.extraLines.forEach((l, i) => { if (l && i >= from && i < to) lines.push(strong({ text: l, ...v.lineLooks?.[i] }, fmt)) }); break
      case 'links':
        for (const l of v.links) lines.push(linkLineText(l, v.linkLine, fmt))
        break
    }
  }

  if (v.rows) {
    // A grouped item: its rows in order, each line of a row a line of text.
    // A heading's first line is the Markdown heading; a second reads bold.
    for (const r of v.rows) {
      if (r.kind === 'heading') {
        r.lines.forEach((l, i) => {
          const txt = l.map((t) => t.text).join(r.sep)
          lines.push(md ? (i ? `**${txt}**` : `### ${txt}`) : txt)
        })
      } else if (r.kind === 'details') {
        for (const l of r.lines) factLine(l, r.sep)
      } else if (r.kind === 'facts') {
        factLine(r.segs, r.sep)
      } else {
        drawBlock(r.block, r.lines)
      }
    }
  } else {
    const titleLine = v.title ? [md ? `### ${v.title}` : v.title] : []
    const metaLine = metaTxt ? [md ? `*${metaTxt}*` : metaTxt] : []
    lines.push(...(metaFirst ? [...metaLine, ...titleLine] : [...titleLine, ...metaLine]))
    // The blocks, in the order the view's part list put them.
    let factIdx = 0
    for (const block of blockOrderOf(v)) {
      if (block === 'facts') factLine(v.factLines?.[factIdx++] ?? [], ' · ', true)
      else drawBlock(block)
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
  for (const line of buildHeaderLines(header, r, store, locale, view.excluded_item_ids)) {
    out.push(line.map((s) => `${s.label ?? ''}${s.value}`).join(header.separator))
  }
  out.push('')

  // ── Introduction ──────────────────────────────────────────────────────────
  const introParas = viewIntroParagraphs(store, view, locale)
  if (introParas.length) {
    introParas.forEach((p, i) => { if (i) out.push(''); out.push(p) })
    out.push('')
  }

  // ── Sections in the view's order (lib/views/sectionBody decides each) ────
  for (const s of planViewSections(view)) {
    // Text has no grid: a tabulated section prints as summary lines.
    const plan = planSectionBody(store, view, filtered, s, locale, viewStyle, { grid: false })
    if (!plan) continue
    const { resolved } = plan
    const bullet = resolved.item_bullets ? bulletGlyph(resolved) : null
    const heading = resolved.hide_heading ? '' : sectionHeadingText(resolved, localizedSectionHeading(s.key, locale), locale)
    const body: string[] = []
    switch (plan.kind) {
      case 'matrix': {
        // Markdown gets a real table; plain text gets dash lines (ATS parsers
        // dislike column art).
        const { header, cells } = matrixCells(plan.rows, locale, !resolved.hide_dates, resolved.date_format)
        if (md) {
          if (heading) out.push(`## ${heading}`)
          out.push(`| ${header.join(' | ')} |`)
          out.push(`| ${header.map(() => '---').join(' | ')} |`)
          for (const row of cells) out.push(`| ${row.join(' | ')} |`)
        } else {
          if (heading) { out.push(heading.toUpperCase()); out.push('-'.repeat(Math.max(4, heading.length))) }
          for (const [name, ...rest] of cells) out.push([`- ${name}`, ...rest].filter(Boolean).join(' — '))
        }
        out.push('')
        continue
      }
      case 'tabulated':
      case 'summary':
        for (const sum of plan.kind === 'summary' ? plan.lines : plan.summaries) {
          body.push(...summaryLines(sum, fmt, bullet))
        }
        break
      case 'full':
        for (const v of plan.items) {
          const lines = renderItemLines(v, fmt, bullet)
          if (lines.length) { body.push(...lines); body.push('') }
        }
        break
      default: unhandledBody(plan)
    }
    while (body.length && body[body.length - 1] === '') body.pop()
    if (!body.length) continue

    if (md) {
      if (heading) out.push(`## ${heading}`)
    } else if (heading) {
      out.push(heading.toUpperCase())
      out.push('-'.repeat(Math.max(4, heading.length)))
    }
    // Text has no heading line to share, so a 'beside' note reads as 'below'.
    const note = sectionNote(resolved, locale)
    const mark = note && md ? `${note.bold ? '**' : ''}${note.italic ? '*' : ''}` : ''
    const noteLine = note ? `${mark}${note.text}${[...mark].reverse().join('')}` : ''
    if (note && note.position !== 'after') out.push(noteLine, '')
    out.push(...body)
    if (note?.position === 'after') out.push('', noteLine)
    out.push('')
  }

  // ── Footer ────────────────────────────────────────────────────────────────
  // Placed as the view asks (footerLines), like every other target.
  const copyright = buildCopyrightLine(footer, r, new Date().getFullYear(), locale)
  const footerText = footerLines(footer, copyright, resolve(footer.note, locale)).join('\n')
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
