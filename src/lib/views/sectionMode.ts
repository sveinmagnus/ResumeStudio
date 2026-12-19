/**
 * PURE: a view section's render mode as the editor shows it — one control,
 * Off / Tabulated / Summary / Full — over the stored pair it stands for,
 * `detail` plus `tabulate`.
 *
 * `tabulate` is inherited: a section without its own value takes the view's
 * "Aligned columns" setting (`resolveSectionStyle`). So the mode shown has to
 * be read the same way, or a section printing as a grid shows as Summary —
 * and choosing Summary has to WRITE `false` when the view says columns, since
 * clearing the section's value only hands it back to the view.
 */

import type { ViewSection } from '../../../shared/types'

export type SectionMode = 'off' | 'tabulated' | 'summary' | 'full'

/**
 * Which modes a section offers. The profile is prose and a recommendation is a
 * quote in either detail, so neither has a grid to tabulate into. The skill
 * matrix is a table in every mode: Summary lists the highlighted skills, Full
 * every skill.
 */
export function sectionModes(key: string): SectionMode[] {
  if (key === 'key_qualifications' || key === 'recommendations' || key === 'skill_matrix') {
    return ['off', 'summary', 'full']
  }
  return ['off', 'tabulated', 'summary', 'full']
}

/** Whether summary lines of this section print as a grid, the view's setting included. */
export function tabulatesNow(section: Pick<ViewSection, 'key' | 'style'>, viewTabulate: boolean | undefined): boolean {
  if (!sectionModes(section.key).includes('tabulated')) return false
  return section.style?.tabulate ?? !!viewTabulate
}

/** The mode the editor shows for a section. */
export function sectionModeOf(section: ViewSection, viewTabulate: boolean | undefined): SectionMode {
  if (section.detail === 'off') return 'off'
  if (section.detail === 'full') return 'full'
  return tabulatesNow(section, viewTabulate) ? 'tabulated' : 'summary'
}

/** The section with `mode` chosen. Leaves `tabulate` to the view where that already says the right thing. */
export function withSectionMode(section: ViewSection, mode: SectionMode, viewTabulate: boolean | undefined): ViewSection {
  if (mode === 'off') return { ...section, detail: 'off' }
  if (mode === 'full') return { ...section, detail: 'full' }
  const nextStyle = { ...(section.style ?? {}) }
  const want = mode === 'tabulated'
  if (want === !!viewTabulate || !sectionModes(section.key).includes('tabulated')) delete nextStyle.tabulate
  else nextStyle.tabulate = want
  const style = Object.keys(nextStyle).length ? nextStyle : undefined
  return { ...section, detail: 'summary', style }
}
