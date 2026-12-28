import { describe, it, expect } from 'vitest'
import {
  emptyStore, makeProject, makeRole, makeSkill, makeResume, makeView, makeSkillCategory,
  makeIndustry, makeProjectSkill, makeProjectRole, makeWork,
} from './fixtures'
import type { ResumeStore, ResumeView } from '../shared/types'
import { buildViewSections } from '../src/lib/views/viewSectionPlan'
import {
  auditCoverage, containsTerm, coverageTally, extractPostingTerms,
  validateAtsResponse, InvalidAtsResponseError, runLiteralAudit, buildAtsPrompt,
} from '../src/lib/ai/advanced/atsAudit'
import {
  applyHygiene, buildHygienePrompt, hasRegistryContent, hygieneImpact,
  validateHygiene, InvalidHygieneError,
} from '../src/lib/ai/advanced/registryHygiene'
import { countSkillReferences } from '../src/lib/core/merge'
import { fieldOf } from '../shared/cvFields'
import { resolve } from '../src/lib/core/locales'
import {
  buildGlossary, scopeGlossary, glossaryFor, mentions, toPayload, MAX_SCOPED_TERMS, ORGANISATION_FIELDS,
} from '../src/lib/ai/glossary'

/** The export the second pass was sent: every quote below that is meant to stand is in it. */
const SENT = 'Ran K8s clusters for a bank.\n\nRan Kubernetes. Ran Kubernetes in production.\n\nx'


// ── B4: ATS audit ────────────────────────────────────────────────────────────

describe('term matching', () => {
  /**
   * `\b` is ASCII-oriented, which is wrong for every language this app offers
   * but English. These two cases are the reason the matcher uses Unicode
   * lookaround instead.
   */
  it('matches whole terms only, including across Norwegian inflection', () => {
    expect(containsTerm('We use Kubernetes daily', 'Kubernetes')).toBe(true)
    expect(containsTerm('kubernetes in production', 'Kubernetes')).toBe(true) // case-insensitive
    expect(containsTerm('Skydriften er god', 'Skydrift')).toBe(false)         // inflected, not a match
    expect(containsTerm('Vi driver Skydrift her', 'Skydrift')).toBe(true)
  })

  it('handles terms with regex-special characters', () => {
    expect(containsTerm('We write C++ and .NET', 'C++')).toBe(true)
    expect(containsTerm('We write C++ and .NET', '.NET')).toBe(true)
  })

  it('never matches on an empty or blank term', () => {
    // Both would compile to a pattern that matches between any two non-letters,
    // marking terms as covered on the strength of a space. The haystack has to
    // contain such a position or the bug is invisible.
    expect(containsTerm('C++ / .NET', '')).toBe(false)
    expect(containsTerm('C++ / .NET', ' ')).toBe(false)
    expect(containsTerm('C++ / .NET', '   ')).toBe(false)
  })
})

describe('posting term extraction', () => {
  function storeWithSkills(names: string[]): ResumeStore {
    const s = emptyStore()
    s.skills = names.map((n) => makeSkill({ name: { en: n } }))
    return s
  }

  it('picks up registry skills the posting mentions', () => {
    const s = storeWithSkills(['Kubernetes', 'Terraform', 'COBOL'])
    const terms = extractPostingTerms('You will run kubernetes and terraform in production.', s, 'en')
    expect(terms).toContain('Kubernetes')
    expect(terms).toContain('Terraform')
    expect(terms).not.toContain('COBOL')
  })

  /** Sentence-initial capitals are the obvious false positive. */
  it('drops a capitalised word that also appears lowercase', () => {
    const s = emptyStore()
    const terms = extractPostingTerms('Experience matters. We value experience above all.', s, 'en')
    expect(terms).not.toContain('Experience')
  })

  /**
   * Found by running this against a real posting: "Knowledge of COBOL is a
   * plus" put "Knowledge" in the report. It gets its capital from position, not
   * from being a name.
   */
  it('drops a single capitalised word that merely starts a sentence', () => {
    const s = emptyStore()
    const terms = extractPostingTerms('Docker is required. Knowledge of COBOL is a plus.', s, 'en')
    expect(terms).not.toContain('Knowledge')
    expect(terms).toContain('COBOL')
  })

  /**
   * A line start is a sentence start: the capital there is positional. This
   * used to be the opposite rule ("a bullet list is where requirements live"),
   * and on a real Norwegian tender it reported every bullet's opening verb and
   * adjective as a keyword. What a bullet list of requirements does look like
   * is a line holding nothing but the name, and that is still kept.
   */
  it('keeps a bullet that is only a name, not the word that merely opens one', () => {
    const s = emptyStore()
    const terms = extractPostingTerms(
      'Requirements:\n- Kubernetes in production\n- Terraform\n- Maintain the pipelines', s, 'en')
    expect(terms).toContain('Terraform')
    expect(terms).not.toContain('Kubernetes')
    expect(terms).not.toContain('Maintain')
  })

  it('finds the technology that opens a bullet once the skill library names it', () => {
    const s = emptyStore()
    const terms = extractPostingTerms(
      'Requirements:\n- Kubernetes in production', s, 'en', ['kubernetes'])
    expect(terms).toContain('Kubernetes')
  })

  it('splits a run that spans a full stop, and keeps reading the next sentence', () => {
    // A full stop is a word character to the run pattern (so "Node.js" holds
    // together), which makes "Kubernetes. Azure DevOps" look like one term.
    // Scanning has to resume just after the stop, or the phrase that opens the
    // next sentence is swallowed by the one that ended the last.
    const s = emptyStore()
    expect(extractPostingTerms('We run Kubernetes. Azure DevOps builds it.', s, 'en'))
      .toEqual(['Kubernetes', 'Azure DevOps'])
  })

  it('picks up registry ROLES the posting mentions, not only skills', () => {
    // Roles are half the registry evidence and were never read here.
    const s = emptyStore()
    s.roles = [makeRole({ name: { en: 'Solutions Architect' } }), makeRole({ name: { en: 'Scrum Master' } })]
    const terms = extractPostingTerms('We need a solutions architect for the platform.', s, 'en')
    expect(terms).toContain('Solutions Architect')
    expect(terms).not.toContain('Scrum Master')
  })

  it('strips trailing punctuation off a term', () => {
    const s = emptyStore()
    s.skills = [makeSkill({ name: { en: 'Kubernetes' } })]
    // The registry name arrives clean, but a capitalised run does not: without
    // the strip the report lists "Kubernetes," and "Kubernetes" separately.
    const terms = extractPostingTerms('Stack: Kubernetes, Terraform.', s, 'en')
    expect(terms).toContain('Terraform')
    expect(terms.some((t) => /[.,]$/.test(t))).toBe(false)
  })

  it('drops boilerplate whatever its capitalisation, and bare numbers', () => {
    const s = emptyStore()
    const terms = extractPostingTerms('Requirements: 2026 Experience and Qualifications.', s, 'en')
    expect(terms).not.toContain('Requirements')
    expect(terms).not.toContain('Experience')
    expect(terms).not.toContain('Qualifications')
    // A year is not a requirement.
    expect(terms).not.toContain('2026')
  })

  it('holds terms to a sane length', () => {
    const s = emptyStore()
    const long = `L${'o'.repeat(70)}ng`
    // Mid-sentence on purpose: after a full stop the sentence-start rule would
    // drop it anyway, and the length ceiling would never be what was tested.
    const terms = extractPostingTerms(`Stack: ${long} and Go daily.`, s, 'en')
    expect(terms).toContain('Go') // exactly the two-character floor, and a real technology
    expect(terms).not.toContain(long)
  })

  it('keeps the spelling it saw first when a term repeats', () => {
    const s = emptyStore()
    // Counting the entries proves nothing — the map is keyed by the lowercased
    // term either way. Which SPELLING survives is the actual behaviour.
    const terms = extractPostingTerms('KUBERNETES everywhere. We prefer Kubernetes here.', s, 'en')
    expect(terms).toContain('KUBERNETES')
    expect(terms).not.toContain('Kubernetes')
  })

  it('reads only the first 20,000 characters of a posting', () => {
    const s = emptyStore()
    // Not preceded by a full stop, so only the cap can keep it out.
    const terms = extractPostingTerms(`${'filler filler '.repeat(2000)}using Kubernetes`, s, 'en')
    expect(terms).not.toContain('Kubernetes')
  })
})

describe('coverage audit', () => {
  /**
   * The three-way status is the feature: "in your CV but this view left it out"
   * is fixed by re-including an item, with no writing at all.
   */
  it('separates present, excluded-by-this-view, and genuinely absent', () => {
    const c = auditCoverage(
      ['Kubernetes', 'Terraform', 'Fortran'],
      'Ran Kubernetes clusters.',                       // the view's export
      'Ran Kubernetes clusters. Also wrote Terraform.', // the whole CV
    )
    const byTerm = Object.fromEntries(c.terms.map((t) => [t.term, t.status]))
    expect(byTerm).toEqual({ Kubernetes: 'present', Terraform: 'elsewhere', Fortran: 'absent' })
    expect(coverageTally(c)).toEqual({ present: 1, elsewhere: 1, absent: 1 })
  })

  it('opens on the gaps, not on what is already fine', () => {
    const c = auditCoverage(['A', 'B'], 'A', 'A B')
    expect(c.terms[0].term).toBe('B') // 'elsewhere' before 'present'
  })
})

describe('ATS model reply', () => {
  const asked = ['Kubernetes', 'Terraform']

  it('keeps a quoted "covered" verdict', () => {
    const { equivalences } = validateAtsResponse({ equivalences: [
      { term: 'Kubernetes', verdict: 'covered', quote: 'Ran K8s clusters for a bank.' },
    ] }, asked, SENT)
    expect(equivalences[0]).toMatchObject({ verdict: 'covered', quote: 'Ran K8s clusters for a bank.' })
  })

  /**
   * The quote IS the evidence. An unquoted claim of coverage is exactly the
   * false reassurance that would let someone send a CV believing it says
   * something it doesn't.
   */
  it('downgrades "covered" with no quote to "phrasing"', () => {
    const { equivalences } = validateAtsResponse({ equivalences: [
      { term: 'Kubernetes', verdict: 'covered', quote: '' },
    ] }, asked, SENT)
    expect(equivalences[0].verdict).toBe('phrasing')
  })

  /** The keyword-stuffing guard: a missing term never carries a suggestion. */
  it('strips any suggestion attached to a "missing" verdict', () => {
    const { equivalences } = validateAtsResponse({ equivalences: [
      { term: 'Terraform', verdict: 'missing', suggestion: 'Just add Terraform to your skills!' },
    ] }, asked, SENT)
    expect(equivalences[0]).toMatchObject({ verdict: 'missing', suggestion: '' })
  })

  it('drops a term that was never asked about', () => {
    const { equivalences, dropped } = validateAtsResponse({ equivalences: [
      { term: 'Rust', verdict: 'covered', quote: 'x' },
    ] }, asked, SENT)
    expect(equivalences).toHaveLength(0)
    expect(dropped[0]).toMatch(/not one of the terms/i)
  })

  it('rejects a reply that is not an ATS document', () => {
    expect(() => validateAtsResponse({}, asked, SENT)).toThrow(InvalidAtsResponseError)
  })
})

// ── C4: registry hygiene ─────────────────────────────────────────────────────

