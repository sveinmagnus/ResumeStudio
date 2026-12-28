import type { ItemView } from '../../src/lib/views/sectionCatalog'

/**
 * The plain facts an item draws under its heading, in the order it draws them:
 * the texts on its details and fact lines, dates included. An inline item has
 * one line, and that is it.
 */
export function detailsOf(v: ItemView): string[] {
  if (!v.rows) return v.meta ?? []
  return v.rows.flatMap((r) => {
    if (r.kind === 'details') return r.lines.flat().map((t) => t.text)
    return r.kind === 'facts' ? r.segs.map((t) => t.text) : []
  })
}
