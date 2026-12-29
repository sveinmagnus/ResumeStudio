/**
 * What an agent bound to one view may read of the registries. A skill, role or
 * industry can be named after a client, so an entry only a hidden or excluded
 * item uses must not reach a view-scoped agent (get_registry reads these).
 * tests/mcpMirrors.test.ts covers the item filtering against applyView.
 */
import { describe, it, expect } from 'vitest'
import { detailOf, scopeToView } from '../../../server/mcp/viewScope'

type Rec = Record<string, unknown>

function data(sections: Rec[]): Rec {
  return {
    resume: { full_name: 'Kari' },
    projects: [
      { id: 'p1', customer: { en: 'Shown' }, skills: [{ skill_id: 's1' }], roles: [{ role_id: 'r1' }], industries: [{ industry_id: 'i1' }] },
      { id: 'p2', customer: { en: 'Hidden' }, skills: [{ skill_id: 's-secret' }], roles: [{ role_id: 'r-secret' }], industries: [{ industry_id: 'i-secret' }] },
    ],
    courses: [{ id: 'c1', skill_ids: ['s2'] }],
    certifications: [{ id: 'z1', skill_ids: ['s3'], disabled: true }],
    work_experiences: [{ id: 'w1', role_ids: ['r2'] }],
    positions: [],
    skills: [{ id: 's1' }, { id: 's2' }, { id: 's3' }, { id: 's-secret' }, { id: 's-unused' }],
    roles: [{ id: 'r1' }, { id: 'r2' }, { id: 'r-secret' }],
    industries: [{ id: 'i1' }, { id: 'i-secret' }],
    views: [{ id: 'v1', excluded_item_ids: ['p2'], sections }],
  }
}

const ids = (v: unknown) => (v as Rec[]).map((x) => x.id)

describe('scopeToView — anonymized projects', () => {
  it('drop the case-study link and its text, as the export does', () => {
    const d: Rec = {
      projects: [
        { id: 'a', customer: { en: 'RealClient' }, use_anonymized: true, customer_anonymized: { en: 'A bank' },
          external_url: 'https://realclient.example/case', external_url_label: { en: 'RealClient case' } },
        { id: 'b', customer: { en: 'Open' }, external_url: 'https://open.example/case', external_url_label: { en: 'Open case' } },
      ],
      views: [{ id: 'v1', sections: [{ key: 'projects', detail: 'full' }] }],
    }
    const out = scopeToView(d, 'v1')!
    const [a, b] = out.projects as Rec[]
    expect(JSON.stringify(a)).not.toContain('realclient')
    expect(a.customer).toEqual({ en: 'A bank' })
    expect(b).toMatchObject({ external_url: 'https://open.example/case', external_url_label: { en: 'Open case' } })
    // A view that forces anonymization strips it from every project.
    const forced = scopeToView({ ...d, views: [{ id: 'v1', force_anonymized: true, sections: [{ key: 'projects', detail: 'full' }] }] }, 'v1')!
    expect(JSON.stringify(forced.projects)).not.toContain('.example/case')
  })
})

describe('scopeToView: a malformed anonymised flag', () => {
  it.each([1, 'true', 'yes'])('hides the client on %j, as the export does', (flag) => {
    const d: Rec = {
      projects: [{ id: 'a', customer: { en: 'RealClient' }, use_anonymized: flag, customer_anonymized: { en: 'A bank' },
        external_url: 'https://realclient.example/case' }],
      views: [{ id: 'v1', sections: [{ key: 'projects', detail: 'full' }] }],
    }
    const [a] = scopeToView(d, 'v1')!.projects as Rec[]
    expect(JSON.stringify(a).toLowerCase()).not.toContain('realclient')
    expect(a.customer).toEqual({ en: 'A bank' })
  })

  it.each([false, 0, '', null, undefined])('shows the client on %j', (flag) => {
    const d: Rec = {
      projects: [{ id: 'a', customer: { en: 'RealClient' }, use_anonymized: flag, customer_anonymized: { en: 'A bank' } }],
      views: [{ id: 'v1', sections: [{ key: 'projects', detail: 'full' }] }],
    }
    const [a] = scopeToView(d, 'v1')!.projects as Rec[]
    expect(a.customer).toEqual({ en: 'RealClient' })
  })
})

