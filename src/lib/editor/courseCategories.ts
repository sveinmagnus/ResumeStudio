/**
 * PURE: the shared item "category" vocabulary — the SINGLE source for the
 * Courses, Certifications, Presentations and Publications editor dropdowns, the
 * card subtitle, the editor "type" filter, and the view-editor "By type"
 * quick-select facet, so they can't drift.
 *
 * ONE vocabulary across all four sections, not four: the point of a category is
 * to answer "which subject area is this" the same way wherever the evidence
 * happens to live, so a view can select the security material regardless of
 * whether it was a course, a certificate, a talk or a paper. The module keeps
 * its `course*` names because those are the values stored on disk.
 *
 * A Publication also carries `publication_type`, which is a different question
 * — what KIND of artefact it is (article, thesis, book) — and IS exported. The
 * category is orthogonal to it and is not.
 *
 * English-only, like `lib/editor/employmentTypes.ts` (NOT localized like
 * positionTypes / publicationTypes): a category is an EDITOR-ONLY organizing
 * tool — it is never rendered in an export — so it stays on the editor side of
 * the export/editor boundary (see lib/export/exportStrings.ts on why editor chrome
 * isn't localized, and CLAUDE.md §12).
 */

import { lookup } from '../../../shared/lookup'

// NOTE: `value` is the opaque key stored on the item — never change an
// existing value or that item silently loses its category. Labels are free to
// change (editor-only, never exported). `management` is kept (relabelled to
// "Company and board management") so items tagged before the management split
// keep a category; the new facet of that split is `project_management`.
const RAW_COURSE_CATEGORIES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'technical_expertise', label: 'Expertise, technical' },
  { value: 'non_technical_expertise', label: 'Expertise, non-technical' },
  { value: 'finance', label: 'Finance & Investments' },
  { value: 'management', label: 'Company and board management' },
  { value: 'project_management', label: 'Project management' },
  { value: 'creativity_agile', label: 'Creativity & Agile processes' },
  { value: 'architecture_design', label: 'Architecture & Design' },
  { value: 'food_beverage', label: 'Food & Beverage' },
  { value: 'sales', label: 'Sales' },
  { value: 'soft_skills', label: 'Soft skills' },
  { value: 'communication', label: 'Communication' },
  { value: 'health_safety', label: 'Health & Safety' },
  { value: 'legal_compliance', label: 'Legal & Compliance' },
  { value: 'sustainability', label: 'Sustainability' },
  { value: 'quality', label: 'Quality' },
  { value: 'personal_development', label: 'Personal development' },
  { value: 'leisure', label: 'Leisure' },
  { value: 'vehicles', label: 'Vehicles' },
  { value: 'medical', label: 'Medical' },
]

/**
 * The vocabulary, sorted alphabetically by label — the ORDER every consumer
 * (editor dropdown, card subtitle, editor Filter, view "By type" facet) shows.
 * Sorting here (not per consumer) keeps them consistent and stays correct when
 * a new category is added to the raw list above. `value` is what's stored, so
 * reordering is display-only and safe.
 */
export const COURSE_CATEGORIES: ReadonlyArray<{ value: string; label: string }> =
  [...RAW_COURSE_CATEGORIES].sort((a, b) => a.label.localeCompare(b.label))

const LABELS: Record<string, string> = Object.fromEntries(
  COURSE_CATEGORIES.map((t) => [t.value, t.label]),
)

/**
 * Human label for a stored item category; '' for none/unknown.
 *
 * Via `lookup`, not `LABELS[value]`: the key comes from stored resume JSON, so
 * `'toString'` would otherwise return the INHERITED function — truthy, so the
 * `|| ''` fallback never fires — and the card subtitle that interpolates this
 * would print `function toString() { [native code] }`. See shared/lookup.ts.
 */
export function courseCategoryLabel(value: string | null | undefined): string {
  return value == null ? '' : lookup(LABELS, value, '')
}
