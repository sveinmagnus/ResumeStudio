/**
 * What an agent bound to one view may read of the registries. A skill, role or
 * industry can be named after a client, so an entry only a hidden or excluded
 * item uses must not reach a view-scoped agent (get_registry reads these).
 * tests/mcpMirrors.test.ts covers the item filtering against applyView.
 */
import { describe, it, expect } from 'vitest'
import { scopeToView } from '../../../server/mcp/viewScope'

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
