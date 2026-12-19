/**
 * PURE: the Skill Matrix view section (roadmap F9) — the competency-matrix
 * format Nordic tenders ask for: skill × years × proficiency × last-used.
 *
 * A synthetic, view-only section like Promoted Projects: it derives rows from
 * the skill registry + project usage instead of owning a store array. Both
 * render paths (and the text adapter) consume `skillMatrixRows`; the renderers
 * own all escaping.
 *
 * Detail semantics for the section: 'full' = every skill, 'summary' =
 * highlighted skills only. Selection is by CATEGORY: a skill whose linked
 * category id is in the view's excluded list is dropped (the view editor shows
 * category toggles for this section, shared with the Skills Showcase).
 */

import type { ResumeStore, ResumeView, YearMonth, SortMode, DividerStyle } from '../../../shared/types'
import { dividerSpec, type DividerSpec } from './viewStyle'
import { resolve, fmtDate, type DateFormat } from '../core/locales'
import { xs, fmtYears } from '../export/exportStrings'
import { skillExperience } from '../core/experience'

export interface SkillMatrixRow {
  /** Skill registry id (excludable via the view's item list). */
  id: string
  name: string
  /**
   * Display category: the authoritative Quadim classification stamped at
   * import (F12 pt4) when present, else the skill's free-text `category`.
   * '' when the skill is uncategorized.
   */
  category: string
  /** Experience in years, one decimal. 0 = unknown. */
  years: number
  /** 0–5; 0 = unknown (CVpartner imports often carry no proficiency). */
  proficiency: number
  /** Most recent usage across referencing projects; null = no dated usage. */
  lastUsed: YearMonth | null
  /** True when a referencing project is still running. */
  ongoing: boolean
  highlighted: boolean
}

const monthsOf = (ym: YearMonth): number => ym.year * 12 + (ym.month ?? 1)

export interface SkillMatrixOptions {
  /** 'summary' detail: highlighted skills only. */
  highlightedOnly?: boolean
  /** The view's sort for the section (see MATRIX_SORT_MODES); default 'custom'. */
  sort?: SortMode
}

/** Build the matrix rows for a view: registry + project usage, view exclusions applied. */
export function skillMatrixRows(
  store: ResumeStore,
  view: ResumeView,
  locale: string,
  opts: SkillMatrixOptions = {},
): SkillMatrixRow[] {
  const excluded = new Set(view.excluded_item_ids)
  const nowYm: YearMonth = { year: new Date().getFullYear(), month: new Date().getMonth() + 1 }
  // Category name for the matrix's Category column — '' (omit) when the
  // skill's classification and linked category are both unset, distinct from
  // effectiveSkillCategory's "Uncategorized" (a UI label, not export data).
  const categoryNames = new Map((store.skill_categories ?? []).map((c) => [c.id, resolve(c.name, locale)]))

  // Per-skill last-used / ongoing flags from enabled projects. The YEARS value
  // comes from lib/core/experience.ts so the matrix, the Skill Registry editor and
  // the exports all agree on one computed number.
  const usage = new Map<string, { lastUsed: YearMonth | null; ongoing: boolean }>()
  for (const p of store.projects) {
    if (p.disabled) continue
    for (const ps of p.skills) {
      if (!ps.skill_id) continue
      let u = usage.get(ps.skill_id)
      if (!u) { u = { lastUsed: null, ongoing: false }; usage.set(ps.skill_id, u) }
      if (p.start) {
        const end = p.end ?? nowYm
        if (!p.end) u.ongoing = true
        if (!u.lastUsed || monthsOf(end) > monthsOf(u.lastUsed)) u.lastUsed = p.end ? p.end : nowYm
      }
    }
  }

  return store.skills
    // Drop a skill when its own id OR its linked category id is excluded — the
    // matrix is toggled by category, but honour any legacy per-skill exclusions.
    .filter((s) => !s.disabled && !excluded.has(s.id) && !(s.category_id && excluded.has(s.category_id)))
    .filter((s) => !opts.highlightedOnly || s.is_highlighted)
    .map((s): SkillMatrixRow => {
      const u = usage.get(s.id)
      const years = Math.round((skillExperience(store, s).totalMonths / 12) * 10) / 10
      return {
        id: s.id,
        name: resolve(s.name, locale),
        category: s.classification?.trim() || (s.category_id ? categoryNames.get(s.category_id) ?? '' : ''),
        years,
        proficiency: Math.max(0, Math.min(5, Math.round(s.proficiency || 0))),
        lastUsed: u?.ongoing ? null : u?.lastUsed ?? null,
        ongoing: u?.ongoing ?? false,
        highlighted: s.is_highlighted,
      }
    })
    .filter((r) => r.name !== '')
    .sort(matrixComparator(opts.sort ?? 'custom', locale))
}