describe('scopeToView — registries', () => {
  const noShowcase = [
    { key: 'projects', detail: 'full' }, { key: 'courses', detail: 'full' }, { key: 'certifications', detail: 'full' },
    { key: 'work_experiences', detail: 'full' }, { key: 'technology_categories', detail: 'off' }, { key: 'skill_matrix', detail: 'off' },
  ]

  it('keeps only the entries the exported items use', () => {
    const out = scopeToView(data(noShowcase), 'v1')!
    expect(ids(out.skills)).toEqual(['s1', 's2'])
    expect(ids(out.roles)).toEqual(['r1', 'r2'])
    expect(ids(out.industries)).toEqual(['i1'])
  })

  it('keeps a skill category only while one of the kept skills is filed under it', () => {
    // A category is a heading over its skills, and can carry a client's name too.
    const d = data(noShowcase)
    d.skills = [{ id: 's1', category_id: 'cat-shown' }, { id: 's2' }, { id: 's-secret', category_id: 'cat-secret' }]
    d.skill_categories = [{ id: 'cat-shown' }, { id: 'cat-secret' }, { id: 'cat-empty' }]
    expect(ids(scopeToView(d, 'v1')!.skill_categories)).toEqual(['cat-shown'])
  })

  it('drops the entries of a section the view switches off', () => {
    const out = scopeToView(data(noShowcase.map((s) => (s.key === 'courses' || s.key === 'work_experiences' ? { ...s, detail: 'off' } : s))), 'v1')!
    expect(ids(out.skills)).toEqual(['s1'])
    expect(ids(out.roles)).toEqual(['r1'])
  })

  it('keeps every skill while the view prints the Skills Showcase or the skill matrix', () => {
    for (const key of ['technology_categories', 'skill_matrix']) {
      const out = scopeToView(data(noShowcase.map((s) => (s.key === key ? { ...s, detail: 'full' } : s))), 'v1')!
      expect(ids(out.skills), key).toEqual(['s1', 's2', 's3', 's-secret', 's-unused'])
      // Roles and industries are not printed by either.
      expect(ids(out.roles), key).toEqual(['r1', 'r2'])
    }
  })

  it('treats a showcase the view does not list as shown, as the export does', () => {
    const out = scopeToView(data(noShowcase.filter((s) => s.key !== 'technology_categories')), 'v1')!
    expect(ids(out.skills)).toHaveLength(5)
  })

  it('survives malformed links and registries', () => {
    const d = data(noShowcase)
    ;(d.projects as Rec[])[0].skills = [null, 'x', { skill_id: null }, { skill_id: 's1' }]
    d.industries = 'not a list'
    const out = scopeToView(d, 'v1')!
    expect(ids(out.skills)).toEqual(['s1', 's2'])
    expect(out.industries).toEqual([])
  })
})

describe('detailOf', () => {
  it('shows a section the view does not list, except the two that start switched off', () => {
    expect(detailOf({}, 'projects')).toBe('full')
    expect(detailOf({ sections: 'damaged' }, 'courses')).toBe('full')
    expect(detailOf({}, 'promoted_projects')).toBe('off')
    expect(detailOf({}, 'skill_matrix')).toBe('off')
  })

  it('takes the detail the view stores, and the default when what it stores is not one', () => {
    const view = { sections: [null, { key: 'projects', detail: 'summary' }, { key: 'skill_matrix', detail: 3 }] }
    expect(detailOf(view, 'projects')).toBe('summary')
    expect(detailOf(view, 'skill_matrix')).toBe('off')
  })
})

