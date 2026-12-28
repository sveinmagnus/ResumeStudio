/**
 * PURE: the shape every WRITING assist speaks — proposed replacement text for a
 * specific field of a specific item, reviewed one by one and applied as a batch.
 *
 * The counterpart to `assistFindings.ts`: findings say what's wrong, proposals
 * say what to write instead. They stay separate types because they carry
 * different risk. A finding is advice you can ignore; a proposal REPLACES text
 * you wrote, so it is held to the writing coach's standard:
 *
 *  - **Only prose fields.** A proposal naming `customer` or `employer` is
 *    dropped, not applied. Rewriting an identity field isn't a style
 *    improvement, it's a factual error with a plausible tone.
 *  - **The original is carried alongside.** The panel shows before and after;
 *    a proposal you can't compare is one you can't review, and "looks better"
 *    is not the same as "still true".
 *  - **Nothing is applied until ticked**, and the whole accepted batch goes
 *    through `replaceData` as ONE undo step (see CLAUDE.md §7) — a 40-field
 *    style pass that needs 40 undos is a trap.
 *  - **A proposal answers the text the run was SENT** (`RewriteBaseline`), never
 *    the text as it is now: the reply is re-parsed for as long as the panel
 *    lives, so comparing with the live store would accept an old rewrite over an
 *    edit made since. A field that moved on is skipped at apply time.
 *  - **Someone else's words are not ours to improve**: a recommendation is read
 *    by the reviews and rewritten by nothing.
 */

import { capStr } from '../../core/coerce'
import type { ResumeStore, LocalizedString } from '../../../../shared/types'
import { CV_SECTIONS, fieldOf, fieldsOf, isAdvisorSection, itemsOf, type CvField } from '../../../../shared/cvFields'
import { lookup } from '../../../../shared/lookup'
import { plainParagraphs, plainToRich } from '../../../../shared/plainText'
import { itemLabel as labelOf, slotOf } from './cvDigest'
import { hasRichFormatting, richToPlain } from '../../core/richText'
import { replyArray } from '../replyShape'

export const PROPOSALS_SCHEMA = 'resumestudio-edits/v1'

/**
 * What a rewriting run was sent, recorded when it starts: the language it works
 * in, and each field it may replace exactly as stored.
 */
export interface RewriteBaseline {
  locale: string
  fields: Record<string, string>
}

const QUOTED_SECTIONS: ReadonlySet<string> = new Set(['recommendations'])

/** The fields of a section a rewrite may replace: the person's own single-value prose. */
export function rewritableFields(section: string): readonly CvField[] {
  return QUOTED_SECTIONS.has(section) ? [] : fieldsOf(section).filter((f) => f.prose && !f.list)
}

const fieldRef = (section: string, itemId: string, field: string) => `${section}:${itemId}:${field}`

const hasText = (stored: string) => richToPlain(stored).trim() !== ''

/**
 * Nothing in any language: a gap to fill, where text elsewhere makes it a translation to do.
 * A malformed field that is a bare string holds text no run was shown, so it is not a gap.
 */
function emptyEverywhere(ls: unknown): boolean {
  return !ls || (typeof ls === 'object' && Object.values(ls).every((v) => typeof v !== 'string' || !hasText(v)))
}

/**
 * Take the baseline for a run over `sections`. An empty field counts only as a
 * true gap in an entry that does have text in this language; anything else the
 * model was not shown, so a "rewrite" of it would be made up.
 */
export function rewriteBaseline(
  data: ResumeStore, locale: string, sections: readonly string[] = CV_SECTIONS,
): RewriteBaseline {
  const fields: Record<string, string> = {}
  for (const section of sections) {
    for (const item of itemsOf(data, section)) {
      if (typeof item.id !== 'string') continue
      const own = rewritableFields(section)
      if (!own.some((f) => hasText(slotOf(item[f.key], locale)))) continue
      for (const f of own) {
        const stored = slotOf(item[f.key], locale)
        if (hasText(stored) || emptyEverywhere(item[f.key])) fields[fieldRef(section, item.id, f.key)] = stored
      }
    }
  }
  return { locale, fields }
}

