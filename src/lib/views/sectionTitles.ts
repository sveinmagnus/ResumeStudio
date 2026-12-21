/**
 * PURE: every section's item title and subtitle — the name an item goes by in
 * the editor's lists, search, sorting and completeness, and in each export
 * descriptor (lib/views/sectionCatalog spreads these in, so the two can never
 * disagree).
 *
 * Its own module because the editor's first paint needs the names, not the
 * renderers: reaching them through the catalog loaded the part layouts and
 * every export string with the app shell.
 */

import type { LocalizedString } from '../../../shared/types'
import { resolve, fmtRange } from '../core/locales'
import { publicationTypeLabel } from '../editor/publicationTypes'
import { positionTypeLabel } from '../editor/positionTypes'

type Item = Record<string, unknown>
type YM = { year: number; month: number | null } | null

/** How an item is named: its title, and optionally a line under it. */
export interface ItemNaming {
  title(it: Item, locale: string): string
  subtitle?(it: Item, locale: string): string
}

const ls = (it: Item, field: string, locale: string): string =>
  resolve(it[field] as LocalizedString | undefined, locale)

const rawRange = (it: Item): string => fmtRange(it.start as YM, it.end as YM)

/** Publication publisher with its type in parentheses, e.g. "IEEE (Research Publication)". */
export const publisherWithType = (it: Item, locale: string): string => {
  const pub = ls(it, 'publisher', locale)
  const type = publicationTypeLabel(it.publication_type as string | undefined, locale)
  if (pub && type) return `${pub} (${type})`
  return pub || (type ? `(${type})` : '')
}

export const SECTION_TITLES: Record<string, ItemNaming> = {
  // The editor title deliberately shows the REAL client, never the anonymised
  // alias, so the consultant always recognises the project (exports use
  // sectionCatalog.projectCustomer instead).
  projects: {
    title: (it, locale) => ls(it, 'customer', locale) || ls(it, 'description', locale) || 'Untitled project',
    subtitle: (it) => rawRange(it),
  },
  key_qualifications: { title: (it, locale) => ls(it, 'tag_line', locale) || 'Untitled profile' },
  key_competencies: { title: (it, locale) => ls(it, 'title', locale) || 'Untitled competency' },
  recommendations: {
    title: (it) => (it.recommender_name as string) || 'Recommendation',
    subtitle: (it, locale) =>
      [ls(it, 'recommender_title', locale), it.recommender_company].filter(Boolean).join(', '),
  },
  work_experiences: {
    title: (it, locale) => ls(it, 'employer', locale) || 'Untitled employer',
    subtitle: (it, locale) => {
      const r = rawRange(it)
      return `${ls(it, 'role_title', locale)}${r ? ' · ' + r : ''}`
    },
  },
  educations: {
    title: (it, locale) => ls(it, 'school', locale) || 'Untitled school',
    subtitle: (it, locale) => {
      const r = rawRange(it)
      return `${ls(it, 'degree', locale)}${r ? ' · ' + r : ''}`
    },
  },
  courses: {
    title: (it, locale) => ls(it, 'name', locale) || 'Untitled',
    subtitle: (it) => rawRange(it),
  },
  certifications: {
    title: (it, locale) => ls(it, 'name', locale) || 'Untitled',
    subtitle: (it, locale) => ls(it, 'organiser', locale),
  },
  // The ORGANISATION is the heading, with the role name on the line below.
  // The position TYPE is an editor-only organizing field and never exported.
  positions: {
    title: (it, locale) => ls(it, 'organisation', locale) || ls(it, 'name', locale) || 'Untitled',
    subtitle: (it, locale) => {
      const r = rawRange(it)
      const role = [ls(it, 'name', locale), positionTypeLabel(it.position_type as string | undefined, locale)].filter(Boolean).join(' · ')
      return `${role}${r ? ' · ' + r : ''}`
    },
  },
  spoken_languages: { title: (it, locale) => ls(it, 'name', locale) || 'Untitled' },
  technology_categories: { title: (it, locale) => ls(it, 'name', locale) || 'Untitled' },
  presentations: {
    title: (it, locale) => ls(it, 'title', locale) || 'Untitled',
    subtitle: (it, locale) => ls(it, 'event', locale),
  },
  honor_awards: { title: (it, locale) => ls(it, 'name', locale) || 'Untitled' },
  publications: {
    title: (it, locale) => ls(it, 'title', locale) || 'Untitled',
    subtitle: (it, locale) => publisherWithType(it, locale),
  },
  references: { title: (it) => (it.name as string) || 'Unnamed' },
  // Registries — present for editor / search titles only, never rendered as sections.
  skills: { title: (it, locale) => ls(it, 'name', locale) || 'Unnamed skill' },
  roles: { title: (it, locale) => ls(it, 'name', locale) || 'Unnamed role' },
  industries: { title: (it, locale) => ls(it, 'name', locale) || 'Unnamed industry' },
}
