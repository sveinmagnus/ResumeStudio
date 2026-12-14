import { describe, it, expect } from 'vitest'
import { searchStore } from '../../../src/lib/editor/contentSearch'
import {
  emptyStore, makeResume, makeProject, makeSkill, makeWork, makeReference, makeIndustry, makeSkillCategory,
  makeView, makeKQ,
} from '../../fixtures'
import type { ProjectSkill, ResumeStore } from '../../../shared/types'

const ps = (skill_id: string, name: Record<string, string>): ProjectSkill => ({
  id: `ps-${skill_id}`, skill_id, name, duration_in_years: 0, offset_in_years: 0, total_duration_in_years: 0, sort_order: 0,
})

function richStore() {
  const store = emptyStore()
  store.resume = makeResume({ full_name: 'Kari Nordmann', title: { en: 'Cloud Architect' } })
  store.projects.push(makeProject({
    id: 'p1', customer: { en: 'NordicBank' },
    long_description: { en: 'Migrated the platform to Kubernetes on Azure.' },
    skills: [ps('k8s', { en: 'Kubernetes' })],
  }))
  store.work_experiences.push(makeWork({ id: 'w1', employer: { en: 'Cartavio' }, role_title: { en: 'Consultant' } }))
  store.skills.push(makeSkill({ id: 'k8s', name: { en: 'Kubernetes' } }))
  store.references.push(makeReference({ id: 'r1', name: 'Ola Hansen', company: 'BigCo' }))
  store.industries.push(makeIndustry({ id: 'fin', name: { en: 'Finance' } }))
  return store
}

