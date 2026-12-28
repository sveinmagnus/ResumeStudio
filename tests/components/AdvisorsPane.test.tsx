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
import { rewriteBaseline } from '../../src/lib/ai/advanced/assistProposals'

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

const takeBaseline = () => rewriteBaseline(useStore.getState().data, 'en')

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
    await useAdvisors.getState().start({ id: 'fix', resumeId: RESUME, scope, takeBaseline }, async () => JSON.stringify({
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

    expect(useStore.getState().data.projects[0].long_description.en).toBe('<p>Rebuilt billing.</p>')
    expect(useStore.getState().mutationCount).toBe(before + 1)
    expect(selectRun(useAdvisors.getState().runs, 'review', RESUME)!.resolved['projects:p1:0']).toBe('accepted')
  })

  const describeAll = (ids: string[]) => JSON.stringify({ edits: ids.map((id) => (
    { section: 'projects', item_id: id, field: 'long_description', proposed: `Rewrite of ${id}.`, why: '' })) })
  const replyWith = (reply: string) => vi.spyOn(api, 'llmComplete').mockResolvedValue(reply)
  /** A model on this machine, so Run sends without the remote-provider question. */
  const localModel = () => vi.spyOn(api, 'llmStatus').mockResolvedValue({
    configured: true, provider: 'ollama', model: 'llama3.3:70b', local: true, highEnd: true,
  } as never)
  const writeInto = (id: string, text: string) =>
    act(() => useStore.getState().updateItem('projects', id, { long_description: { en: text } }))
  const textOf = (id: string) =>
    useStore.getState().data.projects.find((p) => p.id === id)!.long_description.en

  it('never overwrites a field edited since the run, however often the reply is read again', async () => {
    localModel()
    const user = userEvent.setup()
    const pane = renderPane()
    replyWith(describeAll(['p1', 'p2']))
    await user.click(await screen.findByRole('button', { name: 'Check my writing' }))
    await screen.findByText('Rewrite of p2.')

    writeInto('p2', '<p>My own newer words.</p>')
    // Applying one re-reads the reply, and so does leaving the pane and coming back.
    await user.click(screen.getAllByRole('checkbox', { name: /description/i })[0])
    await user.click(screen.getByRole('button', { name: /apply 1 selected/i }))
    expect(textOf('p1')).toBe('<p>Rewrite of p1.</p>')
    pane.unmount()
    renderPane()

    await user.click(await screen.findByRole('checkbox', { name: /description/i }))
    await user.click(screen.getByRole('button', { name: /apply 1 selected/i }))
    expect(textOf('p2')).toBe('<p>My own newer words.</p>')
    expect(screen.getByText(/skipped 1/i)).toBeInTheDocument()
  })

  it('applies a rewrite to the language it was written for after the primary one is switched', async () => {
    localModel()
    const user = userEvent.setup()
    act(() => useStore.getState().updateItem('projects', 'p1', {
      long_description: { en: 'Worked on billing.', no: 'Jobbet med faktura.' },
    }))
    const pane = renderPane()
    replyWith(describeAll(['p1']))
    await user.click(await screen.findByRole('button', { name: 'Check my writing' }))
    await screen.findByText('Rewrite of p1.')

    act(() => useStore.setState({ primaryLocale: 'no' }))
    pane.unmount()
    renderPane()
    await user.click(await screen.findByRole('checkbox', { name: /description/i }))
    await user.click(screen.getByRole('button', { name: /apply 1 selected/i }))
    expect(useStore.getState().data.projects[0].long_description)
      .toEqual({ en: '<p>Rewrite of p1.</p>', no: 'Jobbet med faktura.' })
  })

  it('warns where a rewrite would flatten bold or lists, and only there', async () => {
    writeInto('p1', '<ul><li>Billing</li><li>Payroll</li></ul>')
    writeInto('p2', '<p>One.</p><p>Two.</p>')
    await useAdvisors.getState().start({ id: 'voice', resumeId: RESUME, takeBaseline }, async () => describeAll(['p1', 'p2']))
    renderPane()
    await screen.findByText('Rewrite of p1.')
    expect(screen.getAllByText(/Applying replaces it with plain paragraphs/)).toHaveLength(1)
  })

  it('asks for a new run when a stored one does not say what it was written for', async () => {
    await useAdvisors.getState().start({ id: 'voice', resumeId: RESUME }, async () => describeAll(['p1']))
    renderPane()
    expect(await screen.findByText(/Run it again/)).toHaveAttribute('role', 'alert')
    expect(screen.queryByText('Rewrite of p1.')).not.toBeInTheDocument()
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
