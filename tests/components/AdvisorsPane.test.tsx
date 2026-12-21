// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, within, act, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useStore } from '../../src/store/useStore'
import { useAdvisors, selectRun } from '../../src/store/useAdvisors'
import { useSidePane } from '../../src/store/useSidePane'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeProject } from '../fixtures'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { api } from '../../src/lib/sync/api'
import { SideDock } from '../../src/components/layout/SideDock'
import { AdvisorsPane } from '../../src/components/editor/AdvisorsPane'
import { AdvisorToast } from '../../src/components/ui/AdvisorToast'
import { findingFixScope } from '../../src/lib/ai/advanced/findingFix'

const RESUME = 'r1'

const REVIEW = JSON.stringify({
  $schema: 'resumestudio-findings/v1',
  findings: [
    { severity: 'high', kind: 'thin', section: 'projects', item_id: 'p1', title: 'Says nothing about the outcome', detail: 'Only a task.' },
    { severity: 'low', kind: 'style', section: 'projects', item_id: 'p2', title: 'Second finding', detail: '' },
  ],
})

function seed() {
  useStore.setState({
    currentResumeId: RESUME,
    data: {
      ...emptyStore(),
      projects: [
        makeProject({ id: 'p1', long_description: { en: 'Worked on billing.' } }),
        makeProject({ id: 'p2', long_description: { en: 'Other text.' } }),
      ],
    },
    hasData: true, primaryLocale: 'en', secondaryLocale: null, activeSection: 'projects',
  })
  resetLlmAvailability()
  vi.spyOn(api, 'llmStatus').mockResolvedValue({
    configured: true, provider: 'anthropic', model: 'claude-opus-4-5', local: false, highEnd: true,
  } as never)
}

async function seedReview() {
  await useAdvisors.getState().start({ id: 'review', resumeId: RESUME }, async () => REVIEW)
}

function renderPane() {
  act(() => useSidePane.getState().show('advisors'))
  return render(<SideDock><AdvisorsPane /></SideDock>)
}

beforeEach(() => {
  resetStore()
  localStorage.clear()
  useAdvisors.setState({ runs: {}, reveal: null })
  useSidePane.setState({ active: null })
  seed()
})
afterEach(() => vi.restoreAllMocks())

describe('the AI advisors pane', () => {
  it('renders the whole-CV advisors in a side pane', async () => {
    renderPane()
    const pane = screen.getByRole('region', { name: 'AI advisors' })
    await waitFor(() => expect(within(pane).getByText('Review my whole CV')).toBeInTheDocument())
  })

  it('keeps a finding marked done on the list, ticked, until it is reopened', async () => {
    await seedReview()
    const user = userEvent.setup()
    renderPane()
    await user.click(await screen.findByRole('button', { name: 'Mark done: Says nothing about the outcome' }))
    expect(screen.getByText('Says nothing about the outcome')).toBeInTheDocument()
    expect(screen.getByText(/1 of 2 done/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Hide done' }))
    expect(screen.queryByText('Says nothing about the outcome')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show done' }))

    await user.click(screen.getByRole('button', { name: 'Reopen: Says nothing about the outcome' }))
    expect(screen.getByRole('button', { name: 'Mark done: Says nothing about the outcome' })).toBeInTheDocument()
  })

  it('applies a suggested fix as one undoable edit and marks the finding done', async () => {
    await seedReview()
    const review = selectRun(useAdvisors.getState().runs, 'review', RESUME)!
    const scope = findingFixScope('review', review.startedAt, 'projects:p1:0')
    await useAdvisors.getState().start({ id: 'fix', resumeId: RESUME, scope }, async () => JSON.stringify({
      edits: [{ section: 'projects', item_id: 'p1', field: 'long_description', proposed: 'Rebuilt billing.', why: 'Verb' }],
      note: 'Add a number if you have one.',
    }))
    const user = userEvent.setup()
    renderPane()

    expect(await screen.findByText('Add a number if you have one.')).toBeInTheDocument()
    expect(screen.getByText('Rebuilt billing.')).toBeInTheDocument()
    const before = useStore.getState().mutationCount
    await user.click(screen.getByRole('checkbox', { name: /description/i }))
    await user.click(screen.getByRole('button', { name: /apply 1 selected/i }))

    expect(useStore.getState().data.projects[0].long_description.en).toBe('Rebuilt billing.')
    expect(useStore.getState().mutationCount).toBe(before + 1)
    expect(selectRun(useAdvisors.getState().runs, 'review', RESUME)!.resolved['projects:p1:0']).toBe('accepted')
  })

  it('offers a fix on each open finding', async () => {
    await useAdvisors.getState().start({ id: 'review', resumeId: RESUME }, async () => REVIEW)
    renderPane()
    expect(await screen.findAllByRole('button', { name: /^Suggest a fix:/ })).toHaveLength(2)
  })

  it('the toast\'s "Show me" opens the pane where you are, without navigating', async () => {
    await seedReview()
    const user = userEvent.setup()
    render(<><AdvisorToast /><SideDock><AdvisorsPane /></SideDock></>)
    await user.click(screen.getByRole('button', { name: /show me/i }))
    expect(useSidePane.getState().active).toBe('advisors')
    expect(useStore.getState().activeSection).toBe('projects')
  })
})
