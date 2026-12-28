/**
 * @vitest-environment jsdom
 *
 * jsdom: the shown text is flattened from rich text (DOMParser).
 *
 * A quote is the only thing between "found in your CV" and "made up", so each
 * advisor that asks for one checks it against what the model was SHOWN.
 */
import { describe, it, expect } from 'vitest'
import { buildMiningPrompt, miningBaseline, validateMining } from '../../../../src/lib/ai/advanced/achievementMining'
import { buildJobFitPrompt, jobFitBaseline, unfoundQuoteNote, validateJobFit } from '../../../../src/lib/ai/advanced/jobFit'
import { unfoundQuoteNote as atsNote, validateAtsResponse } from '../../../../src/lib/ai/advanced/atsAudit'
import { validateFindings } from '../../../../src/lib/ai/advanced/assistFindings'
import { emptyStore, makeProject, makeProjectSkill, makeSpokenLanguage, makeWork } from '../../../fixtures'
import type { ResumeStore } from '../../../../shared/types'

const store = (): ResumeStore => ({
  ...emptyStore(),
  projects: [
    makeProject({
      id: 'p1', customer: { en: 'Acme' }, skills: [makeProjectSkill({ name: { en: 'Terraform' } })],
      long_description: { en: '<p>Took the platform from weekly to daily releases.</p><p>Ran Docker and Helm.</p>' },
      short_description: { en: 'Release work at pace.' },
      highlights: [{ en: 'Kept uptime above 99.9%' }],
    }),
    makeProject({ id: 'p2', customer: { en: 'Globex' }, long_description: { en: 'Wrote the tender.' } }),
  ],
  work_experiences: [makeWork({ id: 'w1', long_description: { en: 'Led the operations group.' } })],
  spoken_languages: [makeSpokenLanguage({ id: 'l1', name: { en: 'Norwegian' }, level: { en: 'Native' } })],
})

describe('A4 — a proposal stands on a sentence of its own item', () => {
  const mine = (over: Record<string, unknown>, s = store(), baseline?: ReturnType<typeof miningBaseline>) => validateMining({
    achievements: [{ target: 'highlight', section: 'projects', item_id: 'p1', text: 'Daily releases', evidence: 'from weekly to daily releases', ...over }],
  }, s, 'en', baseline)

  it('keeps one whose quote is there', () => {
    expect(mine({})).toMatchObject({ achievements: [{ evidence: 'from weekly to daily releases' }], dropped: [], unfoundQuotes: 0 })
    expect(mine({ evidence: 'Kept uptime above 99.9%' }).achievements).toHaveLength(1)
  })

  it('drops an invented quote, with a note and a count', () => {
    const r = mine({ evidence: 'Cut the hosting bill by 40%.' })
    expect(r.achievements).toEqual([])
    expect(r.dropped).toEqual(['Entry 1 ("Daily releases…") quoted a sentence that is not in that entry.'])
    expect(r.unfoundQuotes).toBe(1)
  })

  it('drops a quote taken from another item, or from a name or a link', () => {
    expect(mine({ evidence: 'Wrote the tender.' }).unfoundQuotes).toBe(1)
    expect(mine({ evidence: 'Acme' }).unfoundQuotes).toBe(1)
    expect(mine({ evidence: 'Terraform' }).unfoundQuotes).toBe(1)
  })

  it('drops a quote from text this pass is never shown', () => {
    expect(mine({ evidence: 'Release work at pace.' }).unfoundQuotes).toBe(1)
    const long = store()
    long.projects[0].long_description = { en: `${'Filler words here. '.repeat(100)}Saved the day.` }
    expect(mine({ evidence: 'Saved the day.' }, long).unfoundQuotes).toBe(1)
  })

  it('checks the whole quote, then caps what it keeps', () => {
    const s = store()
    s.projects[0].long_description = { en: 'word '.repeat(200) }
    const [a] = mine({ evidence: 'word '.repeat(190) }, s).achievements
    expect(a.evidence.length).toBeLessThanOrEqual(600)
  })

  it('reads the text the run was sent: an edit made since does not discard the proposal', () => {
    const s = store()
    const baseline = miningBaseline(s, 'en')
    s.projects[0].long_description = { en: 'Rewritten since.' }
    expect(mine({}, s, baseline).achievements).toHaveLength(1)
    expect(mine({ evidence: 'Rewritten since.' }, s, baseline).achievements).toHaveLength(0)
  })

  it('asks for highlights only where there is a list to put them in', () => {
    const prompt = buildMiningPrompt(store(), 'no', new Date(2026, 11, 28))
    expect(prompt).toContain('ONLY section "projects" has highlights')
    expect(prompt).toContain('Norwegian Bokmål')
    expect(prompt).toContain('Today: 2026-12-28')
  })
})

