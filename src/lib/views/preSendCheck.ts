/**
 * PURE: is this view safe to send in this export language?
 *
 * Reports on the printed artifact only. What prints is asked of the renderer
 * (`printedText`), never worked out here, and every rule is one the document
 * itself settles: a check that guesses is a check nobody opens before sending.
 *
 * A 'problem' is wrong in the file as it stands. A 'note' is a fact worth a
 * look that is often intended, so notes alone still read as ready to send.
 */

import type { ResumeStore, ResumeView, YearMonth } from '../../../shared/types'
import { lookup } from '../../../shared/lookup'
import { fmtDate, localeName } from '../core/locales'
import { sectionLabel, viewSectionLabel } from '../core/sections'
import { findTerm } from '../core/termMatch'
import { findKnownLeaks } from './anonCheck'
import { getItemTitle } from './itemTitle'
import { printedDatesAndLinks, printedText, type DateField, type PrintedText } from './printedText'
import { planSectionBody } from './sectionBody'
import { applyView } from './viewFilter'
import { planViewSections } from './viewSectionPlan'
import { withDefaults } from './viewStyle'

export type PreSendGroup = 'names' | 'agent' | 'language' | 'dates' | 'links' | 'consent' | 'sections'

export interface PreSendFinding {
  key: string
  group: PreSendGroup
  level: 'problem' | 'note'
  /** Editor section to open, or null when there is nowhere better than this view. */
  section: string | null
  itemId: string | null
  /** Where it is, in words ("Projects · Acme"). */
  where: string
  title: string
  detail: string
}

export const PRE_SEND_GROUPS: ReadonlyArray<{ id: PreSendGroup; label: string }> = [
  { id: 'names', label: 'Client names that should be hidden' },
  { id: 'agent', label: 'Added by an AI agent, not reviewed' },
  { id: 'language', label: 'Text in another language' },
  { id: 'dates', label: 'Dates that cannot be right' },
  { id: 'consent', label: 'References who declined' },
  { id: 'links', label: 'Links that will not print' },
  { id: 'sections', label: 'Sections that print nothing' },
]

export interface PreSendOptions {
  /** Ids an agent touched that nobody has reviewed (agentAttention.unreviewedIds). */
  unreviewed?: ReadonlySet<string>
  /** The language items are named in; the export language when absent. */
  labelLocale?: string
  today?: Date
}

type Rec = Record<string, unknown>

const listOf = (store: ResumeStore, section: string): Rec[] => {
  const v = (store as unknown as Rec)[section]
  return Array.isArray(v) ? (v as Rec[]) : []
}

const whereOf = (section: string, itemLabel: string): string =>
  section === 'views' ? itemLabel : [sectionLabel(section), itemLabel].filter(Boolean).join(' · ')

const place = (t: PrintedText) => ({
  section: t.section === 'views' ? null : t.section,
  itemId: t.itemId,
  where: whereOf(t.section, t.itemLabel),
})

// ─── Text in another language ────────────────────────────────────────────────

/** One finding per item and language, naming every field it covers. */
function languageFindings(printed: readonly PrintedText[], locale: string): PreSendFinding[] {
  const groups = new Map<string, { at: PrintedText; fields: string[] }>()
  for (const t of printed) {
    if (t.from === locale || !/\p{L}/u.test(t.text)) continue
    const key = ['language', t.isName ? 'name' : 'text', t.section, t.itemId ?? t.itemLabel, t.from].join(':')
    const g = groups.get(key)
    const field = t.isName && t.linkId ? `${t.field} “${t.text}”` : t.field
    if (!g) groups.set(key, { at: t, fields: [field] })
    else if (!g.fields.includes(field)) g.fields.push(field)
  }
  return [...groups].map(([key, { at, fields }]) => ({
    key, group: 'language' as const, level: at.isName ? 'note' as const : 'problem' as const, ...place(at),
    title: `${fields.join(', ')} ${fields.length === 1 ? 'prints' : 'print'} in ${localeName(at.from)}`,
    detail: at.isName
      ? `No ${localeName(locale)} version. Fine for a name that is the same in both languages.`
      : `The ${localeName(locale)} version is empty, so the export falls back.`,
  }))
}

// ─── Client names ────────────────────────────────────────────────────────────