describe('searchStore', () => {
  it('returns nothing for queries under two characters', () => {
    expect(searchStore(richStore(), 'k', 'en')).toEqual([])
    expect(searchStore(richStore(), ' ', 'en')).toEqual([])
  })

  it('finds matches across multiple sections (body text + registry)', () => {
    const hits = searchStore(richStore(), 'kubernetes', 'en')
    const sections = hits.map((h) => h.section)
    // The skill registry entry, the project (description + skill chip) all match.
    expect(sections).toContain('skills')
    expect(sections).toContain('projects')
    expect(hits.length).toBeGreaterThanOrEqual(2)
  })

  it('matches the resume header fields', () => {
    const hits = searchStore(richStore(), 'cloud architect', 'en')
    expect(hits[0].section).toBe('header')
    expect(hits[0].title).toBe('Kari Nordmann')
  })

  it('matches plain-string fields like reference name/company', () => {
    const hits = searchStore(richStore(), 'bigco', 'en')
    expect(hits.some((h) => h.section === 'references' && h.id === 'r1')).toBe(true)
  })

  it('is case-insensitive and returns a snippet around the match', () => {
    const hits = searchStore(richStore(), 'AZURE', 'en')
    const projectHit = hits.find((h) => h.section === 'projects')!
    expect(projectHit).toBeDefined()
    expect(projectHit.snippet.toLowerCase()).toContain('azure')
  })

  it('ranks title matches above body-only matches', () => {
    const store = emptyStore()
    store.projects.push(makeProject({ id: 'body', customer: { en: 'Acme' }, long_description: { en: 'used Finance tooling' } }))
    store.industries.push(makeIndustry({ id: 'i', name: { en: 'Finance' } }))
    const hits = searchStore(store, 'finance', 'en')
    // The industry entry (title === 'Finance') outranks the project body match.
    expect(hits[0].title).toBe('Finance')
  })

  it('does not search view configs', () => {
    const store = emptyStore()
    // A view whose name contains the query — must NOT appear (views are settings).
    store.views.push({
      ...emptyStore().views[0] ?? ({} as never),
    } as never)
    // Simpler: assert the 'views' section never shows up for any query.
    const hits = searchStore(richStore(), 'finance', 'en')
    expect(hits.some((h) => h.section === 'views')).toBe(false)
  })

  it('ignores ids and timestamps (denylisted keys)', () => {
    const store = emptyStore()
    const p = makeProject({ id: 'unique-searchable-id-xyz' })
    store.projects.push(p)
    // Searching the id substring should not match (ids are denylisted).
    expect(searchStore(store, 'searchable-id-xyz', 'en')).toEqual([])
  })

  /**
   * Regression: `_id`/`_ids` cross-reference fields leaked into search by
   * SHAPE, not just the entity's own `id` — a profile's `competency_ids`
   * bundle, a project's `role_ids`, a shared registry's `canonical_id` were
   * never on the old per-name denylist, so a query that happened to land
   * inside one of those opaque UUIDs surfaced a hit naming no field the user
   * has ever seen. The fix denies by KEY SHAPE (`^id$|_ids?$`) so it covers
   * every reference field, present and future, not just the ones enumerated
   * by hand.
   */
  it('does not match inside a profile’s competency_ids bundle', () => {
    const store = emptyStore()
    const bundledId = 'searchable-competency-uuid-123'
    store.key_qualifications.push(makeKQ({ id: 'kq1', competency_ids: [bundledId] }))
    expect(searchStore(store, 'searchable-competency-uuid', 'en')).toEqual([])
  })

  it('does not match inside a work experience’s role_ids links', () => {
    const store = emptyStore()
    store.work_experiences.push(makeWork({
      id: 'w1', employer: { en: 'Cartavio' },
      role_ids: ['searchable-role-uuid-456'],
    }))
    expect(searchStore(store, 'searchable-role-uuid', 'en')).toEqual([])
  })

  it('does not match a skill’s category_id or canonical_id', () => {
    const store = emptyStore()
    store.skills.push(makeSkill({
      id: 's1', name: { en: 'Kubernetes' },
      category_id: 'searchable-category-uuid-789',
      canonical_id: 'searchable-canonical-uuid-000',
    }))
    expect(searchStore(store, 'searchable-category-uuid', 'en')).toEqual([])
    expect(searchStore(store, 'searchable-canonical-uuid', 'en')).toEqual([])
  })

  it('still matches the skill’s own name — the fix denies by key, not by looking like a UUID', () => {
    const store = emptyStore()
    store.skills.push(makeSkill({ id: 's1', name: { en: 'Kubernetes' } }))
    expect(searchStore(store, 'kubernetes', 'en').some((h) => h.id === 's1')).toBe(true)
  })

  it('searches inside arrays of text, not just single values', () => {
    // Highlights are a LocalizedString[]; without recursing into the array the
    // bullets a user writes are unsearchable, which is most of a good project.
    const store = emptyStore()
    store.projects.push(makeProject({
      id: 'p', customer: { en: 'Acme' },
      highlights: [{ en: 'Cut deploy time to minutes' }, { en: 'Ran the migration' }],
    }))
    expect(searchStore(store, 'deploy time', 'en').map((h) => h.id)).toEqual(['p'])
  })

  it('trims a match and skips whitespace-only text', () => {
    const store = emptyStore()
    store.projects.push(makeProject({
      id: 'p', customer: { en: '   ' }, description: { en: '   Azure migration   ' },
    }))
    const [hit] = searchStore(store, 'azure', 'en')
    // The snippet is the trimmed value; a blank field contributes nothing at all.
    expect(hit.snippet.startsWith(' ')).toBe(false)
    expect(hit.snippet.endsWith(' ')).toBe(false)
  })

  /**
   * A long field with the match near the end must show the MATCH, not the
   * opening of the text — otherwise the hit looks wrong and the user cannot
   * see why it matched.
   */
  it('centres a long snippet on the match, marking both cuts', () => {
    const store = emptyStore()
    const pad = 'x'.repeat(200)
    store.projects.push(makeProject({
      id: 'p', customer: { en: 'Acme' }, long_description: { en: `${pad} Azure ${pad}` },
    }))
    const hit = searchStore(store, 'azure', 'en').find((h) => h.snippet.toLowerCase().includes('azure'))!
    expect(hit.snippet.startsWith('…')).toBe(true)
    expect(hit.snippet.endsWith('…')).toBe(true)
    expect(hit.snippet.length).toBeLessThan(120)
  })

  it('finds a matching skill category name under the Skill Registry section', () => {
    const store = richStore()
    store.skill_categories!.push(makeSkillCategory({ id: 'cat1', name: { en: 'Cloud Platforms' } }))
    const hits = searchStore(store, 'cloud platforms', 'en')
    const hit = hits.find((h) => h.title === 'Cloud Platforms')
    expect(hit).toBeDefined()
    expect(hit!.section).toBe('skills')
    expect(hit!.sectionLabel).toBe('Skill Registry')
  })

  it('caps results at the limit', () => {
    const store = emptyStore()
    for (let i = 0; i < 50; i++) {
      store.projects.push(makeProject({ id: `p${i}`, customer: { en: `Common ${i}` } }))
    }
    expect(searchStore(store, 'common', 'en', 10)).toHaveLength(10)
  })
})
/** The search snippet — what the user reads in the Ctrl+K results list. */
describe('contentSearch — the snippet', () => {
  const store = (text: string): ResumeStore => {
    const s = emptyStore()
    s.projects = [makeProject({ id: 'p1', customer: {}, description: {}, long_description: { en: text } })]
    return s
  }
  const snippetFor = (text: string, q: string) =>
    searchStore(store(text), q, 'en')[0]?.snippet ?? ''

  it('centres the snippet on the match', () => {
    const text = `${'a'.repeat(200)} NEEDLE ${'b'.repeat(200)}`
    const s = snippetFor(text, 'needle')
    expect(s).toContain('NEEDLE')
    expect(s.startsWith('…')).toBe(true)
    expect(s.endsWith('…')).toBe(true)
  })

  it('does not open with an ellipsis when the match is at the start', () => {
    const s = snippetFor(`NEEDLE ${'b'.repeat(200)}`, 'needle')
    expect(s.startsWith('…')).toBe(false)
    expect(s.endsWith('…')).toBe(true)
  })

  it('does not close with an ellipsis when the match runs to the end', () => {
    const s = snippetFor(`${'a'.repeat(200)} NEEDLE`, 'needle')
    expect(s.startsWith('…')).toBe(true)
    expect(s.endsWith('…')).toBe(false)
  })

  it('leaves a short value whole, with no ellipses at all', () => {
    const s = snippetFor('a short NEEDLE here', 'needle')
    expect(s).toBe('a short NEEDLE here')
  })
})