describe('B1 — proof that can be found', () => {
  const fit = (evidence: unknown[], status = 'evidenced', s = store(), baseline?: ReturnType<typeof jobFitBaseline>) =>
    validateJobFit({ verdict: 'v', requirements: [{ requirement: 'Containers', status, evidence }] }, s, 'en', baseline)
  const cite = (quote: string | undefined, item_id = 'p1', section = 'projects') => ({ section, item_id, quote, note: 'n' })

  it('keeps a row whose quote is in the item, its skills, dates and level included', () => {
    expect(fit([cite('Docker and Helm')]).requirements[0]).toMatchObject({ status: 'evidenced', evidence: [{ quote: 'Docker and Helm' }] })
    expect(fit([cite('Terraform')]).requirements[0].status).toBe('evidenced')
    expect(fit([cite('2022-01 → 2023-06')]).requirements[0].status).toBe('evidenced')
    expect(fit([cite('Native', 'l1', 'spoken_languages')]).requirements[0]).toMatchObject({
      status: 'evidenced', evidence: [{ itemLabel: 'Norwegian' }],
    })
  })

  it('downgrades a row resting on a quote that is not there, and keeps the link', () => {
    const r = fit([cite('ran forty clusters')])
    expect(r.requirements[0]).toMatchObject({ status: 'adjacent', evidence: [{ itemId: 'p1', quote: '' }] })
    expect(r.dropped).toHaveLength(1)
    expect(r.unfoundQuotes).toBe(1)
    expect(unfoundQuoteNote(r)).toMatch(/^1 requirement was moved/)
    expect(unfoundQuoteNote({ unfoundQuotes: 2 })).toMatch(/^2 requirements were moved/)
  })

  it('does not accept another item\'s words', () => {
    expect(fit([cite('Wrote the tender')]).requirements[0].status).toBe('adjacent')
  })

  it('lets one citation that holds carry the row', () => {
    const r = fit([cite('ran forty clusters'), cite('Docker and Helm')])
    expect(r.requirements[0].status).toBe('evidenced')
    expect(r.unfoundQuotes).toBe(0)
    expect(unfoundQuoteNote(r)).toBe('')
  })

  it('checks a quote only where there is one', () => {
    expect(fit([cite(undefined)])).toMatchObject({ requirements: [{ status: 'evidenced' }], dropped: [], unfoundQuotes: 0 })
  })

  it('never moves a row up, and counts only the ones it moved down', () => {
    expect(fit([cite('Docker and Helm')], 'missing').requirements[0].status).toBe('missing')
    expect(fit([cite('ran forty clusters')], 'adjacent').unfoundQuotes).toBe(0)
    expect(fit([cite('Docker', 'ghost')])).toMatchObject({ requirements: [{ status: 'adjacent' }], unfoundQuotes: 0 })
  })

  it('reads the text the run was sent', () => {
    const s = store()
    const baseline = jobFitBaseline(s, 'en')
    s.projects[0].long_description = { en: 'Rewritten since.' }
    expect(fit([cite('Docker and Helm')], 'evidenced', s, baseline).requirements[0].status).toBe('evidenced')
  })

  it('asks for the quote, and shows the languages and the date it asks about', () => {
    const prompt = buildJobFitPrompt(store(), 'en', 'Fluent Norwegian.', new Date(2026, 0, 5))
    expect(prompt).toContain('"quote":"exact words from it"')
    expect(prompt).toContain('## spoken_languages')
    expect(prompt).toContain('Today: 2026-01-05')
  })
})

describe('B4 — covered means the export says it', () => {
  const EXPORT = 'KARI NORDMANN\n\nACME\nRan K8s clusters\nfor a bank.\n\nGLOBEX\nWrote the tender.'
  const judge = (verdict: string, quote: string) =>
    validateAtsResponse({ equivalences: [{ term: 'Kubernetes', verdict, quote, suggestion: 'Name it.' }] }, ['Kubernetes'], EXPORT)

  it('keeps a covered verdict whose quote is in the export, across a line break', () => {
    expect(judge('covered', 'Ran K8s clusters for a bank')).toMatchObject({
      equivalences: [{ verdict: 'covered', quote: 'Ran K8s clusters for a bank' }], dropped: [], unfoundQuotes: 0,
    })
  })

  it('downgrades one whose quote is not, exactly as one with no quote', () => {
    const r = judge('covered', 'Ten years of Kubernetes')
    expect(r.equivalences[0]).toMatchObject({ verdict: 'phrasing', quote: '' })
    expect(r.dropped).toEqual(['"Kubernetes": the wording it quoted is not in the document.'])
    expect(atsNote(r)).toMatch(/^1 of the wording gaps was/)
    expect(atsNote({ unfoundQuotes: 0 })).toBe('')
  })

  it('does not accept a quote elided across two entries', () => {
    expect(judge('covered', 'Ran K8s clusters ... the tender').equivalences[0].verdict).toBe('phrasing')
  })

  it('shows no made-up wording under a verdict that needs none', () => {
    const r = judge('phrasing', 'Ten years of Kubernetes')
    expect(r.equivalences[0]).toMatchObject({ verdict: 'phrasing', quote: '', suggestion: 'Name it.' })
    expect(r.unfoundQuotes).toBe(0)
  })
})

describe('a section shown to the model can be cited back', () => {
  it('resolves a finding about a spoken language', () => {
    const { findings, dropped } = validateFindings(
      { findings: [{ section: 'spoken_languages', item_id: 'l1', title: 'No level for writing' }] }, store(), 'en')
    expect(dropped).toEqual([])
    expect(findings[0]).toMatchObject({ itemId: 'l1', itemLabel: 'Norwegian' })
  })
})
