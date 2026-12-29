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

  it('takes a name that is no word at a sentence start too', () => {
    expect(names(store('REST services for payments.', ['REST']))).toEqual(['REST'])
    expect(names(store('C# services for payments.', ['C#']))).toEqual(['C#'])
    expect(names(store('AI for payments.', ['AI']))).toEqual(['AI'])
  })

  it('wants the capital of an everyday word even when the registry has none', () => {
    expect(names(store('We react to change.', ['react']))).toEqual([])
    expect(names(store('Front end in React.', ['react']))).toEqual(['react'])
  })

  it('stays quiet on ordinary prose, whatever tools the registry holds', () => {
    const tools = ('Access Ant Basic Chef Consul Cypress Dart Echo Ember Excel Express Fiber Flask Flutter Gin Go Helm Hive Jest Lean '
      + 'Linear Make Maven Next Node Nomad Notion Oracle Outlook Packer Pig Processing Project Puppet React Rest Ruby Rust Salt '
      + 'Scratch Segment Shell Sketch Slack Soap Spark Spring Square Storm Stripe Swift Teams Unity Vault Word Zoom').split(' ')
    const prose = 'With access to basic tools the teams excel at the next project, react to a swift storm and make the rest linear. '
      + 'A notion from scratch, a sketch on a square, and the outlook for spring is lean; we express unity in a word. '
      + 'At the helm of a hive, no slack while processing each segment, with a spark and an echo of an ember. '
      + 'The chef and the consul put salt and soap in a flask, a shell in the vault, a ruby beside a cypress, a stripe of rust on fiber. '
      + 'An oracle and a maven say in jest that a nomad, a packer and a puppet flutter by, dart off, zoom past a node, and go.'
    expect(names(store(prose, tools))).toEqual([])
  })

  it('takes a short name or an acronym only as it is written', () => {
    expect(names(store('We git along with sap.', ['Git', 'SAP']))).toEqual([])
    expect(names(store('A V-Git build, and the Git-less one.', ['Git']))).toEqual([])
    expect(names(store('Code in Git.', ['Git']))).toEqual(['Git'])
    expect(names(store('Runs in our azure-based setup, rarely with aZURE.', ['AZURE']))).toEqual([])
  })

  it('takes a name with capitals inside it in any case, unlike an acronym', () => {
    expect(names(store('Moved to graphql on vmware.', ['GraphQL', 'VMware']))).toEqual(['GraphQL', 'VMware'])
  })

  it('takes no verb or thing for a short tool, even when the registry writes it small', () => {
    const tools = ['ant', 'gin', 'go', 'pig']
    expect(names(store('We go live with an ant, a gin and a pig.', tools))).toEqual([])
    expect(names(store('Services written in Go.', tools))).toEqual(['go'])
  })

  it('passes over a language slot that is null, in the registry, an employer and the text', () => {
    const slots = (over: object) => ({ no: null, ...over }) as unknown as Record<string, string>
    const s = {
      ...store('x', [], { long_description: slots({ en: 'Built in TypeScript.' }) }),
      skills: [makeSkill({ id: 'ts', name: slots({ en: 'TypeScript' }) })],
      work_experiences: [makeWork({ employer: slots({ en: 'BigCo' }) })],
    }
    expect(names(s)).toEqual(['ts'])
  })

  it('does not find a name inside a longer dotted one', () => {
    expect(names(store('Built on Express.js and Angular.io, for Windows.95.', ['Express', 'Angular', 'Windows']))).toEqual([])
    expect(names(store('First Angular. Then Windows.', ['Angular', 'Windows']))).toEqual(['Angular', 'Windows'])
  })

  it.each([
    'Uses Python, R.', 'Uses Python and R.', 'Uses Python, and R.', 'Uses Python/R.', 'Uses Python (R).', 'Bruker Python og R.',
    'R, Python.', 'R and Python.', 'Uses R / Python.',
  ])('reads R as a skill beside another: %s', (text) => {
    expect(names(store(text, ['Python', 'R'])).sort()).toEqual(['Python', 'R'])
  })

  it.each([
    'Python for the board, R.', 'Python, then closed Series R.', 'Series R, then taught Python.', 'Python R.',
  ])('does not take a letter that is only near a skill: %s', (text) => {
    expect(names(store(text, ['Python', 'R']))).toEqual(['Python'])
  })

  it('does not let two single letters vouch for each other', () => {
    expect(names(store('Closed series C, R.', ['C', 'R']))).toEqual([])
  })

  it('ignores a registry name without a letter in it', () => {
    expect(names(store('Ran it from 2019 on.', ['2019']))).toEqual([])
  })

  it('keeps names that touch or repeat apart', () => {
    expect(names(store('Azure/Terraform, and Terraform again.', ['Azure', 'Terraform'])).sort()).toEqual(['Azure', 'Terraform'])
    expect(names(store('Uses C#/Terraform.', ['C#', 'Terraform'])).sort()).toEqual(['C#', 'Terraform'])
  })

  it('hides a skill only where the longer organisation name stands', () => {
    const at = (employer: string, text: string) => names({ ...store(text, ['Azure']), work_experiences: [makeWork({ employer: { en: employer } })] })
    expect(at('Azure Consulting', 'For Azure Consulting, on Azure.')).toEqual(['Azure'])
    expect(at('Azure', 'Moved to Azure.')).toEqual(['Azure'])
    expect(at('The Very Long Company Name', 'Moved The Very Long Company Name to Azure.')).toEqual(['Azure'])
    // An organisation shorter than the skill, late in the text.
    expect(names({ ...store('A long opening sentence first, then Azure Consulting.', ['Azure Consulting']), work_experiences: [makeWork({ employer: { en: 'Azure' } })] }))
      .toEqual(['Azure Consulting'])
  })

  it('does not read the item’s own organisation field', () => {
    expect(names(store('x', ['Kubernetes'], { customer: { en: 'Kubernetes' } }))).toEqual([])
    const s = { ...emptyStore(), skills: [makeSkill({ id: 's', name: { en: 'Terraform' } })], courses: [makeCourse({ program: { en: 'Terraform' } })] }
    expect(names(s)).toEqual([])
  })

  it('says which item, field and words the mention is in, in the language on screen', () => {
    const s = store('<p>Ansvar for skydrift.</p>', [{ en: 'Cloud operations', no: 'Skydrift' }], { customer: { en: 'Tax', no: 'Skatt' } })
    expect(findUnlinkedSkills(s, 'no')).toEqual([{
      section: 'projects', itemId: 'p1', itemLabel: 'Skatt',
      skills: [{
        key: 'projects:p1:Cloud operations', section: 'projects', itemId: 'p1', skillId: 'Cloud operations',
        skillName: 'Skydrift', fieldLabel: 'Description', snippet: 'Ansvar for skydrift.', sure: false,
      }],
    }])
  })

  it('reads every bullet of a list', () => {
    expect(names(store('x', ['Terraform', 'Kafka'], { highlights: [{ en: 'Ran Terraform' }, { en: 'Moved to Kafka' }] }))).toEqual(['Terraform', 'Kafka'])
  })

  it('proposes a skill once: the first mention, unless a later one is surer', () => {
    const mention = (first: string, second: string) => {
      const [item] = findUnlinkedSkills(store(first, ['TypeScript'], { short_description: { en: second } }), 'en')
      return item.skills.map((k) => [k.fieldLabel, k.sure])
    }
    expect(mention('In typescript.', 'In TypeScript.')).toEqual([['Short description', true]])
    expect(mention('In TypeScript.', 'In typescript.')).toEqual([['Description', true]])
    expect(mention('In TypeScript.', 'More TypeScript.')).toEqual([['Description', true]])
    expect(mention('In typescript.', 'More typescript.')).toEqual([['Description', false]])
  })

  it.each([
    ['TypeScript', true], ['C#', true], ['HTML5', true], ['Node.js', true], ['AWS', true], ['Azure DevOps', true], ['  TypeScript ', true],
    ['R Studio', true], ['Azure  Functions', true],
    ['AI', false], ['Kubernetes', false], ['Testing', false], ['Project management', false], ['cloud Architecture', false], ['migration to Azure Cloud', false],
    ['Off-site', false], ['Lean: basics', false],
  ])('%s starts ticked: %s', (name, sure) => {
    const [item] = findUnlinkedSkills(store(`We used ${name.trim()} there.`, [name]), 'en')
    expect(item.skills.map((k) => k.sure)).toEqual([sure])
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

  /** A course and a certification that name AWS and Kafka, and link one other skill. */
  const taught = (): ResumeStore => ({
    ...emptyStore(), skills: ['AWS', 'Kafka', 'Other'].map((n) => makeSkill({ id: n, name: { en: n } })),
    courses: [makeCourse({ id: 'c', name: { en: 'Kafka on AWS' }, skill_ids: ['Other'] }), makeCourse({ id: 'c2' })],
    certifications: [makeCertification({ id: 'k', name: { en: 'Kafka on AWS' }, skill_ids: ['Other'] }), makeCertification({ id: 'k2' })],
  })
  const picks = (s: ResumeStore) => findUnlinkedSkills(s, 'en').flatMap((i) => i.skills)

  it('adds to the links a course or certification has, and touches no other item', () => {
    const s = taught()
    const next = linkFoundSkills(s, picks(s), 'en', ids())!
    expect([...next.courses[0].skill_ids].sort()).toEqual(['AWS', 'Kafka', 'Other'])
    expect([...next.certifications[0].skill_ids].sort()).toEqual(['AWS', 'Kafka', 'Other'])
    expect(next.courses[1]).toBe(s.courses[1])
    expect(next.certifications[1]).toBe(s.certifications[1])
    expect(s.courses[0].skill_ids).toEqual(['Other'])
    expect(linkFoundSkills(next, picks(s), 'en', ids())).toBeNull()
  })

  it('links a course stored without a list of skills', () => {
    const s = taught()
    const bare = { ...s, courses: s.courses.map((c) => ({ ...c, skill_ids: undefined as unknown as string[] })) }
    const pick = picks(bare).filter((p) => p.section === 'courses' && p.skillId === 'AWS')
    expect(linkFoundSkills(bare, pick, 'en', ids())!.courses[0].skill_ids).toEqual(['AWS'])
  })

  it('links only what was picked, once, in the section it was picked in', () => {
    const s = taught()
    const same = { ...s, certifications: s.certifications.map((c) => ({ ...c, id: 'c' })) }
    const pick = picks(same).find((p) => p.section === 'courses' && p.skillId === 'AWS')!
    const next = linkFoundSkills(same, [pick, pick], 'en', ids())!
    expect(next.courses[0].skill_ids).toEqual(['Other', 'AWS'])
    expect(next.certifications).toBe(same.certifications)
    const cert = picks(same).find((p) => p.section === 'certifications' && p.skillId === 'AWS')!
    const other = linkFoundSkills(same, [cert], 'en', ids())!
    expect(other.certifications[0].skill_ids).toEqual(['Other', 'AWS'])
    expect(other.courses).toBe(same.courses)
  })

  it('never links a course to a skill deleted since, and skips a deleted item', () => {
    const s = taught()
    const gone = { ...s, skills: s.skills.filter((k) => k.id !== 'AWS') }
    expect(linkFoundSkills(gone, picks(s), 'en', ids())!.courses[0].skill_ids).toEqual(['Other', 'Kafka'])
    expect(linkFoundSkills({ ...s, courses: [], certifications: [] }, picks(s), 'en', ids())).toBeNull()
  })
})
