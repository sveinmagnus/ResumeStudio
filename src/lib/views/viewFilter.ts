/**
 * A Resume View applied to the store: which items, which profile, what title
 * and introduction. The section PLAN lives in viewSectionPlan, item titles in
 * itemTitle, and the HTML renderer in lib/export/viewHtml — this module is
 * the filter every one of them, and every other export, reads.
 */
import type {
  ResumeStore, ResumeView, LocalizedString, SectionDetail,
  KeyQualification, KeyCompetency,
} from '../../../shared/types'
import { SECTIONS, canStarSection } from '../core/sections'
import { resolve } from '../core/locales'
import { parseRichBlocks } from '../core/richText'
import { homeCountryCode, applyCountryDisplay, normalizeCountryDisplay } from '../core/countries'
import { resolveViewPackage, selectedMasterOf, withViewProfile } from '../../../shared/viewProfile'

/**
 * Redact a person's name to initials: "Kari Nordmann" → "K. N.". Used for
 * references on force-anonymized views — enough to show a reference exists
 * without identifying anyone. Empty input stays empty.
 */
export function redactPersonName(name: string | null | undefined): string {
  if (!name) return ''
  return name
    .trim()
    .split(/\s+/)
    .map((part) => `${part.charAt(0).toUpperCase()}.`)
    .join(' ')
}

// ─── View detail / section helpers ──────────────────────────────────────────

/** Resolve a section's detail level — defaults to 'full' if the view doesn't list it. */
function sectionDetail(view: ResumeView, key: string): SectionDetail {
  return view.sections.find((s) => s.key === key)?.detail ?? 'full'
}

/**
 * The single profile a view presents — the FIRST non-disabled, non-excluded
 * `key_qualification` (the one the single-select profile section renders). This
 * is THE bundle for the view: its `competency_ids` decide which competencies
 * the view shows (see `applyView`), and its tag line is the default resume
 * title. Undefined when the view has no profile to show. Computed from the
 * store's profiles (not the filtered copy) so it holds even when the profile
 * SECTION itself is turned off but competencies are still wanted.
 */
export function selectedViewProfile(store: ResumeStore, view: ResumeView): KeyQualification | undefined {
  const master = selectedMasterProfile(store, view)
  // The view's own copy, when it has one for this master (shared/viewProfile).
  return master ? withViewProfile(master, view.profile) : undefined
}

/** The MASTER profile a view presents, before any customization for the view. */
export function selectedMasterProfile(store: ResumeStore, view: ResumeView): KeyQualification | undefined {
  return selectedMasterOf(store.key_qualifications, view.excluded_item_ids)
}

/**
 * The title under the name: the view's profile package title (its own, else
 * the profile's tag line), else the resume's legacy master title — kept only
 * as a last fallback for imported data. Every header render path reads this.
 */
export function viewTitle(store: ResumeStore, view: ResumeView, locale: string): string {
  return resolve(resolveViewPackage(store, view).tag_line, locale) || resolve(store.resume?.title, locale)
}

/** The introduction that opens a view's document (rich text), in every language. */
export function viewIntroduction(store: ResumeStore, view: ResumeView): LocalizedString {
  return resolveViewPackage(store, view).summary_short
}

/**
 * The introduction as the paragraphs a renderer prints, in `locale`. It is
 * rich text (it is the profile's introduction), set in the document's
 * introduction style, so it is read as paragraphs: a list item keeps its
 * bullet, inline formatting gives way to that style.
 */
export function viewIntroParagraphs(store: ResumeStore, view: ResumeView, locale: string): string[] {
  const html = resolve(viewIntroduction(store, view), locale)
  return parseRichBlocks(html)
    .map((b) => {
      const text = b.runs.map((r) => r.text).join('').trim()
      if (!text || b.kind === 'paragraph') return text
      return `${'  '.repeat(b.level)}${b.ordered ? `${b.index}.` : '•'} ${text}`
    })
    .filter(Boolean)
}

/**
 * Whether a section shows only starred items: its own override wins, else the
 * view-wide `starred_only`. An explicit `false` on the section is a real
 * choice ("every course, even in a starred-only view"), so it must beat the
 * view default — hence `??` and not `||`.
 */
export function sectionStarredOnly(view: ResumeView, key: string): boolean {
  if (!canStarSection(key)) return false
  return view.sections.find((s) => s.key === key)?.style?.starred_only ?? !!view.starred_only
}

// ─── View filter ──────────────────────────────────────────────────────────────

