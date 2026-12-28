// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { ResumeStore } from '../../../shared/types'
import { findUnlinkedSkills, linkFoundSkills, sureKeys } from '../../../src/lib/skills/unlinkedSkills'
import {
  emptyStore, makeCertification, makeCourse, makeProject, makeProjectSkill, makeSkill, makeWork,
} from '../../fixtures'

/** One project with `text`, and a registry of `names` whose ids are the names. */
function store(text: string, names: Array<string | Record<string, string>>, over: Parameters<typeof makeProject>[0] = {}): ResumeStore {
  return {
    ...emptyStore(),
    skills: names.map((n) => (typeof n === 'string' ? makeSkill({ id: n, name: { en: n } }) : makeSkill({ id: Object.values(n)[0], name: n }))),
    projects: [makeProject({ id: 'p1', description: { en: 'Billing' }, long_description: { en: text }, ...over })],
  }
}
const names = (s: ResumeStore) => findUnlinkedSkills(s, 'en').flatMap((i) => i.skills.map((k) => k.skillId))

describe('findUnlinkedSkills', () => {
  it('finds a registry skill named in the text, whatever its case', () => {
    expect(names(store('<p>Ran it on kubernetes with PostgreSQL.</p>', ['Kubernetes', 'PostgreSQL']))).toEqual(['Kubernetes', 'PostgreSQL'])
  })

  it('leaves out a skill the item links already', () => {
    expect(names(store('Built in TypeScript.', ['TypeScript'], { skills: [makeProjectSkill({ skill_id: 'TypeScript' })] }))).toEqual([])
  })

  it('matches the registry name in any language', () => {
    const s = store('x', [{ en: 'Cloud operations', no: 'Skydrift' }], { long_description: { no: 'Ansvar for skydrift.' } })
    expect(names(s)).toEqual(['Cloud operations'])
  })

  it('matches whole words only', () => {
    expect(names(store('JavaScript everywhere, and skydriftsmiljø.', ['Java', 'Skydrift']))).toEqual([])
  })

  it('gives the text to the longest name, linked or not', () => {
    expect(names(store('Built on Spring Boot.', ['Spring', 'Spring Boot']))).toEqual(['Spring Boot'])
    expect(names(store('Built on React Native.', ['React', 'React Native'], { skills: [makeProjectSkill({ skill_id: 'React Native' })] }))).toEqual([])
  })

  it('tells C from C++ and C#', () => {
    expect(names(store('Written in C++, Python and C#.', ['C', 'C++', 'C#', 'Python'])).sort()).toEqual(['C#', 'C++', 'Python'])
  })

  it('takes a one-letter skill only from a list of skills', () => {
    expect(names(store('Analysis in Python, R and SQL.', ['Python', 'R', 'SQL'])).sort()).toEqual(['Python', 'R', 'SQL'])
    expect(names(store('Led R&D, advised C-level, closed Series C.', ['R', 'C']))).toEqual([])
  })

  it('takes Go as the language and not as the verb', () => {
    expect(names(store('Services written in Go.', ['Go']))).toEqual(['Go'])
    expect(names(store('Go through the plan. We go live. Planned the Go-live.', ['Go']))).toEqual([])
  })

  it('takes an everyday word only where its capital means something', () => {
    expect(names(store('We react to change and excel at access control.', ['React', 'Excel', 'Access']))).toEqual([])
    expect(names(store('React quickly.', ['React']))).toEqual([])
    expect(names(store('Front end in React.', ['React']))).toEqual(['React'])
  })

  it('takes an acronym only in capitals', () => {
    expect(names(store('The rest was easy.', ['REST']))).toEqual([])
    expect(names(store('A REST API.', ['REST']))).toEqual(['REST'])
  })

  it('does not read a skill into an organisation’s name', () => {
    const s = { ...store('Moved Azure Consulting to a new office.', ['Azure']), work_experiences: [makeWork({ employer: { en: 'Azure Consulting' } })] }
    expect(names(s)).toEqual([])
    expect(names(store('x', ['Oracle'], { customer: { en: 'Oracle' } }))).toEqual([])
  })

  it('skips hidden skills and disabled items', () => {
    const s = store('Built in TypeScript.', ['TypeScript'])
    expect(names({ ...s, skills: [makeSkill({ id: 'TypeScript', disabled: true })] })).toEqual([])
    expect(names({ ...s, projects: [{ ...s.projects[0], disabled: true }] })).toEqual([])
  })

  it('covers courses and certifications, and not sections that link no skills', () => {
    const s: ResumeStore = {
      ...emptyStore(), skills: [makeSkill({ id: 's', name: { en: 'Terraform' } })],
      courses: [makeCourse({ id: 'c', name: { en: 'Terraform basics' } })],
      certifications: [makeCertification({ id: 'k', name: { en: 'Terraform Associate' }, skill_ids: ['s'] })],
      work_experiences: [makeWork({ long_description: { en: 'Terraform' } })],
    }
    expect(findUnlinkedSkills(s, 'en').map((i) => [i.section, i.itemId])).toEqual([['courses', 'c']])
  })

  it('starts ticked only a distinctive name spelled as the registry spells it', () => {
    const s = store('TypeScript, typescript, AWS, testing and Azure DevOps.', ['TypeScript', 'AWS', 'Testing', 'Azure DevOps'])
    expect([...sureKeys(findUnlinkedSkills(s, 'en'))].sort()).toEqual(['projects:p1:AWS', 'projects:p1:Azure DevOps', 'projects:p1:TypeScript'])
    expect([...sureKeys(findUnlinkedSkills(store('Some typescript.', ['TypeScript']), 'en'))]).toEqual([])
  })

  it('is quiet on the ordinary fixtures', () => {
    const s = { ...emptyStore(), skills: [makeSkill()], projects: [makeProject()], courses: [makeCourse()], certifications: [makeCertification()] }
    expect(findUnlinkedSkills(s, 'en')).toEqual([])
  })
})

describe('linkFoundSkills', () => {
  const ids = () => { let n = 0; return () => `new-${++n}` }

  it('links the picks with the registry name as it stands, in one document', () => {
    const s: ResumeStore = {
      ...store('TypeScript and AWS.', [{ en: 'TypeScript', no: 'TypeScript' }, 'AWS']),
      courses: [makeCourse({ id: 'c', name: { en: 'AWS basics' } })],
    }
    const picked = findUnlinkedSkills(s, 'en').flatMap((i) => i.skills)
    const next = linkFoundSkills(s, picked, 'en', ids())!
    expect(next.projects[0].skills.map((x) => [x.skill_id, x.name])).toEqual([
      ['TypeScript', { en: 'TypeScript', no: 'TypeScript' }], ['AWS', { en: 'AWS' }],
    ])
    expect(next.courses[0].skill_ids).toEqual(['AWS'])
    expect(next.skills).toHaveLength(2)
    expect(findUnlinkedSkills(next, 'en')).toEqual([])
    expect(s.projects[0].skills).toEqual([])
  })

  it('changes nothing for no picks, a deleted skill, or a link made since', () => {
    const s = store('TypeScript.', ['TypeScript'])
    const picked = findUnlinkedSkills(s, 'en').flatMap((i) => i.skills)
    expect(linkFoundSkills(s, [], 'en', ids())).toBeNull()
    expect(linkFoundSkills({ ...s, skills: [] }, picked, 'en', ids())).toBeNull()
    const linked = linkFoundSkills(s, picked, 'en', ids())!
    expect(linkFoundSkills(linked, picked, 'en', ids())).toBeNull()
  })
})
