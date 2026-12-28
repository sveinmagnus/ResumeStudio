/**
 * PURE: the same term written, or translated, in more than one way.
 *
 * Three rules, each chosen for certainty over reach; a rule that has to guess
 * whether two words mean the same is not here:
 *
 *  - spelling: one word joined, hyphenated or split ("frontend", "front-end",
 *    "front end"), or a name with its own capitals written without them
 *    ("GitHub", "Github");
 *  - registry: an item renders a registry term differently from the registry's
 *    own translation of it;
 *  - translation: two items share a title in one language and not in the other.
 *
 * Findings only, never replacement text. Recommendations are not read: those
 * are someone else's words, and nobody may make them consistent.
 */

import type { LocalizedString, ResumeStore } from '../../../shared/types'
import { CV_SECTIONS, fieldsOf, itemsOf } from '../../../shared/cvFields'
import { lookup } from '../../../shared/lookup'
import { ORGANISATION_FIELDS } from '../ai/glossary'
import { localeName, resolve } from '../core/locales'
import { richToPlain } from '../core/richText'
import { findTerm, opensSentence } from '../core/termMatch'
import { getItemTitle } from '../views/itemTitle'

export interface TermPlace {
  section: string
  itemId: string
  itemLabel: string
  fieldLabel: string
}

/** One way the term is written, and everywhere it is written so. */
export interface TermForm {
  text: string
  places: TermPlace[]
  /** The registry's own translation, which the others differ from. */
  isRegistry?: boolean
}

export interface TermFinding {
  kind: 'spelling' | 'registry' | 'translation'
  /** The language the forms are in. */
  locale: string
  /** The term they all stand for, in the other language; '' for a spelling. */
  term: string
  forms: TermForm[]
  /** Stable while the same forms disagree, so a dismissal outlives an edit elsewhere. */
  dismissKey: string
}

export interface TerminologyReport {
  /** Texts read, so an empty result can say it looked. */
  checked: number
  findings: TermFinding[]
}

const SECTIONS_READ = CV_SECTIONS.filter((s) => s !== 'recommendations')
const REGISTRIES = ['skills', 'roles', 'industries'] as const
const REGISTRY_KEY = 'registry_name'

interface Field {
  place: TermPlace
  key: string
  prose: boolean
  /** Whole values in every language, as plain text. */
  values: Record<string, string>
}

const plain = (ls: LocalizedString | undefined): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [l, v] of Object.entries(ls ?? {})) {
    const t = typeof v === 'string' ? richToPlain(v).trim() : ''
    if (t) out[l] = t
  }
  return out
}

function collectFields(data: ResumeStore, labelLocale: string): Field[] {
  const out: Field[] = []
  for (const section of SECTIONS_READ) {
    for (const item of itemsOf(data, section)) {
      const base = { section, itemId: String(item.id), itemLabel: getItemTitle(section, item, labelLocale) }
      for (const f of fieldsOf(section)) {
        const raw = (f.list ? item[f.key] ?? [] : [item[f.key]]) as Array<LocalizedString | undefined>
        for (const v of raw) out.push({ place: { ...base, fieldLabel: f.label }, key: f.key, prose: f.prose, values: plain(v) })
      }
    }
  }
  return out
}

function registryFields(data: ResumeStore, labelLocale: string): Field[] {
  return REGISTRIES.flatMap((section) => data[section].filter((e) => !e.disabled).map((e): Field => ({
    place: { section, itemId: e.id, itemLabel: resolve(e.name, labelLocale), fieldLabel: 'Registry name' },
    key: REGISTRY_KEY, prose: false, values: plain(e.name),
  })))
}

const addPlace = (places: TermPlace[], p: TermPlace): void => {
  if (!places.some((x) => x.section === p.section && x.itemId === p.itemId && x.fieldLabel === p.fieldLabel)) places.push(p)
}

// ─── Spelling ────────────────────────────────────────────────────────────────

/** Shorter than this, a joined and a split form are too often two different words. */
const MIN_KEY = 5
const MIN_NAME = 3

/**
 * Second halves that make a verb phrase of the split form: "log in" and
 * "login", "set up" and "setup" are both right, each in its place.
 */
const PARTICLES = new Set([
  'up', 'in', 'on', 'out', 'off', 'over', 'down', 'by', 'to', 'back', 'through', 'away', 'around', 'one', 'time', 'times', 'day', 'where',
  'opp', 'inn', 'ut', 'av', 'på', 'ned', 'til', 'fra', 'om', 'for', 'med', 'an', 'auf', 'ab', 'ein', 'aus', 'zu',
])

type Shape = 'joined' | 'hyphen' | 'spaced'
interface Sighting { surface: string; shape: Shape; midSentence: boolean; place: TermPlace }

