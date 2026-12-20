/**
 * An item's title and subtitle as the EDITOR names it — the view editor's item
 * list, search, completeness, the tailoring catalog. Thin reads of the section
 * catalog, so they agree with every render path. Exports use the descriptors
 * themselves (an anonymised client never reaches an export title).
 */
import { SECTION_CATALOG, type AnyItem } from './sectionCatalog'
import { renderKeyFor } from './viewSectionPlan'

export function getItemTitle(sectionKey: string, item: unknown, locale: string): string {
  const it = item as AnyItem
  const desc = SECTION_CATALOG[renderKeyFor(sectionKey)]
  return desc ? desc.title(it, locale) : String(it.id || 'Item')
}

export function getItemSubtitle(sectionKey: string, item: unknown, locale: string): string {
  const desc = SECTION_CATALOG[renderKeyFor(sectionKey)]
  return desc?.subtitle?.(item as AnyItem, locale) ?? ''
}
