import { describe, it, expect } from 'vitest'
import { buildRetailorPrompt, proposeViewChanges, retailorPatch, type ViewChange } from '../../../../src/lib/ai/advanced/viewRetailor'
import { TAILOR_SCHEMA, buildTailorPrompt, validateTailorResponse } from '../../../../src/lib/ai/viewTailor'
import { buildViewSections } from '../../../../src/lib/views/viewSectionPlan'
import { emptyStore, makeKQ, makeKeyCompetency, makeProject, makeView, makeWork } from '../../../fixtures'
import type { ResumeStore, ResumeView } from '../../../../shared/types'

const POSTING = 'A grid platform lead, with Kubernetes.'

function store(): ResumeStore {
  const s = emptyStore()
  s.projects = [
    makeProject({ id: 'p1', customer: { en: 'Statnett' }, starred: true }),
    makeProject({ id: 'p2', customer: { en: 'Beta' } }),
    makeProject({ id: 'gone', customer: { en: 'Old' }, disabled: true }),
  ]
  s.work_experiences = [makeWork({ id: 'w1', employer: { en: 'BigCo' } })]
  s.key_qualifications = [makeKQ({ id: 'k1', competency_ids: ['c1'] }), makeKQ({ id: 'k2', sort_order: 1 })]
  s.key_competencies = [makeKeyCompetency({ id: 'c1' }), makeKeyCompetency({ id: 'c2' })]
  return s
}

const view = (over: Partial<ResumeView> = {}): ResumeView => makeView({
  id: 'v1', excluded_item_ids: ['p2'],
  sections: buildViewSections().map((s) => (s.key === 'courses' ? { ...s, detail: 'summary' as const } : s)), ...over,
}) as ResumeView

const propose = (reply: Record<string, unknown>, v = view(), s = store()) =>
  proposeViewChanges(s, v, validateTailorResponse({ $schema: TAILOR_SCHEMA, ...reply }), 'en')

describe('buildRetailorPrompt', () => {
  it('is the tailor’s prompt, with how the view stands and without asking for text', () => {
    const p = buildRetailorPrompt(store(), view(), POSTING, 'en')
    expect(p).toContain(POSTING)
    expect(p).toContain(TAILOR_SCHEMA)
    expect(p).toMatch(/"id": "p2",\s+"title": "Beta",\s+"left_out": true/)
    expect(p).toContain('"courses":"summary"')
    expect(p).toContain('include_item_ids')
    expect(p).not.toContain('"introduction"')
    expect(p).not.toContain('"view_name"')
  })

  it('leaves the new-view prompt asking for what it always did', () => {
    const p = buildTailorPrompt(store(), POSTING, 'en')
    expect(p).toContain('"introduction"')
    expect(p).not.toContain('left_out')
    expect(p).not.toContain('include_item_ids')
  })

  it('never names a client the view hides', () => {
    const s = store()
    s.projects[0].customer_anonymized = { en: 'A grid operator' }
    s.projects[0].description = { en: 'Platform for Statnett' }
    s.recommendations = []
    s.presentations = [{ id: 't1', title: { en: 'What Statnett taught me' }, event: {}, description: {}, url: null, date: null, start: null, end: null, sort_order: 0, starred: false, disabled: false }]
    const p = buildRetailorPrompt(s, view({ force_anonymized: true }), POSTING, 'en')
    expect(p).toContain('A grid operator')
    expect(p).not.toMatch(/statnett/i)
  })

  it('masks a client too short to be found in prose', () => {
    const s = store()
    s.projects[0] = makeProject({ id: 'p1', customer: { en: 'HP' }, customer_anonymized: { en: 'A printer maker' } })
    const p = buildRetailorPrompt(s, view({ force_anonymized: true }), POSTING, 'en')
    expect(p).toContain('"title": "A printer maker"')
    expect(p).not.toContain('HP')
  })

  it('offers no competencies where the view presents no profile', () => {
    const p = buildRetailorPrompt(store(), view({ excluded_item_ids: ['k1', 'k2'] }), POSTING, 'en')
    expect(p).toContain('"w1"')
    expect(p).not.toContain('"c1"')
  })

  it('offers neither the other profiles nor competencies outside the view’s bundle', () => {
    const p = buildRetailorPrompt(store(), view(), POSTING, 'en')
    expect(p).toContain('"c1"')
    expect(p).not.toContain('"c2"')
    expect(p).not.toContain('"k2"')
  })
})

