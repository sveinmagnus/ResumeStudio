/**
 * PURE: render the CV (or one section of it) as compact text for a prompt.
 *
 * Every advanced assist starts by showing the model the CV, and they must all
 * show it the SAME way — one item-id convention, one date format, one rule
 * about what gets included. When each advisor built its own bundle, a finding
 * that pointed at an item id from one prompt could not be resolved by another's
 * validator, and the model saw a different document depending on which button
 * was pressed.
 *
 * Design rules:
 *  - **Ids are verbatim and required.** Findings and proposals point back at
 *    items by id; a shortened or re-numbered id can't be resolved, and a model
 *    asked to invent a reference will.
 *  - **One locale.** These passes reason about the text a reader will see, and
 *    interleaving languages makes "is this inconsistent?" unanswerable. The
 *    cross-language pass (semantic drift) is the deliberate exception and asks
 *    for both columns explicitly.
 *  - **Rich text is flattened** (`richToPlain`), so the model never sees markup
 *    it would echo back into a field that then has to be re-sanitised.
 *  - **A pass that REWRITES asks for `exact`**: it may only replace text it was
 *    shown whole, and only in the language it is writing.
 *  - **Disabled items are excluded**, exactly as they are from every export —
 *    advice about content that never ships is noise.
 *  - **What a prompt asks about is in here**: linked skills, roles and industries,
 *    every date, the spoken languages, and today, without which "is the newest
 *    material old?" and "has this expired?" are guesses. The caller passes today.
 */

import type { ResumeStore, LocalizedString, YearMonth } from '../../../../shared/types'
import { resolve } from '../../core/locales'
import { richToPlain } from '../../core/richText'
import { CV_SECTIONS, fieldsOf, isAdvisorSection, itemsOf } from '../../../../shared/cvFields'
import { sectionLabel } from '../../core/sections'
import { ORGANISATION_FIELDS } from '../glossary'
import { lookup } from '../../../../shared/lookup'

/** Cap per field, so one enormous description can't crowd out the whole CV. */
const DEFAULT_FIELD_CHARS = 1200

/** Shown and cited, never written to: levels are not prose, so `cvFields` leaves it out. */
const LANGUAGE_SECTION = 'spoken_languages'

const DIGEST_SECTIONS: readonly string[] = [...CV_SECTIONS, LANGUAGE_SECTION]

/** True when a reply may cite `section`: the ones a digest shows. */
export function isDigestSection(section: string, data: ResumeStore): boolean {
  return isAdvisorSection(section, data)
    || (section === LANGUAGE_SECTION && Array.isArray(data.spoken_languages))
}

/** The items a digest shows for a section. Never throws on a bad key. */
export function digestItems(data: ResumeStore, section: string): Array<Record<string, unknown>> {
  if (section !== LANGUAGE_SECTION) return itemsOf(data, section)
  return (data.spoken_languages ?? []).filter((l) => l && !l.disabled) as unknown as Array<Record<string, unknown>>
}

export interface DigestOptions {
  /** Which locale's text to show. */
  locale: string
  /** Restrict to these sections (default: every digest section with items). */
  sections?: readonly string[]
  /** The date the prompt is written on. Printed first, so ages can be judged. */
  today?: Date
  /**
   * For a digest of what one DOCUMENT contains: leave out the links no export
   * prints (an employment's role types, a course's skills). A letter that cites
   * one sends its reader looking for something that is not there.
   */
  printedOnly?: boolean
  /** Per-field character cap. */
  maxFieldChars?: number
  /** Include the short_description fields (off for passes that ignore them). */
  includeShort?: boolean
  /**
   * For a pass whose reply REPLACES fields: every field whole, its paragraphs
   * and list items on lines of their own, and only what is stored in `locale`.
   * The fallback chain would show another language's text for an empty slot, and
   * the "rewrite" of it would land in that slot.
   */
  exact?: boolean
}

/** What one locale slot stores, verbatim; '' when it holds no text of its own. */
export function slotOf(ls: unknown, locale: string): string {
  if (!ls || typeof ls !== 'object') return ''
  const v: unknown = lookup<unknown>(ls as LocalizedString, locale, '')
  return typeof v === 'string' ? v : ''
}