export interface Proposal {
  /** Stable key for the list — ours, never the model's. */
  key: string
  section: string
  itemId: string
  /** A prose field key that exists on this section. */
  field: string
  fieldLabel: string
  itemLabel: string
  /** The locale slot this rewrites — always the one the run was given. */
  locale: string
  /** The field as it was stored when the run started; applying requires it unchanged. */
  base: string
  /** `base` flattened, for the before/after view. */
  current: string
  /** `base` has bold or lists, which a plain-text rewrite cannot carry over. */
  losesFormatting: boolean
  /** The model's replacement. Plain text; never markup. */
  proposed: string
  /** One line on what changed and why. */
  why: string
}

export interface ProposalsResult {
  proposals: Proposal[]
  dropped: string[]
}

export class InvalidProposalsError extends Error {
  constructor(message: string) { super(message); this.name = 'InvalidProposalsError' }
}

const MAX_PROPOSALS = 80
/** Any field may be rewritten up to this, however short it was. */
const MIN_PROPOSED_LIMIT = 4000
/** A longer text may grow by half: a rewrite past that is a new text, not an edit. */
const PROPOSED_GROWTH = 1.5
/** Past this no original excuses it: the reply has run away. */
const MAX_PROPOSED_LIMIT = 40_000

/** The longest rewrite accepted for a field that holds `current`. */
export function proposedLimit(current: string): number {
  return Math.min(MAX_PROPOSED_LIMIT, Math.max(MIN_PROPOSED_LIMIT, Math.ceil(current.length * PROPOSED_GROWTH)))
}

/** The response contract to paste into a prompt. One definition for all callers. */
export function proposalsResponseSpec(): string {
  return [
    'Reply with ONLY this JSON, no prose before or after:',
    `{"$schema":"${PROPOSALS_SCHEMA}","edits":[`,
    '  {"section":"the section key exactly as given above",',
    '   "item_id":"the id exactly as given above",',
    '   "field":"the field key exactly as given above",',
    '   "proposed":"the rewritten text",',
    '   "why":"one short line on what you changed"}',
    ']}',
    '',
    'Rules:',
    '- Use ONLY section keys, item ids and field keys that appear above.',
    '- Include an entry ONLY for text you actually changed. Unchanged is not an edit.',
    '- Plain text only: no markdown, no HTML, no bullet characters.',
    '- Each line of a text above is its own paragraph. Keep the paragraphs: put \\n',
    '  between them in "proposed".',
    '- "proposed" replaces the WHOLE field, so always write out the complete text.',
    `- At most ${MIN_PROPOSED_LIMIT} characters in "proposed", or half as long again as the text it`,
    `  replaces where that is more (never over ${MAX_PROPOSED_LIMIT}); a longer one is discarded.`,
    '- An empty edits list is a valid answer when the writing is already consistent.',
  ].join('\n')
}

/** Paragraph for paragraph the same words, however the breaks are written. */
function sameText(a: string, b: string): boolean {
  return plainParagraphs(a).join('\n') === plainParagraphs(b).join('\n')
}

/**
 * Validate a model reply into proposals, resolving every item against the live
 * store and every text against the run's own baseline, and dropping anything
 * unresolvable, not the person's prose, never shown, or a no-op.
 */
