/**
 * @vitest-environment jsdom
 *
 * jsdom: the letter prompts embed a CV digest, which flattens rich text.
 */
import { describe, it, expect } from 'vitest'
import { buildLetterAnglesPrompt, buildLetterCritiquePrompt, tidyLetterBody } from '../src/lib/ai/advanced/letterAdvice'
import { buildCoverLetterPrompt } from '../src/lib/export/coverLetter'
import { buildViewSections } from '../src/lib/views/viewSectionPlan'
import { emptyStore, makeKQ, makeProject, makeResume, makeCoverLetter, makeView, makeWork } from './fixtures'
import type { Project, ResumeStore } from '../shared/types'

const makeLetter = makeCoverLetter

describe('the letter prompts carry the application, not just the CV', () => {
  const store = (): ResumeStore => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Ada Lovelace' })
    s.projects = [makeProject({ id: 'p1', customer: { en: 'Acme' }, long_description: { en: '<p>Ran it.</p>' } })]
    return s
  }

  it('names the applicant, the company and the role', () => {
    const prompt = buildLetterCritiquePrompt(store(), makeLetter({
      company: { en: 'Equinor' }, role_applied: { en: 'Platform lead' },
      body: { en: 'The letter body.' },
    }), 'en')
    expect(prompt).toContain('Ada Lovelace')
    expect(prompt).toContain('Equinor')
    expect(prompt).toContain('Platform lead')
    expect(prompt).toContain('The letter body.')
  })

  it('says so plainly when a field the letter needs is empty', () => {
    const s = store()
    s.resume = makeResume({ full_name: '' })
    const prompt = buildLetterAnglesPrompt(s, makeLetter({ company: {}, role_applied: {} }), 'en')
    expect(prompt).toContain('(unnamed)')
    expect(prompt).toContain('(unnamed company)')
  })

  it('says the posting is missing rather than leaving an empty block', () => {
    const prompt = buildLetterAnglesPrompt(store(), makeLetter({ posting: '   ' }), 'en')
    expect(prompt).toMatch(/no posting text/)
  })

  it('asks for at least two angles and never more than the cap', () => {
    const count = (n: number) => {
      const m = /Draft (\d+) GENUINELY DIFFERENT/.exec(buildLetterAnglesPrompt(store(), makeLetter(), 'en', n))
      return Number(m?.[1])
    }
    expect(count(1)).toBe(2)
    expect(count(3)).toBe(3)
    expect(count(99)).toBeLessThan(10)
  })
})

describe('buildLetterCritiquePrompt — a letter with nothing written yet', () => {
  it('does not throw when the letter has no body at all', () => {
    // The panel is reachable before a word is written; reading the body
    // unguarded would break the screen rather than the run.
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Ada Lovelace' })
    const letter = makeCoverLetter({ company: { en: 'Acme' } })
    delete (letter as unknown as Record<string, unknown>).body
    expect(() => buildLetterCritiquePrompt(s, letter, 'en')).not.toThrow()
  })

  it('reads the body of the locale being reviewed', () => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Ada Lovelace' })
    const letter = makeCoverLetter({ body: { en: 'English letter.', no: 'Norsk brev.' } })
    expect(buildLetterCritiquePrompt(s, letter, 'no')).toContain('Norsk brev.')
    expect(buildLetterCritiquePrompt(s, letter, 'no')).not.toContain('English letter.')
  })
})

describe('an anonymised client never reaches the prompt', () => {
  const anonStore = (over: Partial<Project> = {}): ResumeStore => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Kari' })
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'Statnett', no: 'Statnett SF' }, customer_anonymized: { en: 'A grid operator' },
      description: { en: 'Statnett control room' },
      long_description: { en: '<p>Moved Statnetts systems.</p>' }, ...over,
    })]
    s.key_qualifications = [makeKQ({ id: 'kq1', tag_line: { en: 'Statnett specialist' }, summary: { en: '<p>Known from Statnett SF.</p>' } })]
    return s
  }

  it.each([
    ['a view that anonymises every client', 'v1', {}],
    ['a project that anonymises its own, in a view', 'v2', { use_anonymized: true }],
    ['a project that anonymises its own, with no view', null, { use_anonymized: true }],
  ])('for %s', (_what, view_id, over) => {
    const s = anonStore(over)
    s.views = [
      makeView({ id: 'v1', sections: buildViewSections(), force_anonymized: true }),
      makeView({ id: 'v2', sections: buildViewSections() }),
    ]
    for (const build of [buildLetterAnglesPrompt, buildLetterCritiquePrompt, buildCoverLetterPrompt]) {
      const prompt = build(s, makeLetter({ view_id, body: { en: 'My letter.' } }), 'en')
      expect(prompt, build.name).not.toMatch(/statnett/i)
      expect(prompt, build.name).toContain('A grid operator')
    }
  })

  it('leaves a name the document also prints openly, such as an employer', () => {
    const s = anonStore({ use_anonymized: true })
    s.work_experiences = [makeWork({ id: 'w1', employer: { en: 'Statnett' } })]
    expect(buildLetterAnglesPrompt(s, makeLetter(), 'en')).toContain('Statnett')
  })
})

describe('the letter prompts name the language in words', () => {
  it('never as a bare code', () => {
    for (const build of [buildLetterAnglesPrompt, buildCoverLetterPrompt]) {
      const prompt = build(emptyStore(), makeLetter(), 'dk')
      expect(prompt, build.name).toContain('Danish (dansk)')
      expect(prompt, build.name).not.toMatch(/"dk"|in dk\b/)
    }
  })
})

describe('tidyLetterBody', () => {
  it('drops the reasoning, the fence, the greeting and the sign-off', () => {
    expect(tidyLetterBody('<think>Which story?</think>\n```\nDear Kari,\n\nFirst.\n\nSecond.\n\nKind regards,\nAda\n```'))
      .toBe('First.\n\nSecond.')
  })
})
