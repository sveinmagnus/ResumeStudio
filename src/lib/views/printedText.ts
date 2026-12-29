/**
 * PURE: which stored text a view prints, and from which language slot.
 *
 * Asked of the renderer rather than worked out again: every localized value is
 * given a private-use marker in the export language's slot, the view is
 * rendered as text, and the markers found in the output name the values that
 * reached it. A part switched off, a section left out, an alias standing in for
 * a client and a new renderer rule are all answered by the export itself.
 *
 * The marker carries the text `resolve()` would have printed, so a rule that
 * compares two texts (a lead that repeats the description) decides as usual.
 */

import type { ResumeStore, ResumeView, LocalizedString } from '../../../shared/types'
import { CV_FIELDS } from '../../../shared/cvFields'
import { lookup } from '../../../shared/lookup'
import { LOCALE_LABELS, resolve } from '../core/locales'
import { richToPlain } from '../core/richText'
import { ORGANISATION_FIELDS } from '../ai/glossary'
import { buildViewText } from '../export/viewText'
import { exportHref } from './safeUrl'
import { getItemTitle } from './itemTitle'

type Rec = Record<string, unknown>

/** Where a printed value is stored. `itemId` null: the resume itself, or the view. */
export interface PrintedSource {
  /** The editor section that holds it ('header' for personal details, 'views' for the view). */
  section: string
  itemId: string | null
  itemLabel: string
  field: string
}

export interface PrintedText extends PrintedSource {
  /** The text that prints, without markup. */
  text: string
  /** The language slot it comes from. */
  from: string
  /** The registry entry an embedded link names. */
  linkId?: string
  /** A name that is usually written alike in every language: an organisation, a skill. */
  isName: boolean
}

const OPEN = String.fromCharCode(0xe000)
const CLOSE = String.fromCharCode(0xe001)
const MARK = new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g')

const FIELD_LABELS: Readonly<Record<string, string>> = {
  customer_anonymized: 'Anonymised customer',
  external_url_label: 'Link text',
  key_points: 'Key point',
  contacts: 'Contact role',
  skills: 'Skill',
  roles: 'Role',
  industries: 'Industry',
  title: 'Title',
  nationality: 'Nationality',
  place_of_residence: 'Place of residence',
  relationship: 'Relationship',
  name: 'Name',
  level: 'Level',
  heading_text: 'Section heading',
  note_text: 'Section note',
  copyright_custom: 'Copyright holder',
  note: 'Footer note',
}

const LINK_IDS: Readonly<Record<string, string>> = { skills: 'skill_id', roles: 'role_id', industries: 'industry_id' }

/** Store arrays that hold no printable content of their own. */
const NOT_CONTENT = new Set(['views', 'cover_letters'])

const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)

/** One language slot holding null, as an import can leave it, does not hide the text in the others. */
function isLocalized(v: Rec): v is LocalizedString {
  const keys = Object.keys(v)
  return keys.every((k) => Object.prototype.hasOwnProperty.call(LOCALE_LABELS, k)) && keys.some((k) => typeof v[k] === 'string')
}

/**
 * The slot a value prints from: the export language, then English, then the
 * first that holds anything (`resolve()` in core/locales). A view's own section
 * headings and notes skip the English step and pass over a slot of nothing but
 * spaces (viewStyle's resolver).
 */
function slotOf(ls: LocalizedString, locale: string, englishFirst: boolean): string | null {
  const has = (l: string) => {
    const v: unknown = lookup<unknown>(ls, l, '')
    return typeof v === 'string' && (englishFirst ? v : v.trim()) !== ''
  }
  if (has(locale)) return locale
  if (englishFirst && has('en')) return 'en'
  return Object.keys(ls).find(has) ?? null
}

const fieldLabel = (section: string, key: string): string =>
  lookup(CV_FIELDS, section, []).find((f) => f.key === key)?.label ?? lookup(FIELD_LABELS, key, key.replace(/_/g, ' '))

const isBlank = (s: string): boolean => s.replace(/<[^>]*>|&nbsp;|\s/g, '') === ''

