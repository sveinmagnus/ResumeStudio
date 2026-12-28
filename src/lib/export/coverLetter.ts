/**
 * Cover-letter helpers: the AI draft prompt, a shared parts resolver, and the
 * plain-text export. The PDF and DOCX letter exports live in the already-lazy
 * `pdfExporter.ts` / `exporter.ts` chunks (they ride the pdfmake / docx bundles
 * that are only fetched on an export click) and consume `resolveLetterParts`
 * from here, so all four output paths agree on what a letter contains.
 *
 * A cover letter is its own entity that REFERENCES a Resume View (the CV it
 * accompanies). Its letterhead is the resume's own identity + contact, and when
 * a view is referenced its fonts are reused so letter and CV read as one
 * submission. See `shared/types/views.ts → CoverLetter`.
 */

import type { CoverLetter, LocalizedString, Project, ResumeStore, ResumeView } from '../../../shared/types'
import { resolve, bcp47 } from '../core/locales'
import { lookup } from '../../../shared/lookup'
import { languageName } from '../../../shared/languageNames'
import { buildTailorCatalog } from '../ai/viewTailor'
import { applyView } from '../views/viewFilter'
import { plainParagraphs } from '../core/richText'
import { projectCustomer } from '../views/sectionCatalog'
import { viewContactValue } from '../views/viewHeader'

/**
 * Projects with their customer as the EXPORT prints it: an anonymised project
 * (its own flag, or the view's "anonymise all") carries its alias or nothing.
 * The catalog's item titles are the editor's, which name the real client on
 * purpose — the consultant must recognise it there — so a letter drafted for
 * an anonymised view would otherwise be written from the names it hides.
 */
export function withExportedCustomers(store: ResumeStore, locale: string): ResumeStore {
  return {
    ...store,
    projects: store.projects.map((p) => (p.use_anonymized ? { ...p, customer: { [locale]: projectCustomer(p, locale) } } : p)),
  }
}

/**
 * Replaces the clients this document hides wherever PROSE names them, for text
 * that goes to a model: the customer field carries the alias by then, but a
 * description can still say who it was. A name the document also prints openly
 * (an employer, a client of a project that is not anonymised) is left alone.
 */
