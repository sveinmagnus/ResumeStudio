/**
 * PURE: "Fill a language" — draft every field that has text in one language and
 * none in another, for review.
 *
 * It is the field's own Draft button run over the whole CV: the same request
 * per field, with the same glossary and the same paragraph-by-paragraph
 * handling of rich text. What it adds is the list, the pacing, and the rule for
 * writing back: a draft lands only in a slot that is still empty, from a source
 * that still says what was translated.
 *
 * Slots are read raw, never through `resolve()`: the fallback chain would show
 * the source text in the empty column, and nothing would ever be missing.
 */

import type { LocalizedString, ResumeStore } from '../../../../shared/types'
import { CV_SECTIONS, fieldsOf, itemsOf } from '../../../../shared/cvFields'
import { lookup } from '../../../../shared/lookup'
import { plainToRich } from '../../../../shared/plainText'
import { isPlainObject } from '../../core/coerce'
import { resolve } from '../../core/locales'
import { richToPlain, richTranslationUnits } from '../../core/richText'
import { sectionLabel } from '../../core/sections'
import { collectTrackedFields, computeCompleteness } from '../../insights/completeness'
import { getItemTitle } from '../../views/itemTitle'
import { glossaryFor, ORGANISATION_FIELDS, type GlossaryPayload } from '../glossary'
import { MAX_QUOTA_WAIT_MS, QUOTA_BACKOFF_MS, type BatchCallError } from '../summarizeBatch'
import type { RewriteBaseline } from './assistProposals'
import { slotOf } from './cvDigest'

/** One localized value in the document, and where it lives. */
export interface FillSlot {
  /** `section:item:field`, with `#n` for the n-th entry of a list. */
  key: string
  /** The store array it is in, or 'header' for the resume row. */
  section: string
  itemId: string
  field: string
  index: number | null
  rich: boolean
  group: string
  itemLabel: string
  fieldLabel: string
  value: LocalizedString
}

/**
 * Text the exports print that `CV_FIELDS` does not carry, because no assist
 * rewrites it: a client's alias, a language and its level, how a referee knows you.
 */
const ALSO_PRINTED: Readonly<Record<string, readonly { key: string; label: string }[]>> = {
  projects: [{ key: 'customer_anonymized', label: 'Anonymized customer' }],
  spoken_languages: [{ key: 'name', label: 'Language' }, { key: 'level', label: 'Level' }],
  references: [{ key: 'relationship', label: 'Relationship' }],
}

const HEADER_FIELDS = [
  { key: 'title', label: 'Title' },
  { key: 'nationality', label: 'Nationality' },
  { key: 'place_of_residence', label: 'Place of residence' },
] as const

const REGISTRIES = ['skills', 'skill_categories', 'roles', 'industries'] as const
type Registry = (typeof REGISTRIES)[number]
const REGISTRY_GROUP: Record<Registry, string> = {
  skills: 'Skill names', skill_categories: 'Skill categories', roles: 'Role names', industries: 'Industries',
}

/** Skill names are mostly product names, which a translator mangles: offered, but not picked for you. */
export const UNPICKED_GROUPS: ReadonlySet<string> = new Set([REGISTRY_GROUP.skills])

const isMap = (v: unknown): v is LocalizedString => isPlainObject(v)

/** Every translatable value, in document order. Names of organisations are not among them. */
export function fillSlots(data: ResumeStore): FillSlot[] {
  const out: FillSlot[] = []
  const push = (
    slot: Pick<FillSlot, 'section' | 'itemId' | 'group' | 'itemLabel'>,
    field: { key: string; label: string; rich?: boolean }, value: unknown, index: number | null = null,
  ) => {
    if (!isMap(value)) return
    out.push({
      ...slot, field: field.key, index, value, rich: field.rich === true,
      fieldLabel: index === null ? field.label : `${field.label} ${index + 1}`,
      key: `${slot.section}:${slot.itemId}:${field.key}${index === null ? '' : `#${index}`}`,
    })
  }

  if (data.resume) {
    const at = { section: 'header', itemId: 'resume', group: sectionLabel('header'), itemLabel: sectionLabel('header') }
    for (const f of HEADER_FIELDS) push(at, f, data.resume[f.key])
  }

  for (const section of [...CV_SECTIONS, 'spoken_languages', 'references']) {
    const names = lookup(ORGANISATION_FIELDS, section, [])
    const rows = (data as unknown as Record<string, unknown>)[section]
    const items = CV_SECTIONS.includes(section) ? itemsOf(data, section)
      : (Array.isArray(rows) ? rows as Array<Record<string, unknown>> : []).filter((it) => it && it.disabled !== true)
    for (const item of items) {
      if (typeof item.id !== 'string') continue
      const at = { section, itemId: item.id, group: sectionLabel(section), itemLabel: getItemTitle(section, item, 'en') }
      for (const f of [...fieldsOf(section), ...lookup(ALSO_PRINTED, section, [])]) {
        if (names.includes(f.key)) continue
        const value = item[f.key]
        if (Array.isArray(value)) value.forEach((v, i) => push(at, f, v, i))
        else push(at, f, value)
      }
    }
  }

  // Only names the CV uses, by the rule the completeness score has for it.
  const used = new Set(collectTrackedFields(data).map((f) => f.meta.itemId))
  for (const section of REGISTRIES) {
    for (const entry of data[section] ?? []) {
      if (!used.has(entry.id)) continue
      push(
        { section, itemId: entry.id, group: REGISTRY_GROUP[section], itemLabel: resolve(entry.name, 'en') },
        { key: 'name', label: 'Name' }, entry.name,
      )
    }
  }
  return out
}