/** Plain (untranslated) fields that print a name the localized fields do not hold. */
const PLAIN_NAME_FIELDS: Readonly<Record<string, readonly string[]>> = {
  recommendations: ['recommender_name', 'recommender_company'],
  references: ['name', 'company'],
}

function nameFindings(
  store: ResumeStore, view: ResumeView, filtered: ResumeStore, locale: string, printed: readonly PrintedText[], ids: ReadonlySet<string>, labelLocale: string,
): PreSendFinding[] {
  const out: PreSendFinding[] = []
  const done = new Set<string>()
  for (const leak of findKnownLeaks(store, view, locale)) {
    if (done.has(leak.text)) continue
    done.add(leak.text)
    const base = { group: 'names' as const, level: 'problem' as const, title: `“${leak.text}” is still visible` }
    const origin = `${leak.origin} name`
    const places = new Map<string, PreSendFinding>()
    for (const t of printed) {
      if (!findTerm(t.text, leak.text).length) continue
      const key = `names:${leak.text}:${t.section}:${t.itemId ?? t.itemLabel}`
      const at = places.get(key)
      if (at) at.detail += `, ${t.field}`
      else places.set(key, { ...base, key, ...place(t), detail: `${origin}, in ${t.field}` })
    }
    for (const [section, fields] of Object.entries(PLAIN_NAME_FIELDS)) {
      // The view's own copies: an anonymised view has already reduced a referee to initials.
      for (const it of listOf(filtered, section)) {
        const key = `names:${leak.text}:${section}:${String(it.id)}`
        if (places.has(key) || !ids.has(String(it.id))) continue
        if (!fields.some((f) => typeof it[f] === 'string' && findTerm(it[f], leak.text).length)) continue
        places.set(key, {
          ...base, key, section, itemId: String(it.id), where: whereOf(section, getItemTitle(section, it, labelLocale)), detail: origin,
        })
      }
    }
    if (places.size) out.push(...places.values())
    else out.push({ ...base, key: `names:${leak.text}`, section: null, itemId: null, where: 'This view', detail: `${origin}: ${leak.context}` })
  }
  return out
}

// ─── Dates ───────────────────────────────────────────────────────────────────

/**
 * How many years an entry can plausibly have been running, by section. Set at
 * the far edge on purpose: past it, a missing end date is the explanation.
 */
const MAX_ONGOING_YEARS: Readonly<Record<string, number>> = {
  projects: 20, work_experiences: 50, positions: 50, educations: 12, courses: 10, presentations: 30,
}

/** Further from the middle of the CV's own dates than a working life reaches. */
const FAR_FROM_THE_REST = 50
/** Fewer dates than this have no middle to be far from. */
const MIN_DATES_TO_COMPARE = 4

const isYm = (v: unknown): v is YearMonth =>
  !!v && typeof v === 'object' && typeof (v as YearMonth).year === 'number' && Number.isFinite((v as YearMonth).year)
const validMonth = (m: number | null | undefined): boolean => m == null || (Number.isInteger(m) && m >= 1 && m <= 12)
const show = (ym: YearMonth, locale: string): string =>
  (ym.month != null && validMonth(ym.month) ? fmtDate(ym, 'month-year', locale) : String(ym.year))

/** `a` before `b`. Without both months only the years can disagree. */
const before = (a: YearMonth, b: YearMonth): boolean =>
  a.year !== b.year ? a.year < b.year : a.month != null && b.month != null && a.month < b.month

function medianYear(store: ResumeStore): number | null {
  const years: number[] = []
  for (const list of Object.values(store as unknown as Rec)) {
    if (!Array.isArray(list)) continue
    for (const it of list as Rec[]) {
      if (it.disabled === true) continue
      for (const f of ['start', 'end', 'date', 'issued'] as const) if (isYm(it[f])) years.push(it[f].year)
    }
  }
  if (years.length < MIN_DATES_TO_COMPARE) return null
  years.sort((a, b) => a - b)
  return years[Math.floor(years.length / 2)]
}

const DATE_WORDS: Readonly<Record<DateField, string>> = {
  start: 'start date', end: 'end date', date: 'date', issued: 'issue date', expires: 'expiry date',
}