export function hiddenCustomerMask(store: ResumeStore, view: ResumeView | null, locale: string): (text: string) => string {
  const isHidden = (p: Project) => p.use_anonymized || view?.force_anonymized === true
  const namesOf = (value: LocalizedString | undefined) =>
    Object.values(value ?? {}).map((v) => (v ?? '').trim()).filter((v) => v.length > 2)
  const open = new Set([
    ...store.projects.filter((p) => !isHidden(p)).flatMap((p) => namesOf(p.customer)),
    ...store.work_experiences.flatMap((w) => namesOf(w.employer)),
  ].map((n) => n.toLowerCase()))

  const hidden = store.projects.filter(isHidden)
    .flatMap((p) => namesOf(p.customer).map((name) => ({
      name, alias: projectCustomer({ ...p, use_anonymized: true }, locale) || 'the client',
    })))
    .filter(({ name }) => !open.has(name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length)
    .map(({ name, alias }) => {
      const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
      // The trailing s is the Scandinavian genitive ("Statnetts").
      return { alias, re: new RegExp(`(?<![\\p{L}\\p{N}])${literal}s?(?![\\p{L}\\p{N}])`, 'giu') }
    })
  return (text) => hidden.reduce((t, { re, alias }) => t.replace(re, () => alias), text)
}

/** The letter's body exactly as typed in one language: no fallback to another. */
export function letterBodyIn(letter: Pick<CoverLetter, 'body'>, locale: string): string {
  return letter.body?.[locale] ?? ''
}

/**
 * Everything an export needs, resolved to one locale and plain strings. Kept in
 * one place so the text / PDF / DOCX builders can't drift on what a letter is.
 * Empty fields are '' (never undefined) so a builder can test truthiness.
 */
export interface LetterParts {
  senderName: string
  /** Email / phone / site lines, in reading order. */
  senderContact: string[]
  /** The place/date line. */
  dateline: string
  /** Addressee block lines: recipient, then company. */
  recipient: string[]
  /** "Application for <role>", localized. */
  subject: string
  greeting: string
  /** Body split on blank lines. */
  paragraphs: string[]
  closing: string
  /** The view whose fonts the letter should borrow, or null for the resume default. */
  view: ResumeView | null
}

/** Localized "Application for <role>" subject-line label. Falls back to English. */
const SUBJECT_PREFIX: Record<string, string> = {
  en: 'Application for', no: 'Søknad på stillingen', se: 'Ansökan om', dk: 'Ansøgning til',
  de: 'Bewerbung um', fr: 'Candidature au poste de', es: 'Solicitud para', it: 'Candidatura per',
  nl: 'Sollicitatie naar', pt: 'Candidatura para', pl: 'Podanie o stanowisko',
  fi: 'Hakemus tehtävään', is: 'Umsókn um', ru: 'Заявление на должность', uk: 'Заява на посаду',
}

function subjectLine(role: string, locale: string): string {
  if (!role) return ''
  const prefix = lookup(SUBJECT_PREFIX, locale, '') || SUBJECT_PREFIX.en
  return `${prefix} ${role}`
}

/**
 * Split plain body text into trimmed paragraphs. EVERY newline is a break —
 * the same rule `plainParagraphs` applies to every other plain-text field, so
 * a letter written with single newlines doesn't quietly come out as one slab
 * while the same text in a CV description comes out as paragraphs.
 */
export function bodyParagraphs(body: string): string[] {
  return plainParagraphs(body)
}

/** Today as a localized "Place, 5 March 2026"-style dateline (date part only when no place). */
export function defaultDateline(locale: string, now: Date = new Date()): string {
  try {
    return now.toLocaleDateString(bcp47(locale), { year: 'numeric', month: 'long', day: 'numeric' })
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

/**
 * Resolve a letter to its export-ready parts in `locale`. `view` is looked up
 * from `letter.view_id` for font reuse; a missing/dangling ref just means the
 * resume-default letterhead.
 */
export function resolveLetterParts(
  store: ResumeStore,
  letter: CoverLetter,
  locale: string,
  now: Date = new Date(),
): LetterParts {
  const r = store.resume
  const view = (letter.view_id ? store.views.find((v) => v.id === letter.view_id) : null) ?? null

  // A letter that goes with a view gives out the contact details that view
  // does: an agency submission's own email, and none the view hides.
  const contact = (key: 'email' | 'phone') => (view ? viewContactValue(store, view, key, locale) : r?.[key] ?? '')
  const senderContact = [contact('email'), contact('phone'), r?.website_url]
    .map((s) => (s ?? '').trim())
    .filter(Boolean)

  const recipient = [resolve(letter.recipient, locale), resolve(letter.company, locale)]
    .map((s) => s.trim())
    .filter(Boolean)

  return {
    senderName: (r?.full_name ?? '').trim(),
    senderContact,
    dateline: (letter.place_dated ?? '').trim() || defaultDateline(locale, now),
    recipient,
    subject: subjectLine(resolve(letter.role_applied, locale).trim(), locale),
    greeting: resolve(letter.greeting, locale).trim(),
    paragraphs: bodyParagraphs(resolve(letter.body, locale)),
    closing: resolve(letter.closing, locale).trim(),
    view,
  }
}

/** ATS-friendly plain-text rendering of a letter — dependency-free. */
export function buildCoverLetterText(store: ResumeStore, letter: CoverLetter, locale: string): string {
  const p = resolveLetterParts(store, letter, locale)
  const blocks: string[] = []

  const head = [p.senderName, ...p.senderContact].filter(Boolean)
  if (head.length) blocks.push(head.join('\n'))
  if (p.dateline) blocks.push(p.dateline)
  if (p.recipient.length) blocks.push(p.recipient.join('\n'))
  if (p.subject) blocks.push(p.subject)
  if (p.greeting) blocks.push(p.greeting)
  for (const para of p.paragraphs) blocks.push(para)
  if (p.closing) blocks.push(`${p.closing}\n${p.senderName}`.trim())

  return blocks.join('\n\n') + '\n'
}

// ─── AI draft prompt ──────────────────────────────────────────────────────────

/**
 * The prompt behind the "Draft the letter" AssistRun. Unlike view tailoring
 * (which returns structured JSON), a cover letter is prose — the model's reply
 * IS the body once `tidyLetterBody` has unwrapped it. Grounds the
 * model in the posting + the CV content it should draw on: when the letter
 * references a view, the view's FILTERED catalog (so the letter pitches the same
 * story the tailored CV tells); otherwise the whole master CV.
 */
export function buildCoverLetterPrompt(
  store: ResumeStore,
  letter: CoverLetter,
  locale: string,
): string {
  const r = store.resume
  const view = letter.view_id ? store.views.find((v) => v.id === letter.view_id) ?? null : null
  const source = withExportedCustomers(view ? applyView(store, view) : store, locale)
  const catalog = buildTailorCatalog(source, locale)

  const company = resolve(letter.company, locale).trim()
  const role = resolve(letter.role_applied, locale).trim()
  const name = (r?.full_name ?? '').trim()
  const title = resolve(r?.title ?? {}, locale).trim()

  const evidence = hiddenCustomerMask(store, view, locale)(catalog.sections
    .map((s) => `${s.label}: ${s.items.map((it) => it.title).join('; ')}`)
    .join('\n'))
  const skills = catalog.skills.slice(0, 40).join(', ')

  return `You are drafting a cover letter for a consultant applying for a role.
Write it in ${languageName(locale)}. Return ONLY the letter body —
the paragraphs a reader would see between the greeting and the sign-off. No
greeting line, no "Dear …", no closing, no signature, no subject line, no
markdown, no preamble. Three to four tight paragraphs.

Ground every claim in the evidence below — do NOT invent employers, clients,
numbers or credentials. If the posting asks for something the evidence doesn't
show, simply don't claim it.

APPLICANT: ${name}${title ? ` (${title})` : ''}
APPLYING TO: ${company || '(unnamed company)'}${role ? ` — ${role}` : ''}

JOB POSTING:
---
${(letter.posting ?? '').trim() || '(no posting text provided — write from the evidence and the role above)'}
---

CV EVIDENCE (titles the applicant can speak to):
${evidence || '(no CV content yet)'}

KEY SKILLS: ${skills || '(none listed)'}

Write the body now, in ${languageName(locale)}.`
}