describe('registry hygiene', () => {
  function storeWithDupes(): ResumeStore {
    const s = emptyStore()
    const react = makeSkill({ name: { en: 'React' } })
    const reactJs = makeSkill({ name: { en: 'React.js' } })
    s.skills = [react, reactJs]
    // Two projects use React, one uses React.js — so the counts differ and the
    // panel can show a real blast radius.
    s.projects = [
      makeProject({ skills: [makeProjectSkill({ skill_id: react.id, name: { en: 'React' } })] }),
      makeProject({ skills: [makeProjectSkill({ skill_id: react.id, name: { en: 'React' } })] }),
      makeProject({ skills: [makeProjectSkill({ skill_id: reactJs.id, name: { en: 'React.js' } })] }),
    ]
    return s
  }

  const ids = (s: ResumeStore) => ({ react: s.skills[0].id, reactJs: s.skills[1].id })

  it('reports the exact consequence of a merge, from the live store', () => {
    const s = storeWithDupes()
    const { react, reactJs } = ids(s)
    const { merges } = validateHygiene({ merges: [
      { kind: 'skills', keep_id: react, drop_id: reactJs, reason: 'Same library.' },
    ] }, s, 'en')

    expect(merges[0]).toMatchObject({
      keepName: 'React', dropName: 'React.js', dropRefs: 1, keepRefs: 2,
    })
  })

  it('refuses a merge naming an entry that is not in that registry', () => {
    const s = storeWithDupes()
    const { merges, dropped } = validateHygiene({ merges: [
      { kind: 'skills', keep_id: ids(s).react, drop_id: 'ghost' },
    ] }, s, 'en')
    expect(merges).toHaveLength(0)
    expect(dropped[0]).toMatch(/isn't in skills/i)
  })

  /** Two merges touching one entry would apply the second onto a deleted row. */
  it('drops overlapping merges as ambiguous rather than guessing an order', () => {
    const s = storeWithDupes()
    const third = makeSkill({ name: { en: 'ReactJS' } })
    s.skills.push(third)
    const { react, reactJs } = ids(s)
    const { merges, dropped } = validateHygiene({ merges: [
      { kind: 'skills', keep_id: react, drop_id: reactJs },
      { kind: 'skills', keep_id: reactJs, drop_id: third.id },
    ] }, s, 'en')
    expect(merges).toHaveLength(1)
    expect(dropped[0]).toMatch(/overlaps/i)
  })

  /**
   * The user's own categorisation is never overwritten — that would be a change
   * they didn't ask for, which this feature does not do.
   */
  it('refuses to re-categorise a skill the user already placed', () => {
    const s = emptyStore()
    const placed = makeSkill({ name: { en: 'React' } })
    placed.category_id = 'cat-existing'
    s.skills = [placed]
    s.skill_categories = [{ id: 'cat-existing', name: { en: 'Frontend' }, sort_order: 0 }]

    const { categories, dropped } = validateHygiene({ categories: [
      { skill_id: placed.id, category_id: null, category_name: 'Backend' },
    ] }, s, 'en')
    expect(categories).toHaveLength(0)
    expect(dropped[0]).toMatch(/already placed/i)
  })

  it('validateHygiene returns proposals only — it cannot mutate the store', () => {
    const s = storeWithDupes()
    const before = JSON.stringify(s)
    validateHygiene({ merges: [{ kind: 'skills', keep_id: ids(s).react, drop_id: ids(s).reactJs }] }, s, 'en')
    expect(JSON.stringify(s)).toBe(before)
  })

  it('rejects a reply with neither list', () => {
    expect(() => validateHygiene({ nope: 1 }, emptyStore(), 'en')).toThrow(InvalidHygieneError)
  })

  it('applies only what is handed in, rewriting references', () => {
    const s = storeWithDupes()
    const { react, reactJs } = ids(s)
    const { merges } = validateHygiene({ merges: [
      { kind: 'skills', keep_id: react, drop_id: reactJs },
    ] }, s, 'en')

    const out = applyHygiene(s, merges, [], 'en')
    expect(out.merged).toBe(1)
    expect(out.data.skills.map((x) => x.id)).toEqual([react])
    // The third project's link now points at the survivor.
    expect(countSkillReferences(out.data, react)).toBe(3)
    // The input store is untouched — replaceData takes the new one.
    expect(s.skills).toHaveLength(2)
  })

  /**
   * The panel is non-blocking, so the store can move under a proposal. A merge
   * whose entries are gone is skipped and reported, never guessed at.
   */
  it('skips a merge whose entry disappeared since the run', () => {
    const s = storeWithDupes()
    const { react, reactJs } = ids(s)
    const { merges } = validateHygiene({ merges: [
      { kind: 'skills', keep_id: react, drop_id: reactJs },
    ] }, s, 'en')

    const edited: ResumeStore = { ...s, skills: s.skills.filter((x) => x.id !== reactJs) }
    const out = applyHygiene(edited, merges, [], 'en')
    expect(out.merged).toBe(0)
    expect(out.skipped[0]).toMatch(/no longer there/i)
  })

  it('summarises the blast radius for the confirm dialog', () => {
    const s = storeWithDupes()
    const { react, reactJs } = ids(s)
    const { merges } = validateHygiene({ merges: [
      { kind: 'skills', keep_id: react, drop_id: reactJs },
    ] }, s, 'en')
    expect(hygieneImpact(merges, [])).toMatchObject({ entriesDeleted: 1, referencesRewritten: 1 })
  })
})

/**
 * The category half of C4, and the prompt that feeds both halves.
 *
 * Categories are the cheap, reversible side of registry hygiene — but the same
 * rule applies as to merges: it only ever fills a BLANK, and it re-checks that
 * against the store it is actually writing to.
 */
describe('registry hygiene — categories and prompt', () => {
  function storeWithLooseSkills(): ResumeStore {
    const s = emptyStore()
    s.skills = [
      makeSkill({ name: { en: 'Kubernetes' } }),
      makeSkill({ name: { en: 'Terraform' } }),
    ]
    s.skill_categories = [
      { id: 'cat-cloud', name: { en: 'Cloud' }, sort_order: 0 },
    ]
    return s
  }

  it('proposes an existing category by id', () => {
    const s = storeWithLooseSkills()
    const { categories, dropped } = validateHygiene({ categories: [
      { skill_id: s.skills[0].id, category_id: 'cat-cloud', reason: 'Container orchestration.' },
    ] }, s, 'en')

    expect(dropped).toEqual([])
    expect(categories[0]).toMatchObject({
      skillName: 'Kubernetes', categoryId: 'cat-cloud',
      categoryName: 'Cloud', isNewCategory: false,
    })
  })

  it('proposes a NEW category by name, and says so', () => {
    const s = storeWithLooseSkills()
    const { categories } = validateHygiene({ categories: [
      { skill_id: s.skills[1].id, category_id: null, category_name: 'Infrastructure as code' },
    ] }, s, 'en')

    expect(categories[0]).toMatchObject({
      categoryId: null, categoryName: 'Infrastructure as code', isNewCategory: true,
    })
  })

  it('drops a proposal naming a category that does not exist', () => {
    const s = storeWithLooseSkills()
    const { categories, dropped } = validateHygiene({ categories: [
      { skill_id: s.skills[0].id, category_id: 'cat-ghost' },
    ] }, s, 'en')
    expect(categories).toHaveLength(0)
    expect(dropped[0]).toMatch(/doesn't exist/i)
  })

  it('drops a proposal with no category at all', () => {
    const s = storeWithLooseSkills()
    const { categories, dropped } = validateHygiene({ categories: [
      { skill_id: s.skills[0].id, category_id: null, category_name: '' },
    ] }, s, 'en')
    expect(categories).toHaveLength(0)
    expect(dropped[0]).toMatch(/no category name/i)
  })

  it('keeps only the first proposal for a skill', () => {
    const s = storeWithLooseSkills()
    const { categories } = validateHygiene({ categories: [
      { skill_id: s.skills[0].id, category_id: 'cat-cloud' },
      { skill_id: s.skills[0].id, category_id: null, category_name: 'Something else' },
    ] }, s, 'en')
    expect(categories).toHaveLength(1)
    expect(categories[0].categoryName).toBe('Cloud')
  })

  it('applies an existing-category proposal and creates a new one', () => {
    const s = storeWithLooseSkills()
    const { categories } = validateHygiene({ categories: [
      { skill_id: s.skills[0].id, category_id: 'cat-cloud' },
      { skill_id: s.skills[1].id, category_id: null, category_name: 'Infrastructure as code' },
    ] }, s, 'en')

    const out = applyHygiene(s, [], categories, 'en')
    expect(out.categorised).toBe(2)
    expect(out.data.skills[0].category_id).toBe('cat-cloud')
    // The new category exists and the second skill is in it.
    const created = out.data.skill_categories!.find((c) => c.name.en === 'Infrastructure as code')
    expect(created).toBeDefined()
    expect(out.data.skills[1].category_id).toBe(created!.id)
    // Input store untouched — replaceData takes the new one.
    expect(s.skills[0].category_id).toBeFalsy()
  })

  /** The panel is non-blocking: the user may categorise a skill while it sits open. */
  it('skips a category the user filled in the meantime', () => {
    const s = storeWithLooseSkills()
    const { categories } = validateHygiene({ categories: [
      { skill_id: s.skills[0].id, category_id: 'cat-cloud' },
    ] }, s, 'en')

    const edited: ResumeStore = {
      ...s,
      skills: s.skills.map((x, i) => (i === 0 ? { ...x, category_id: 'cat-mine' } : x)),
    }
    const out = applyHygiene(edited, [], categories, 'en')
    expect(out.categorised).toBe(0)
    expect(out.skipped[0]).toMatch(/categorised it in the meantime/i)
    expect(out.data.skills[0].category_id).toBe('cat-mine')
  })

  it('skips a category whose skill is gone', () => {
    const s = storeWithLooseSkills()
    const { categories } = validateHygiene({ categories: [
      { skill_id: s.skills[0].id, category_id: 'cat-cloud' },
    ] }, s, 'en')

    const edited: ResumeStore = { ...s, skills: s.skills.slice(1) }
    const out = applyHygiene(edited, [], categories, 'en')
    expect(out.categorised).toBe(0)
    expect(out.skipped[0]).toMatch(/no longer there/i)
  })

  it('counts new categories once, however many skills go in them', () => {
    const cats = [
      { key: 'a', skillId: '1', skillName: 'A', categoryId: null, categoryName: 'Cloud', isNewCategory: true, reason: '' },
      { key: 'b', skillId: '2', skillName: 'B', categoryId: null, categoryName: 'cloud', isNewCategory: true, reason: '' },
    ]
    expect(hygieneImpact([], cats)).toMatchObject({ skillsCategorised: 2, newCategories: 1 })
  })

  describe('buildHygienePrompt', () => {
    it('shows each entry with its id and how used it is', () => {
      const s = emptyStore()
      const react = makeSkill({ name: { en: 'React' } })
      s.skills = [react]
      s.projects = [makeProject({ skills: [makeProjectSkill({ skill_id: react.id, name: { en: 'React' } })] })]

      const p = buildHygienePrompt(s, 'en')
      expect(p).toContain(react.id)
      expect(p).toContain('React')
      expect(p).toMatch(/used: 1/)
    })

    it('lists uncategorised skills and the categories available', () => {
      const p = buildHygienePrompt(storeWithLooseSkills(), 'en')
      expect(p).toContain('existing categories')
      expect(p).toContain('Cloud')
      expect(p).toContain('skills with no category')
      expect(p).toContain('Kubernetes')
    })

    it('says so plainly when there is nothing to categorise', () => {
      const s = storeWithLooseSkills()
      s.skills = s.skills.map((x) => ({ ...x, category_id: 'cat-cloud' }))
      expect(buildHygienePrompt(s, 'en')).toContain('every skill already has a category')
    })

    it('offers to invent categories when there are none', () => {
      const s = emptyStore()
      s.skills = [makeSkill({ name: { en: 'Kubernetes' } })]
      expect(buildHygienePrompt(s, 'en')).toMatch(/no categories yet/i)
    })

    it('heads only the registries that have entries', () => {
      // An empty heading invites the model to answer about a registry with
      // nothing in it, and every merge it then proposes is unresolvable.
      const s = emptyStore()
      s.skills = [makeSkill({ name: { en: 'React' } })]
      const p = buildHygienePrompt(s, 'en')
      expect(p).toContain('## skills')
      expect(p).not.toContain('## roles')
      expect(p).not.toContain('## industries')
    })

    it('skips a nameless entry rather than listing a blank row', () => {
      // A row with no name is an id the model can merge without seeing what it
      // is. (A name in ANOTHER language is fine — resolve() falls back — so
      // this is specifically the entry with nothing in any locale.)
      const s = emptyStore()
      const named = makeSkill({ name: { en: 'React' } })
      const nameless = makeSkill({ name: {} })
      const otherLanguage = makeSkill({ name: { no: 'Skydrift' } })
      s.skills = [named, nameless, otherLanguage]

      // Read the REGISTRY catalog alone: the uncategorised-skills block below
      // lists ids without filtering on name, so an unscoped assertion would
      // find it there and prove nothing.
      const p = buildHygienePrompt(s, 'en')
      const catalog = p.slice(p.indexOf('## skills'), p.indexOf('## existing categories'))
      expect(catalog).toContain(named.id)
      expect(catalog).toContain(otherLanguage.id)
      expect(catalog).not.toContain(nameless.id)
    })
  })

  describe('hasRegistryContent', () => {
    it('is false when there is nothing worth tidying', () => {
      const s = emptyStore()
      expect(hasRegistryContent(s)).toBe(false)
      s.skills = [makeSkill()]
      expect(hasRegistryContent(s)).toBe(false) // one entry can't be merged with anything
    })

    it('is true once two entries exist, in any registry', () => {
      const s = emptyStore()
      s.skills = [makeSkill(), makeSkill()]
      expect(hasRegistryContent(s)).toBe(true)
    })

    it('counts the three registries TOGETHER, not one against another', () => {
      // Two entries in different registries are still two entries. Summing
      // them wrongly makes the button vanish on a registry that has plenty.
      const one = emptyStore()
      one.skills = [makeSkill()]
      one.roles = [makeRole()]
      expect(hasRegistryContent(one)).toBe(true)

      const other = emptyStore()
      other.roles = [makeRole()]
      other.industries = [makeIndustry()]
      expect(hasRegistryContent(other)).toBe(true)
    })
  })
})

// ── C3: glossary ─────────────────────────────────────────────────────────────

describe('glossary', () => {
  function bilingualStore(): ResumeStore {
    const s = emptyStore()
    s.skills = [makeSkill({ name: { no: 'Skydrift', en: 'Cloud operations' } })]
    s.work_experiences = [{
      id: 'we-1',
      employer: { no: 'Statens vegvesen', en: 'Statens vegvesen' },
      role_title: { no: 'Løsningsarkitekt', en: 'Solution architect' },
      description: {}, long_description: {}, role_ids: [],
      start: { year: 2020, month: 1 }, end: null,
      sort_order: 0, starred: false, disabled: false,
    } as unknown as ResumeStore['work_experiences'][number]]
    return s
  }

  it('harvests registry pairs and short identity fields', () => {
    const g = buildGlossary(bilingualStore(), 'no', 'en')
    expect(g.terms).toContainEqual({ from: 'Skydrift', to: 'Cloud operations', origin: 'registry' })
    expect(g.terms).toContainEqual({ from: 'Løsningsarkitekt', to: 'Solution architect', origin: 'field' })
  })

  /**
   * A name written identically in both columns is a do-not-translate
   * instruction the user already gave us.
   */
  it('collects same-in-both-columns names as do-not-translate', () => {
    const g = buildGlossary(bilingualStore(), 'no', 'en')
    expect(g.keep).toContain('Statens vegvesen')
    // …and it is not also a term pair, since there is nothing to map.
    expect(g.terms.some((t) => t.from === 'Statens vegvesen')).toBe(false)
  })

  it('mines no prose — only curated and identity fields', () => {
    const s = bilingualStore()
    s.projects = [makeProject({
      long_description: { no: 'Vi bygde en plattform.', en: 'We built a platform.' },
    })]
    const g = buildGlossary(s, 'no', 'en')
    expect(g.terms.some((t) => t.from.includes('bygde'))).toBe(false)
  })

  /**
   * Scoping is what makes this work on a small model: four relevant mappings
   * get honoured, three hundred get ignored.
   */
  it('scopes to terms that actually occur in the text', () => {
    const g = buildGlossary(bilingualStore(), 'no', 'en')
    const scoped = scopeGlossary(g, 'Jeg jobbet med Skydrift for Statens vegvesen.')
    expect(scoped.terms.map((t) => t.from)).toEqual(['Skydrift'])
    expect(scoped.keep).toEqual(['Statens vegvesen'])
    // The role title isn't in this text, so it isn't sent.
    expect(scoped.terms.some((t) => t.from === 'Løsningsarkitekt')).toBe(false)
  })

  it('returns nothing when there is nothing to say', () => {
    expect(glossaryFor(emptyStore(), 'no', 'en', 'noe tekst')).toBeUndefined()
    expect(toPayload({ terms: [], keep: [] })).toBeUndefined()
    // Same language in and out is not a translation.
    expect(buildGlossary(bilingualStore(), 'no', 'no').terms).toHaveLength(0)
  })

  it('takes a two-character term but not a one-character one', () => {
    // "IT" and "AI" are the edge the floor is set for; a single character
    // matches inside half the words in the text.
    const s = emptyStore()
    s.skills = [
      makeSkill({ name: { no: 'IT', en: 'IT-drift' } }),
      makeSkill({ name: { no: 'C', en: 'C-språket' } }),
    ]
    const from = buildGlossary(s, 'no', 'en').terms.map((t) => t.from)
    expect(from).toContain('IT')
    expect(from).not.toContain('C')
  })

  it('drops a term longer than a term could sensibly be', () => {
    const s = emptyStore()
    s.skills = [makeSkill({ name: { no: 'x'.repeat(61), en: 'Long' } })]
    expect(buildGlossary(s, 'no', 'en').terms).toEqual([])
  })

  it('ignores a "term" made only of punctuation or digits', () => {
    // The two columns must DIFFER, or the identical-value rule rejects them
    // first and the letter test is never what did the work. A model told to
    // render "2024" as "2025" is a corruption, not a glossary entry.
    const s = emptyStore()
    s.skills = [
      makeSkill({ name: { no: '2024', en: '2025' } }),
      makeSkill({ name: { no: '- -', en: '--' } }),
    ]
    expect(buildGlossary(s, 'no', 'en').terms).toEqual([])
  })

  it('flattens whitespace before comparing the two columns', () => {
    // `keep` comes from identity fields on items. The two columns are typed
    // separately, so without normalising, the same employer with a stray double
    // space reads as a pair to TRANSLATE rather than a name to leave alone.
    const s = bilingualStore()
    s.work_experiences[0].employer = { no: '  Statens   vegvesen ', en: 'Statens vegvesen' }
    const g = buildGlossary(s, 'no', 'en')
    expect(g.keep).toContain('Statens vegvesen')
    expect(g.terms.some((t) => t.from.includes('vegvesen'))).toBe(false)
  })

  it('will not match a term inside a longer Norwegian word', () => {
    expect(mentions('Skydriften vår', 'Skydrift')).toBe(false)
    expect(mentions('Vår Skydrift er god', 'Skydrift')).toBe(true)
  })
})

/**
 * B4's free first pass, end to end.
 *
 * runLiteralAudit had 8 mutants and none killed — nothing called it, even
 * though it is the half of this feature that works on an install with NO model
 * configured (§15). Its whole value rests on one comparison being like-for-
 * like: both texts come from the same builder, one through the view and one
 * through a wide-open copy of it, so `elsewhere` really means "your CV says
 * this, but THIS view leaves it out" rather than "the JSON differs from the
 * export".
 */
describe('runLiteralAudit — the pass that needs no model', () => {
  const store = (): ResumeStore => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Kari Nordmann' })
    s.skills = [makeSkill({ id: 'k8s', name: { en: 'Kubernetes' } })]
    s.projects = [
      makeProject({ id: 'p1', customer: { en: 'Acme' }, long_description: { en: 'Ran Kubernetes in production.' } }),
      makeProject({ id: 'p2', customer: { en: 'Beta' }, long_description: { en: 'Wrote a lot of Fortran.' } }),
    ]
    return s
  }
  const view = (over: Partial<ResumeView> = {}) =>
    makeView({ sections: buildViewSections(), ...over }) as ResumeView

  const statusOf = (cov: { terms: { term: string; status: string }[] }, term: string) =>
    cov.terms.find((t) => t.term.toLowerCase() === term.toLowerCase())?.status

  it('marks a term the view exports as present', () => {
    const cov = runLiteralAudit(store(), view(), 'en', 'We need Kubernetes experience.')
    expect(statusOf(cov, 'kubernetes')).toBe('present')
  })

  it('marks a term the CV has but THIS view excludes as elsewhere', () => {
    // The status worth having: fixable by re-including an item, with no
    // writing at all. It only works because the master text is rendered
    // through the same builder with the exclusions lifted.
    const excluded = view({ excluded_item_ids: ['p2'] })
    const cov = runLiteralAudit(store(), excluded, 'en', 'We need Fortran maintenance.')
    expect(statusOf(cov, 'fortran')).toBe('elsewhere')
  })

  it('marks a term the CV does not have at all as absent', () => {
    // Comma-separated, because the extractor groups ADJACENT capitalised words
    // — "Deep COBOL expertise" yields the term "Deep COBOL", not "COBOL".
    const cov = runLiteralAudit(store(), view(), 'en', 'Kubernetes, Fortran and COBOL.')
    expect(statusOf(cov, 'cobol')).toBe('absent')
  })

  it('lifts starred_only for the master comparison too', () => {
    // A starred-only view hides unstarred items; without clearing the flag the
    // master text would be just as narrow and every gap would read as absent.
    const s = store()
    s.projects[0].starred = true
    const cov = runLiteralAudit(s, view({ starred_only: true }), 'en', 'We need Fortran maintenance.')
    expect(statusOf(cov, 'fortran')).toBe('elsewhere')
  })

  it('flags a term the registry knows, from EITHER the skill or role registry', () => {
    // Both registries feed the known set; leaving roles out would mark a job
    // title the consultant has curated as an unrecognised keyword.
    const s = store()
    s.roles = [makeRole({ id: 'arch', name: { en: 'Architect' } })]
    const cov = runLiteralAudit(s, view(), 'en', 'Kubernetes, Architect and COBOL.')
    const known = (t: string) => cov.terms.find((x) => x.term.toLowerCase() === t)!.known
    expect(known('kubernetes')).toBe(true)
    expect(known('architect')).toBe(true)
    expect(known('cobol')).toBe(false)
  })

  it('puts the gaps first — the report is a to-do list', () => {
    const cov = runLiteralAudit(store(), view({ excluded_item_ids: ['p2'] }), 'en',
      'Kubernetes, Fortran and COBOL.')
    const order = cov.terms.map((t) => t.status)
    expect(order.indexOf('present')).toBe(order.length - 1)
    expect(order[0]).not.toBe('present')
  })

  it('reports the size of the document it actually measured', () => {
    const cov = runLiteralAudit(store(), view(), 'en', 'Kubernetes.')
    expect(cov.documentChars).toBeGreaterThan(0)
  })

  it('returns nothing to act on for an empty posting', () => {
    expect(runLiteralAudit(store(), view(), 'en', '').terms).toEqual([])
  })
})

describe('buildAtsPrompt — what the model is asked to judge', () => {
  const coverage = {
    terms: [
      { term: 'Kubernetes', status: 'present' as const, known: true },
      { term: 'Fortran', status: 'elsewhere' as const, known: false },
      { term: 'COBOL', status: 'absent' as const, known: false },
    ],
    documentChars: 100,
  }

  it('sends ONLY the terms the literal pass could not find', () => {
    // A term already in the document needs no judgement, and leaving them out
    // is what keeps this small enough for the cheap models it should run on.
    // Scoped to the TERMS TO JUDGE block: the instructions legitimately name
    // Kubernetes as a synonym example, so a whole-prompt search proves nothing.
    const p = buildAtsPrompt(coverage, 'the cv text', 'the posting', 'en')
    const judge = p.split('--- TERMS TO JUDGE ---')[1].split('---')[0]
    expect(judge).toContain('Fortran')
    expect(judge).toContain('COBOL')
    expect(judge).not.toContain('Kubernetes')
  })

  it('carries the document and the posting, so a verdict can cite them', () => {
    const p = buildAtsPrompt(coverage, 'MARKER-CV-TEXT', 'MARKER-POSTING', 'en')
    expect(p).toContain('MARKER-CV-TEXT')
    expect(p).toContain('MARKER-POSTING')
  })

  it('demands a QUOTE for a covered verdict', () => {
    // §15: a covered verdict with no supporting quote is downgraded, because
    // the quote is the evidence. The prompt has to ask for it.
    expect(buildAtsPrompt(coverage, 'x', 'y', 'en')).toMatch(/quote/i)
  })
})

/**
 * The rejections C4's validator is made of.
 *
 * A registry merge is the most destructive act in the app and the least
 * noticeable when wrong (§15), so this validator's job is to refuse things —
 * and 21 of its mutants were unreached. Each refusal below either deletes the
 * wrong entry or silently drops a proposal the user then cannot see.
 */
describe('validateHygiene — what it refuses', () => {
  const hygStore = (): ResumeStore => {
    const s = emptyStore()
    s.skills = [
      makeSkill({ id: 's1', name: { en: 'Kubernetes' } }),
      makeSkill({ id: 's2', name: { en: 'K8s' } }),
      makeSkill({ id: 's3', name: { en: 'Go' }, category_id: 'c1' }),
    ]
    s.skill_categories = [{ id: 'c1', name: { en: 'Languages' }, sort_order: 0 } as never]
    return s
  }
  const reply = (over: Record<string, unknown>) => ({ merges: [], categories: [], ...over })
  const run = (over: Record<string, unknown>) => validateHygiene(reply(over), hygStore(), 'en')

  describe('merges', () => {
    it('refuses a merge of an entry into ITSELF', () => {
      // It would delete the entry and rewrite its references to a row that no
      // longer exists.
      const r = run({ merges: [{ kind: 'skills', keep_id: 's1', drop_id: 's1' }] })
      expect(r.merges).toHaveLength(0)
      expect(r.dropped.join(' ')).toMatch(/into itself/i)
    })

    it('refuses a merge naming a registry that does not exist', () => {
      const r = run({ merges: [{ kind: 'vegetables', keep_id: 's1', drop_id: 's2' }] })
      expect(r.merges).toHaveLength(0)
      expect(r.dropped.join(' ')).toMatch(/unknown registry/i)
    })

    it('refuses an entry that is not an object at all', () => {
      const r = run({ merges: ['just a string', null] })
      expect(r.merges).toHaveLength(0)
      expect(r.dropped).toHaveLength(2)
    })

    it('names the 1-BASED position of each rejected proposal', () => {
      // The message is how the user finds which row was skipped; a 0-based
      // index points at the wrong one.
      // Every rejection path numbers independently, so both are checked.
      expect(run({ merges: [{ kind: 'skills', keep_id: 's1', drop_id: 's1' }] }).dropped[0])
        .toContain('Merge 1')
      expect(run({ merges: ['not an object'] }).dropped[0]).toContain('Merge 1')
      expect(run({ categories: [{ skill_id: 'nope' }] }).dropped[0]).toContain('Category 1')
    })

    it('reports the reference counts of BOTH sides, not just the one being dropped', () => {
      // The confirm names how many references are rewritten; the keeper's count
      // is what tells the user which of two similar entries is the real one.
      const r = run({ merges: [{ kind: 'skills', keep_id: 's1', drop_id: 's2', reason: 'same thing' }] })
      expect(r.merges[0]).toMatchObject({
        keepId: 's1', keepName: 'Kubernetes', dropId: 's2', dropName: 'K8s', reason: 'same thing',
      })
      expect(typeof r.merges[0].dropRefs).toBe('number')
      expect(typeof r.merges[0].keepRefs).toBe('number')
    })

    it('caps the batch rather than accepting an unbounded list', () => {
      const many = Array.from({ length: 200 }, () => ({ kind: 'skills', keep_id: 's1', drop_id: 's2' }))
      const r = run({ merges: many })
      expect(r.merges.length + r.dropped.length).toBeLessThanOrEqual(60)
    })
  })

  describe('categories', () => {
    it('refuses to re-categorise a skill the user placed, and SAYS so', () => {
      // Silence here would look like the model simply had no opinion.
      const r = run({ categories: [{ skill_id: 's3', category_name: 'Backend' }] })
      expect(r.categories).toHaveLength(0)
      expect(r.dropped.join(' ')).toMatch(/already placed/i)
    })

    it('refuses a skill that is not in the registry', () => {
      const r = run({ categories: [{ skill_id: 'nope', category_name: 'Backend' }] })
      expect(r.dropped.join(' ')).toMatch(/isn't in the registry/i)
    })

    it('refuses a category id that does not exist', () => {
      const r = run({ categories: [{ skill_id: 's1', category_id: 'ghost' }] })
      expect(r.categories).toHaveLength(0)
      expect(r.dropped.join(' ')).toMatch(/doesn't exist/i)
    })

    it('resolves an EXISTING category id to its name, ignoring any name sent alongside', () => {
      const r = run({ categories: [{ skill_id: 's1', category_id: 'c1', category_name: 'Wrong' }] })
      expect(r.categories[0]).toMatchObject({ categoryName: 'Languages' })
    })

    it('accepts a brand-new category by name', () => {
      const r = run({ categories: [{ skill_id: 's1', category_name: 'Container platforms' }] })
      expect(r.categories[0]).toMatchObject({ categoryName: 'Container platforms' })
    })

    it('refuses a proposal with neither an id nor a name', () => {
      const r = run({ categories: [{ skill_id: 's1' }] })
      expect(r.categories).toHaveLength(0)
      expect(r.dropped.join(' ')).toMatch(/no category name/i)
    })

    it('keeps the FIRST proposal for a skill and silently ignores a repeat', () => {
      // A duplicate is not a user-visible problem — the first answer stands.
      const r = run({ categories: [
        { skill_id: 's1', category_name: 'First' },
        { skill_id: 's1', category_name: 'Second' },
      ] })
      expect(r.categories).toHaveLength(1)
      expect(r.categories[0]).toMatchObject({ categoryName: 'First' })
    })
  })

  it('accepts a reply carrying only ONE of the two lists', () => {
    expect(() => validateHygiene({ merges: [] }, hygStore(), 'en')).not.toThrow()
    expect(() => validateHygiene({ categories: [] }, hygStore(), 'en')).not.toThrow()
  })

  it('rejects a non-object reply outright', () => {
    for (const bad of [null, 'text', 42]) {
      expect(() => validateHygiene(bad, hygStore(), 'en')).toThrow(InvalidHygieneError)
    }
  })
})

/**
 * C3's glossary derivation and scoping.
 *
 * The glossary is invisible — it rides the ordinary Draft button with no UI
 * (§15) — so a rule that stops working is not something anyone sees. Its value
 * is being CERTAIN: it mines only data that already holds a term pair, and it
 * narrows to what the field being translated actually mentions, because a
 * 300-entry list is not something a 3B model can obey.
 */
describe('glossary — derivation and scoping', () => {
  const store = (): ResumeStore => {
    const s = emptyStore()
    s.skills = [makeSkill({ id: 's1', name: { en: 'Cloud', no: 'Sky' } })]
    s.roles = [makeRole({ id: 'r1', name: { en: 'Architect', no: 'Arkitekt' } })]
    return s
  }

  it('is empty when the two languages are the same, or either is missing', () => {
    // Nothing to translate — and a glossary mapping a term to itself would just
    // be noise in the prompt.
    // `keep` too: a same-language pair reads as "written identically in both
    // columns", so without the early return every registry name would arrive as
    // a do-not-translate instruction.
    // A store with an identity FIELD as well as registries — `keep` is mined
    // from fields only, so registries alone cannot show the difference.
    const s = store()
    s.projects = [makeProject({ id: 'p1', customer: { en: 'Statens vegvesen' } })]
    for (const [a, b] of [['en', 'en'], ['', 'no'], ['en', '']]) {
      const g = buildGlossary(s, a, b)
      expect(g.terms, `${a}->${b}`).toEqual([])
      expect(g.keep, `${a}->${b}`).toEqual([])
    }
  })

  it('mines the registries in the direction asked for', () => {
    // Skills AND roles — they are separate loops, and a job title is exactly
    // the kind of term a small model renders three different ways.
    const fwd = buildGlossary(store(), 'en', 'no')
    expect(fwd.terms).toContainEqual(expect.objectContaining({ from: 'Cloud', to: 'Sky' }))
    expect(fwd.terms).toContainEqual(expect.objectContaining({ from: 'Architect', to: 'Arkitekt' }))
    const back = buildGlossary(store(), 'no', 'en')
    expect(back.terms).toContainEqual(expect.objectContaining({ from: 'Sky', to: 'Cloud' }))
    expect(back.terms).toContainEqual(expect.objectContaining({ from: 'Arkitekt', to: 'Architect' }))
  })

  it('takes a name written IDENTICALLY in both columns as do-not-translate', () => {
    // The user already told us: they chose not to translate it.
    const s = store()
    s.projects = [makeProject({ id: 'p1', customer: { en: 'Statens vegvesen', no: 'Statens vegvesen' } })]
    expect(buildGlossary(s, 'en', 'no').keep).toContain('Statens vegvesen')
  })

  it('does NOT mine prose — that would need a model, which is the point of not doing it', () => {
    const s = store()
    s.projects = [makeProject({
      id: 'p1', customer: {},
      long_description: { en: 'Ran the migration', no: 'Kjørte migrasjonen' },
    })]
    const g = buildGlossary(s, 'en', 'no')
    expect(g.terms.map((t) => t.from)).not.toContain('Ran the migration')
  })

  it('narrows to the terms the text actually mentions', () => {
    const g = buildGlossary(store(), 'en', 'no')
    const scoped = scopeGlossary(g, 'We moved it to the Cloud.')
    expect(scoped.terms.map((t) => t.from)).toEqual(['Cloud'])
  })

  it('is empty for empty text, rather than sending everything', () => {
    const g = buildGlossary(store(), 'en', 'no')
    expect(scopeGlossary(g, '   ').terms).toEqual([])
  })

  it('puts the LONGEST match first', () => {
    // A longer term is the more specific instruction, and a small model obeys
    // the top of a list more reliably than the bottom.
    const s = emptyStore()
    s.skills = [
      makeSkill({ id: 'a', name: { en: 'Cloud', no: 'Sky' } }),
      makeSkill({ id: 'b', name: { en: 'Cloud architecture', no: 'Skyarkitektur' } }),
    ]
    const scoped = scopeGlossary(buildGlossary(s, 'en', 'no'), 'Our Cloud architecture is good.')
    expect(scoped.terms[0].from).toBe('Cloud architecture')
  })
})


/**
 * The ATS validator's downgrade rules, and the glossary's scoping cap.
 */
describe('validateAtsResponse — the downgrade rules', () => {
  const asked = ['Kubernetes', 'Fortran']
  const reply = (equivalences: unknown[]) => ({ $schema: 'resumestudio-ats/v1', equivalences })

  it('drops a verdict about a term nobody asked about', () => {
    // The model invented it, so it is not in the posting — reporting it would
    // put a requirement on screen that the employer never stated.
    const out = validateAtsResponse(reply([
      { term: 'Kubernetes', verdict: 'covered', quote: 'Ran Kubernetes.' },
      { term: 'Nonesuch', verdict: 'covered', quote: 'x' },
    ]), asked, SENT)
    expect(out.equivalences.map((e) => e.term)).toEqual(['Kubernetes'])
  })

  it('matches the asked term case-insensitively', () => {
    const out = validateAtsResponse(reply([
      { term: 'kubernetes', verdict: 'covered', quote: 'Ran Kubernetes.' },
    ]), asked, SENT)
    expect(out.equivalences).toHaveLength(1)
  })

  it('downgrades a COVERED verdict with no quote', () => {
    // The quote IS the evidence; an unquoted claim of coverage is the false
    // reassurance that lets someone send a CV believing it says something it
    // does not.
    const out = validateAtsResponse(reply([
      { term: 'Kubernetes', verdict: 'covered', quote: '' },
    ]), asked, SENT)
    expect(out.equivalences[0].verdict).not.toBe('covered')
  })

  it('keeps a covered verdict that carries a quote', () => {
    const out = validateAtsResponse(reply([
      { term: 'Kubernetes', verdict: 'covered', quote: 'Ran Kubernetes in production.' },
    ]), asked, SENT)
    expect(out.equivalences[0].verdict).toBe('covered')
  })

  it('does not require a quote for the other verdicts', () => {
    const out = validateAtsResponse(reply([
      { term: 'Kubernetes', verdict: 'missing' },
      { term: 'Fortran', verdict: 'phrasing', suggestion: 'Name it in the Acme project.' },
    ]), asked, SENT)
    expect(out.equivalences.map((e) => e.verdict)).toEqual(['missing', 'phrasing'])
  })

  it('treats an unknown verdict as missing rather than guessing upward', () => {
    const out = validateAtsResponse(reply([
      { term: 'Kubernetes', verdict: 'probably', quote: 'x' },
    ]), asked, SENT)
    expect(out.equivalences[0].verdict).toBe('missing')
  })

  it('rejects a reply that is not an object or has no equivalences array', () => {
    expect(() => validateAtsResponse(null, asked, SENT)).toThrow(InvalidAtsResponseError)
    expect(() => validateAtsResponse({ $schema: 'resumestudio-ats/v1' }, asked, SENT))
      .toThrow(InvalidAtsResponseError)
  })

  it('skips an entry that is not an object', () => {
    const out = validateAtsResponse(reply(['nonsense', null, { term: 'Kubernetes', verdict: 'missing' }]), asked, SENT)
    expect(out.equivalences).toHaveLength(1)
  })
})

describe('scopeGlossary — the cap', () => {
  const store = (n: number): ResumeStore => {
    const s = emptyStore()
    s.skills = Array.from({ length: n }, (_, i) =>
      makeSkill({ id: `s${i}`, name: { en: `Term${i}`, no: `Uttrykk${i}` } }))
    return s
  }

  it('caps how many terms reach the prompt', () => {
    // A 300-entry glossary is not something a 3B model can obey; the cap is what
    // makes the mechanism usable at all.
    const g = buildGlossary(store(60), 'en', 'no')
    expect(g.terms.length).toBeGreaterThan(MAX_SCOPED_TERMS)
    const text = Array.from({ length: 60 }, (_, i) => `Term${i}`).join(' ')
    expect(scopeGlossary(g, text).terms.length).toBe(MAX_SCOPED_TERMS)
  })

  it('keeps the longest matches when it caps', () => {
    const s = emptyStore()
    s.skills = [
      makeSkill({ id: 'a', name: { en: 'Cloud', no: 'Sky' } }),
      makeSkill({ id: 'b', name: { en: 'Cloud architecture', no: 'Skyarkitektur' } }),
    ]
    const scoped = scopeGlossary(buildGlossary(s, 'en', 'no'), 'Our Cloud architecture works.')
    expect(scoped.terms[0].from).toBe('Cloud architecture')
  })

  it('matches a term only on a word boundary', () => {
    // 'Go' must not match inside 'Google', or every CV mentioning Google gets a
    // do-not-translate instruction for the wrong term.
    const s = emptyStore()
    // A DIFFERENT translation, so the pair lands in `terms` rather than in the
    // do-not-translate list (identical names go there instead).
    s.skills = [makeSkill({ id: 'go', name: { en: 'Go', no: 'Golang' } })]
    const g = buildGlossary(s, 'en', 'no')
    expect(scopeGlossary(g, 'We used Google Cloud.').terms).toEqual([])
    expect(scopeGlossary(g, 'We used Go.').terms.map((t) => t.from)).toEqual(['Go'])
  })
})

/**
 * C4's apply step and its blast-radius summary.
 *
 * applyHygiene is the one place this feature mutates anything, and a registry
 * merge is the most destructive act in the app (§15). The confirm dialog names
 * totals that come from hygieneImpact, so those numbers have to be the ones the
 * apply actually produces.
 */
describe('applyHygiene and hygieneImpact', () => {
  const store = (): ResumeStore => {
    const s = emptyStore()
    s.resume = makeResume({ id: 'r1', full_name: 'X' })
    s.skills = [
      makeSkill({ id: 'keep', name: { en: 'Kubernetes' } }),
      makeSkill({ id: 'drop', name: { en: 'K8s' } }),
      makeSkill({ id: 'other', name: { en: 'Go' } }),
    ]
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'Acme' },
      skills: [
        { id: 'ps1', skill_id: 'drop', name: { en: 'K8s' }, sort_order: 0 },
        { id: 'ps2', skill_id: 'other', name: { en: 'Go' }, sort_order: 1 },
      ],
    })]
    return s
  }
  const merge = () => ({
    key: 'merge:skills:drop', kind: 'skills' as const,
    keepId: 'keep', keepName: 'Kubernetes', dropId: 'drop', dropName: 'K8s',
    dropRefs: 1, keepRefs: 0, reason: '',
  })

  it('applies ONLY what is handed in', () => {
    // Nothing is pre-ticked in the UI, so an empty selection must be a no-op.
    const s = store()
    const out = applyHygiene(s, [], [], 'en').data
    expect(out.skills.map((x) => x.id).sort()).toEqual(['drop', 'keep', 'other'])
  })

  it('deletes the dropped entry and rewrites its references', () => {
    const out = applyHygiene(store(), [merge()], [], 'en').data
    expect(out.skills.map((x) => x.id).sort()).toEqual(['keep', 'other'])
    expect(out.projects[0].skills.map((ps) => ps.skill_id).sort()).toEqual(['keep', 'other'])
  })

  it('updates the denormalised snapshot name on a rewritten link', () => {
    // The link carries a copy of the name at link time; leaving it stale shows
    // the deleted spelling in every export.
    const out = applyHygiene(store(), [merge()], [], 'en').data
    const link = out.projects[0].skills.find((ps) => ps.skill_id === 'keep')!
    expect(resolve(link.name, 'en')).toBe('Kubernetes')
  })

  it('leaves an unrelated reference alone', () => {
    const out = applyHygiene(store(), [merge()], [], 'en').data
    expect(out.projects[0].skills.some((ps) => ps.skill_id === 'other')).toBe(true)
  })

  it('skips a merge whose entry has disappeared since the run', () => {
    // The panel is non-blocking, so the registry may have changed underneath it.
    const s = store()
    s.skills = s.skills.filter((x) => x.id !== 'drop')
    expect(() => applyHygiene(s, [merge()], [], 'en').data).not.toThrow()
    expect(applyHygiene(s, [merge()], [], 'en').data.skills.map((x) => x.id).sort())
      .toEqual(['keep', 'other'])
  })

  it('assigns a category, creating it when it does not exist yet', () => {
    const out = applyHygiene(store(), [], [{
      key: 'cat:other', skillId: 'other', skillName: 'Go',
      categoryId: null, categoryName: 'Languages', isNewCategory: true, reason: 'A language',
    }], 'en').data
    const cat = out.skill_categories!.find((c) => resolve(c.name, 'en') === 'Languages')!
    expect(cat).toBeDefined()
    expect(out.skills.find((x) => x.id === 'other')!.category_id).toBe(cat.id)
  })

  it('reuses an existing category rather than creating a second', () => {
    const s = store()
    s.skill_categories = [makeSkillCategory({ id: 'c1', name: { en: 'Languages' } })]
    const out = applyHygiene(s, [], [{
      key: 'cat:other', skillId: 'other', skillName: 'Go',
      categoryId: 'c1', categoryName: 'Languages', isNewCategory: false, reason: 'A language',
    }], 'en').data
    expect(out.skill_categories).toHaveLength(1)
    expect(out.skills.find((x) => x.id === 'other')!.category_id).toBe('c1')
  })

  it('counts exactly what the confirm dialog promises', () => {
    // The dialog names these totals before anything is applied; they have to
    // match what the apply then does.
    const impact = hygieneImpact([merge()], [{
      key: 'cat:other', skillId: 'other', skillName: 'Go',
      categoryId: null, categoryName: 'Languages', isNewCategory: true, reason: 'A language',
    }])
    expect(impact).toMatchObject({
      entriesDeleted: 1, referencesRewritten: 1, skillsCategorised: 1,
    })
    expect(impact.newCategories).toBeGreaterThanOrEqual(0)
  })

  it('counts nothing for an empty selection', () => {
    expect(hygieneImpact([], [])).toMatchObject({
      entriesDeleted: 0, referencesRewritten: 0, skillsCategorised: 0, newCategories: 0,
    })
  })
})