function dateFindings(
  store: ResumeStore, dates: ReadonlyArray<{ section: string; itemId: string; field: DateField }>, today: Date, labelLocale: string,
): PreSendFinding[] {
  const out: PreSendFinding[] = []
  const now: YearMonth = { year: today.getFullYear(), month: today.getMonth() + 1 }
  const median = medianYear(store)
  const byItem = new Map<string, { section: string; itemId: string; fields: Set<DateField> }>()
  for (const d of dates) {
    const k = `${d.section}:${d.itemId}`
    const g = byItem.get(k) ?? { section: d.section, itemId: d.itemId, fields: new Set<DateField>() }
    g.fields.add(d.field)
    byItem.set(k, g)
  }
  for (const [at, { section, itemId, fields }] of byItem) {
    const it = listOf(store, section).find((x) => String(x.id) === itemId)
    if (!it) continue
    const where = whereOf(section, getItemTitle(section, it, labelLocale))
    const add = (rule: string, title: string, detail: string) =>
      out.push({ key: `dates:${at}:${rule}`, group: 'dates', level: 'problem', section, itemId, where, title, detail })
    const ym = (f: DateField): YearMonth | null => (fields.has(f) && isYm(it[f]) ? it[f] : null)
    const text = (d: YearMonth) => show(d, labelLocale)

    for (const f of fields) {
      const d = ym(f)
      if (!d) continue
      if (!validMonth(d.month)) add(`month:${f}`, `The ${DATE_WORDS[f]} has no such month`, `Month ${String(d.month)} of ${d.year}.`)
      // An expiry date may lie decades ahead by design ("valid until 2099").
      if (f !== 'expires' && median !== null && Math.abs(d.year - median) > FAR_FROM_THE_REST) {
        add(`far:${f}`, `The ${DATE_WORDS[f]} is ${d.year}`, `Most dates in this CV are around ${median}. Check for a typing error.`)
      } else if ((f === 'start' || f === 'issued' || f === 'date') && before(now, d)) {
        add(`future:${f}`, `The ${DATE_WORDS[f]} is in the future`, text(d))
      }
    }
    const [start, end, issued, expires] = [ym('start'), ym('end'), ym('issued'), ym('expires')]
    if (start && end && before(end, start)) add('order', 'It ends before it starts', `${text(start)} – ${text(end)}`)
    if (issued && expires && before(expires, issued)) add('expiry', 'It expires before it was issued', `${text(issued)} – ${text(expires)}`)
    const limit = lookup(MAX_ONGOING_YEARS, section, Infinity)
    if (start && !isYm(it.end) && now.year - start.year > limit && !out.some((x) => x.key === `dates:${at}:far:start`)) {
      add('ongoing', 'It prints as still running', `Started ${text(start)}, with no end date.`)
    }
  }
  return out
}

// ─── The check ───────────────────────────────────────────────────────────────

/** Referees are left out of exports one by one, and the showcase fills from highlighted skills: empty is their normal state. */
const EMPTY_BY_DESIGN = new Set(['references', 'technology_categories'])