describe('scopeToView — what never leaves through a view', () => {
  const contact = { full_name: 'Kari', email: 'kari@example.com', phone: '+47 900', date_of_birth: '1980-01-01', profile_photo: 'data:x' }
  const store = (view: Rec = {}): Rec => ({
    resume: { id: 'me', title: { en: 'Architect' }, default_locale: 'en', supported_locales: ['en'], ...contact },
    projects: [null, { id: 'p1', customer: { en: 'Acme' }, internal_notes: 'rate 1500', contacts: [{ name: 'Ola' }] }, { id: 'p2' }],
    key_qualifications: [{ id: 'k1', internal_notes: 'weak spot', competency_ids: ['c2', 'gone', 'c1'] }],
    key_competencies: [{ id: 'c1', starred: true }, { id: 'c2' }, { id: 'c3' }],
    references: [{ id: 'r1', name: 'Ada', phone: '+47 911' }],
    cover_letters: [{ id: 'l1', name: 'Statnett' }],
    views: [{ id: 'other', name: 'Another client' }, { id: 'v1', name: 'Bid', ...view }],
  })
  const scoped = (view: Rec = {}, over: Rec = {}) => scopeToView({ ...store(view), ...over }, 'v1')!

  it('the header\'s contact details, birth date and pictures: only who the CV is, and its languages', () => {
    expect(scoped().resume).toEqual({
      id: 'me', full_name: 'Kari', title: { en: 'Architect' }, default_locale: 'en', supported_locales: ['en'],
    })
  })

  it('references, cover letters and the other views', () => {
    const out = scoped()
    expect(out.references).toEqual([])
    expect(out.cover_letters).toEqual([])
    expect(ids(out.views)).toEqual(['v1'])
  })

  it('internal notes and a client\'s contact persons, without touching the stored document', () => {
    const data = store()
    const out = scopeToView(data, 'v1')!
    expect(out.projects).toEqual([{ id: 'p1', customer: { en: 'Acme' } }, { id: 'p2' }])
    expect(out.key_qualifications).toEqual([{ id: 'k1', competency_ids: ['c2', 'gone', 'c1'] }])
    expect((data.projects as Rec[])[1]).toMatchObject({ internal_notes: 'rate 1500', contacts: [{ name: 'Ola' }] })
  })

  it('a competency outside the profile\'s bundle, disabled, or excluded from the view', () => {
    expect(ids(scoped().key_competencies)).toEqual(['c2', 'c1'])
    expect(ids(scoped({ excluded_item_ids: ['c1'] }).key_competencies)).toEqual(['c2'])
    expect(ids(scoped({}, { key_competencies: [{ id: 'c1' }, { id: 'c2', disabled: true }] }).key_competencies)).toEqual(['c1'])
  })

  it('a competency without a star, when the view shows only starred ones', () => {
    expect(ids(scoped({ starred_only: true }).key_competencies)).toEqual(['c1'])
  })

  it('the profile or the competencies when their section is off, each on its own', () => {
    const off = (key: string) => scoped({ sections: [{ key, detail: 'off' }] })
    expect(off('key_competencies').key_competencies).toEqual([])
    expect(ids(off('key_competencies').key_qualifications)).toEqual(['k1'])
    expect(off('key_qualifications').key_qualifications).toEqual([])
  })

  it('any competency when the view presents no profile', () => {
    const out = scoped({ excluded_item_ids: ['k1'] })
    expect(out.key_qualifications).toEqual([])
    expect(out.key_competencies).toEqual([])
  })
})

describe('scopeToView — registries of sections beside projects', () => {
  it('counts skills on a shown certification and roles on a shown position, and reads past missing lists', () => {
    const d = data([{ key: 'technology_categories', detail: 'off' }])
    d.projects = [{ id: 'p1', customer: { en: 'Shown' } }]
    d.courses = [{ id: 'c1' }, { id: 'c2', skill_ids: null }]
    d.certifications = [{ id: 'z1', skill_ids: ['s3'] }]
    d.work_experiences = [{ id: 'w1' }]
    d.positions = [{ id: 'o1', role_ids: ['r1'] }]
    const out = scopeToView(d, 'v1')!
    expect(ids(out.skills)).toEqual(['s3'])
    expect(ids(out.roles)).toEqual(['r1'])
    expect(out.industries).toEqual([])
  })
})