/**
 * Pulling terms out of a pasted posting.
 *
 * B4's free first pass has no model behind it: it finds the words worth checking
 * by looking for registry names and for capitalised runs. Both halves of that
 * heuristic are load-bearing — too eager and the report is a wall of sentence
 * openers, too shy and it misses the technology the posting is actually about.
 */
describe('extractPostingTerms — which words a posting offers', () => {
  const terms = (posting: string, store = emptyStore()) => extractPostingTerms(posting, store, 'en')

  it('takes a capitalised name, including a two- or three-word one', () => {
    expect(terms('We use Kubernetes and Azure DevOps here.')).toContain('Kubernetes')
    expect(terms('We use Kubernetes and Azure DevOps here.')).toContain('Azure DevOps')
    expect(terms('Experience with Amazon Web Services required.')).toContain('Amazon Web Services')
  })

  it('drops a capitalised word that also appears in lower case', () => {
    // "Tooling" at the start of a sentence and "tooling" mid-sentence are the
    // same ordinary word, not a requirement.
    expect(terms('Tooling matters. We value tooling here.')).not.toContain('Tooling')
  })

  it('normalises a registry name before offering it', () => {
    // Registry names reach the list directly, so their own padding and trailing
    // punctuation is what has to be cleaned up.
    const store = emptyStore()
    store.skills = [
      makeSkill({ id: 's1', name: { en: ' Go .' } }),
      makeSkill({ id: 's2', name: { en: 'Node.js..' } }),
    ]
    // The posting has to mention each name as the registry spells it, or the
    // entry is never offered at all.
    const out = extractPostingTerms('We use  Go . and Node.js.. daily.', store, 'en')
    expect(out).toContain('Go')
    expect(out).toContain('Node.js')
    expect(out.some((t) => t !== t.trim())).toBe(false)
    expect(out).not.toContain('Node.js.')
  })

  it('keeps a term of exactly the length limit', () => {
    const store = emptyStore()
    const sixty = `Go${'x'.repeat(58)}`
    store.skills = [makeSkill({ id: 's1', name: { en: sixty } })]
    expect(extractPostingTerms(`We use ${sixty} here.`, store, 'en')).toContain(sixty)
  })

  it('drops a registry entry that is only a number', () => {
    // A year is not a requirement, however it got into the registry.
    const store = emptyStore()
    store.skills = [makeSkill({ id: 's1', name: { en: '2020' } }), makeSkill({ id: 's2', name: { en: '2020x' } })]
    const out = extractPostingTerms('Since 2020 and 2020x we shipped.', store, 'en')
    expect(out).not.toContain('2020')
    expect(out).toContain('2020x')
  })

  it('drops a single capitalised word that merely starts a sentence', () => {
    // "Knowledge of COBOL is a plus" gets its capital from position.
    const out = terms('We need people. Knowledge of COBOL is a plus.')
    expect(out).not.toContain('Knowledge')
    expect(out).toContain('COBOL')
  })

  it('does not take the word that opens a line for a name', () => {
    // Every line opens with a capital, so the capital says nothing. With no
    // bullet marker these could as well be headings or sentences.
    const posting = 'Requirements:\nKubernetes in production\nTerraform for infrastructure'
    expect(terms(posting)).toEqual([])
    // The same words are names as soon as the posting writes one where a
    // capital is a choice.
    expect(terms(`${posting}\nWe run Kubernetes daily.`)).toContain('Kubernetes')
  })

  it('keeps a registry term whatever its position or case in the posting', () => {
    const store = emptyStore()
    store.skills = [makeSkill({ id: 's1', name: { en: 'Go' } })]
    // "Go" would be dropped as a sentence opener on the capitalisation rule
    // alone; being in the registry is what saves it.
    expect(terms('Go is used throughout. we also write go daily.', store)).toContain('Go')
  })

  it('reads a registry name in the requested locale', () => {
    const store = emptyStore()
    store.skills = [makeSkill({ id: 's1', name: { en: 'Spreadsheets', no: 'Regneark' } })]
    expect(extractPostingTerms('Vi bruker regneark mye.', store, 'no')).toContain('Regneark')
  })

  it('lists each term once, however often the posting repeats it', () => {
    const out = terms('Kubernetes, Kubernetes and more Kubernetes.')
    expect(out.filter((t) => t === 'Kubernetes')).toHaveLength(1)
  })

  it('strips the punctuation a sentence leaves on the END of a term', () => {
    expect(terms('Experience with Docker?!')).toContain('Docker')
    expect(terms('We use Kubernetes, daily.')).toContain('Kubernetes')
    expect(terms('Our tooling (Terraform)')).toContain('Terraform')
  })

  it('does not let one term span a sentence boundary', () => {
    // A full stop is a word character to the run pattern ("Node.js"), so without
    // a cut "Kubernetes. Also Terraform" reads as a single requirement.
    const out = terms('We use Kubernetes. Also Terraform, daily.')
    expect(out).toContain('Kubernetes')
    expect(out.some((t) => /[.!?]\s/.test(t))).toBe(false)
  })

  it('drops a term of one character and one absurdly long run', () => {
    // A single letter matches half the CV; a 60-plus-character "term" is a
    // sentence that happened to be capitalised.
    expect(terms('X marks the spot.')).not.toContain('X')
    const long = `Kubernetes ${'Verylongword'.repeat(6)}`
    expect(terms(long).some((t) => t.length > 60)).toBe(false)
  })

  it('drops a bare number but keeps a term that merely contains one', () => {
    // "2020" is a date, not a requirement; "3D" and "S3" are technologies.
    const out = terms('Since 2020 we have used S3 and 3D rendering.')
    expect(out).not.toContain('2020')
    expect(out).toContain('S3')
  })

  it('drops only SINGLE words on the also-lowercase rule', () => {
    // "azure" appearing in prose must not disqualify the multi-word product name.
    const out = terms('We run azure things. Azure DevOps is our pipeline.')
    expect(out).toContain('Azure DevOps')
    expect(out).not.toContain('Azure')
  })

  it('treats the word that opens the posting like any other sentence opener', () => {
    // The first word of the text is capitalised for the same reason as the
    // first word of any sentence.
    expect(terms('Kubernetes experience is required.')).not.toContain('Kubernetes')
    expect(terms('Kubernetes, Terraform and more.')).toContain('Kubernetes')
  })

  it('needs whitespace after the full stop to call it a sentence start', () => {
    // "3.5" and "node.js" carry a dot with no space; the word after it is not a
    // sentence opener.
    expect(terms('We need Node.js and Kubernetes.')).toContain('Node.js')
  })

  it('caps the list rather than handing over a whole posting', () => {
    const many = Array.from({ length: 200 }, (_, i) => `Term${i}`).join(' ')
    expect(terms(many).length).toBeLessThanOrEqual(60)
  })
})