export function preSendCheck(store: ResumeStore, view: ResumeView, locale: string, opts: PreSendOptions = {}): PreSendFinding[] {
  const { unreviewed = new Set<string>(), labelLocale = locale, today = new Date() } = opts
  const printed = printedText(store, view, locale, labelLocale)
  const { dates, blockedLinks } = printedDatesAndLinks(store, view, locale)
  const titleOf = (section: string, id: string): string => {
    const it = listOf(store, section).find((x) => String(x.id) === id)
    return it ? getItemTitle(section, it, labelLocale) : ''
  }

  const out: PreSendFinding[] = []
  const ids = new Map<string, string>()
  const showcaseGroups = new Set<string>()
  for (const t of printed) {
    if (t.itemId) ids.set(t.itemId, t.section)
    if (t.linkId) for (const s of ['skills', 'roles', 'industries']) if (listOf(store, s).some((x) => x.id === t.linkId)) ids.set(t.linkId, s)
  }

  const filtered = applyView(store, view)
  const style = withDefaults(view.style)
  for (const s of planViewSections(view)) {
    const body = planSectionBody(store, view, filtered, s, locale, style)
    const storeKey = s.storeKey ?? s.key
    if (!body) {
      const held = listOf(store, storeKey).filter((x) => x.disabled !== true).length
      if (held && !EMPTY_BY_DESIGN.has(s.key)) {
        const label = viewSectionLabel(s.key)
        out.push({
          key: `sections:${s.key}`, group: 'sections', level: 'note', section: null, itemId: null, where: 'This view',
          title: `${label} is on but prints nothing`,
          detail: `The CV has ${held} ${held === 1 ? 'entry' : 'entries'} for it, and this view prints none.`,
        })
      }
      continue
    }
    const drawn = body.kind === 'full' ? body.items : body.kind === 'summary' ? body.lines : body.kind === 'tabulated' ? body.summaries : []
    for (const v of drawn) {
      if (!v.itemId) continue
      if (s.key === 'technology_categories') showcaseGroups.add(v.itemId)
      else ids.set(v.itemId, storeKey)
    }
    if (body.kind === 'matrix') for (const r of body.rows) ids.set(r.id, 'skills')
  }

  out.push(...nameFindings(store, view, filtered, locale, printed, new Set(ids.keys()), labelLocale))
  if (unreviewed.has(view.id)) {
    out.push({
      key: 'agent:view', group: 'agent', level: 'problem', section: null, itemId: null, where: 'This view',
      title: 'An AI agent changed this view', detail: 'Look at the change in the Agent inbox.',
    })
  }
  for (const [id, section] of ids) {
    if (!unreviewed.has(id)) continue
    out.push({
      key: `agent:${id}`, group: 'agent', level: 'problem', section, itemId: id, where: whereOf(section, titleOf(section, id)),
      title: `${titleOf(section, id)} has an unreviewed addition`, detail: 'Accept or revert it in the Agent inbox.',
    })
  }
  // A showcase heading is a skill category, which has no card of its own: it is edited on the Skill Registry page.
  for (const c of listOf(store, 'skill_categories')) {
    const id = String(c.id)
    if (!showcaseGroups.has(id) || !unreviewed.has(id)) continue
    const name = getItemTitle('technology_categories', c, labelLocale)
    out.push({
      key: `agent:${id}`, group: 'agent', level: 'problem', section: 'skills', itemId: null, where: whereOf('technology_categories', name),
      title: `${name} has an unreviewed addition`, detail: 'Accept or revert it in the Agent inbox.',
    })
  }
  out.push(...languageFindings(printed, locale))
  out.push(...dateFindings(store, dates, today, labelLocale))
  for (const r of store.references) {
    if (!ids.has(r.id) || r.consent_status !== 'declined') continue
    out.push({
      key: `consent:${r.id}`, group: 'consent', level: 'problem', section: 'references', itemId: r.id,
      where: whereOf('references', titleOf('references', r.id)), title: `${r.name} declined to be listed`,
      detail: 'This view prints them as a reference.',
    })
  }
  for (const l of blockedLinks) {
    out.push({
      key: `links:${l.section}:${l.itemId}:${l.url}`, group: 'links', level: 'problem', section: l.section, itemId: l.itemId,
      where: whereOf(l.section, titleOf(l.section, l.itemId)), title: `“${l.url}” is not a web address`,
      detail: 'The export leaves the link out. Only http and https addresses are printed.',
    })
  }
  return out
}

export interface PreSendSection { id: PreSendGroup; label: string; findings: PreSendFinding[] }

/** The findings under their headings, problems before notes, empty groups left out. */
export function groupPreSend(findings: readonly PreSendFinding[]): PreSendSection[] {
  return PRE_SEND_GROUPS.map((g) => ({
    ...g,
    findings: findings.filter((f) => f.group === g.id).sort((a, b) => Number(a.level === 'note') - Number(b.level === 'note')),
  })).filter((g) => g.findings.length > 0)
}

/** The one-line verdict above the list. */
export function preSendVerdict(findings: readonly PreSendFinding[], locale: string): { ready: boolean; text: string } {
  const problems = findings.filter((f) => f.level === 'problem').length
  const notes = findings.length - problems
  const lang = localeName(locale)
  if (problems) return { ready: false, text: `${problems} ${problems === 1 ? 'thing' : 'things'} to fix before you send this in ${lang}.` }
  return {
    ready: true,
    text: notes
      ? `Nothing to fix. ${notes} ${notes === 1 ? 'note' : 'notes'} to look over before you send this in ${lang}.`
      : `Nothing found. This view is ready to send in ${lang}.`,
  }
}
