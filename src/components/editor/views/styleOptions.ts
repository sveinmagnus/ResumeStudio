import type { SummaryLayout, FullLayout, DateFormat, BulletStyle } from '../../../../shared/types'

// Option lists shared by the section panel, the parts list and the view-wide
// controls. Their own module so the parts list can use them without an import
// cycle through the panel that renders it.

// Item-layout option lists (the view-wide defaults a section's parts list
// derives from until it is arranged). "Org" is the item's organisation/role
// descriptor; "Date" its date or start–end range.
export const SUMMARY_LAYOUT_OPTIONS: Array<[SummaryLayout, string]> = [
  ['date-title-org', 'Date \u2192 Title \u2192 Org'],
  ['date-org-title', 'Date \u2192 Org \u2192 Title'],
  ['org-title-date', 'Org \u2192 Title \u2192 Date'],
  ['org-date-title', 'Org \u2192 Date \u2192 Title'],
  ['title-org-date', 'Title \u2192 Org \u2192 Date'],
  ['title-date-org', 'Title \u2192 Date \u2192 Org'],
]
export const FULL_LAYOUT_OPTIONS: Array<[FullLayout, string]> = [
  ['title-org-date', 'Title first (org, date)'],
  ['title-date-org', 'Title first (date, org)'],
  ['lead-org-date',  'Date/org first (org, date)'],
  ['lead-date-org',  'Date/org first (date, org)'],
]
export const DATE_FORMAT_OPTIONS: Array<[DateFormat, string]> = [
  ['month-year',     'Month Year (Mar 2021)'],
  ['month-year-full', 'Full month Year (March 2021)'],
  ['year-month',     'Year Month (2021 Mar)'],
  ['month-year-num', 'Month/Year numeric (03/2021)'],
  ['month-year-dot', 'Month.Year numeric (03.2021)'],
  ['year-month-num', 'Year/Month numeric (2021/03)'],
  ['year-only',      'Year only (2021)'],
]
// Bullet glyph options — the label shows the actual glyph so the picker is a
// visual preview.
export const BULLET_STYLE_OPTIONS: Array<[BulletStyle, string]> = [
  ['disc',   '\u2022 Dot'],
  ['dash',   '\u2013 Dash'],
  ['arrow',  '\u203a Arrow'],
  ['square', '\u25aa Square'],
]