/**
 * The glossary is derived per call from data the user already curated, and it
 * rides the ordinary Draft path (CLAUDE.md §15, C3). What it must never do is
 * spend prompt space on pairs that say nothing, or let a guessed pair overwrite a
 * curated one.
 */
describe('buildGlossary — which pairs are worth sending', () => {
  const store = (over: Partial<ResumeStore> = {}) => ({ ...emptyStore(), ...over }) as ResumeStore

  it('takes a registry pair written in both languages', () => {
    const out = buildGlossary(store({
      skills: [makeSkill({ id: 's1', name: { en: 'Spreadsheets', no: 'Regneark' } })],
    }), 'en', 'no')
    expect(out.terms).toContainEqual(expect.objectContaining({ from: 'Spreadsheets', to: 'Regneark' }))
  })

  it('skips a pair that is IDENTICAL in both languages — it teaches nothing', () => {
    const out = buildGlossary(store({
      skills: [makeSkill({ id: 's1', name: { en: 'Kubernetes', no: 'Kubernetes' } })],
    }), 'en', 'no')
    expect(out.terms.map((t) => t.from)).not.toContain('Kubernetes')
    // The same word on an item's identity field DOES become a do-not-translate
    // instruction — that is where `keep` is harvested from.
    const withItem = buildGlossary(store({
      projects: [makeProject({ id: 'p1', customer: { en: 'Kubernetes', no: 'Kubernetes' } })],
    }), 'en', 'no')
    expect(withItem.keep).toContain('Kubernetes')
  })

  it('ignores case when deciding a pair is identical', () => {
    const out = buildGlossary(store({
      skills: [makeSkill({ id: 's1', name: { en: 'Kubernetes', no: 'kubernetes' } })],
    }), 'en', 'no')
    expect(out.terms.map((t) => t.from)).not.toContain('Kubernetes')
  })

  it('skips a pair with a missing half', () => {
    const out = buildGlossary(store({
      skills: [
        makeSkill({ id: 's1', name: { en: 'Only English' } }),
        makeSkill({ id: 's2', name: { no: 'Bare norsk' } }),
      ],
    }), 'en', 'no')
    expect(out.terms).toEqual([])
  })

  it('lets a REGISTRY pair win over a field pair for the same term', () => {
    // The registry names are curated; a field pair is whatever the two columns
    // happen to say, so it must not overwrite one.
    const out = buildGlossary(store({
      skills: [makeSkill({ id: 's1', name: { en: 'Customer', no: 'Kunde' } })],
      projects: [makeProject({ id: 'p1', customer: { en: 'Customer', no: 'Oppdragsgiver' } })],
    }), 'en', 'no')
    const pair = out.terms.find((t) => t.from.toLowerCase() === 'customer')!
    expect(pair.to).toBe('Kunde')
  })

  it('does not let a second field pair overwrite the first', () => {
    const out = buildGlossary(store({
      projects: [
        makeProject({ id: 'p1', customer: { en: 'Bank', no: 'Banken' } }),
        makeProject({ id: 'p2', customer: { en: 'Bank', no: 'Sparebanken' } }),
      ],
    }), 'en', 'no')
    expect(out.terms.filter((t) => t.from.toLowerCase() === 'bank')).toHaveLength(1)
    expect(out.terms.find((t) => t.from.toLowerCase() === 'bank')!.to).toBe('Banken')
  })

  it('collects a name written identically in both columns as do-not-translate', () => {
    const out = buildGlossary(store({
      projects: [makeProject({ id: 'p1', customer: { en: 'Statens vegvesen', no: 'Statens vegvesen' } })],
    }), 'en', 'no')
    expect(out.keep).toContain('Statens vegvesen')
  })

  it('does NOT collect a name the user actually translated', () => {
    // "Bank"/"Banken" is a term pair, not a do-not-translate instruction; keeping
    // it would tell the model to leave the Norwegian column in English.
    const out = buildGlossary(store({
      projects: [makeProject({ id: 'p1', customer: { en: 'Bank', no: 'Banken' } })],
    }), 'en', 'no')
    expect(out.keep).not.toContain('Bank')
    expect(out.terms).toContainEqual(expect.objectContaining({ from: 'Bank', to: 'Banken' }))
  })

  it('collects a name that only the SOURCE column has as do-not-translate', () => {
    // A name filled in one column and left empty in the other is a name the user
    // has not translated — which is itself the instruction.
    const out = buildGlossary(store({
      projects: [makeProject({ id: 'p1', customer: { en: 'NAV', no: '' } })],
    }), 'en', 'no')
    expect(out.keep).toContain('NAV')
  })

  it('lists a kept name once, however many items carry it', () => {
    const out = buildGlossary(store({
      projects: [
        makeProject({ id: 'p1', customer: { en: 'NAV', no: 'NAV' } }),
        makeProject({ id: 'p2', customer: { en: 'NAV', no: 'NAV' } }),
      ],
    }), 'en', 'no')
    expect(out.keep.filter((k) => k === 'NAV')).toHaveLength(1)
  })
})