/** Text worth sending: an empty list flattens to a lone bullet, which is not. */
const hasText = (stored: string) => /[\p{L}\p{N}]/u.test(richToPlain(stored))

/** The fields to draft: text in `source`, nothing in `target`. */
export function missingIn(data: ResumeStore, source: string, target: string): FillSlot[] {
  if (source === target) return []
  return fillSlots(data).filter((s) => hasText(slotOf(s.value, source)) && !hasText(slotOf(s.value, target)))
}

/** The slots by group, in document order, for picking what to run. */
export function groupSlots(slots: readonly FillSlot[]): Array<{ group: string; count: number }> {
  const counts = new Map<string, number>()
  for (const s of slots) counts.set(s.group, (counts.get(s.group) ?? 0) + 1)
  return [...counts].map(([group, count]) => ({ group, count }))
}

/** Where to start: from the fullest language into the emptiest. Null with fewer than two. */
export function defaultPair(data: ResumeStore, locales: readonly string[]): { source: string; target: string } | null {
  if (locales.length < 2) return null
  const score = computeCompleteness(data, [...locales])
  const ranked = [...locales].sort((a, b) => score[b].percent - score[a].percent)
  return { source: ranked[0], target: ranked[ranked.length - 1] }
}

/** What the run was sent: `AdvisorRun.baseline`, in the source language. */
export function fillBaseline(slots: readonly FillSlot[], source: string): RewriteBaseline {
  return { locale: source, fields: Object.fromEntries(slots.map((s) => [s.key, slotOf(s.value, source)])) }
}

// ─── The run ─────────────────────────────────────────────────────────────────

export type Translate = (text: string, from: string, to: string, glossary?: GlossaryPayload) => Promise<string>

/** One field drafted as its own Draft button would, in the shape the field stores. */
export async function draftSlot(
  data: ResumeStore, slot: FillSlot, source: string, target: string, translate: Translate,
): Promise<string> {
  const stored = slotOf(slot.value, source)
  const text = richToPlain(stored).trim()
  const glossary = glossaryFor(data, source, target, text)
  if (!slot.rich) return (await translate(stored.trim(), source, target, glossary)).trim()
  const { units, rebuild } = richTranslationUnits(stored)
  const out: string[] = []
  for (const unit of units) out.push(await translate(unit, source, target, glossary))
  return rebuild(out)
}

export interface FillDraft { key: string; text: string }
export interface FillFailure { key: string; reason: string }

/** The run's reply, stored as JSON in `AdvisorRun.raw`. */
export interface FillReply {
  drafts: FillDraft[]
  failed: FillFailure[]
  /** Fields the run was asked for; fewer drafts than this means it did not get to all of them. */
  asked: number
  stopped: 'cancelled' | 'failed' | null
}

export interface FillHooks {
  translate: Translate
  /** Resolves after `ms`, early if the run is cancelled. */
  sleep: (ms: number) => Promise<void>
  cancelled: () => boolean
  onProgress?: (done: number) => void
  /** A provider's request limit is being waited out (`ms`), or the wait is over (0). */
  onWait?: (ms: number) => void
}

/** A few at a time: a hosted service answers them side by side, and a local model's queue stays short. */
export const FILL_CONCURRENCY = 3
/** This many failures with nothing succeeding between them is a service that is down, not a hard field. */
const MAX_FAILURES_IN_A_ROW = 3