/** Addresses and file names have their own spelling. */
const stripAddresses = (s: string): string => s.replace(/\S+@\S+|\bhttps?:\/\/\S+|\b[\w-]+(?:\.[\w-]+)+(?:\/\S*)?/g, ' , ')

const isOwnCapitals = (w: string): boolean => /\p{Ll}\p{Lu}|\p{Lu}{2}\p{Ll}/u.test(w) && !/^\p{Lu}{1,3}s$/u.test(w)
const isAllCaps = (w: string): boolean => /^\p{Lu}[\p{Lu}\p{N}]+$/u.test(w)
const keyOf = (s: string): string => s.toLowerCase().replace(/[\s-]/g, '')

function sightings(fields: readonly Field[], locale: string): Map<string, Sighting[]> {
  const out = new Map<string, Sighting[]>()
  const spaced: Array<[string, Sighting]> = []
  for (const f of fields) {
    const raw = f.values[locale]
    if (!raw) continue
    const text = stripAddresses(raw)
    // A heading typed in capitals says nothing about how its words are written.
    if (/\s/.test(text.trim()) && text === text.toUpperCase()) continue
    let prev: { word: string; end: number } | null = null
    for (const m of text.matchAll(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu)) {
      const word = m[0]
      const parts = word.split('-')
      // A registry name is capitalised by choice, first word or not.
      const midSentence = f.key === REGISTRY_KEY || !opensSentence(text, m.index)
      if (parts.length <= 2 && parts.every((p) => /^\p{L}/u.test(p))) {
        const key = keyOf(word)
        const s: Sighting = { surface: word, shape: parts.length === 2 ? 'hyphen' : 'joined', midSentence, place: f.place }
        const at = out.get(key)
        if (at) at.push(s)
        else out.set(key, [s])
      }
      if (prev && text.slice(prev.end, m.index) === ' ' && parts.length === 1 && !PARTICLES.has(word.toLowerCase()) && !PARTICLES.has(prev.word.toLowerCase())) {
        const surface = `${prev.word} ${word}`
        spaced.push([keyOf(surface), { surface, shape: 'spaced', midSentence, place: f.place }])
      }
      prev = parts.length === 1 ? { word, end: m.index + word.length } : null
    }
  }
  // A split form matters only beside a joined or hyphenated one.
  for (const [key, s] of spaced) out.get(key)?.push(s)
  return out
}

/** The forms of one word that disagree, or none. */
function disagreeing(key: string, seen: readonly Sighting[], curated: ReadonlySet<string>): Sighting[] {
  const single = seen.filter((s) => s.shape === 'joined')
  const named = key.length >= MIN_NAME && single.some((s) => isOwnCapitals(s.surface))
  if (named) return [...seen]
  const joined = single.length > 0
  const hyphen = seen.some((s) => s.shape === 'hyphen')
  if (key.length >= MIN_KEY && joined && (hyphen || curated.has(key))) {
    const lower = seen.map((s) => ({ ...s, surface: s.surface.toLowerCase() }))
    if (new Set(lower.map((s) => s.surface)).size > 1) return lower
  }
  // "SCRUM" and "Scrum", both seen where a capital is a choice. Only for a
  // registry term, since prose also shouts ordinary words for emphasis, and
  // without the lower-case word: "rest" is not a way to write REST.
  if (key.length >= MIN_NAME && curated.has(key) && single.some((s) => isAllCaps(s.surface))) {
    const caps = single.filter((s) => isAllCaps(s.surface) || (s.midSentence && /^\p{Lu}\p{Ll}+$/u.test(s.surface)))
    if (new Set(caps.map((s) => s.surface)).size > 1) return caps
  }
  return []
}

function spellingFindings(fields: readonly Field[], registry: readonly Field[], locale: string): TermFinding[] {
  const curated = new Set(registry.flatMap((r) => (r.values[locale] ? [keyOf(r.values[locale])] : [])))
  const out: TermFinding[] = []
  for (const [key, seen] of sightings([...registry, ...fields], locale)) {
    const forms = new Map<string, TermPlace[]>()
    for (const s of disagreeing(key, seen, curated)) {
      const places = forms.get(s.surface) ?? []
      addPlace(places, s.place)
      forms.set(s.surface, places)
    }
    if (forms.size > 1) out.push(finding('spelling', locale, '', [...forms].map(([text, places]) => ({ text, places }))))
  }
  return out
}

// ─── Translations ────────────────────────────────────────────────────────────

/** Titles in the person's own words. A course, a degree or a paper carries its official name. */
const OWN_TITLES: Readonly<Record<string, readonly string[]>> = {
  key_qualifications: ['tag_line'],
  key_competencies: ['title'],
  projects: ['description'],
  work_experiences: ['role_title'],
  positions: ['name'],
}