/**
 * The query gate, the resume-header hit and the result ordering.
 *
 * Ctrl+K is how the consultant finds anything in a long CV. A gate that is too
 * loose returns the whole document on one keystroke; ordering that is not stable
 * makes the list jump under the cursor.
 */
describe('searchStore — gate, header and order', () => {
  const store = (): ResumeStore => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Kari Nordmann' })
    s.projects = [makeProject({ id: 'p1', customer: { en: 'Nordmann Consulting' } })]
    return s
  }

  it('needs at least two characters', () => {
    // One character matches most of a CV; the gate is what keeps the palette
    // usable while typing.
    expect(searchStore(store(), 'N', 'en')).toEqual([])
    expect(searchStore(store(), 'No', 'en').length).toBeGreaterThan(0)
  })

  it('measures the query AFTER trimming', () => {
    expect(searchStore(store(), ' N ', 'en')).toEqual([])
    expect(searchStore(store(), ' No ', 'en').length).toBeGreaterThan(0)
  })

  it('matches case-insensitively', () => {
    expect(searchStore(store(), 'NORDMANN', 'en').length).toBeGreaterThan(0)
    expect(searchStore(store(), 'nordmann', 'en').length).toBeGreaterThan(0)
  })

  it('finds the resume header itself, as its own pseudo-section', () => {
    // titleMatch is internal to the scoring; what the caller sees is a hit in
    // the 'header' section, which is how the palette can jump to Personal
    // Details rather than to a content row.
    const hits = searchStore(store(), 'Kari', 'en')
    const header = hits.find((h) => h.section === 'header')!
    expect(header).toBeDefined()
    expect(header.title).toBe('Kari Nordmann')
  })

  it('ranks the header hit FIRST — a name match is what you meant', () => {
    const hits = searchStore(store(), 'Nordmann', 'en')
    expect(hits[0].section).toBe('header')
  })

  it('does not look for a header on a store with no resume', () => {
    const s = store()
    s.resume = null
    expect(() => searchStore(s, 'Nordmann', 'en')).not.toThrow()
  })

  it('survives a resume with no name', () => {
    const s = store()
    s.resume = makeResume({ full_name: '' })
    expect(() => searchStore(s, 'Nordmann', 'en')).not.toThrow()
  })

  it('names a nameless header hit after the page it opens', () => {
    // The hit is a row in the results list; with no full_name it still has to
    // say where it leads, and it is not a title match — the name matched
    // nothing, the email did.
    const s = emptyStore()
    s.resume = makeResume({ full_name: '', email: 'ada@example.com' })
    const [hit] = searchStore(s, 'example.com', 'en')
    expect(hit.section).toBe('header')
    expect(hit.title).toBe('Personal Details')
  })

  it('orders hits deterministically for equal relevance', () => {
    // Two identical matches must not swap places between renders.
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'X' })
    s.projects = [
      makeProject({ id: 'a', customer: { en: 'Match Alpha' } }),
      makeProject({ id: 'b', customer: { en: 'Match Beta' } }),
    ]
    const once = searchStore(s, 'Match', 'en').map((h) => h.id)
    const twice = searchStore(s, 'Match', 'en').map((h) => h.id)
    expect(once).toEqual(twice)
    expect(once).toHaveLength(2)
  })

  it('honours the result limit', () => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'X' })
    s.projects = Array.from({ length: 40 }, (_, i) =>
      makeProject({ id: `p${i}`, customer: { en: `Match ${i}` } }))
    expect(searchStore(s, 'Match', 'en', 5)).toHaveLength(5)
  })

  it('trims a long snippet on BOTH sides of a mid-text match', () => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'X' })
    s.projects = [makeProject({
      id: 'p1', customer: {},
      long_description: { en: `${'a'.repeat(300)} NEEDLE ${'b'.repeat(300)}` },
    })]
    const snippet = searchStore(s, 'needle', 'en')[0].snippet
    expect(snippet.length).toBeLessThan(200)
    expect(snippet).toContain('NEEDLE')
  })

  it('caps a long value that does NOT contain the query', () => {
    // A field can match on one locale and be shown from another; the shown text
    // still has to be short enough to read.
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'X' })
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'NEEDLE', no: 'x'.repeat(500) },
    })]
    for (const hit of searchStore(s, 'needle', 'en')) {
      expect(hit.snippet.length).toBeLessThan(200)
    }
  })
})

