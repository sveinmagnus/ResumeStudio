/**
 * PURE: section page breaks, and the spill fit that keeps the pages before a
 * break from ending on a few stray lines.
 *
 * A section marked "start on a new page" ends a BLOCK: everything from the
 * previous break (or the top of the document) up to it. When that block runs
 * onto one more page than it needs — the last page holding a handful of lines
 * and then a forced break — the spill fit tightens the block's spacing a step
 * at a time (viewStyle `fit_step`: line height and gaps) until it fits back,
 * and leaves it untouched if the steps allowed are not enough.
 *
 * It changes spacing only. Never the text, never the font size, never which
 * items show — the same line `pageFit` holds: making a CV fit must not rewrite
 * it. And no step is kept unless it actually saves the page, so tightening
 * never happens for nothing.
 *
 * Measuring needs a real layout, and the PDF is the only one this app can lay
 * out and read back (pdfmake). So the fit is computed there and the SAME steps
 * are handed to the preview and the Word file. The PDF result is exact; Word
 * lays the pages out itself with its own font metrics, so there it is a close
 * approximation.
 */
import type { ResumeView } from '../../../shared/types'
import { planViewSections } from './viewSectionPlan'
import { resolveSectionStyle, withDefaults, MAX_FIT_STEP, type ResolvedSectionStyle } from './viewStyle'
import { lookup } from '../../../shared/lookup'

/** Fit steps per section key. Absent = 0. Computed at render time, never stored. */
export type SpillFit = Readonly<Record<string, number>>

export const NO_FIT: SpillFit = Object.freeze({})

/** Whether two fits tighten the same sections by the same steps. */
export function sameFit(a: SpillFit, b: SpillFit): boolean {
  const ka = Object.keys(a).filter((k) => a[k])
  const kb = Object.keys(b).filter((k) => b[k])
  return ka.length === kb.length && ka.every((k) => a[k] === b[k])
}

/** `resolved` with the fit step `fit` holds for `key`. */
export function withFitStep(resolved: ResolvedSectionStyle, fit: SpillFit | undefined, key: string): ResolvedSectionStyle {
  const step = fit ? lookup(fit, key, 0) : 0
  return step ? { ...resolved, fit_step: step } : resolved
}

/** One block a break closes, and the sections the fit may tighten in it. */
export interface SpillBlock {
  /** The section that starts on a new page. */
  breakKey: string
  /** The sections between the previous break (inclusive) and this one. */
  members: string[]
}

/** Every section the view starts on a new page, in render order. */
export function breakKeys(view: ResumeView): string[] {
  const style = withDefaults(view.style)
  return planViewSections(view)
    .filter((s) => resolveSectionStyle(style, s.sectionStyle).page_break_before)
    .map((s) => s.key)
}

/**
 * Whether anything in the view editor needs the EXACT page count: a page limit
 * (the over-limit warning and the cut advice run on it) or a page break with
 * the spill fit on (the fit is measured on it). Otherwise the instant estimate
 * from the preview is all the toolbar shows, and the full PDF layout — the
 * whole document laid out on the main thread, several times when a break is
 * set — is not run at all.
 */
export function wantsExactPages(view: ResumeView): boolean {
  return view.page_limit != null || spillBlocks(view).length > 0
}

/**
 * The blocks the spill fit works on: one per break that has the fit on and
 * has sections before it. A break at the very top closes a block holding only
 * the header, which has nothing to tighten.
 */
export function spillBlocks(view: ResumeView): SpillBlock[] {
  const style = withDefaults(view.style)
  const plan = planViewSections(view)
  const out: SpillBlock[] = []
  let start = 0
  plan.forEach((s, i) => {
    const r = resolveSectionStyle(style, s.sectionStyle)
    if (!r.page_break_before) return
    const members = plan.slice(start, i).map((m) => m.key)
    if (r.spill_fit && members.length) out.push({ breakKey: s.key, members })
    start = i
  })
  return out
}

/** Where one break landed in a layout. */
export interface BreakRecord {
  /** The page the section starts on. */
  startPage: number
  /** The last page of the block before it. */
  lastPage: number
}

/**
 * How many pages each block spans, keyed by the break that closes it. A block
 * starts where the previous recorded break's section starts (page 1 for the
 * first); a break that rendered nothing (an empty section) records nothing and
 * closes no block.
 */
export function blockSpans(order: readonly string[], log: ReadonlyMap<string, BreakRecord>): Map<string, number> {
  const out = new Map<string, number>()
  let first = 1
  for (const key of order) {
    const rec = log.get(key)
    if (!rec) continue
    out.set(key, Math.max(1, rec.lastPage - first + 1))
    first = rec.startPage
  }
  return out
}

/**
 * Find the smallest fit step that pulls each spilling block back by a page.
 *
 * Blocks are independent — each ends at a forced break, so tightening one
 * cannot move another — which lets every pending block try the same step in
 * one layout. A block whose span does not shrink by the last step keeps no
 * step at all. `measure` lays the document out with a fit and reports each
 * block's span (see `blockSpans`).
 */
export async function fitSpills(
  blocks: readonly SpillBlock[],
  measure: (fit: SpillFit) => Promise<ReadonlyMap<string, number>>,
): Promise<{ fit: SpillFit; trials: number }> {
  if (!blocks.length) return { fit: NO_FIT, trials: 0 }
  const base = await measure(NO_FIT)
  const fit: Record<string, number> = {}
  // A block on a single page has nothing to give back.
  let pending = blocks.filter((b) => (base.get(b.breakKey) ?? 1) > 1)
  let trials = 1
  for (let step = 1; step <= MAX_FIT_STEP && pending.length; step++) {
    const trial: Record<string, number> = { ...fit }
    for (const b of pending) for (const m of b.members) trial[m] = step
    const spans = await measure(trial)
    trials++
    pending = pending.filter((b) => {
      const was = base.get(b.breakKey) ?? 1
      const now = spans.get(b.breakKey) ?? was
      if (now >= was) return true
      for (const m of b.members) fit[m] = step
      return false
    })
  }
  return { fit, trials }
}

/** pdfmake node id that marks the first node of a section starting on a new page. */
export const BREAK_ID_PREFIX = 'rs-page-break:'

/**
 * A section heading this close to the top of the page is already at the top:
 * its own top margin is all that sits above it, so no break is needed.
 */
const AT_TOP_RATIO = 0.04

/** The subset of pdfmake's node info the recorder reads. */
export interface PdfNodeInfo {
  id?: unknown
  startPosition?: { pageNumber?: number; verticalRatio?: number }
}

/**
 * The `pageBreakBefore` callback that performs the section breaks in the PDF
 * and records where each one landed. Breaking through the callback rather
 * than a static `pageBreak` is what makes the landing observable: pdfmake
 * calls it once per node with the page the node would start on.
 */
export function breakRecorder(): { pageBreakBefore: (info: PdfNodeInfo) => boolean; log: Map<string, BreakRecord> } {
  const log = new Map<string, BreakRecord>()
  const pageBreakBefore = (info: PdfNodeInfo): boolean => {
    if (typeof info.id !== 'string' || !info.id.startsWith(BREAK_ID_PREFIX)) return false
    const key = info.id.slice(BREAK_ID_PREFIX.length)
    const page = info.startPosition?.pageNumber ?? 1
    const atTop = (info.startPosition?.verticalRatio ?? 0) < AT_TOP_RATIO
    log.set(key, atTop ? { startPage: page, lastPage: page - 1 } : { startPage: page + 1, lastPage: page })
    return !atTop
  }
  return { pageBreakBefore, log }
}