const isOwnTitle = (f: Field): boolean => lookup(OWN_TITLES, f.place.section, []).includes(f.key)
const isOrganisation = (f: Field): boolean => lookup(ORGANISATION_FIELDS, f.place.section, []).includes(f.key)

/** Compared without case, spacing or hyphens: those are the spelling rule's business. */
const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

const registryThenMostUsed = (forms: TermForm[]): TermForm[] =>
  [...forms].sort((a, b) => Number(!!b.isRegistry) - Number(!!a.isRegistry) || b.places.length - a.places.length || a.text.localeCompare(b.text))

function finding(kind: TermFinding['kind'], locale: string, term: string, forms: TermForm[]): TermFinding {
  const spelled = forms.map((f) => f.text).sort().join('|')
  return { kind, locale, term, forms: registryThenMostUsed(forms), dismissKey: `term:${kind}:${locale}:${term.toLowerCase()}:${spelled}` }
}

/** How each title is rendered in `secondary`: term key → rendering key → where. */
type Renderings = Map<string, { term: string; forms: Map<string, TermForm> }>

function renderings(fields: readonly Field[], primary: string, secondary: string): Renderings {
  const out: Renderings = new Map()
  for (const f of fields) {
    const from = f.values[primary]
    const to = f.values[secondary]
    if (!from || !to || !norm(from) || !norm(to)) continue
    const at = out.get(norm(from)) ?? { term: from, forms: new Map<string, TermForm>() }
    const form = at.forms.get(norm(to)) ?? { text: to, places: [] }
    addPlace(form.places, f.place)
    at.forms.set(norm(to), form)
    out.set(norm(from), at)
  }
  return out
}

function translationFindings(fields: readonly Field[], registry: readonly Field[], primary: string, secondary: string): TermFinding[] {
  const out: TermFinding[] = []
  const curated = renderings(registry, primary, secondary)
  const titles = renderings(fields.filter(isOwnTitle), primary, secondary)

  for (const [key, own] of curated) {
    // Two registries may hold the same word with two translations; neither is
    // then the one the items should follow.
    if (own.forms.size !== 1) continue
    const [[registryKey, registryForm]] = own.forms
    const others = [...(titles.get(key)?.forms ?? [])].filter(([k]) => k !== registryKey).map(([, f]) => ({ ...f, places: [...f.places] }))
    if (!others.length) continue
    // Prose is judged only by a rendering some title already uses: without
    // one, a missing term may be inflected, or simply phrased otherwise.
    for (const f of fields) {
      if (!f.prose || !f.values[primary] || !f.values[secondary]) continue
      if (!findTerm(f.values[primary], own.term).length || findTerm(f.values[secondary], registryForm.text).length) continue
      for (const o of others) if (findTerm(f.values[secondary], o.text).length) addPlace(o.places, f.place)
    }
    out.push(finding('registry', secondary, own.term, [{ ...registryForm, isRegistry: true }, ...others]))
  }

  const reported = new Set(out.map((f) => norm(f.term)))
  for (const group of [titles, renderings(fields.filter(isOrganisation), primary, secondary)]) {
    for (const [key, { term, forms }] of group) {
      if (forms.size > 1 && !reported.has(key)) out.push(finding('translation', secondary, term, [...forms.values()]))
    }
  }
  return out
}

/**
 * The whole check. `secondary` null: one language on screen, so only the
 * spelling rule has anything to compare.
 */
export function terminologyReport(
  data: ResumeStore, primary: string, secondary: string | null,
  dismissals: Readonly<Record<string, string>> = {}, now: Date = new Date(),
): TerminologyReport {
  const fields = collectFields(data, primary)
  const registry = registryFields(data, primary)
  const locales = secondary && secondary !== primary ? [primary, secondary] : [primary]
  const all = [
    ...(locales.length === 2 ? translationFindings(fields, registry, locales[0], locales[1]) : []),
    ...locales.flatMap((l) => spellingFindings(fields, registry, l)),
  ]
  const snoozed = (key: string): boolean => {
    const until = Date.parse(lookup(dismissals, key, ''))
    return Number.isFinite(until) && until > now.getTime()
  }
  return {
    checked: fields.reduce((n, f) => n + locales.filter((l) => f.values[l]).length, 0),
    findings: all.filter((f) => !snoozed(f.dismissKey)),
  }
}

/** What a finding says in one line. */
export function terminologyTitle(f: TermFinding): string {
  const lang = localeName(f.locale)
  switch (f.kind) {
    case 'spelling': return `Written ${f.forms.length} ways in ${lang}`
    case 'registry': return `“${f.term}” is not translated as in your registry (${lang})`
    case 'translation': return `“${f.term}” is translated ${f.forms.length} ways in ${lang}`
  }
}