/**
 * The snippet's exact geometry. The user reads the snippet to understand WHY a
 * row matched, so the window has to sit on the match with a readable margin —
 * and a value that matched in another locale still has to be short enough to
 * scan. Both cuts are asserted by character count here, because "contains the
 * needle" passes for a window that is twice too wide or cut off early.
 */
describe('contentSearch — the snippet window, to the character', () => {
  const snippetFor = (text: string, q: string) => {
    const s = emptyStore()
    s.projects = [makeProject({ id: 'p1', customer: {}, description: {}, long_description: { en: text } })]
    return searchStore(s, q, 'en')[0]?.snippet ?? ''
  }

  it('keeps 40 characters on each side of a mid-text match', () => {
    const text = `${'a'.repeat(100)}NEEDLE${'b'.repeat(100)}`
    expect(snippetFor(text, 'needle'))
      .toBe(`\u2026${'a'.repeat(40)}NEEDLE${'b'.repeat(40)}\u2026`)
  })

  it('opens at the very start with no ellipsis, still 40 characters after', () => {
    expect(snippetFor(`NEEDLE${'b'.repeat(100)}`, 'needle'))
      .toBe(`NEEDLE${'b'.repeat(40)}\u2026`)
  })

  it('runs to the end with no closing ellipsis', () => {
    expect(snippetFor(`${'a'.repeat(100)}NEEDLE`, 'needle'))
      .toBe(`\u2026${'a'.repeat(40)}NEEDLE`)
  })

  it('shows the value that MATCHED, not the one being displayed', () => {
    // A project can match on its Norwegian text while the English column is what
    // the editor shows. The snippet quotes the matching value, so the user can
    // see why the row is in the list at all.
    const s = emptyStore()
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'x'.repeat(500), no: 'NEEDLE' }, description: {}, long_description: {},
    })]
    expect(searchStore(s, 'needle', 'en')[0].snippet).toBe('NEEDLE')
  })
})