/** The sort modes the matrix offers, in menu order. */
export const MATRIX_SORT_MODES: readonly SortMode[] = ['custom', 'alpha', 'alpha_desc', 'date', 'date_asc']

/**
 * The matrix's own names for those modes. Its rows are computed, not
 * arranged, so "custom" here is the order a tender reader expects —
 * highlighted skills first, then the most experience — and "date" is when the
 * skill was last used.
 */
export const MATRIX_SORT_LABELS: Partial<Record<SortMode, string>> = {
  custom: 'Highlighted, then most experience',
  alpha: 'Alphabetical (A–Z)',
  alpha_desc: 'Alphabetical (Z–A)',
  date: 'Last used (most recent)',
  date_asc: 'Last used (oldest)',
}

/** A last-used position: a running project is the most recent; unknown is the oldest. */
const lastUsedKey = (r: SkillMatrixRow): number =>
  r.ongoing ? Number.MAX_SAFE_INTEGER : r.lastUsed ? monthsOf(r.lastUsed) : -1

function matrixComparator(sort: SortMode, locale: string): (a: SkillMatrixRow, b: SkillMatrixRow) => number {
  const byName = (a: SkillMatrixRow, b: SkillMatrixRow) => a.name.localeCompare(b.name, locale)
  switch (sort) {
    case 'alpha': return byName
    case 'alpha_desc': return (a, b) => byName(b, a)
    case 'date': return (a, b) => lastUsedKey(b) - lastUsedKey(a) || byName(a, b)
    case 'date_asc': return (a, b) => lastUsedKey(a) - lastUsedKey(b) || byName(a, b)
    default:
      return (a, b) => Number(b.highlighted) - Number(a.highlighted) || b.years - a.years || byName(a, b)
  }
}

/**
 * How the matrix's rows are set, from the section's density and divider — the
 * same two controls every other section has, read as a table would: density is
 * the cell padding, the divider is the rule between rows. A short rule cannot
 * be short across a table row, so it draws full width; "space only" draws none.
 */
export interface MatrixRowStyle {
  /** Vertical cell padding, in points. */
  padPt: number
  /** The rule between body rows. */
  rule: DividerSpec
}

export function matrixRowStyle(
  resolved: { item_divider: boolean; divider_style: DividerStyle },
  tokens: { itemGapPx: number; accentHex: string },
): MatrixRowStyle {
  return {
    padPt: Math.round(tokens.itemGapPx * 0.22 * 10) / 10,
    rule: { ...dividerSpec(resolved, tokens.accentHex), widthPt: null },
  }
}

/**
 * Display string for the last-used column: a localized 'Ongoing', a formatted
 * date, or ''. Takes the section's resolved `format` so this column matches
 * every other date in the export — it silently rendered 'month-year' before,
 * ignoring the view's choice.
 */
export function fmtLastUsed(row: SkillMatrixRow, locale = 'en', format: DateFormat = 'month-year'): string {
  if (row.ongoing) return xs('ongoing', locale)
  return row.lastUsed ? fmtDate(row.lastUsed, format, locale) : ''
}

/** Display string for proficiency: '4/5' or '' when unknown. */
export function fmtProficiency(p: number): string {
  return p > 0 ? `${p}/5` : ''
}

/**
 * The matrix as text, for every adapter: the localized column headings and
 * one row of cells per skill. The Category column appears only when some skill
 * has a category, the Last used column only when the section shows dates.
 */
export function matrixCells(
  rows: readonly SkillMatrixRow[], locale: string, showDates: boolean, format: DateFormat,
): { header: string[]; cells: string[][] } {
  const showCategory = rows.some((r) => r.category)
  return {
    header: [
      xs('matrix_skill', locale),
      ...(showCategory ? [xs('matrix_category', locale)] : []),
      xs('matrix_experience', locale),
      xs('matrix_proficiency', locale),
      ...(showDates ? [xs('matrix_last_used', locale)] : []),
    ],
    cells: rows.map((r) => [
      r.name,
      ...(showCategory ? [r.category] : []),
      fmtYears(r.years, locale),
      fmtProficiency(r.proficiency),
      ...(showDates ? [fmtLastUsed(r, locale, format)] : []),
    ]),
  }
}