/**
 * C4 is proposal-only by construction (CLAUDE.md §15), so the prompt is where its
 * usefulness is decided: the model sees every registry entry with a REFERENCE
 * COUNT (merging away the one with 40 uses is the destructive mistake), and the
 * uncategorised skills with whatever the library already says about them.
 */
describe('buildHygienePrompt — what the model is shown', () => {
  const store = (over: Partial<ResumeStore> = {}) => ({ ...emptyStore(), ...over }) as ResumeStore

  it('starts the catalog with the first registry heading', () => {
    const s = store({ skills: [makeSkill({ id: 's1', name: { en: 'Go' } })] })
    const catalog = buildHygienePrompt(s, 'en').split('--- REGISTRIES ---')[1]!.split('--- CATEGORIES ---')[0]
    const firstLine = catalog.split(String.fromCharCode(10)).map((l) => l.trim()).find(Boolean)
    expect(firstLine).toBe('## skills')
  })

  it('lists each registry entry with its id, name and use count', () => {
    const s = store({
      skills: [makeSkill({ id: 's1', name: { en: 'Kubernetes' } })],
      roles: [makeRole({ id: 'r1', name: { en: 'Architect' } })],
      projects: [makeProject({
        id: 'p1',
        skills: [makeProjectSkill({ skill_id: 's1', name: { en: 'Kubernetes' } })],
        roles: [makeProjectRole({ role_id: 'r1', name: { en: 'Architect' } })],
      })],
    })
    const prompt = buildHygienePrompt(s, 'en')
    expect(prompt).toMatch(/## skills/)
    expect(prompt).toMatch(/id: s1 \| name: Kubernetes \| used: 1/)
    expect(prompt).toMatch(/id: r1 \| name: Architect \| used: 1/)
  })

  it('shows a zero count for an entry nothing references', () => {
    const s = store({ skills: [makeSkill({ id: 's1', name: { en: 'Unused' } })] })
    expect(buildHygienePrompt(s, 'en')).toMatch(/name: Unused \| used: 0/)
  })

  it('omits a registry with nothing in it, and a nameless entry from the merge catalog', () => {
    // A nameless entry cannot be judged a duplicate of anything, so it is not
    // offered for merging.
    const s = store({ skills: [makeSkill({ id: 's1', name: {} })] })
    const prompt = buildHygienePrompt(s, 'en')
    const catalog = prompt.split('--- CATEGORIES ---')[0]
    expect(catalog).not.toMatch(/## roles/)
    expect(catalog).not.toMatch(/id: s1/)
  })

  it('names each entry in the locale being tidied', () => {
    const s = store({ skills: [makeSkill({ id: 's1', name: { en: 'Spreadsheets', no: 'Regneark' } })] })
    expect(buildHygienePrompt(s, 'no')).toContain('Regneark')
    expect(buildHygienePrompt(s, 'no')).not.toContain('Spreadsheets')
  })

  it('lists the UNCATEGORISED skills, and says so when there are none', () => {
    const withLoose = store({
      skill_categories: [makeSkillCategory({ id: 'c1', name: { en: 'Languages' } })],
      skills: [
        makeSkill({ id: 's1', name: { en: 'Go' }, category_id: null }),
        makeSkill({ id: 's2', name: { en: 'Rust' }, category_id: 'c1' }),
      ],
    })
    const prompt = buildHygienePrompt(withLoose, 'en')
    expect(prompt).toMatch(/id: s1 \| name: Go/)
    // A skill that already has a category is not offered for categorisation.
    expect(prompt.split('--- CATEGORIES ---')[1]).not.toContain('Rust')
    expect(prompt).toContain('Languages')

    const allPlaced = store({
      skill_categories: [makeSkillCategory({ id: 'c1', name: { en: 'Languages' } })],
      skills: [makeSkill({ id: 's2', name: { en: 'Rust' }, category_id: 'c1' })],
    })
    expect(buildHygienePrompt(allPlaced, 'en')).toContain('every skill already has a category')
  })

  it('passes on what the library already says about a skill', () => {
    // The classification is a hint the model should not have to guess at.
    const s = store({
      skills: [makeSkill({ id: 's1', name: { en: 'Go' }, category_id: null, classification: 'Technical' })],
    })
    expect(buildHygienePrompt(s, 'en')).toMatch(/name: Go \| library says: Technical/)
  })

  it('says there are no categories yet rather than showing an empty list', () => {
    const s = store({ skills: [makeSkill({ id: 's1', name: { en: 'Go' }, category_id: null })] })
    expect(buildHygienePrompt(s, 'en')).toContain('no categories yet')
  })

  it('leaves no run of blank lines at the end of the catalog block', () => {
    const s = store({ skills: [makeSkill({ id: 's1', name: { en: 'Go' } })] })
    const catalog = buildHygienePrompt(s, 'en').split('--- CATEGORIES ---')[0]
    const nl = String.fromCharCode(10)
    expect(catalog.endsWith(nl + nl + nl)).toBe(false)
  })
})

describe('applyHygiene — a merge that cannot apply is reported, not counted', () => {
  it('skips a merge whose two ids are the same entry', () => {
    // Nothing to merge: `mergeRegistry` returns the store untouched, and
    // counting that as a merge would tell the user work happened.
    const s = { ...emptyStore(), skills: [makeSkill({ id: 's1', name: { en: 'Go' } })] } as ResumeStore
    const out = applyHygiene(s, [{
      key: 'merge:0', kind: 'skills', keepId: 's1', dropId: 's1',
      keepName: 'Go', dropName: 'Go', refs: 0, why: 'same',
    } as never], [], 'en')
    expect(out.merged).toBe(0)
    expect(out.skipped[0]).toMatch(/did not apply/)
    expect(out.data.skills).toHaveLength(1)
  })
})

describe('validateHygiene — the category proposals', () => {
  const store = () => ({
    ...emptyStore(),
    skills: [makeSkill({ id: 's1', name: { en: 'Go' }, category_id: null })],
    skill_categories: [makeSkillCategory({ id: 'c1', name: { en: 'Languages' } })],
  }) as ResumeStore

  it('drops a non-object proposal, saying so and counting from ONE', () => {
    const { dropped, categories } = validateHygiene({ categories: ['nonsense'] }, store(), 'en')
    expect(categories).toEqual([])
    expect(dropped[0]).toBe('Category 1 was not an object.')
  })

  it('trims and caps the reason it keeps from a proposal', () => {
    const huge = `   ${'x'.repeat(500)}   `
    const { categories } = validateHygiene(
      { categories: [{ skill_id: 's1', category_id: 'c1', reason: huge }] }, store(), 'en')
    expect(categories).toHaveLength(1)
    expect(categories[0].reason.startsWith(' ')).toBe(false)
    expect(categories[0].reason.length).toBe(300)
  })

  it('trims and caps a proposed NEW category name', () => {
    const { categories } = validateHygiene(
      { categories: [{ skill_id: 's1', category_name: `  ${'y'.repeat(200)}  ` }] }, store(), 'en')
    expect(categories).toHaveLength(1)
    expect(categories[0].categoryName.startsWith(' ')).toBe(false)
    expect(categories[0].categoryName.length).toBe(120)
  })

  it('drops a proposal naming a skill the registry does not have', () => {
    const { dropped, categories } = validateHygiene(
      { categories: [{ skill_id: 'gone', category_id: 'c1' }] }, store(), 'en')
    expect(categories).toEqual([])
    expect(dropped[0]).toMatch(/isn't in the registry/)
  })
})

/**
 * Term extraction is the free first pass of B4 — it runs with no model at all,
 * so what it offers IS the feature on an install with no AI configured.
 */
describe('extractPostingTerms — the run scanner', () => {
  const store = (): ResumeStore => emptyStore()

  it('strips trailing punctuation from a term rather than reporting it', () => {
    // "Kubernetes," and "Kubernetes" are the same requirement; reporting both
    // fills the table with duplicates the reader has to reconcile.
    const terms = extractPostingTerms('We run Kubernetes, Terraform and Azure.', store(), 'en')
    expect(terms).toContain('Kubernetes')
    expect(terms.some((t) => t.endsWith(','))).toBe(false)
    expect(terms.some((t) => t.endsWith('.'))).toBe(false)
  })

  it('keeps only the part of a run BEFORE a sentence boundary', () => {
    // A full stop is a word character to the run pattern (so "Node.js" survives),
    // which means a run can swallow the start of the next sentence.
    const terms = extractPostingTerms('You will use Kubernetes. Also Terraform daily.', store(), 'en')
    expect(terms).toContain('Kubernetes')
    expect(terms.every((t) => !t.includes('. '))).toBe(true)
  })

  it('resumes scanning AFTER the boundary, so the next sentence still offers terms', () => {
    // Skipping past the boundary is what keeps "Azure DevOps" findable; resuming
    // before it would rescan the same run forever or lose the sentence.
    const terms = extractPostingTerms(
      'Experience with Postgres. Azure DevOps is used for delivery.', store(), 'en')
    expect(terms).toContain('Postgres')
    expect(terms.join(' ')).toContain('Azure DevOps')
  })

  it('keeps "Node.js" whole — a dot inside a word is not a boundary', () => {
    const terms = extractPostingTerms('The stack is Node.js on Linux.', store(), 'en')
    expect(terms).toContain('Node.js')
  })

  it('caps the number of terms it offers', () => {
    const many = Array.from({ length: 90 }, (_, i) => `Termnum${i}x`).join(' and ')
    expect(extractPostingTerms(many, store(), 'en')).toHaveLength(60)
  })

  it('reads only the first stretch of a very long posting', () => {
    const tail = 'Kubernetes'
    const posting = `${'padding word '.repeat(2000)}${tail}`
    expect(extractPostingTerms(posting, store(), 'en')).not.toContain(tail)
  })
})

describe('validateAtsResponse — what the model is allowed to answer about', () => {
  it('refuses a reply that is not an object, and one with no equivalences', () => {
    for (const bad of [null, undefined, 'text', 42]) {
      expect(() => validateAtsResponse(bad, ['Kubernetes'], SENT), String(bad)).toThrow(/not a JSON object/)
    }
    expect(() => validateAtsResponse({ terms: [] }, ['Kubernetes'], SENT)).toThrow(/no "equivalences" array/)
  })

  it('numbers a dropped entry from ONE', () => {
    const { dropped } = validateAtsResponse(
      { equivalences: [{ term: 'Kubernetes', verdict: 'covered', quote: 'ran k8s' }, 'nope'] },
      ['Kubernetes'], SENT)
    expect(dropped.some((d) => d.startsWith('Entry 2'))).toBe(true)
  })

  it('trims and caps the text it keeps from an entry', () => {
    const { equivalences } = validateAtsResponse(
      { equivalences: [{ term: '  Kubernetes  ', verdict: 'covered', quote: `  ${'q'.repeat(700)}  ` }] },
      ['Kubernetes'], 'q'.repeat(700))
    expect(equivalences).toHaveLength(1)
    expect(equivalences[0].quote.startsWith(' ')).toBe(false)
    expect(equivalences[0].quote).toHaveLength(500)
  })

  it('caps how many entries it will read', () => {
    const many = Array.from({ length: 90 }, () => 'not an object')
    const { dropped } = validateAtsResponse({ equivalences: many }, ['Kubernetes'], SENT)
    expect(dropped).toHaveLength(60)
  })
})

describe('validateAtsResponse — the verdict and the suggestion', () => {
  const asked = ['Kubernetes']
  const one = (over: Record<string, unknown>) =>
    validateAtsResponse({ equivalences: [{ term: 'Kubernetes', ...over }] }, asked, SENT)

  it('says so with a dash when the entry names no term at all', () => {
    // The note is shown verbatim; an empty pair of quotes reads as a bug rather
    // than as "the model answered about nothing".
    const { dropped } = validateAtsResponse({ equivalences: [{ verdict: 'covered' }] }, asked, SENT)
    expect(dropped[0]).toContain('"—"')
  })

  it('keeps only the FIRST answer about a term', () => {
    // A model that repeats itself would otherwise put the same row in the table
    // twice, with two different verdicts.
    const { equivalences } = validateAtsResponse({ equivalences: [
      { term: 'Kubernetes', verdict: 'covered', quote: 'ran k8s' },
      { term: 'kubernetes', verdict: 'missing' },
    ] }, asked, SENT)
    expect(equivalences).toHaveLength(1)
    expect(equivalences[0].verdict).toBe('covered')
  })

  it('carries a suggestion for a PHRASING verdict and for nothing else', () => {
    // A missing term gets no suggestion: that path is how keyword stuffing would
    // get in.
    expect(one({ verdict: 'phrasing', suggestion: 'Say container orchestration' }).equivalences[0].suggestion)
      .toBe('Say container orchestration')
    expect(one({ verdict: 'missing', suggestion: 'Just add it' }).equivalences[0].suggestion).toBe('')
    expect(one({ verdict: 'covered', quote: 'ran k8s', suggestion: 'x' }).equivalences[0].suggestion).toBe('')
  })

  it('downgrades a COVERED verdict that brings no quote', () => {
    // The quote is the evidence; without it "covered" is the model's word alone.
    expect(one({ verdict: 'covered' }).equivalences[0].verdict).toBe('phrasing')
    expect(one({ verdict: 'covered', quote: 'ran k8s' }).equivalences[0].verdict).toBe('covered')
  })

  it('reads an unknown verdict as missing', () => {
    expect(one({ verdict: 'maybe' }).equivalences[0].verdict).toBe('missing')
    expect(one({}).equivalences[0].verdict).toBe('missing')
  })
})

describe('buildAtsPrompt — the posting it carries', () => {
  it('trims and caps the posting rather than pasting an advert of any length', () => {
    const posting = `  START ${'padding '.repeat(4000)}END  `
    const coverage = { terms: [{ term: 'Kubernetes', status: 'missing' as const }] }
    const prompt = buildAtsPrompt(coverage as never, 'the document text', posting, 'en')
    expect(prompt).toContain('START')
    expect(prompt).not.toContain('END')
  })
})

/**
 * The glossary's size limits and its wire shape (C3).
 *
 * It rides the ordinary Draft button with no UI of its own, so nothing here is
 * visible until a translation comes back wrong — which makes the caps and the
 * payload shape exactly the kind of thing that rots unnoticed.
 */
describe('glossary — the limits and the payload', () => {
  const pairStore = (n: number): ResumeStore => {
    const s = emptyStore()
    s.skills = Array.from({ length: n }, (_, i) =>
      makeSkill({ id: `s${i}`, name: { no: `Term${i}`, en: `Word${i}` } }))
    return s
  }

  it('takes a term of exactly the maximum length, and drops the one past it', () => {
    const s = emptyStore()
    s.skills = [
      makeSkill({ id: 'ok', name: { no: 'a'.repeat(60), en: 'b'.repeat(60) } }),
      makeSkill({ id: 'too-long', name: { no: 'c'.repeat(61), en: 'd'.repeat(61) } }),
    ]
    const g = buildGlossary(s, 'no', 'en')
    expect(g.terms.map((t) => t.from)).toEqual(['a'.repeat(60)])
  })

  it('drops a term shorter than two characters, and one with no letters', () => {
    const s = emptyStore()
    s.skills = [
      makeSkill({ id: 'short', name: { no: 'K', en: 'C' } }),
      makeSkill({ id: 'digits', name: { no: '123', en: '456' } }),
      makeSkill({ id: 'real', name: { no: 'Sky', en: 'Cloud' } }),
    ]
    expect(buildGlossary(s, 'no', 'en').terms.map((t) => t.from)).toEqual(['Sky'])
  })

  it('caps the harvested pairs rather than carrying a whole large registry', () => {
    expect(buildGlossary(pairStore(500), 'no', 'en').terms.length).toBe(400)
  })

  it('scopes to at most the scoped cap, longest term first', () => {
    // Longest first so "Cloud operations" wins over "Cloud" when both match:
    // the model applies the first instruction it can.
    const s = emptyStore()
    s.skills = [
      makeSkill({ id: 'a', name: { no: 'Sky', en: 'Cloud' } }),
      makeSkill({ id: 'b', name: { no: 'Skydrift', en: 'Cloud operations' } }),
    ]
    const scoped = scopeGlossary(buildGlossary(s, 'no', 'en'), 'Vi driver Sky og Skydrift daglig.')
    expect(scoped.terms.map((t) => t.from)).toEqual(['Skydrift', 'Sky'])

    const many = scopeGlossary(
      buildGlossary(pairStore(60), 'no', 'en'),
      Array.from({ length: 60 }, (_, i) => `Term${i}`).join(' '))
    expect(many.terms).toHaveLength(MAX_SCOPED_TERMS)
  })

  it('sorts the do-not-translate list longest-first and caps it too', () => {
    const s = emptyStore()
    s.work_experiences = Array.from({ length: 60 }, (_, i) => ({
      id: `w${i}`, employer: { no: `Navn${i}xxx`, en: `Navn${i}xxx` },
      role_title: {}, description: {}, long_description: {}, role_ids: [],
      start: null, end: null, sort_order: i, starred: false, disabled: false,
    })) as never
    const text = Array.from({ length: 60 }, (_, i) => `Navn${i}xxx`).join(' ')
    const scoped = scopeGlossary(buildGlossary(s, 'no', 'en'), text)
    expect(scoped.keep).toHaveLength(MAX_SCOPED_TERMS)
    const lengths = scoped.keep.map((k) => k.length)
    expect(lengths).toEqual([...lengths].sort((a, b) => b - a))
  })

  it('returns nothing at all for blank text', () => {
    const g = buildGlossary(pairStore(3), 'no', 'en')
    expect(scopeGlossary(g, '   ')).toEqual({ terms: [], keep: [] })
    expect(scopeGlossary(g, '')).toEqual({ terms: [], keep: [] })
  })

  it('sends terms and names only — never the origin or anything else', () => {
    // The server should receive terms, not a slice of the CV.
    const s = emptyStore()
    s.skills = [makeSkill({ id: 'a', name: { no: 'Skydrift', en: 'Cloud operations' } })]
    const payload = toPayload(scopeGlossary(buildGlossary(s, 'no', 'en'), 'Vi bruker Skydrift.'))!
    expect(payload).toEqual({ terms: [{ from: 'Skydrift', to: 'Cloud operations' }], keep: [] })
    expect(toPayload({ terms: [], keep: [] })).toBeUndefined()
  })

  it('matches a term case-insensitively but never inside a longer word', () => {
    expect(mentions('vi bruker SKYDRIFT daglig', 'Skydrift')).toBe(true)
    expect(mentions('Skydriften er ny', 'Skydrift')).toBe(false)
    expect(mentions('drift av sky', 'Sky')).toBe(true)
  })
})

describe('glossary — the guards around a harvested pair', () => {
  it('never matches a term too short to be one', () => {
    // A single character matches somewhere in almost any sentence, and every
    // match costs a line of prompt on a small model.
    expect(mentions('a b c', 'a')).toBe(false)
    expect(mentions('sky og hav', 'Sky')).toBe(true)
  })

  it('drops a pair that differs only in CASE', () => {
    // "Sky" ⇄ "sky" is not a translation instruction; carrying it teaches the
    // model to re-case words at random.
    const s = emptyStore()
    s.skills = [
      makeSkill({ id: 'a', name: { no: 'Sky', en: 'sky' } }),
      makeSkill({ id: 'b', name: { no: 'Skydrift', en: 'Cloud operations' } }),
    ]
    expect(buildGlossary(s, 'no', 'en').terms.map((t) => t.from)).toEqual(['Skydrift'])
  })

  it('keeps one do-not-translate entry for a name written in two cases', () => {
    const s = emptyStore()
    s.work_experiences = [
      { id: 'w1', employer: { no: 'NAV', en: 'NAV' }, role_title: {}, description: {}, long_description: {}, role_ids: [], start: null, end: null, sort_order: 0, starred: false, disabled: false },
      { id: 'w2', employer: { no: 'nav', en: 'nav' }, role_title: {}, description: {}, long_description: {}, role_ids: [], start: null, end: null, sort_order: 1, starred: false, disabled: false },
    ] as never
    expect(buildGlossary(s, 'no', 'en').keep).toHaveLength(1)
  })

  it('survives a registry entry and an item field with no value at all', () => {
    const s = emptyStore()
    s.skills = [{ ...makeSkill({ id: 'a', name: { no: 'Sky', en: 'Cloud' } }), name: undefined } as never]
    s.work_experiences = [{
      id: 'w1', role_title: {}, description: {}, long_description: {},
      role_ids: [], start: null, end: null, sort_order: 0, starred: false, disabled: false,
    } as never]
    expect(() => buildGlossary(s, 'no', 'en')).not.toThrow()
    expect(buildGlossary(s, 'no', 'en').terms).toEqual([])
  })

  it('scopes the do-not-translate list to the text as well as the pairs', () => {
    // The list is sent verbatim; an unmentioned name is prompt spend with no
    // possible effect on the sentence being translated.
    const s = emptyStore()
    s.work_experiences = [
      { id: 'w1', employer: { no: 'Cartavio', en: 'Cartavio' }, role_title: {}, description: {}, long_description: {}, role_ids: [], start: null, end: null, sort_order: 0, starred: false, disabled: false },
      { id: 'w2', employer: { no: 'Statens vegvesen', en: 'Statens vegvesen' }, role_title: {}, description: {}, long_description: {}, role_ids: [], start: null, end: null, sort_order: 1, starred: false, disabled: false },
    ] as never
    const scoped = scopeGlossary(buildGlossary(s, 'no', 'en'), 'Jobbet for Cartavio i fjor.')
    expect(scoped.keep).toEqual(['Cartavio'])
  })

  it('counts a do-not-translate list ALONE as a glossary worth sending', () => {
    // Names the model must not translate are the half that matters most on a
    // small model; a payload built only when there are PAIRS drops them.
    const s = emptyStore()
    s.work_experiences = [{
      id: 'w1', employer: { no: 'Cartavio', en: 'Cartavio' },
      role_title: {}, description: {}, long_description: {}, role_ids: [],
      start: null, end: null, sort_order: 0, starred: false, disabled: false,
    } as never]
    const scoped = scopeGlossary(buildGlossary(s, 'no', 'en'), 'Jobbet for Cartavio.')
    expect(scoped.terms).toEqual([])
    expect(toPayload(scoped)).toEqual({ terms: [], keep: ['Cartavio'] })
  })

  it('glossaryFor builds and scopes in one call', () => {
    const s = emptyStore()
    s.skills = [makeSkill({ id: 'a', name: { no: 'Skydrift', en: 'Cloud operations' } })]
    expect(glossaryFor(s, 'no', 'en', 'Vi bruker Skydrift.'))
      .toEqual({ terms: [{ from: 'Skydrift', to: 'Cloud operations' }], keep: [] })
    expect(glossaryFor(s, 'no', 'en', 'Ingenting her.')).toBeUndefined()
  })
})

/**
 * C3's term harvesting. The glossary rides the ordinary Draft button with no UI,
 * so a term that leaks in wrong is invisible until a translation comes back with
 * a customer's name mangled.
 */
describe('buildGlossary — which terms are usable at all', () => {
  const pairStore = (from: string, to: string): ResumeStore => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'X' })
    s.skills = [makeSkill({ id: 's1', name: { no: from, en: to } })]
    return s
  }
  const froms = (from: string, to: string) =>
    buildGlossary(pairStore(from, to), 'no', 'en').terms.map((t) => t.from)

  it('takes a term of exactly the maximum length', () => {
    // The boundary decides whether a long official name — the kind that most
    // needs pinning — is carried or silently dropped.
    const max = 'A'.repeat(60)
    expect(froms(max, 'Something else')).toContain(max)
    expect(froms('B'.repeat(61), 'Something else')).toEqual([])
  })

  it('refuses a term with no letters in it', () => {
    expect(froms('2024', '2025')).toEqual([])
    expect(froms('--- ---', 'Something')).toEqual([])
  })

  it('drops a pair that says the same thing in both languages', () => {
    // Identical in both columns is a do-not-translate instruction, not a
    // translation; as a term pair it would just spend prompt space.
    expect(froms('Cartavio', 'cartavio')).toEqual([])
  })

  it('matches a term case-insensitively when deciding it is the same', () => {
    expect(froms('Skydrift', 'SKYDRIFT')).toEqual([])
    expect(froms('Skydrift', 'Cloud operations')).toEqual(['Skydrift'])
  })
})