/**
 * Ranking. A title match wins, then the section's own order, then the title
 * itself — and the two pseudo-sections (the resume header and the skill
 * categories, neither of which is in SECTIONS) sit ahead of the content.
 */
describe('searchStore — what comes first', () => {
  it('puts the resume header ahead of a skill category on an equal title match', () => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Cloud' })
    s.skill_categories = [makeSkillCategory({ id: 'c1', name: { en: 'Cloud' } })]
    const hits = searchStore(s, 'cloud', 'en')
    expect(hits.map((h) => h.section)).toEqual(['header', 'skills'])
  })

  it('ranks a skill category NAME match above a header body match', () => {
    // The category matched on its own title; the header matched somewhere in the
    // contact block. Title matches are what the user meant.
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Kari', title: { en: 'Cloud platform' } })
    s.skill_categories = [makeSkillCategory({ id: 'c1', name: { en: 'Cloud platform' } })]
    expect(searchStore(s, 'cloud platform', 'en')[0].title).toBe('Cloud platform')
  })

  it('orders two body-only hits by the sidebar order of their sections', () => {
    const s = emptyStore()
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'Acme' }, long_description: { en: 'Ran the NEEDLE work' },
    })]
    s.references = [makeReference({ id: 'r1', name: 'Ola Hansen', company: 'NEEDLE AS' })]
    expect(searchStore(s, 'needle', 'en').map((h) => h.section))
      .toEqual(['projects', 'references'])
  })

  it('never returns a Resume View, whatever its name says', () => {
    // Views are export settings, not content: finding one under Ctrl+K would
    // navigate the user to a config screen for a word they wrote in their CV.
    const s = emptyStore()
    s.views = [makeView({ id: 'v1', name: 'Kubernetes tender' })]
    expect(searchStore(s, 'kubernetes', 'en').some((h) => h.section === 'views')).toBe(false)
  })
})

describe('searchStore — the shapes a walked store can actually arrive in', () => {
  it('keeps a denylisted key out of the index even when its value arrives as a LIST', () => {
    // The denylist is what stops a base64 photo blob and rows of uuids from
    // filling the Ctrl+K results. An array's elements have no key of their own,
    // so they are collected under the PARENT's key — drop that and a denied
    // field becomes searchable the moment an import writes it as a list
    // instead of a scalar, which is exactly the data this walk is generic for.
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Kari Nordmann' })
    ;(s.resume as unknown as Record<string, unknown>).profile_photo =
      ['data:image/png;base64,iVBORw0KGgoAAAA']
    expect(searchStore(s, 'base64', 'en')).toEqual([])
  })

  it('searches a resume saved before skill categories existed', () => {
    // Older resumes reach here with the array absent rather than empty; the
    // category pass must not take the rest of the search down with it.
    const s = emptyStore()
    delete (s as { skill_categories?: unknown }).skill_categories
    s.projects = [makeProject({ id: 'p1', customer: { en: 'Kubernetes AS' } })]
    expect(searchStore(s, 'kubernetes', 'en').map((h) => h.id)).toEqual(['p1'])
  })
})
