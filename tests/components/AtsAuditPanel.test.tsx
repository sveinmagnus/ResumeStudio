/**
 * @vitest-environment jsdom
 *
 * The keyword check's two passes as a person meets them. The first has to say
 * something useful with no model at all; the second has to say THAT it ran,
 * where the button is — its verdicts land on rows of a list that can be sixty
 * long, and a finished run that changed nothing in view was reported as a
 * button that does nothing.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AtsAuditPanel } from '../../src/components/ui/AtsAuditPanel'
import { useStore } from '../../src/store/useStore'
import { useAdvisors } from '../../src/store/useAdvisors'
import { resetStore } from '../helpers/store-reset'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { setSkillTaxonomyForTest } from '../../src/lib/skills/skillTaxonomy'
import { buildViewSections } from '../../src/lib/views/viewSectionPlan'
import { api } from '../../src/lib/sync/api'
import { emptyStore, makeProject, makeResume, makeView } from '../fixtures'
import type { ResumeView } from '../../shared/types'

const POSTING = 'We run Kubernetes in production. Our teams also write Fortran and maintain COBOL every Tuesday.'

const view = makeView({ id: 'v1', sections: buildViewSections() }) as ResumeView

beforeEach(() => {
  resetStore()
  localStorage.clear()
  useAdvisors.setState({ runs: {}, reveal: null })
  const data = emptyStore()
  data.resume = makeResume({ full_name: 'Kari Nordmann' })
  data.projects = [makeProject({ id: 'p1', long_description: { en: 'Ran Kubernetes in production, and kept legacy numerical code alive.' } })]
  useStore.setState({ currentResumeId: 'resume-1', data, hasData: true, primaryLocale: 'en', secondaryLocale: null })
  setSkillTaxonomyForTest(['terraform'])
  resetLlmAvailability()
  vi.spyOn(api, 'llmStatus').mockResolvedValue({ configured: false, provider: '', model: '', local: false, highEnd: false })
})

afterEach(() => setSkillTaxonomyForTest(null))

const row = (term: string) => screen.getByText(term, { selector: '.ats-word' }).closest('li')!

function storeReply(equivalences: unknown[]) {
  useAdvisors.setState({
    runs: {
      'resume-1::ats::v1': {
        id: 'ats', resumeId: 'resume-1', scope: 'v1', status: 'done', startedAt: Date.now(),
        raw: JSON.stringify({ equivalences }), input: POSTING, resolved: {}, seen: true,
      },
    },
  })
}

describe('<AtsAuditPanel>', () => {
  it('reports the first pass with no model configured', async () => {
    render(<AtsAuditPanel view={view} onUpdate={() => {}} />)
    await userEvent.type(screen.getByLabelText('Paste the job posting'), POSTING)
    await userEvent.click(screen.getByRole('button', { name: /Check keywords/ }))

    expect(await screen.findByText('Kubernetes', { selector: '.ats-word' })).toBeInTheDocument()
    expect(within(row('Kubernetes')).getByText(/In the export/)).toBeInTheDocument()
    expect(within(row('Fortran')).getByText(/Not in your CV/)).toBeInTheDocument()
    // Sentence openers are not terms.
    expect(screen.queryByText('We', { selector: '.ats-word' })).toBeNull()
    expect(screen.queryByText('Our', { selector: '.ats-word' })).toBeNull()
  })

  it('hands the bundled skill names to the first pass', async () => {
    render(<AtsAuditPanel view={view} onUpdate={() => {}} />)
    await userEvent.type(screen.getByLabelText('Paste the job posting'), 'You will keep our terraform modules tidy and tested.')
    await userEvent.click(screen.getByRole('button', { name: /Check keywords/ }))
    expect(await screen.findByText('terraform', { selector: '.ats-word' })).toBeInTheDocument()
  })

  it('says what the second pass concluded, beside its button', async () => {
    storeReply([
      { term: 'Fortran', verdict: 'covered', quote: 'legacy numerical code' },
      { term: 'COBOL', verdict: 'missing' },
      { term: 'Tuesday', verdict: 'noise', quote: 'tuesday' },
    ])
    render(<AtsAuditPanel view={view} onUpdate={() => {}} />)

    const outcome = await screen.findByText(/Checked 3 term\(s\)/)
    expect(outcome).toHaveAttribute('role', 'status')
    expect(outcome.textContent).toContain('1 said differently, 1 with no equivalent in the document, 1 not a requirement')
    // In the second-pass box, above the list the verdicts are written into.
    expect(outcome.closest('.ats-second')).not.toBeNull()
    const list = screen.getByRole('list')
    expect(outcome.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('marks every judged row, including the ones it found nothing for', async () => {
    storeReply([
      { term: 'Fortran', verdict: 'covered', quote: 'legacy numerical code' },
      { term: 'COBOL', verdict: 'missing' },
      { term: 'Tuesday', verdict: 'noise', quote: 'tuesday' },
    ])
    render(<AtsAuditPanel view={view} onUpdate={() => {}} />)
    await screen.findByText(/Checked 3 term\(s\)/)

    expect(within(row('Fortran')).getByText('said differently')).toBeInTheDocument()
    expect(within(row('Fortran')).getByText('legacy numerical code')).toBeInTheDocument()
    expect(within(row('COBOL')).getByText('no equivalent found')).toBeInTheDocument()
    expect(within(row('Tuesday')).getByText('not a requirement')).toBeInTheDocument()
    // Noise keeps no quote and sinks to the end of the list.
    expect(within(row('Tuesday')).queryByText('tuesday')).toBeNull()
    const words = [...document.querySelectorAll('.ats-word')].map((n) => n.textContent)
    expect(words[words.length - 1]).toBe('Tuesday')
  })

  it('says which verdicts lost their quote, and shows no quote the export lacks', async () => {
    storeReply([{ term: 'Fortran', verdict: 'covered', quote: 'ten years of Fortran at sea' }])
    render(<AtsAuditPanel view={view} onUpdate={() => {}} />)

    const outcome = await screen.findByText(/Checked 3 term\(s\)/)
    expect(outcome.textContent).toContain('1 of the wording gaps was first called covered')
    expect(within(row('Fortran')).getByText('wording gap')).toBeInTheDocument()
    expect(screen.queryByText('ten years of Fortran at sea')).toBeNull()
  })

  it('checks a quote against the export the run was SENT, not the one on screen now', async () => {
    storeReply([{ term: 'Fortran', verdict: 'covered', quote: 'wrote numerical models' }])
    const [[key, run]] = Object.entries(useAdvisors.getState().runs)
    useAdvisors.setState({ runs: { [key]: { ...run, baseline: { locale: 'en', fields: { export: 'He wrote numerical models.' } } } } })
    render(<AtsAuditPanel view={view} onUpdate={() => {}} />)
    await screen.findByText(/Checked 3 term\(s\)/)
    expect(within(row('Fortran')).getByText('wrote numerical models')).toBeInTheDocument()
  })

  it('keeps the outcome line silent until there is something to say', async () => {
    render(<AtsAuditPanel view={view} onUpdate={() => {}} />)
    await userEvent.type(screen.getByLabelText('Paste the job posting'), POSTING)
    await userEvent.click(screen.getByRole('button', { name: /Check keywords/ }))
    await screen.findByText('Fortran', { selector: '.ats-word' })
    const outcome = document.querySelector('.ats-outcome')
    expect(outcome).not.toBeNull()
    expect(outcome!.textContent).toBe('')
  })

  it('includes an excluded item that carries a term, and the row follows', async () => {
    const data = useStore.getState().data
    data.projects = [...data.projects, makeProject({ id: 'p2', long_description: { en: 'Maintained Fortran batch jobs.' } })]
    useStore.setState({ data: { ...data } })
    const onUpdate = vi.fn()
    const excluded = { ...view, excluded_item_ids: ['p2'] }
    const { rerender } = render(<AtsAuditPanel view={excluded} onUpdate={onUpdate} />)
    await userEvent.type(screen.getByLabelText('Paste the job posting'), POSTING)
    await userEvent.click(screen.getByRole('button', { name: /Check keywords/ }))
    await screen.findByText('Fortran', { selector: '.ats-word' })
    expect(within(row('Fortran')).getByText(/Excluded from this view/)).toBeInTheDocument()

    await userEvent.click(within(row('Fortran')).getByRole('button', { name: /^Include / }))
    expect(onUpdate).toHaveBeenCalledWith({ excluded_item_ids: [] })
    // The view editor writes the patch back; the report moves with it, no re-check.
    rerender(<AtsAuditPanel view={{ ...excluded, excluded_item_ids: [] }} onUpdate={onUpdate} />)
    expect(await within(row('Fortran')).findByText(/In the export/)).toBeInTheDocument()
  })

  it('sets a gap aside as not relevant, out of the counts, and puts it back', async () => {
    render(<AtsAuditPanel view={view} onUpdate={() => {}} />)
    await userEvent.type(screen.getByLabelText('Paste the job posting'), POSTING)
    await userEvent.click(screen.getByRole('button', { name: /Check keywords/ }))
    await screen.findByText('COBOL', { selector: '.ats-word' })
    const absentBefore = screen.getByText(/not in your CV$/, { selector: '.ats-chip' }).textContent

    await userEvent.click(screen.getByRole('button', { name: 'Set COBOL aside as not relevant' }))
    expect(screen.getByText(/not in your CV$/, { selector: '.ats-chip' }).textContent).not.toBe(absentBefore)
    expect(screen.getByText('1 set aside')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Set aside/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Put COBOL back on the list' }))
    expect(screen.queryByText('1 set aside')).toBeNull()
  })
})

describe('<AtsAuditPanel> a posting longer than what is read', () => {
  const check = async (text: string) => {
    render(<AtsAuditPanel view={view} onUpdate={() => {}} />)
    fireEvent.change(screen.getByLabelText('Paste the job posting'), { target: { value: text } })
    await userEvent.click(screen.getByRole('button', { name: /Check keywords/ }))
    await screen.findByText('Kubernetes', { selector: '.ats-word' })
  }

  it('says the posting was cut, in a live region', async () => {
    await check(`${POSTING} ${'filler '.repeat(3000)}`)
    expect(screen.getByText(/only the first 20,000 were read/)).toHaveAttribute('role', 'status')
  })

  it('says nothing about a posting read whole', async () => {
    await check(POSTING)
    expect(screen.queryByText(/were read/)).toBeNull()
  })
})
