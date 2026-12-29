/**
 * Reading THROUGH a view: what an agent bound to one view may see. Pure.
 *
 * A token issued with a `view_id` is the "let a recruiter's agent ask about my
 * CV" grant, so it must see what that view EXPORTS and nothing more: no
 * excluded or disabled items, no switched-off sections, no other profile, no
 * internal notes, and an anonymized customer where the export prints one.
 *
 * A MIRROR of the filtering half of `src/lib/views/viewFilter.ts → applyView`.
 * `tests/mcpMirrors.test.ts` runs both over the same fixtures (including the
 * anonymization regression cases) and compares the item ids and customer text
 * each section ends up with.
 */

import { selectedMasterOf, withViewProfile } from '../../shared/viewProfile.js'
import { isRec, type Rec } from './rec.js'

/** Sections a view's detail defaults to 'off' for when it does not list them. */
const DEFAULT_OFF = new Set(['promoted_projects', 'skill_matrix'])

function itemsOf(data: Rec, key: string): Rec[] {
  const v = data[key]
  return Array.isArray(v) ? (v as Rec[]).filter(isRec) : []
}

function sectionOf(view: Rec, key: string): Rec | null {
  const secs = Array.isArray(view.sections) ? (view.sections as Rec[]) : []
  return secs.find((s) => isRec(s) && s.key === key) ?? null
}

/** A section's detail in a view; one the view does not list prints in full, unless it is one that starts off. */
export function detailOf(view: Rec, key: string): string {
  const d = sectionOf(view, key)?.detail
  return typeof d === 'string' ? d : DEFAULT_OFF.has(key) ? 'off' : 'full'
}

function starredOnlyOf(view: Rec, key: string): boolean {
  const style = sectionOf(view, key)?.style
  const own = isRec(style) ? style.starred_only : undefined
  return typeof own === 'boolean' ? own : view.starred_only === true
}

function stripNotes(item: Rec): Rec {
  if (!('internal_notes' in item)) return item
  const c = { ...item }
  delete c.internal_notes
  return c
}

/** The store as the view exports it, or null when the view does not exist. */
export function scopeToView(data: Rec, viewId: string): Rec | null {
  // `data` is in the current shape: `getResume` migrates every document it
  // reads, so an old view's title and introduction are already in its package.
  const view = itemsOf(data, 'views').find((v) => v.id === viewId)
  if (!view) return null
  const excluded = new Set(Array.isArray(view.excluded_item_ids) ? (view.excluded_item_ids as unknown[]).map(String) : [])
  const out: Rec = { ...data }

  const keep = (key: string, store = key): Rec[] => {
    if (detailOf(view, key) === 'off') return []
    const starred = starredOnlyOf(view, key)
    return itemsOf(data, store)
      .filter((it) => it.disabled !== true && !excluded.has(String(it.id)) && (!starred || it.starred === true))
      .map(stripNotes)
  }

  for (const key of [
    'projects', 'work_experiences', 'positions', 'educations', 'courses', 'certifications',
    'presentations', 'publications', 'honor_awards', 'recommendations', 'spoken_languages',
  ]) {
    out[key] = keep(key)
  }

  // One profile — the one selectedMasterOf names, as the editor's radio and
  // every export do, never subject to the star filter — whose bundle decides
  // the competencies, in bundle order. Customized for the view, it reads as
  // the view exports it (shared/viewProfile — the browser's own applier).
  const master = selectedMasterOf(itemsOf(data, 'key_qualifications'), [...excluded])
  const selected = master ? withViewProfile(master, view.profile) : undefined
  out.key_qualifications = selected && detailOf(view, 'key_qualifications') !== 'off' ? [stripNotes(selected)] : []
  if (detailOf(view, 'key_competencies') === 'off' || !selected) {
    out.key_competencies = []
  } else {
    const byId = new Map(itemsOf(data, 'key_competencies').map((c) => [String(c.id), c]))
    const starred = starredOnlyOf(view, 'key_competencies')
    const ids = Array.isArray(selected.competency_ids) ? (selected.competency_ids as unknown[]).map(String) : []
    out.key_competencies = ids
      .map((id) => byId.get(id))
      .filter((c): c is Rec => !!c && c.disabled !== true && !excluded.has(String(c.id)) && (!starred || c.starred === true))
  }

  // Anonymization: the export prints the alias, never the real customer — and
  // when there is no alias it prints none at all, so neither may an agent see one.
  const force = view.force_anonymized === true
  out.projects = (out.projects as Rec[]).map((p) => {
    // Truthy, as the export reads it: a malformed flag must not show an agent the name the file hides.
    const anon = force || !!p.use_anonymized
    const c = { ...p }
    if (anon) {
      c.customer = isRec(p.customer_anonymized) ? p.customer_anonymized : {}
      // The case-study link usually names the client, so the export prints none.
      delete c.external_url
      delete c.external_url_label
    }
    delete c.customer_anonymized
    // Client contact persons are third parties' phone numbers and inboxes, like
    // references below, so a view-scoped agent never reads them.
    delete c.contacts
    return c
  })

  // Never a third person's contact details through an agent.
  out.references = []
  out.views = [view]
  out.cover_letters = []
  // The header as an agent bound to a view may read it: who the CV is and in
  // which languages, never the contact details or pictures a view may leave off.
  if (isRec(data.resume)) {
    const r = data.resume
    out.resume = {
      id: r.id, full_name: r.full_name, title: r.title,
      default_locale: r.default_locale, supported_locales: r.supported_locales,
    }
  }

  // The registries, narrowed to what the view's items use. A skill or industry
  // can be named after a client, so a registry entry that only an excluded or
  // anonymized project links to must not reach an agent bound to this view.
  // The Skills Showcase and the skill matrix print from the skill registry
  // itself, so while either is shown, every skill is something the view exports.
  const used = (links: Array<[string, string]>, lists: Array<[string, string]>): Set<string> => {
    const ids = new Set<string>()
    for (const p of out.projects as Rec[]) {
      for (const [field, idKey] of links) {
        const ls = p[field]
        if (Array.isArray(ls)) for (const l of ls) if (isRec(l) && l[idKey] != null) ids.add(String(l[idKey]))
      }
    }
    for (const [section, field] of lists) {
      for (const it of itemsOf(out, section)) {
        const v = it[field]
        if (Array.isArray(v)) for (const id of v) ids.add(String(id))
      }
    }
    return ids
  }
  const narrow = (registry: string, ids: Set<string>) => {
    out[registry] = itemsOf(data, registry).filter((e) => ids.has(String(e.id)))
  }
  const showcase = detailOf(view, 'technology_categories') !== 'off' || detailOf(view, 'skill_matrix') !== 'off'
  if (!showcase) narrow('skills', used([['skills', 'skill_id']], [['courses', 'skill_ids'], ['certifications', 'skill_ids']]))
  narrow('roles', used([['roles', 'role_id']], [['work_experiences', 'role_ids'], ['positions', 'role_ids']]))
  narrow('industries', used([['industries', 'industry_id']], []))
  // A category prints only as the heading over its skills, and can be named
  // after a client as readily as a skill can.
  const headings = new Set(itemsOf(out, 'skills').map((s) => String(s.category_id)))
  out.skill_categories = itemsOf(data, 'skill_categories').filter((c) => headings.has(String(c.id)))
  return out
}