describe('mentions — a whole term, not a substring', () => {
  it('refuses a term that is not usable in the first place', () => {
    expect(mentions('anything at all', '')).toBe(false)
    expect(mentions('anything at all', 'A'.repeat(61))).toBe(false)
  })

  it('matches on a Unicode word boundary, not an ASCII one', () => {
    // The reason the lookaround is Unicode: "Skydrift" must not match inside
    // "Skydriften", and a Norwegian letter must not read as a boundary.
    expect(mentions('Vi driver Skydrift for staten', 'Skydrift')).toBe(true)
    expect(mentions('Skydriften er vår', 'Skydrift')).toBe(false)
    expect(mentions('Jobber med Løsningsarkitektur', 'Løsning')).toBe(false)
  })

  it('matches regardless of case', () => {
    expect(mentions('vi bruker skydrift her', 'Skydrift')).toBe(true)
  })
})

describe('toPayload — what actually crosses the wire', () => {
  it('sends the pairs and the keep list, without the internal origin', () => {
    // `origin` is a debugging aid for the harvester; the provider has no use for
    // it and DeepL hashes the payload to cache a glossary resource.
    const payload = toPayload({
      terms: [{ from: 'Skydrift', to: 'Cloud operations', origin: 'registry' }],
      keep: ['Cartavio'],
    } as never)
    expect(payload).toEqual({ terms: [{ from: 'Skydrift', to: 'Cloud operations' }], keep: ['Cartavio'] })
  })

  it('sends nothing at all when there is nothing to say', () => {
    expect(toPayload({ terms: [], keep: [] } as never)).toBeUndefined()
  })
})