export function validateProposals(
  json: unknown, data: ResumeStore, baseline: RewriteBaseline | undefined,
): ProposalsResult {
  if (!baseline) {
    throw new InvalidProposalsError(
      'This run did not record the text it was written for, so it cannot be applied safely. Run it again.')
  }
  const { locale } = baseline
  const raw = replyArray(json, 'edits', InvalidProposalsError)

  const proposals: Proposal[] = []
  const dropped: string[] = []
  const itemCache = new Map<string, Map<string, Record<string, unknown>>>()

  for (const [i, entry] of raw.slice(0, MAX_PROPOSALS).entries()) {
    if (!entry || typeof entry !== 'object') { dropped.push(`Edit ${i + 1} was not an object.`); continue }
    const e = entry as Record<string, unknown>

    const section = capStr(e.section, 60)
    if (!isAdvisorSection(section, data)) {
      dropped.push(`Edit ${i + 1} named an unknown section ("${section || '—'}").`)
      continue
    }
    if (!itemCache.has(section)) {
      const map = new Map<string, Record<string, unknown>>()
      for (const it of itemsOf(data, section)) {
        if (typeof it.id === 'string') map.set(it.id, it)
      }
      itemCache.set(section, map)
    }
    const item = itemCache.get(section)!.get(capStr(e.item_id, 80))
    if (!item) {
      dropped.push(`Edit ${i + 1} pointed at an item that isn't in ${section}.`)
      continue
    }

    const fieldKey = capStr(e.field, 60)
    const field = fieldOf(section, fieldKey)
    if (!field) {
      dropped.push(`Edit ${i + 1} named an unknown field ("${fieldKey || '—'}").`)
      continue
    }
    // The guard that matters: a rewritten employer name reads perfectly and is
    // a lie. List fields (highlights) need their own op and aren't handled here.
    if (!field.prose || field.list) {
      dropped.push(`Edit ${i + 1} tried to rewrite "${field.label}", which is not free prose.`)
      continue
    }

    if (!rewritableFields(section).includes(field)) {
      dropped.push(`Edit ${i + 1} tried to rewrite "${field.label}", which is someone else's words.`)
      continue
    }

    const proposed = capStr(e.proposed, Infinity)
    if (!proposed) { dropped.push(`Edit ${i + 1} had no replacement text.`); continue }

    const key = fieldRef(section, item.id as string, fieldKey)
    const base = lookup<string | null>(baseline.fields, key, null)
    if (base === null) {
      dropped.push(`Edit ${i + 1} rewrote a "${field.label}" that had no text in this run's language.`)
      continue
    }
    const current = richToPlain(base).trim()
    const limit = proposedLimit(current)
    if (proposed.length > limit) {
      dropped.push(`Edit ${i + 1} was longer than ${limit} characters, so it was left out.`)
      continue
    }
    // A proposal identical to the text it was given is not an edit.
    if (sameText(current, proposed)) continue

    proposals.push({
      key,
      section,
      itemId: item.id as string,
      field: fieldKey,
      fieldLabel: field.label,
      itemLabel: labelOf(section, item, locale),
      locale,
      base,
      current,
      losesFormatting: hasRichFormatting(base),
      proposed,
      why: capStr(e.why, 200),
    })
  }

  return { proposals, dropped }
}

/**
 * Apply accepted proposals, returning a NEW store for `replaceData`.
 *
 * Re-checks each proposal against the store it's about to write to: `base` was
 * captured when the run started, and the user may have edited the field since
 * (the panel is non-blocking by design). A changed field means the proposal was
 * written against text that no longer exists, so it is skipped and reported
 * rather than applied over the newer edit.
 */
export function applyProposals(
  data: ResumeStore,
  accepted: readonly Proposal[],
): { data: ResumeStore; applied: number; skipped: Proposal[] } {
  if (!accepted.length) return { data, applied: 0, skipped: [] }

  const next = { ...data } as unknown as Record<string, unknown>
  const skipped: Proposal[] = []
  let applied = 0

  // Group by section so each array is copied once, not once per proposal.
  const bySection = new Map<string, Proposal[]>()
  for (const p of accepted) {
    const list = bySection.get(p.section) ?? []
    list.push(p)
    bySection.set(p.section, list)
  }

  for (const [section, list] of bySection) {
    const arr = next[section]
    if (!Array.isArray(arr)) { skipped.push(...list); continue }
    const copy = [...(arr as Array<Record<string, unknown>>)]

    for (const p of list) {
      const idx = copy.findIndex((it) => it.id === p.itemId)
      if (idx === -1) { skipped.push(p); continue }
      const item = copy[idx]
      if (slotOf(item[p.field], p.locale) !== p.base) { skipped.push(p); continue }
      const ls = (item[p.field] ?? {}) as LocalizedString
      const stored = fieldOf(section, p.field)?.rich ? plainToRich(p.proposed) : p.proposed
      copy[idx] = { ...item, [p.field]: { ...ls, [p.locale]: stored } }
      applied++
    }
    next[section] = copy
  }

  return { data: next as unknown as ResumeStore, applied, skipped }
}
