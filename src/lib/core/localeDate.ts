/**
 * Full dates (day precision) written and read in the EDITOR's primary locale.
 *
 * A native `<input type="date">` draws its value in the browser's own UI
 * locale and ignores the page's `lang`, so a Norwegian CV in an English Chrome
 * showed a date of birth as 12/31/1980. These helpers let a plain text input
 * show and accept the order the primary locale uses (31.12.1980) while the
 * stored value stays ISO `YYYY-MM-DD`.
 *
 * Pure module — Intl only, no React, no DOM.
 */

import { bcp47 } from './locales'

type Part = 'day' | 'month' | 'year'

export interface DatePattern {
  /** The three fields in the order the locale writes them. */
  order: Part[]
  /** The separator between them ('.', '/', '-', …). */
  sep: string
}

const FALLBACK: DatePattern = { order: ['year', 'month', 'day'], sep: '-' }

/**
 * The tag whose date ORDER a locale is written in. Only `en` differs from
 * `bcp47`: bare `en` resolves to US month-first order, while the app offers
 * English under a British flag beside fourteen day-first European languages,
 * and a consultant's CV is read the same way. Day-first, not "accept both":
 * guessing per entry would make 03/04/1980 mean whichever reading the parser
 * prefers, and an existing ISO value is unaffected either way.
 */
export function dateOrderTag(locale: string): string {
  return locale === 'en' ? 'en-GB' : bcp47(locale)
}

function formatter(locale: string): Intl.DateTimeFormat | null {
  try {
    return new Intl.DateTimeFormat(dateOrderTag(locale), {
      day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
    })
  } catch {
    return null
  }
}

/** How `locale` writes a numeric date, read off Intl rather than tabled here. */
export function datePattern(locale: string): DatePattern {
  const f = formatter(locale)
  if (!f) return FALLBACK
  const parts = f.formatToParts(new Date(Date.UTC(2000, 10, 22)))
  const order = parts.map((p) => p.type).filter((t): t is Part => t === 'day' || t === 'month' || t === 'year')
  const lit = parts.find((p) => p.type === 'literal')?.value.trim() || '-'
  return order.length === 3 ? { order, sep: lit } : FALLBACK
}

/** A placeholder spelling out the order, e.g. "DD.MM.YYYY". */
export function datePlaceholder(locale: string): string {
  const { order, sep } = datePattern(locale)
  const word: Record<Part, string> = { day: 'DD', month: 'MM', year: 'YYYY' }
  return order.map((p) => word[p]).join(sep)
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

/** An ISO date written the locale's way; anything that is not ISO passes through. */
export function formatIsoDate(iso: string, locale: string): string {
  const m = ISO.exec(iso.trim())
  if (!m) return iso
  const { order, sep } = datePattern(locale)
  const val: Record<Part, string> = { year: m[1], month: m[2], day: m[3] }
  return order.map((p) => val[p]).join(sep)
}

function validDay(y: number, mo: number, d: number): boolean {
  if (mo < 1 || mo > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate()
}

/**
 * Read a date typed in the locale's order, with any non-digit separators.
 * An ISO date is accepted too, whatever the locale. Returns ISO `YYYY-MM-DD`,
 * `''` for blank input, or `null` when the text is not a real date.
 */
export function parseLocaleDate(text: string, locale: string): string | null {
  const t = text.trim()
  if (!t) return ''
  const iso = ISO.exec(t)
  const nums = iso ? null : t.split(/\D+/).filter(Boolean)
  let y: number, mo: number, d: number
  if (iso) {
    [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
  } else {
    if (!nums || nums.length !== 3) return null
    const { order } = datePattern(locale)
    const val = {} as Record<Part, number>
    order.forEach((p, i) => { val[p] = Number(nums[i]) })
    if (nums[order.indexOf('year')].length !== 4) return null
    ;[y, mo, d] = [val.year, val.month, val.day]
  }
  if (!validDay(y, mo, d)) return null
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** The twelve short month names in `locale` ("jan.", "feb.", … for Norwegian). */
export function shortMonthNames(locale: string): string[] {
  let f: Intl.DateTimeFormat
  try {
    f = new Intl.DateTimeFormat(bcp47(locale), { month: 'short', timeZone: 'UTC' })
  } catch {
    f = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' })
  }
  return Array.from({ length: 12 }, (_, i) => f.format(new Date(Date.UTC(2000, i, 1))))
}

/**
 * An ISO date spelled out with the month as a word ("3 April 1980"), so a
 * typed numeric date can be echoed back unambiguously before it is committed.
 * Empty for anything that is not a full ISO date.
 */
export function spellIsoDate(iso: string, locale: string): string {
  const m = ISO.exec(iso.trim())
  if (!m) return ''
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  try {
    return new Intl.DateTimeFormat(dateOrderTag(locale), {
      day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
    }).format(at)
  } catch {
    return iso
  }
}