describe('proposeViewChanges', () => {
  it('turns the reply into changes with the model’s reasons', () => {
    const { changes, gaps } = propose({
      include_item_ids: ['p2'], exclude_item_ids: ['w1'], section_detail: { educations: 'off' },
      reasons: { p2: 'They ask for this.', educations: 'Not asked for.' }, gaps: ['Kubernetes'],
    })
    expect(changes.map((c) => [c.key, c.reason])).toEqual([
      ['include:p2', 'They ask for this.'], ['exclude:w1', ''], ['detail:educations', 'Not asked for.'],
    ])
    expect(gaps).toEqual(['Kubernetes'])
    expect(propose({ gaps: ['', 'Kubernetes', 5] })).toEqual({ changes: [], gaps: ['Kubernetes', '5'], dropped: [] })
  })

  it('says which of the person’s own choices each change would reverse', () => {
    const { changes } = propose({
      include_item_ids: ['p2'], exclude_item_ids: ['p1', 'w1'], section_detail: { courses: 'full', educations: 'off' },
    })
    expect(Object.fromEntries(changes.map((c) => [c.key, c.reverses]))).toEqual({
      'include:p2': 'You excluded this from the view.',
      'exclude:p1': 'You starred this.',
      'exclude:w1': '',
      'detail:courses': 'You set this section to Summary.',
      'detail:educations': '',
    })
  })

  it.each([['off', 'full', 'Off'], ['summary', 'off', 'Summary'], ['full', 'off', 'Full']] as const)(
    'names a section the person set to %s', (from, to, word) => {
      // Promoted Projects is off until someone turns it on; every other section starts in full.
      const key = from === 'full' ? 'promoted_projects' : 'courses'
      const v = view({ sections: buildViewSections().map((s) => (s.key === key ? { ...s, detail: from } : s)) })
      expect(propose({ section_detail: { [key]: to } }, v).changes[0]).toMatchObject({
        from, to, reverses: `You set this section to ${word}.`, caveat: '',
      })
    })

  it('says in the note what was dropped, cut short when it is long', () => {
    const long = 'x'.repeat(80)
    const { dropped } = propose({ include_item_ids: ['invented'], exclude_item_ids: [long], section_detail: { [long]: 'full' } })
    expect(dropped).toEqual([
      `A change to "${'x'.repeat(60)}", which is not a section of a view.`,
      'An item to include that this view cannot show (invented).',
      `An item to exclude that this view cannot show (${'x'.repeat(60)}).`,
    ])
  })

  it('drops what the view cannot show, with a note', () => {
    const { changes, dropped } = propose({
      include_item_ids: ['invented', 'k2', 'c2', 'gone'], section_detail: { made_up: 'full', toString: 'full' },
    })
    expect(changes).toEqual([])
    expect(dropped).toHaveLength(6)
  })

  it('lists only what differs from the view as it stands', () => {
    expect(propose({ include_item_ids: ['p1'], exclude_item_ids: ['p2'], section_detail: { courses: 'summary' } }))
      .toEqual({ changes: [], gaps: [], dropped: [] })
  })

  it('leaves an item alone when the reply both adds and removes it', () => {
    const { changes, dropped } = propose({ include_item_ids: ['p2'], exclude_item_ids: ['p2'] })
    expect(changes).toEqual([])
    expect(dropped).toEqual([expect.stringMatching(/^"Beta.*" was both added and taken out/)])
  })

  it('warns that adding an item will not show it', () => {
    const off = view({ sections: buildViewSections().map((s) => (s.key === 'projects' ? { ...s, detail: 'off' as const } : s)) })
    expect(propose({ include_item_ids: ['p2'] }, off).changes[0].caveat).toMatch(/section is off/)
    expect(propose({ include_item_ids: ['p2'] }, view({ starred_only: true })).changes[0].caveat).toMatch(/starred items only/)
    expect(propose({ include_item_ids: ['p2'] }).changes[0].caveat).toBe('')
    expect(propose({ exclude_item_ids: ['p1'] }, off).changes[0].caveat).toBe('')
  })

  it('carries no text from the reply, whatever it sends', () => {
    const out = propose({ introduction: 'Rewritten!', view_name: 'New name', exclude_item_ids: ['w1'] })
    expect(JSON.stringify(out)).not.toMatch(/Rewritten|New name/)
  })

  it('refuses a malformed list or reasons map, by the tailor’s own validator', () => {
    expect(() => propose({ include_item_ids: 'p2' })).toThrow(/include_item_ids/)
    expect(() => propose({ reasons: ['x'] })).toThrow(/reasons/)
  })
})

describe('retailorPatch', () => {
  const all = (): ViewChange[] => propose({
    include_item_ids: ['p2'], exclude_item_ids: ['w1'], section_detail: { educations: 'off' },
  }).changes

  it('is one patch holding only what was ticked, and leaves the view untouched', () => {
    const v = view()
    const patch = retailorPatch(v, all())!
    expect(Object.keys(patch).sort()).toEqual(['excluded_item_ids', 'sections'])
    expect(patch.excluded_item_ids).toEqual(['w1'])
    expect(patch.sections?.find((s) => s.key === 'educations')?.detail).toBe('off')
    expect(patch.sections?.find((s) => s.key === 'courses')?.detail).toBe('summary')
    expect(v.excluded_item_ids).toEqual(['p2'])
    expect(Object.keys(retailorPatch(v, all().slice(0, 1))!)).toEqual(['excluded_item_ids'])
  })

  it('is null when nothing would change', () => {
    expect(retailorPatch(view(), [])).toBeNull()
    expect(retailorPatch(view({ excluded_item_ids: [] }), all().slice(0, 1))).toBeNull()
  })

  it('skips a section whose detail was changed since', () => {
    const v = view({ sections: buildViewSections().map((s) => (s.key === 'educations' ? { ...s, detail: 'summary' as const } : s)) })
    expect(retailorPatch(v, all().filter((c) => c.kind === 'detail'))).toBeNull()
  })
})

describe('buildRetailorPrompt: a view selects, it never writes', () => {
  const p = buildRetailorPrompt(store(), view(), POSTING, 'en')

  it('asks for changes only, each with a reason, and no CV text', () => {
    expect(p).toMatch(/List ONLY changes/)
    expect(p).toMatch(/no changes at all is a valid answer/)
    expect(p).toMatch(/Give a reason for every change/)
    expect(p).toMatch(/You never write or rewrite CV text/)
  })

  it('has no profile to choose between', () => {
    expect(p).toContain('"key": "projects"')
    expect(p).not.toContain('"key": "key_qualifications"')
  })
})