class FillStopped extends Error {}

/**
 * Draft `slots`, keeping whatever finished when it is cancelled or the service
 * stops answering. Throws only when nothing at all was drafted by a run that failed.
 */
export async function runFill(
  data: ResumeStore, slots: readonly FillSlot[], source: string, target: string, hooks: FillHooks,
): Promise<FillReply> {
  const drafts = new Map<string, string>()
  const failed: FillFailure[] = []
  let next = 0
  let done = 0
  let inARow = 0
  let failure = ''

  const over = () => hooks.cancelled() || failure !== ''

  const patient: Translate = async (...args) => {
    for (let attempt = 0; ; attempt++) {
      if (over()) throw new FillStopped()
      try {
        return await hooks.translate(...args)
      } catch (e) {
        const err = (e ?? {}) as BatchCallError
        if (err.status !== 429) throw e
        const wait = err.retryAfterMs ?? QUOTA_BACKOFF_MS[attempt]
        if (attempt >= QUOTA_BACKOFF_MS.length || wait > MAX_QUOTA_WAIT_MS) {
          failure = err.message || 'The translation service refused more requests.'
          throw e
        }
        hooks.onWait?.(wait)
        await hooks.sleep(wait)
        hooks.onWait?.(0)
      }
    }
  }

  const worker = async () => {
    while (next < slots.length && !over()) {
      const slot = slots[next++]
      try {
        const text = await draftSlot(data, slot, source, target, patient)
        inARow = 0
        if (hasText(text)) drafts.set(slot.key, text)
        else failed.push({ key: slot.key, reason: 'The translation came back empty.' })
      } catch (e) {
        if (e instanceof FillStopped) return
        const reason = (e as Error)?.message || 'Translation failed'
        failed.push({ key: slot.key, reason })
        if (++inARow >= MAX_FAILURES_IN_A_ROW && !failure) failure = reason
      }
      hooks.onProgress?.(++done)
    }
  }
  await Promise.all(Array.from({ length: Math.min(FILL_CONCURRENCY, slots.length) }, worker))

  if (!drafts.size && failed.length && !hooks.cancelled()) throw new Error(failure || failed[0].reason)
  return {
    // In the order asked for, however the requests came back.
    drafts: slots.filter((s) => drafts.has(s.key)).map((s) => ({ key: s.key, text: drafts.get(s.key)! })),
    failed,
    asked: slots.length,
    stopped: hooks.cancelled() ? 'cancelled' : failure ? 'failed' : null,
  }
}

// ─── The review ──────────────────────────────────────────────────────────────

export function parseFillReply(raw: string): FillReply {
  const json: unknown = JSON.parse(raw)
  if (!isPlainObject(json) || !Array.isArray(json.drafts)) throw new Error('The stored drafts could not be read.')
  const strings = <K extends string>(rows: unknown, ...keys: K[]) =>
    (Array.isArray(rows) ? rows : []).filter((r): r is Record<K, string> => isPlainObject(r) && keys.every((k) => typeof r[k] === 'string'))
  return {
    drafts: strings(json.drafts, 'key', 'text'),
    failed: strings(json.failed, 'key', 'reason'),
    asked: typeof json.asked === 'number' ? json.asked : json.drafts.length,
    stopped: json.stopped === 'cancelled' || json.stopped === 'failed' ? json.stopped : null,
  }
}

export interface FillRow {
  slot: FillSlot
  /** The draft in the field's stored shape. */
  draft: string
  /** Why it can no longer be applied; '' when it can. */
  stale: string
}

export interface FillReview {
  rows: FillRow[]
  failed: Array<{ label: string; reason: string }>
  /** Drafts for something that is not in the CV any more. */
  gone: number
  /** Fields the run never reached. */
  notReached: number
  stopped: FillReply['stopped']
}

function staleReason(slot: FillSlot, baseline: RewriteBaseline, target: string): string {
  if (hasText(slotOf(slot.value, target))) return 'This field has text now, so the draft is not needed.'
  if (slotOf(slot.value, baseline.locale) !== lookup<string | null>(baseline.fields, slot.key, null)) {
    return 'You changed the source text after this was drafted.'
  }
  return ''
}