describe('buildGlossary — the size it will send', () => {
  it('caps the do-not-translate list as tightly as the term list', () => {
    // Both lists are pasted into a prompt (or hashed into a DeepL glossary
    // resource); an uncapped one turns a large registry into a wall of text
    // that crowds out the text being translated.
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'X' })
    s.projects = Array.from({ length: 405 }, (_, i) =>
      makeProject({ id: `p${i}`, customer: { no: `Cartavio${i}`, en: `Cartavio${i}` } }))
    const g = buildGlossary(s, 'no', 'en')
    expect(g.keep).toHaveLength(400)
  })
})

describe('glossary: an empty column is not a do-not-translate instruction', () => {
  const work = (over: Record<string, unknown>) => ({ ...makeWork({ id: 'w1', employer: {}, role_title: {} }), ...over })
  const withStore = (over: Partial<ResumeStore>): ResumeStore => ({ ...emptyStore(), ...over })

  it('lets every title be translated while its other column is empty', () => {
    const s = withStore({
      work_experiences: [work({ role_title: { no: 'Løsningsarkitekt' } })],
      projects: [makeProject({ id: 'p1', customer: {}, description: { no: 'Ny skyplattform' } })],
    })
    expect(buildGlossary(s, 'no', 'en').keep).toEqual([])
    expect(glossaryFor(s, 'no', 'en', 'Løsningsarkitekt')).toBeUndefined()
    expect(glossaryFor(s, 'no', 'en', 'Løsningsarkitekt på Ny skyplattform')).toBeUndefined()
  })

  it('still protects an organisation named inside a description', () => {
    const s = withStore({ work_experiences: [work({ employer: { no: 'Statens vegvesen' } })] })
    expect(glossaryFor(s, 'no', 'en', 'Jobbet for Statens vegvesen.')?.keep).toEqual(['Statens vegvesen'])
  })

  it('never lets the field being drafted pin its own text', () => {
    const s = withStore({ work_experiences: [work({ employer: { no: 'Statens vegvesen' } })] })
    expect(glossaryFor(s, 'no', 'en', 'Statens vegvesen')).toBeUndefined()
    s.work_experiences = [work({ employer: { no: 'Statens vegvesen', en: 'Statens vegvesen' } })]
    expect(glossaryFor(s, 'no', 'en', 'Statens vegvesen')).toBeUndefined()
  })

  it('honours the same name written identically on ANOTHER item', () => {
    const s = withStore({
      work_experiences: [work({ employer: { no: 'NAV' } })],
      projects: [makeProject({ id: 'p1', customer: { no: 'NAV', en: 'NAV' } })],
    })
    expect(glossaryFor(s, 'no', 'en', 'NAV')?.keep).toEqual(['NAV'])
  })

  it('counts a registry name as the field being drafted', () => {
    const s = withStore({
      roles: [makeRole({ id: 'r1', name: { no: 'Scrum Master' } })],
      work_experiences: [work({ role_title: { no: 'Scrum Master', en: 'Scrum Master' } })],
    })
    expect(glossaryFor(s, 'no', 'en', 'Scrum Master')?.keep).toEqual(['Scrum Master'])
  })

  it('prefers a translation written elsewhere over the organisation rule', () => {
    const s = withStore({
      work_experiences: [work({ employer: { no: 'Kystverket' } })],
      projects: [makeProject({ id: 'p1', customer: { no: 'Kystverket', en: 'Norwegian Coastal Administration' } })],
    })
    const g = buildGlossary(s, 'no', 'en')
    expect(g.keep).toEqual([])
    expect(g.terms.map((t) => t.to)).toEqual(['Norwegian Coastal Administration'])
  })

  it('names only real, non-prose fields as organisations', () => {
    for (const [section, keys] of Object.entries(ORGANISATION_FIELDS)) {
      for (const key of keys) expect(fieldOf(section, key)?.prose, `${section}.${key}`).toBe(false)
    }
  })
})

describe('the ATS prompt names the CV language in words', () => {
  it('never as a bare code', () => {
    const prompt = buildAtsPrompt({ terms: [] } as never, 'CV', 'Posting', 'se')
    expect(prompt).toContain('written in Swedish (svenska)')
    expect(prompt).not.toContain('"se"')
  })
})