/** One slot as an `exact` digest shows it: indented under its key when it has several lines. */
function exactText(ls: unknown, locale: string): string {
  const lines = richToPlain(slotOf(ls, locale)).split('\n').map((l) => l.trimEnd()).filter(Boolean)
  return lines.length > 1 ? lines.map((l) => `\n    ${l}`).join('') : (lines[0] ?? '').trim()
}

/** "2021-03", "2021", or '' — month precision is optional in the model. */
function fmtDate(d: YearMonth | null | undefined): string {
  if (!d || typeof d.year !== 'number') return ''
  return d.month ? `${d.year}-${String(d.month).padStart(2, '0')}` : String(d.year)
}

/** Held on a day or finished on one: an end with no start is that date, not a range with a hole in it. */
const SINGLE_DATE_SECTIONS: ReadonlySet<string> = new Set(['courses', 'presentations'])

/** Every date an item carries: "2019-06 → 2021-03", "2019 → ongoing", "issued 2023-01, expires 2026-01"; '' when undated. */
export function itemDates(section: string, item: Record<string, unknown>): string {
  const on = (key: string) => fmtDate(item[key] as YearMonth | null | undefined)
  if (section === 'certifications') {
    return [['issued', on('issued')], ['expires', on('expires')]]
      .filter(([, d]) => d).map(([word, d]) => `${word} ${d}`).join(', ')
  }
  const start = on('start')
  const end = on('end')
  if (!start && !end) return on('date')
  if (!start && SINGLE_DATE_SECTIONS.has(section)) return end
  // `end: null` means ongoing everywhere in the model.
  if (start && (!('end' in item) || item.end === null)) return `${start} → ongoing`
  return `${start || '?'} → ${end || '?'}`
}

/** A calendar day in the reader's own time zone, for a prompt. */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Flatten + trim one localized value for the prompt. */
function textOf(ls: unknown, locale: string, cap: number): string {
  if (!ls || typeof ls !== 'object') return ''
  const text = richToPlain(resolve(ls as LocalizedString, locale) ?? '').replace(/\s+/g, ' ').trim()
  return text.length > cap ? `${text.slice(0, cap)}…` : text
}

/**
 * A one-line label for an item — what a finding's title will refer to. Built
 * from the section's non-prose identity fields, so it reads like the editor's
 * card header rather than the first words of a description.
 */
export function itemLabel(section: string, item: Record<string, unknown>, locale: string): string {
  if (section === LANGUAGE_SECTION) return textOf(item.name, locale, 80) || '(untitled)'
  const parts = fieldsOf(section)
    .filter((f) => !f.prose)
    .map((f) => textOf(item[f.key], locale, 80))
    .filter(Boolean)
  return parts.join(' — ') || '(untitled)'
}

/**
 * The identity facts of one item, as "Label: value" lines — everything the
 * non-prose fields and the date range know about it.
 *
 * This is what grounds a from-scratch description: a model asked to write about
 * a project has nothing to go on but the customer, the name, the dates and the
 * skills attached, and those are exactly the fields `cvFields` marks
 * `prose: false`. Reusing that map means a new section gets this for free.
 */
export function itemFacts(
  section: string,
  item: Record<string, unknown>,
  locale: string,
): string[] {
  const out: string[] = []
  for (const f of fieldsOf(section)) {
    if (f.prose) continue
    const text = textOf(item[f.key], locale, 200)
    if (text) out.push(`${f.label}: ${text}`)
  }
  const dates = itemDates(section, item)
  if (dates) out.push(`Dates: ${dates}`)
  return out
}

interface Entry { id: string; name?: LocalizedString }

