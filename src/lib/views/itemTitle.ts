/**
 * An item's title and subtitle as the EDITOR names it — the view editor's item
 * list, search, completeness, the tailoring catalog. Read from sectionTitles,
 * which the export catalog spreads in, so they agree with every render path. Exports use the descriptors
 * themselves (an anonymised client never reaches an export title).
 */
import { SECTION_TITLES } from './sectionTitles'
import { renderKeyFor } from './viewSectionPlan'

type Item = Record<string, unknown>

export function getItemTitle(sectionKey: string, item: unknown, locale: string): string {
  const naming = SECTION_TITLES[renderKeyFor(sectionKey)]
  return naming ? naming.title(item as Item, locale) : String((item as Item).id || 'Item')
}

export function getItemSubtitle(sectionKey: string, item: unknown, locale: string): string {
  return SECTION_TITLES[renderKeyFor(sectionKey)]?.subtitle?.(item as Item, locale) ?? ''
}