/** The stored reply read against the CV as it is now. */
export function reviewFill(reply: FillReply, data: ResumeStore, baseline: RewriteBaseline | undefined, target: string): FillReview {
  if (!baseline) throw new Error('This run did not record the text it translated, so it cannot be applied safely. Run it again.')
  const slots = new Map(fillSlots(data).map((s) => [s.key, s]))
  const rows = reply.drafts.flatMap(({ key, text }): FillRow[] => {
    const slot = slots.get(key)
    return slot ? [{ slot, draft: text, stale: staleReason(slot, baseline, target) }] : []
  })
  return {
    rows,
    failed: reply.failed.map((f) => {
      const slot = slots.get(f.key)
      return { label: slot ? `${slot.itemLabel} · ${slot.fieldLabel}` : 'A field that is gone', reason: f.reason }
    }),
    gone: reply.drafts.length - rows.length,
    notReached: Math.max(0, reply.asked - reply.drafts.length - reply.failed.length),
    stopped: reply.stopped,
  }
}

/** A stored value as lines to edit in a plain text box: one per paragraph or list item. */
export function draftAsText(slot: FillSlot, stored: string): string {
  return slot.rich ? richTranslationUnits(stored).units.join('\n') : stored
}

/** The edited lines back in the field's stored shape. Lists survive while the number of lines does. */
export function draftFromText(slot: FillSlot, stored: string, text: string): string {
  if (!slot.rich) return text.trim()
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const { units, rebuild } = richTranslationUnits(stored)
  return lines.length === units.length ? rebuild(lines) : plainToRich(text)
}

/** The reply with one draft replaced, for storing back on the run. */
export function withDraft(raw: string, key: string, text: string): string {
  const reply = parseFillReply(raw)
  return JSON.stringify({ ...reply, drafts: reply.drafts.map((d) => (d.key === key ? { key, text } : d)) })
}

/** The item links that carry a registry name of their own, by the registry it was copied from. */
const LINKS: Readonly<Record<string, { list: 'skills' | 'roles' | 'industries'; id: string }>> = {
  skills: { list: 'skills', id: 'skill_id' },
  roles: { list: 'roles', id: 'role_id' },
  industries: { list: 'industries', id: 'industry_id' },
}

/**
 * Write the ticked drafts, returning a NEW store for one `replaceData`. Every
 * slot is checked again as it is written; what fails the check is counted, not written.
 */
export function applyFill(
  data: ResumeStore, rows: readonly FillRow[], baseline: RewriteBaseline, target: string,
): { data: ResumeStore; applied: string[]; skipped: string[] } {
  const live = new Map(fillSlots(data).map((s) => [s.key, s]))
  const applied: string[] = []
  const skipped: string[] = []
  let next = data as unknown as Record<string, unknown>

  for (const { slot: { key }, draft } of rows) {
    const slot = live.get(key)
    if (!slot || !hasText(draft) || staleReason(slot, baseline, target)) { skipped.push(key); continue }
    const filled = { ...slot.value, [target]: draft }
    if (slot.section === 'header') {
      next = { ...next, resume: { ...(next.resume as object), [slot.field]: filled } }
    } else {
      next = {
        ...next,
        [slot.section]: (next[slot.section] as Array<Record<string, unknown>>).map((item) => {
          if (item.id !== slot.itemId) return item
          const value = slot.index === null ? filled
            : (item[slot.field] as LocalizedString[]).map((v, i) => (i === slot.index ? filled : v))
          return { ...item, [slot.field]: value }
        }),
      }
      const link = lookup<(typeof LINKS)[string] | null>(LINKS, slot.section, null)
      if (link) next = { ...next, projects: fillLinks(next as unknown as ResumeStore, link, slot, baseline.locale, target, draft) }
    }
    applied.push(key)
  }
  return { data: applied.length ? next as unknown as ResumeStore : data, applied, skipped }
}

/**
 * A project's link prints the name it was given when it was made, so a filled
 * registry name reaches no document until the links that say the same are filled too.
 */
function fillLinks(
  store: ResumeStore, link: { list: 'skills' | 'roles' | 'industries'; id: string },
  slot: FillSlot, source: string, target: string, draft: string,
): ResumeStore['projects'] {
  return store.projects.map((p) => {
    const list = p[link.list] as unknown as Array<Record<string, unknown>>
    const due = (l: Record<string, unknown>) => l[link.id] === slot.itemId
      && slotOf(l.name, source) === slotOf(slot.value, source) && !hasText(slotOf(l.name, target))
    return list.some(due)
      ? { ...p, [link.list]: list.map((l) => (due(l) ? { ...l, name: { ...(l.name as LocalizedString), [target]: draft } } : l)) }
      : p
  })
}