/** An item's links into one registry, by name. A link's own name is its snapshot, and what an export prints. */
function linkedNames(
  links: unknown, idKey: string, registry: readonly Entry[], opts: DigestOptions,
): string {
  if (!Array.isArray(links)) return ''
  const names = new Set<string>()
  for (const link of links as unknown[]) {
    const own = link && typeof link === 'object' ? link as Record<string, unknown> : null
    if (own?.disabled === true) continue
    const id = own ? own[idKey] : link
    const entry = registry.find((e) => e.id === id)
    const name = slotOf(own?.name, opts.locale) || slotOf(entry?.name, opts.locale)
      || (opts.exact ? '' : textOf(own?.name, opts.locale, 80) || textOf(entry?.name, opts.locale, 80))
    if (name.trim()) names.add(name.trim())
  }
  return [...names].join(', ')
}

/** The facts of an item that are not writing: its links, or a language's level. */
function itemFactLines(
  data: ResumeStore, section: string, item: Record<string, unknown>, opts: DigestOptions,
): Array<[key: string, text: string]> {
  if (section === LANGUAGE_SECTION) {
    const cefr = Object.entries((item.cefr ?? {}) as Record<string, unknown>)
      .filter(([, level]) => level).map(([skill, level]) => `${skill.replace('_', ' ')} ${String(level)}`)
    return [['level', textOf(item.level, opts.locale, 80)], ['cefr', cefr.join(', ')]]
  }
  const own = !opts.printedOnly
  return [
    ['skills', linkedNames(item.skills ?? (own ? item.skill_ids : null), 'skill_id', data.skills, opts)],
    ['roles', linkedNames(item.roles ?? (own ? item.role_ids : null), 'role_id', data.roles, opts)],
    ['industries', linkedNames(item.industries, 'industry_id', data.industries, opts)],
  ]
}

/** An item's writing as the digest shows it: one text per field, or one per entry of a list. */
function itemProse(
  section: string, item: Record<string, unknown>, opts: DigestOptions,
): Array<{ key: string; list: boolean; texts: string[] }> {
  const { locale, maxFieldChars = DEFAULT_FIELD_CHARS, includeShort = true, exact = false } = opts
  return fieldsOf(section)
    .filter((f) => f.prose && (includeShort || f.key !== 'short_description'))
    .map((f) => {
      if (f.list) {
        const list = Array.isArray(item[f.key]) ? (item[f.key] as LocalizedString[]) : []
        return { key: f.key, list: true, texts: list.map((v) => (exact ? raw(v, locale, 300) : textOf(v, locale, 300))).filter(Boolean) }
      }
      const text = exact ? exactText(item[f.key], locale) : textOf(item[f.key], locale, maxFieldChars)
      return { key: f.key, list: false, texts: text ? [text] : [] }
    })
    .filter((f) => f.texts.length > 0)
}

/** Marks a key of `shownText` as a name or a link rather than writing. */
const FACT = '#'

/**
 * What a digest shows, field by field: the text a quote in the reply is checked
 * against. Built from the same pieces as the prompt, so the two cannot differ.
 * Taken when a run starts, since the CV can be edited before its reply is read.
 */
export function shownText(data: ResumeStore, opts: DigestOptions): Record<string, string> {
  const out: Record<string, string> = {}
  for (const section of opts.sections?.length ? opts.sections : DIGEST_SECTIONS) {
    for (const item of digestItems(data, section)) {
      if (typeof item.id !== 'string') continue
      const at = `${section}:${item.id}`
      out[`${at}:${FACT}title`] = itemLabel(section, item, opts.locale)
      out[`${at}:${FACT}dates`] = itemDates(section, item)
      for (const [key, text] of itemFactLines(data, section, item, opts)) if (text) out[`${at}:${FACT}${key}`] = text
      for (const f of itemProse(section, item, opts)) f.texts.forEach((t, i) => { out[`${at}:${f.key}:${i}`] = t })
    }
  }
  return out
}

/** The shown texts of one item; `prose` leaves its names and links out. */
export function shownTextOf(
  shown: Readonly<Record<string, string>>, section: string, itemId: string, prose = false,
): string[] {
  const at = `${section}:${itemId}:`
  return Object.entries(shown)
    .filter(([key]) => key.startsWith(at) && !(prose && key.startsWith(FACT, at.length)))
    .map(([, text]) => text)
}

