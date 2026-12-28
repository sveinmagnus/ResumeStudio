/**
 * PURE: what one section of a view prints, decided once for every adapter.
 *
 * The preview, the PDF, the Word file and the text each wrote their own
 * section loop — which section is the skill matrix, which shape the items
 * take, which descriptor call to make, what counts as nothing to print — and
 * they drifted (an all-empty summary dropped the section in one target and
 * left an empty heading in two others). That control flow lives here now:
 * `planSectionBody` returns one of four bodies, or null when the section
 * prints nothing, and each adapter serialises it with an exhaustive switch.
 * Layout — markup, pdfmake nodes, Word paragraphs, lines of text — stays in
 * the adapters.
 */

import type { ResumeStore, ResumeView, ViewStyle } from '../../../shared/types'
import { SECTION_CATALOG, catalogCtx, sectionShape, isEmptyItemView, type AnyItem, type ItemView, type SummaryView } from './sectionCatalog'
import { isEmptySummary } from './itemLayout'
import { skillMatrixRows, type SkillMatrixRow } from './skillMatrix'
import { resolveSectionStyle, type ResolvedSectionStyle } from './viewStyle'
import { withFitStep, type SpillFit } from './pageBreaks'
import { sectionItems, renderKeyFor, type PlannedSection } from './viewSectionPlan'

interface BodyBase {
  /** The planned section (key, icon, detail, sort). */
  section: PlannedSection
  /** The descriptor key its items render under (promoted projects → projects). */
  renderKey: string
  /** The section's resolved style, with the spill-fit step applied. */
  resolved: ResolvedSectionStyle
}

export type SectionBody =
  /** The skill matrix: a table over the skill registry, not items. */
  | (BodyBase & { kind: 'matrix'; rows: SkillMatrixRow[] })
  /** Summaries laid out as an aligned grid. */
  | (BodyBase & { kind: 'tabulated'; summaries: SummaryView[] })
  /** One summary line per item, flowed into `columns` (1–3). */
  | (BodyBase & { kind: 'summary'; lines: SummaryView[]; columns: number })
  /** Full items. */
  | (BodyBase & { kind: 'full'; items: ItemView[] })

export interface PlanOptions {
  /** The spill fit from the PDF layout (lib/views/pageBreaks); the text has none. */
  fit?: SpillFit
  /** Whether this target can draw a grid. The text exports cannot: a tabulated section prints as summary lines there. */
  grid?: boolean
}

/**
 * The body of one planned section, or null when it has nothing to print — no
 * items, no matrix rows, or only items whose summary or full view is empty.
 * `filtered` is `applyView(store, view)`, computed once by the caller.
 */
export function planSectionBody(
  store: ResumeStore, view: ResumeView, filtered: ResumeStore, section: PlannedSection,
  locale: string, viewStyle: ViewStyle, opts: PlanOptions = {},
): SectionBody | null {
  if (!section.storeKey) return null
  if (section.key === 'skill_matrix') {
    const resolved = withFitStep(resolveSectionStyle(viewStyle, section.sectionStyle), opts.fit, section.key)
    const rows = skillMatrixRows(store, view, locale, { highlightedOnly: section.detail === 'summary', sort: section.sort })
    return rows.length ? { kind: 'matrix', section, renderKey: section.key, resolved, rows } : null
  }
  const renderKey = renderKeyFor(section.key)
  const desc = SECTION_CATALOG[renderKey]
  if (!desc || (!desc.full && !desc.summary)) return null
  const items = sectionItems(store, view, filtered, section, locale) as AnyItem[]
  if (!items.length) return null
  const resolved = withFitStep(resolveSectionStyle(viewStyle, section.sectionStyle, renderKey), opts.fit, section.key)
  const ctx = catalogCtx(resolved, locale, section.detail)
  const base = { section, renderKey, resolved }
  const shape = sectionShape(desc, section.detail, opts.grid === false ? false : resolved.tabulate)

  const tag = <V extends object>(v: V | null | undefined, it: AnyItem): V | null =>
    v ? (typeof it.id === 'string' ? { ...v, itemId: it.id } : v) : null
  if (shape === 'tabulated') {
    const tctx = catalogCtx(resolved, locale, section.detail, true)
    // A grid row with every cell blank is an item with nothing to print: the
    // summary lines below skip it, and a table drew an empty row for it.
    const summaries = items.map((it) => tag(desc.summary!(it, tctx), it))
      .filter((v): v is SummaryView => !!v && v.parts.some((p) => p.value.trim() !== ''))
    return summaries.length ? { ...base, kind: 'tabulated', summaries } : null
  }
  if (shape === 'summary') {
    const lines = items.map((it) => tag(desc.summary!(it, ctx), it)).filter((v): v is SummaryView => !!v && !isEmptySummary(v))
    return lines.length ? { ...base, kind: 'summary', lines, columns: resolved.summary_columns } : null
  }
  const full = items.map((it) => tag(desc.full?.(it, ctx), it)).filter((v): v is ItemView => !!v && !isEmptyItemView(v))
  return full.length ? { ...base, kind: 'full', items: full } : null
}

/** The compile-time end of every adapter's switch: a new body kind fails the build until each draws it. */
export function unhandledBody(b: never): never {
  throw new Error(`Unhandled section body: ${JSON.stringify((b as { kind?: unknown }).kind)}`)
}