/**
 * Return a copy of the store with disabled / excluded items removed and any
 * section whose detail is 'off' emptied. Items in 'summary' sections are
 * KEPT — the renderer decides how to display them.
 */
export function applyView(store: ResumeStore, view: ResumeView): ResumeStore {
  const excluded = new Set(view.excluded_item_ids)
  const filtered = { ...store }

  for (const sec of SECTIONS) {
    if (!sec.storeKey || sec.key === 'views') continue
    // Virtual sections (promoted_projects) don't own a store array — they're
    // derived at render time, so skip them here to avoid clobbering the real
    // section that shares their storeKey.
    if (sec.virtual) continue
    // Key competencies aren't picked per-item: a view shows the SELECTED
    // profile's bundle, in bundle order. The profile itself is single-select
    // and decided by `selectedMasterOf`. Both handled explicitly below.
    if (sec.key === 'key_competencies' || sec.key === 'key_qualifications') continue
    const detail = sectionDetail(view, sec.key)
    const starredOnly = sectionStarredOnly(view, sec.key)
    const items = store[sec.storeKey] as Array<{ id: string; disabled?: boolean; starred?: boolean }>

    if (detail === 'off') {
      ;(filtered as Record<string, unknown>)[sec.storeKey] = []
    } else {
      ;(filtered as Record<string, unknown>)[sec.storeKey] = items.filter((item) => {
        if (item.disabled) return false
        if (excluded.has(item.id)) return false
        if (starredOnly && !item.starred) return false
        return true
      })
    }
  }

  // The Profile section is single-select: a view shows exactly ONE profile, the
  // one `selectedViewProfile` names — the same function the editor's radio
  // reads, so the render cannot print a different profile from the one shown.
  // Not subject to "Starred items only": the title and introduction come from
  // this profile regardless, and dropping only its description printed half a
  // package.
  const presented = sectionDetail(view, 'key_qualifications') === 'off' ? undefined : selectedViewProfile(store, view)
  filtered.key_qualifications = presented ? [presented] : []

  // Key Competencies are scoped to the selected profile's bundle (shape v12):
  // the view shows exactly that profile's `competency_ids`, IN BUNDLE ORDER,
  // minus any individually excluded / disabled / (when starred-only) unstarred
  // members. No selected profile — or the section turned off — shows none.
  // Computed from the store's profiles so it holds even with the profile
  // section off.
  const compDetail = sectionDetail(view, 'key_competencies')
  const bundleProfile = selectedViewProfile(store, view)
  if (compDetail === 'off' || !bundleProfile) {
    filtered.key_competencies = []
  } else {
    const compById = new Map<string, KeyCompetency>(store.key_competencies.map((c) => [c.id, c]))
    const starredOnly = sectionStarredOnly(view, 'key_competencies')
    filtered.key_competencies = (bundleProfile.competency_ids ?? [])
      // Stryker disable next-line ArrayDeclaration: whatever stands in for the
      // empty fallback is looked up by id on the next line and drops out, so the
      // result is [] either way.
      .map((id) => compById.get(id))
      .filter((c): c is KeyCompetency =>
        !!c && !c.disabled && !excluded.has(c.id) && (!starredOnly || !!c.starred))
  }

  // An item with no country of its own is taken to be at home: the copies take
  // the home country, so a view's Country part prints one for every item — or,
  // when the section asks, only the countries that are NOT home.
  const home = homeCountryCode(store.resume?.place_of_residence)
  const countryDisplay = (key: string) => normalizeCountryDisplay(
    view.sections.find((s) => s.key === key)?.style?.country_display)
  filtered.projects = applyCountryDisplay(filtered.projects, home, countryDisplay('projects'))
  filtered.work_experiences = applyCountryDisplay(filtered.work_experiences, home, countryDisplay('work_experiences'))
  filtered.educations = applyCountryDisplay(filtered.educations, home, countryDisplay('educations'))

  // View-wide anonymization (F5): rewrite the filtered COPIES so both render
  // paths (and the live preview) pick it up without per-renderer logic. The
  // catalog's projectCustomer() never falls back to the real name, so a
  // project without an alias renders its description instead of leaking.
  if (view.force_anonymized) {
    filtered.projects = filtered.projects.map((p) => ({ ...p, use_anonymized: true }))
    // A referee's employer, email, phone and profile each identify them (and
    // often the client) as surely as the name does.
    filtered.references = filtered.references.map((r) => ({
      ...r, name: redactPersonName(r.name), company: null, email: null, phone: null, linkedin_url: null,
    }))
  }

  return filtered
}