/**
 * The digest. Section headings carry the store key (what a reply must name),
 * items carry their real id, and each non-empty field is one `key: text` line.
 */
export function buildCvDigest(data: ResumeStore, opts: DigestOptions): string {
  const { locale } = opts
  const sections = opts.sections?.length ? opts.sections : DIGEST_SECTIONS
  const out: string[] = []

  for (const section of sections) {
    const items = digestItems(data, section)
    if (!items.length) continue
    out.push(`## ${section} (${sectionLabel(section)})`)

    for (const item of items) {
      const id = typeof item.id === 'string' ? item.id : ''
      if (!id) continue
      const dates = itemDates(section, item)
      out.push(`- id: ${id}`)
      out.push(`  title: ${itemLabel(section, item, locale)}${dates ? `  [${dates}]` : ''}`)
      if (item.starred === true) out.push('  starred: yes')
      for (const [key, text] of itemFactLines(data, section, item, opts)) if (text) out.push(`  ${key}: ${text}`)

      for (const { key, list, texts } of itemProse(section, item, opts)) {
        if (list) out.push(`  ${key}:${texts.map((l) => `\n    - ${l}`).join('')}`)
        else out.push(`  ${key}:${texts[0].startsWith('\n') ? '' : ' '}${texts[0]}`)
      }
    }
    out.push('')
  }

  const text = out.join('\n').trim()
  return text && opts.today ? `Today: ${isoDay(opts.today)}\n\n${text}` : text
}

/**
 * A both-columns digest for the cross-language pass: each prose field rendered
 * in the primary AND secondary locale so the model can compare meaning. Fields
 * empty in both columns are skipped (nothing to compare); a field filled in one
 * and empty in the other is KEPT, because that gap is exactly the finding. A
 * job title, degree or other name is shown only where both columns hold
 * different text, since many are stored once on purpose; an organisation's name
 * is never shown, because it is not a translation of anything.
 */
export function buildBilingualDigest(
  data: ResumeStore,
  primary: string,
  secondary: string,
  opts: { sections?: readonly string[]; maxFieldChars?: number } = {},
): string {
  const { maxFieldChars = DEFAULT_FIELD_CHARS } = opts
  const sections = opts.sections?.length ? opts.sections : CV_SECTIONS
  const out: string[] = []

  for (const section of sections) {
    const items = itemsOf(data, section)
    if (!items.length) continue
    const rendered: string[] = []

    for (const item of items) {
      const id = typeof item.id === 'string' ? item.id : ''
      if (!id) continue
      const lines: string[] = []
      for (const f of fieldsOf(section)) {
        if (f.list || (!f.prose && lookup(ORGANISATION_FIELDS, section, []).includes(f.key))) continue
        const ls = item[f.key]
        // Read the raw locale slots, NOT resolve(): the fallback chain would
        // paper over the very gap this pass exists to find, showing the English
        // text in the Norwegian column and reporting perfect agreement.
        const a = raw(ls, primary, maxFieldChars)
        const b = raw(ls, secondary, maxFieldChars)
        if (!a && !b) continue
        if (!f.prose && (!a || !b || a === b)) continue
        lines.push(`  ${f.key}:`)
        lines.push(`    ${primary}: ${a || '(empty)'}`)
        lines.push(`    ${secondary}: ${b || '(empty)'}`)
      }
      if (!lines.length) continue
      rendered.push(`- id: ${id}`)
      rendered.push(`  title: ${itemLabel(section, item, primary)}`)
      rendered.push(...lines)
    }

    if (rendered.length) {
      out.push(`## ${section} (${sectionLabel(section)})`)
      out.push(...rendered)
      out.push('')
    }
  }

  return out.join('\n').trim()
}

/** One locale slot, flattened — no fallback chain. See buildBilingualDigest. */
function raw(ls: unknown, locale: string, cap: number): string {
  if (!ls || typeof ls !== 'object') return ''
  const text = richToPlain((ls as LocalizedString)[locale] ?? '').replace(/\s+/g, ' ').trim()
  return text.length > cap ? `${text.slice(0, cap)}…` : text
}
