/**
 * @vitest-environment jsdom
 *
 * The view editor's two posting assists as a person meets them: opened from the
 * toolbar, decided row by row, and never writing before Apply.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ViewAssistButtons, ViewAssistPanes } from '../../src/components/editor/views/ViewAssistPanes'
import { AdvisorToast } from '../../src/components/ui/AdvisorToast'
import { SideDock } from '../../src/components/layout/SideDock'
import { useStore } from '../../src/store/useStore'
import { useSidePane } from '../../src/store/useSidePane'
import { useAdvisors, type AdvisorId } from '../../src/store/useAdvisors'
import { resetStore } from '../helpers/store-reset'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { buildViewSections } from '../../src/lib/views/viewSectionPlan'
import { TAILOR_SCHEMA } from '../../src/lib/ai/viewTailor'
import { api } from '../../src/lib/sync/api'
import * as download from '../../src/lib/core/download'
import { emptyStore, makeProject, makeResume, makeView, makeWork } from '../fixtures'
import type { ResumeView } from '../../shared/types'

const POSTING = 'We need someone who has moved a payment platform to the cloud.'

function Host() {
  const view = useStore((s) => s.data.views[0])
  const updateItem = useStore((s) => s.updateItem)
  return (
    <>
      <SideDock />
      <ViewAssistButtons />
      <ViewAssistPanes view={view} locale="en" onUpdate={(patch) => updateItem('views', view.id, patch)} />
    </>
  )
}
const live = (): ResumeView => useStore.getState().data.views[0]

function storeRun(id: AdvisorId, reply: unknown, over: Record<string, unknown> = {}) {
  useAdvisors.setState({
    runs: {
      [`r1::${id}::v1`]: {
        id, resumeId: 'r1', scope: 'v1', status: 'done', startedAt: Date.now(), input: POSTING,
        baseline: { locale: 'en', fields: {} }, raw: JSON.stringify(reply), resolved: {}, seen: true, ...over,
      },
    },
  })
}

beforeEach(() => {
  resetStore()
  localStorage.clear()
  useAdvisors.setState({ runs: {}, reveal: null })
  useSidePane.setState({ active: null })
  resetLlmAvailability()
  vi.spyOn(api, 'llmStatus').mockResolvedValue({ configured: false, provider: '', model: '', local: false, highEnd: false })
  const data = emptyStore()
  data.resume = makeResume({ full_name: 'Kari Nordmann' })
  data.projects = [
    makeProject({ id: 'p1', customer: { en: 'Acme' }, long_description: { en: '<p>Cut costs by 40%.</p>' } }),
    makeProject({ id: 'p2', customer: { en: 'Beta' } }),
  ]
  data.work_experiences = [makeWork({ id: 'w1', employer: { en: 'BigCo' } })]
  data.views = [makeView({ id: 'v1', name: 'Board CV', excluded_item_ids: ['p2'], sections: buildViewSections() }) as ResumeView]
  useStore.setState({ currentResumeId: 'r1', data, hasData: true, primaryLocale: 'en', secondaryLocale: null })
})
afterEach(() => vi.restoreAllMocks())

describe('Re-tailor', () => {
  const REPLY = {
    $schema: TAILOR_SCHEMA, include_item_ids: ['p2', 'invented'], exclude_item_ids: ['w1'],
    section_detail: { educations: 'off' }, reasons: { p2: 'They ask for payments.' }, gaps: ['Cloud certification'],
  }
  const openPane = async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'Re-tailor' }))
    return screen.findByRole('region', { name: 'Re-tailor' })
  }

  it('shows each change with its reason and the choice it reverses, none of them ticked or made', async () => {
    storeRun('retailor', REPLY)
    const before = useStore.getState().data
    const pane = await openPane()
    const row = (await within(pane).findByText(/Add Beta/)).closest('li')!
    expect(within(row).getByText('They ask for payments.')).toBeInTheDocument()
    expect(within(row).getByText(/You excluded this from the view/)).toBeInTheDocument()
    expect(within(pane).getByText('Cloud certification')).toBeInTheDocument()
    expect(within(pane).getByText('1 suggestion in the reply ignored')).toBeInTheDocument()
    for (const box of within(pane).getAllByRole('checkbox')) expect(box).not.toBeChecked()
    expect(within(pane).getByRole('button', { name: /^Apply/ })).toBeDisabled()
    expect(useStore.getState().data).toBe(before)
  })

  it('applies the ticked changes as one change to the view, and leaves the others to decide', async () => {
    storeRun('retailor', REPLY)
    const pane = await openPane()
    await userEvent.click(await within(pane).findByRole('checkbox', { name: /Add Beta/ }))
    await userEvent.click(within(pane).getByRole('checkbox', { name: /Education: Full to Off/ }))
    const before = useStore.getState().mutationCount
    await userEvent.click(within(pane).getByRole('button', { name: 'Apply 2 ticked' }))
    expect(useStore.getState().mutationCount).toBe(before + 1)
    expect(live().excluded_item_ids).toEqual([])
    expect(live().sections.find((s) => s.key === 'educations')?.detail).toBe('off')
    expect(within(pane).getAllByRole('checkbox')).toHaveLength(1)
    expect(within(pane).getByText(/Applied 2 changes/)).toHaveAttribute('role', 'status')
  })

  it('takes a row off the list when the same change is made by hand', async () => {
    storeRun('retailor', REPLY)
    const pane = await openPane()
    await within(pane).findByText(/Add Beta/)
    act(() => useStore.getState().updateItem('views', 'v1', { excluded_item_ids: [] }))
    expect(within(pane).queryByText(/Add Beta/)).toBeNull()
  })

  it('keeps the posting and the ticks when the pane is closed', async () => {
    storeRun('retailor', REPLY)
    const pane = await openPane()
    await userEvent.click(await within(pane).findByRole('checkbox', { name: /Add Beta/ }))
    await userEvent.click(within(pane).getByRole('button', { name: 'Close re-tailor' }))
    await userEvent.click(screen.getByRole('button', { name: 'Re-tailor' }))
    expect(within(pane).getByLabelText('Paste the job posting')).toHaveValue(POSTING)
    expect(within(pane).getByRole('checkbox', { name: /Add Beta/ })).toBeChecked()
  })
})

describe('Interview brief', () => {
  const REPLY = {
    claims: [
      { section: 'projects', item_id: 'p1', claim: 'Cut costs by 40%', questions: ['40% of what?'], have_ready: ['The budget'], unsupported: true, why: 'No baseline given.' },
      { section: 'projects', item_id: 'p2', claim: 'Beta', questions: ['?'] },
    ],
  }
  const openPane = async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'Interview brief' }))
    return screen.findByRole('region', { name: 'Interview brief' })
  }

  it('lists what to be ready for, flags what nothing backs up, and drops what is not in the view', async () => {
    storeRun('brief', REPLY)
    const before = useStore.getState().data
    const pane = await openPane()
    expect(await within(pane).findByText('40% of what?')).toBeInTheDocument()
    expect(within(pane).getByText('The budget')).toBeInTheDocument()
    expect(within(pane).getByText(/Nothing in the document backs this up\. No baseline given\./)).toBeInTheDocument()
    expect(within(pane).getByText('1 entry in the reply ignored')).toBeInTheDocument()
    expect(useStore.getState().data).toBe(before)
  })

  it('has no Run without a high-end model, and still offers the prompt', async () => {
    const pane = await openPane()
    expect(await within(pane).findByRole('button', { name: /Copy prompt/ })).toBeDisabled()
    expect(within(pane).queryByRole('button', { name: 'Prepare the brief' })).toBeNull()
    await userEvent.type(within(pane).getByLabelText('Paste the job posting'), POSTING)
    expect(within(pane).getByRole('button', { name: /Copy prompt/ })).toBeEnabled()
  })

  it('keeps the posting with a pasted reply', async () => {
    const pane = await openPane()
    await userEvent.type(await within(pane).findByLabelText('Paste the job posting'), POSTING)
    await userEvent.click(within(pane).getByLabelText('The AI reply'))
    await userEvent.paste(JSON.stringify(REPLY))
    await userEvent.click(within(pane).getByRole('button', { name: 'Use this reply' }))
    expect(await within(pane).findByText('40% of what?')).toBeInTheDocument()
    expect(useAdvisors.getState().runs['r1::brief::v1']).toMatchObject({ input: POSTING, baseline: { locale: 'en' } })
  })

  it('downloads as Markdown under the view’s name', async () => {
    const save = vi.spyOn(download, 'downloadText').mockImplementation(() => {})
    storeRun('brief', REPLY)
    const pane = await openPane()
    await userEvent.click(await within(pane).findByRole('button', { name: 'Markdown' }))
    expect(save).toHaveBeenCalledWith(expect.stringContaining('# Interview brief: Board CV'), 'Kari_Nordmann_Board_CV_interview_brief.md', expect.stringContaining('markdown'))
  })

  it('opens from the notice’s Show me', async () => {
    storeRun('brief', REPLY, { seen: false })
    render(<><Host /><AdvisorToast /></>)
    await userEvent.click(screen.getByRole('button', { name: /Show me/ }))
    expect(await screen.findByRole('region', { name: 'Interview brief' })).toBeInTheDocument()
    expect(useStore.getState().activeViewId).toBe('v1')
  })
})
