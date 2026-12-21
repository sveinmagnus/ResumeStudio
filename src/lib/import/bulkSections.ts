/**
 * PURE DATA: which sections take a bulk add, and what each is called there.
 * Its own module because every section's sort bar asks on first paint, while
 * the bulk-add spec (lib/import/bulkImport) is only needed once the modal
 * opens, and stays in that modal's lazy chunk.
 */

import { lookup } from '../../../shared/lookup'

/** The sections that accept a bulk add. */
export type BulkSectionKey =
  | 'projects' | 'work_experiences' | 'positions' | 'educations' | 'courses'
  | 'certifications' | 'presentations' | 'publications' | 'honor_awards'
  | 'recommendations' | 'references' | 'key_qualifications' | 'key_competencies'

/** Each bulk section's name in the bulk-add wording ("Add many courses…"). */
export const BULK_SECTION_LABELS: Record<BulkSectionKey, string> = {
  projects: 'Projects',
  work_experiences: 'Employment',
  positions: 'Other roles',
  educations: 'Education',
  courses: 'Courses',
  certifications: 'Certifications',
  presentations: 'Presentations',
  publications: 'Publications',
  honor_awards: 'Awards',
  recommendations: 'Recommendations',
  references: 'References',
  key_qualifications: 'Professional summary',
  key_competencies: 'Key competencies',
}

/** True when this section offers a bulk add (drives the SortBar button). */
export function isBulkSection(section: string): section is BulkSectionKey {
  return lookup<string | null>(BULK_SECTION_LABELS, section, null) !== null
}