/** A copy of the document with every localized value marked, and what each marker stands for. */
function marked(store: ResumeStore, view: ResumeView, locale: string, labelLocale: string) {
  const refs: Array<Omit<PrintedText, 'text'> & { raw: string }> = []

  const mark = (value: unknown, at: PrintedSource, opts: { isName?: boolean; linkId?: string; englishFirst?: boolean }, tokens: Map<string, number>): unknown => {
    if (Array.isArray(value)) return value.map((v) => mark(v, at, opts, tokens))
    if (!isRec(value)) return value
    if (!isLocalized(value)) {
      const linkId = Object.values(LINK_IDS).map((k) => value[k]).find((x): x is string => typeof x === 'string')
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mark(v, at, linkId ? { ...opts, linkId } : opts, tokens)]))
    }
    const from = slotOf(value, locale, opts.englishFirst ?? true)
    const raw = from ? value[from] : ''
    if (!from || isBlank(raw)) return value
    const ref = { ...at, from, raw, isName: !!opts.isName, ...(opts.linkId ? { linkId: opts.linkId } : {}) }
    // Two descriptions with one text share a marker, so the renderer still sees
    // them as equal. A name or a registry link keeps its own: sharing one would
    // report the wrong field, or miss the registry entry.
    const token = [ref.isName, opts.linkId ?? '', raw].join(':')
    let n = tokens.get(token)
    if (n === undefined) {
      n = refs.push(ref) - 1
      tokens.set(token, n)
    } else if (from === locale) {
      // The same words stand in the export language's own slot, so what prints
      // is not a fallback, whichever of the two fields it came from.
      refs[n] = ref
    }
    return { ...value, [locale]: `${OPEN}${n}${CLOSE}${raw}` }
  }

  const markItem = (item: Rec, section: string, itemId: string | null, itemLabel: string): Rec => {
    const tokens = new Map<string, number>()
    const names = lookup(ORGANISATION_FIELDS, section, [])
    return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, mark(
      v, { section, itemId, itemLabel, field: fieldLabel(section, k) },
      { isName: names.includes(k) || k === 'skills' || (section === 'skills' && k === 'name') }, tokens,
    )]))
  }

  const out: Rec = { ...store }
  for (const [key, list] of Object.entries(store)) {
    if (!Array.isArray(list) || NOT_CONTENT.has(key)) continue
    // A category is edited on the Skill Registry page and has no card there.
    const category = key === 'skill_categories'
    out[key] = (list as unknown as Rec[]).map((it) => markItem(
      it, key, category ? null : String(it.id),
      category ? resolve(it.name as LocalizedString | undefined, labelLocale) : getItemTitle(key, it, labelLocale),
    ))
  }
  if (store.resume) out.resume = markItem(store.resume as unknown as Rec, 'header', null, 'Personal details')
  for (const r of refs) if (r.section === 'skill_categories') r.section = 'skills'

  const own = (field: string): PrintedSource => ({ section: 'views', itemId: null, itemLabel: 'This view', field })
  const viewText = (v: unknown, englishFirst: boolean): unknown => {
    if (!isRec(v)) return v
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [
      k, k === 'base' ? x : mark(x, own(fieldLabel('key_qualifications', k)), { englishFirst }, new Map()),
    ]))
  }
  const markedView = {
    ...view,
    // The header's labels are left alone: a missing one takes a built-in
    // translation, never another language's label.
    ...(view.profile ? { profile: viewText(view.profile, true) } : {}),
    footer: viewText(view.footer, true),
    sections: view.sections.map((s) => (s.style ? { ...s, style: viewText(s.style, false) } : s)),
  } as unknown as ResumeView

  return { store: out as unknown as ResumeStore, view: markedView, refs }
}

/**
 * Every stored text this view prints in `locale`, in printed order, once each.
 * Items are named in `labelLocale`, the language the person edits in.
 */
export function printedText(store: ResumeStore, view: ResumeView, locale: string, labelLocale = locale): PrintedText[] {
  const m = marked(store, view, locale, labelLocale)
  const seen = new Set<number>()
  for (const hit of buildViewText(m.store, m.view, locale).matchAll(MARK)) seen.add(Number(hit[1]))
  return [...seen].flatMap((n) => {
    const ref = m.refs[n]
    if (!ref) return []
    const { raw, ...rest } = ref
    return [{ ...rest, text: richToPlain(raw).trim() }]
  })
}

// ─── Dates and links ─────────────────────────────────────────────────────────

export type DateField = 'start' | 'end' | 'date' | 'issued' | 'expires'
const DATE_FIELDS: readonly DateField[] = ['start', 'end', 'date', 'issued', 'expires']
const URL_FIELDS = ['external_url', 'company_url', 'credential_url', 'url', 'contact_url', 'linkedin_url'] as const

export interface PrintedDate { section: string; itemId: string; field: DateField }
export interface UnprintableLink { section: string; itemId: string; url: string }

/** Ten digits, so no phone number, team size or real year in the CV reads as one of ours. */
const YEAR_BASE = 7_310_000_000
const PROBE_HOST = 'printed-link-probe'

/**
 * Which stored dates this view prints, and which links it would have printed
 * had their address passed the export's URL check. Asked of the renderer the
 * same way: a date by a year of its own, a link by an address that passes.
 */
export function printedDatesAndLinks(store: ResumeStore, view: ResumeView, locale: string): {
  dates: PrintedDate[]
  blockedLinks: UnprintableLink[]
} {
  const dates: PrintedDate[] = []
  const links: UnprintableLink[] = []
  const out: Rec = { ...store }
  for (const [section, list] of Object.entries(store)) {
    if (!Array.isArray(list) || NOT_CONTENT.has(section)) continue
    out[section] = (list as unknown as Rec[]).map((it) => {
      const copy: Rec = { ...it }
      for (const field of DATE_FIELDS) {
        const ym = it[field]
        if (!isRec(ym) || typeof ym.year !== 'number') continue
        copy[field] = { year: YEAR_BASE + dates.length, month: null }
        dates.push({ section, itemId: String(it.id), field })
      }
      for (const field of URL_FIELDS) {
        const url = it[field]
        if (typeof url !== 'string' || !url.trim() || exportHref(url)) continue
        copy[field] = `https://${PROBE_HOST}-${links.length}.example`
        links.push({ section, itemId: String(it.id), url: url.trim() })
      }
      return copy
    })
  }
  const text = buildViewText(out as unknown as ResumeStore, view, locale)
  const pick = <T>(all: readonly T[], re: RegExp, base: number): T[] => {
    const hit = new Set([...text.matchAll(re)].map((m) => Number(m[1]) - base))
    return all.filter((_, i) => hit.has(i))
  }
  return {
    dates: pick(dates, /(?<!\d)(731\d{7})(?!\d)/g, YEAR_BASE),
    blockedLinks: pick(links, new RegExp(`${PROBE_HOST}-(\\d+)\\.example`, 'g'), 0),
  }
}
