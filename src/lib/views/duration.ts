/**
 * PURE: how long a dated item lasted, written after its dates — "(3y 2m)".
 *
 * A view chooses whether and how (`ViewStyle.duration`, overridden per section
 * by `SectionStyle.duration`): compact "3y 2m", mid "3 yrs 2 mths", or full
 * "3 years 2 months". The words come from `Intl.NumberFormat`'s year and month
 * units in the export language, so every offered locale has them, plurals
 * included, without a string table here.
 *
 * The span is INCLUSIVE in whole months, as a CV reads it: March to May is
 * three months. A year without a month counts from January when it starts the
 * range and to December when it ends it; an ongoing item counts to `now`.
 */
import type { YearMonth } from '../../../shared/types'
import { bcp47 } from '../core/locales'

export type DurationStyle = 'compact' | 'mid' | 'full'

/** The settings a view or section can store: a style, or 'off' to override a view default. */
export type DurationSetting = DurationStyle | 'off'

const STYLES: readonly string[] = ['compact', 'mid', 'full']

/** A stored setting made safe (untrusted view JSON): a known style, 'off', or undefined. */
export function normalizeDurationSetting(v: unknown): DurationSetting | undefined {
  if (v === 'off') return 'off'
  return typeof v === 'string' && STYLES.includes(v) ? (v as DurationStyle) : undefined
}

/** The style that applies: the section's own setting, else the view's; 'off' means none. */
export function resolveDuration(section: unknown, view: unknown): DurationStyle | undefined {
  const s = normalizeDurationSetting(section) ?? normalizeDurationSetting(view)
  return s === 'off' ? undefined : s
}

function validYm(v: unknown): v is YearMonth {
  return !!v && typeof v === 'object' && typeof (v as YearMonth).year === 'number' && Number.isFinite((v as YearMonth).year)
}

/** Inclusive whole months from `start` to `end` (to `now` when ongoing); null without a start. */
export function spanMonths(start: unknown, end: unknown, now: Date = new Date()): number | null {
  if (!validYm(start)) return null
  const s = start.year * 12 + ((start.month ?? 1) - 1)
  const e = validYm(end)
    ? end.year * 12 + ((end.month ?? 12) - 1)
    : now.getFullYear() * 12 + now.getMonth()
  const months = e - s + 1
  return months > 0 ? months : null
}

const UNIT_DISPLAY: Record<DurationStyle, 'narrow' | 'short' | 'long'> = {
  compact: 'narrow', mid: 'short', full: 'long',
}

function unitText(n: number, unit: 'year' | 'month', style: DurationStyle, locale: string): string {
  try {
    return new Intl.NumberFormat(bcp47(locale), { style: 'unit', unit, unitDisplay: UNIT_DISPLAY[style] }).format(n)
  } catch {
    return `${n}${unit === 'year' ? 'y' : 'm'}`
  }
}

/** "3y 2m" / "3 yrs 2 mths" / "3 years 2 months"; '' for a span of nothing. */
export function fmtDuration(months: number, style: DurationStyle, locale: string): string {
  const m = Math.max(0, Math.round(months))
  if (!m) return ''
  const y = Math.floor(m / 12)
  const mo = m % 12
  return [y ? unitText(y, 'year', style, locale) : '', mo ? unitText(mo, 'month', style, locale) : '']
    .filter(Boolean).join(' ')
}

/** " (3y 2m)" for a range, or '' when there is no style or nothing to measure. */
export function durationSuffix(
  start: unknown, end: unknown, style: DurationStyle | undefined, locale: string, now: Date = new Date(),
): string {
  if (!style) return ''
  const months = spanMonths(start, end, now)
  const text = months ? fmtDuration(months, style, locale) : ''
  return text ? ` (${text})` : ''
}
