/**
 * PURE: re-tailor a view that already exists to a posting.
 *
 * The prompt and the reply validator are the tailor's own (`viewTailor.ts`);
 * what differs is what the reply becomes. A new view can be taken or left as a
 * whole, but this one holds choices the person made by hand, so the reply is
 * turned into a list of changes to it, each decided by itself, with the choice
 * it would reverse said beside it. Nothing here writes text: a view selects.
 */

import type { ResumeStore, ResumeView, SectionDetail } from '../../../../shared/types'
import { lookup } from '../../../../shared/lookup'
import { capStr } from '../../core/coerce'
import { SECTIONS, viewSectionLabel } from '../../core/sections'
import { sectionFieldRowsOf } from '../../core/sectionRows'
import { hiddenCustomerMask, withExportedCustomers } from '../../export/coverLetter'
import { getItemTitle } from '../../views/itemTitle'
import { sectionStarredOnly, selectedViewProfile } from '../../views/viewFilter'
import { defaultViewDetail, isExportableSection, normalizeViewSections } from '../../views/viewSectionPlan'
import { buildTailorPrompt, tailorableSectionKeys, type TailorV1 } from '../viewTailor'

/**
 * The CV as this view can choose from it. Which profile a view presents, and so
 * which competencies, is one decision made in the view's own profile picker:
 * excluding a profile here would silently swap the whole package.
 */
function choosable(store: ResumeStore, view: ResumeView): ResumeStore {
  const bundle = new Set(selectedViewProfile(store, view)?.competency_ids ?? [])
  return {
    ...store,
    key_qualifications: [],
    key_competencies: store.key_competencies.filter((c) => bundle.has(c.id)),
  }
}

function detailMap(view: ResumeView): Record<string, SectionDetail> {
  return Object.fromEntries(normalizeViewSections(view.sections).map((s) => [s.key, s.detail]))
}

export function buildRetailorPrompt(store: ResumeStore, view: ResumeView, posting: string, locale: string): string {
  const source = choosable(store, view)
  const projects = view.force_anonymized ? source.projects.map((p) => ({ ...p, use_anonymized: true })) : source.projects
  return buildTailorPrompt(withExportedCustomers({ ...source, projects }, locale), posting, locale, {
    excluded: new Set(view.excluded_item_ids),
    detail: detailMap(view),
    mask: hiddenCustomerMask(store, view, locale),
  })
}

interface ChangeBase {
  key: string
  /** The section, by its name in the view editor. */
  sectionLabel: string
  /** The model's reason; '' when it gave none. */
  reason: string
  /** The person's own choice this would reverse, in words; '' when there is none. */
  reverses: string
  /** Why the change would not show by itself; '' when it would. */
  caveat: string
}

export interface ItemChange extends ChangeBase {
  kind: 'include' | 'exclude'
  itemId: string
  label: string
}

export interface DetailChange extends ChangeBase {
  kind: 'detail'
  section: string
  from: SectionDetail
  to: SectionDetail
}

export type ViewChange = ItemChange | DetailChange

export interface RetailorProposal {
  changes: ViewChange[]
  gaps: string[]
  dropped: string[]
}

export const DETAIL_WORD: Record<SectionDetail, string> = { off: 'Off', summary: 'Summary', full: 'Full' }

interface Known { sectionKey: string; label: string; starred: boolean }

/**
 * The validated reply as changes to the view AS IT STANDS: what it already does
 * is no change, and an id or section it does not have is dropped with a note.
 */
export function proposeViewChanges(store: ResumeStore, view: ResumeView, input: TailorV1, locale: string): RetailorProposal {
  const known = new Map<string, Known>()
  const source = choosable(store, view)
  for (const s of SECTIONS) {
    if (!isExportableSection(s) || s.virtual) continue
    for (const it of sectionFieldRowsOf(source, s.storeKey!)) {
      if (!it.disabled) known.set(String(it.id), { sectionKey: s.key, label: getItemTitle(s.key, it, locale), starred: it.starred === true })
    }
  }

  const dropped: string[] = []
  const reasonFor = (key: string) => capStr(lookup<unknown>(input.reasons ?? {}, key, ''), 400)
  const excluded = new Set(view.excluded_item_ids)
  const toExclude = new Set((input.exclude_item_ids ?? []).map(String))
  const toInclude = new Set((input.include_item_ids ?? []).map(String))
  const current = detailMap(view)
  const valid = new Set(tailorableSectionKeys())

  const details: DetailChange[] = []
  for (const [section, to] of Object.entries(input.section_detail ?? {}) as Array<[string, SectionDetail]>) {
    if (!valid.has(section)) { dropped.push(`A change to "${section.slice(0, 60)}", which is not a section of a view.`); continue }
    const from = current[section]
    if (from === to) continue
    details.push({
      kind: 'detail', key: `detail:${section}`, section, from, to,
      sectionLabel: viewSectionLabel(section),
      reason: reasonFor(section),
      reverses: from === defaultViewDetail(section) ? '' : `You set this section to ${DETAIL_WORD[from]}.`,
      caveat: '',
    })
  }

  const items: ItemChange[] = []
  const add = (kind: ItemChange['kind'], id: string) => {
    const item = known.get(id)
    if (!item) { dropped.push(`An item to ${kind} that this view cannot show (${id.slice(0, 60)}).`); return }
    if (toExclude.has(id) && toInclude.has(id)) {
      if (kind === 'include') dropped.push(`"${item.label}" was both added and taken out, so it was left as it is.`)
      return
    }
    if (excluded.has(id) === (kind === 'exclude')) return
    items.push({
      kind, key: `${kind}:${id}`, itemId: id, label: item.label,
      sectionLabel: viewSectionLabel(item.sectionKey),
      reason: reasonFor(id),
      reverses: kind === 'include' ? 'You excluded this from the view.' : item.starred ? 'You starred this.' : '',
      caveat: kind === 'include' ? hiddenAnyway(view, current, item) : '',
    })
  }
  for (const id of toInclude) add('include', id)
  for (const id of toExclude) add('exclude', id)

  return { changes: [...items, ...details], gaps: (input.gaps ?? []).map(String).filter(Boolean), dropped }
}

function hiddenAnyway(view: ResumeView, detail: Record<string, SectionDetail>, item: Known): string {
  if (detail[item.sectionKey] === 'off') return 'Its section is off in this view, so it will not print until the section is on.'
  return sectionStarredOnly(view, item.sectionKey) && !item.starred
    ? 'This view shows starred items only here, and this one is not starred.'
    : ''
}

/** The ticked changes as ONE patch of the view, for a single `updateItem`. Null when none of them changes it. */
export function retailorPatch(view: ResumeView, accepted: readonly ViewChange[]): Partial<ResumeView> | null {
  const excluded = new Set(view.excluded_item_ids)
  let sections = normalizeViewSections(view.sections)
  let itemsMoved = false
  let sectionsMoved = false
  for (const c of accepted) {
    if (c.kind === 'detail') {
      if (!sections.some((s) => s.key === c.section && s.detail === c.from)) continue
      sections = sections.map((s) => (s.key === c.section ? { ...s, detail: c.to } : s))
      sectionsMoved = true
    } else if (excluded.has(c.itemId) === (c.kind === 'include')) {
      if (c.kind === 'include') excluded.delete(c.itemId)
      else excluded.add(c.itemId)
      itemsMoved = true
    }
  }
  if (!itemsMoved && !sectionsMoved) return null
  return {
    ...(itemsMoved ? { excluded_item_ids: [...excluded] } : {}),
    ...(sectionsMoved ? { sections } : {}),
  }
}
