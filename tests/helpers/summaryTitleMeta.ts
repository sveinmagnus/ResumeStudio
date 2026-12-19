import type { SummaryView } from '../../src/lib/views/sectionCatalog'

/**
 * Flatten a structured summary to a title + meta line in the catalog's own part
 * order, ignoring the view's chosen layout. What a summary SAYS, independent of
 * where the parts sit, which is what the descriptor tests assert on.
 */
export function summaryTitleMeta(v: SummaryView): { title: string; meta: string[] } {
  let title = ''
  let start = ''
  let end = ''
  const meta: string[] = []
  for (const p of v.parts) {
    if (p.key === 'title') { title = p.value; continue }
    if (p.key === 'start') { start = p.value; continue }
    if (p.key === 'end') { end = p.value; continue }
    if (p.value) meta.push(p.value)
  }
  const range = [start, end].filter(Boolean).join(' – ')
  if (range) meta.push(range)
  return { title, meta }
}
