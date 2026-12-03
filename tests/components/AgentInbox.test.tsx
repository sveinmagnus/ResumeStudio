/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgentInbox } from '../../src/components/ui/AgentInbox'
import { useStore } from '../../src/store/useStore'
import { useAgentInbox } from '../../src/store/useAgentInbox'
import { agentApi, type Changeset } from '../../src/lib/agentApi'
import { resetStore } from '../helpers/store-reset'
import { resolveConfirm } from '../helpers/confirm'
import { emptyStore, makeProject } from '../fixtures'

function pending(): Changeset {
  return {
    id: 'cs1', resume_id: 'r1', token_id: 't', token_name: 'Claude Code', summary: 'Norwegian + tidy', status: 'pending',
    created_at: new Date().toISOString(), resolved_at: null, resolved_by: null, reviewed_at: null,
    entries: [
      { op: 'set_text', label: 'Fill Description (no) — Acme', why: 'Was missing', cls: 'add', state: 'pending',
        patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'no', before: '', after: '<p>Bygde det.</p>' }] },
      { op: 'set_text', label: 'Rewrite Description (en) — Acme', why: 'Tighter', cls: 'replace', state: 'pending',
        patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before: '<p>Built it.</p>', after: '<p>Built the whole thing.</p>' }] },
      { op: 'remove_item', label: 'Remove projects: Acme', why: 'Looks duplicated', cls: 'replace', state: 'pending',
        patches: [{ kind: 'remove_item', section: 'projects', itemId: 'p1', before: { id: 'p1' } }] },
    ],
  }
}

function seed(changesets: Changeset[], canWrite = true) {
  const data = emptyStore()
  data.projects = [makeProject({ id: 'p1', long_description: { en: '<p>Built it.</p>' } })]
  useStore.setState({ data })
  useAgentInbox.setState({
    resumeId: 'r1', enabled: true,
    state: { agents: 'allowed', can_write: canWrite, changesets },
    attention: changesets.length, unreviewed: new Set(),
  })
}

describe('<AgentInbox>', () => {
  beforeEach(() => {
    resetStore()
    vi.spyOn(agentApi, 'resumeState').mockResolvedValue({ agents: 'allowed', can_write: true, changesets: [] })
  })
  afterEach(() => { vi.restoreAllMocks(); useAgentInbox.getState().reset() })

  it('pre-ticks additions only — a rewrite or removal is never accepted by default', () => {
    seed([pending()])
    render(<AgentInbox onClose={() => {}} />)
    expect(screen.getByRole('checkbox', { name: /Apply: Fill Description/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Apply: Rewrite Description/ })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Apply: Remove projects/ })).not.toBeChecked()
    expect(screen.getByText('Looks duplicated')).toBeInTheDocument()
  })

  it('applies the ticked entries as ONE store mutation and records the decision', async () => {
    seed([pending()])
    const resolve = vi.spyOn(agentApi, 'resolve').mockResolvedValue({})
    const before = useStore.getState().mutationCount
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('checkbox', { name: /Apply: Rewrite Description/ }))
    await userEvent.click(screen.getByRole('button', { name: /Apply 2 selected/ }))
    await waitFor(() => expect(resolve).toHaveBeenCalledWith('cs1', { accepted: [0, 1], rejected: [2], stale: [] }))
    expect(useStore.getState().mutationCount).toBe(before + 1)
    expect(useStore.getState().data.projects[0].long_description).toEqual({ en: '<p>Built the whole thing.</p>', no: '<p>Bygde det.</p>' })
    expect(useStore.getState().data.projects).toHaveLength(1)
  })

  it('rejects all without touching the resume', async () => {
    seed([pending()])
    const resolve = vi.spyOn(agentApi, 'resolve').mockResolvedValue({})
    const before = useStore.getState().mutationCount
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Reject all' }))
    await waitFor(() => expect(resolve).toHaveBeenCalledWith('cs1', { accepted: [], rejected: [0, 1, 2], stale: [] }))
    expect(useStore.getState().mutationCount).toBe(before)
  })

  it('reverts an applied, unreviewed changeset after confirmation', async () => {
    const cs = pending()
    const applied: Changeset = { ...cs, status: 'applied', entries: [{ ...cs.entries[0], state: 'applied' }] }
    seed([applied])
    const data = useStore.getState().data
    useStore.setState({ data: { ...data, projects: [{ ...data.projects[0], long_description: { en: '<p>Built it.</p>', no: '<p>Bygde det.</p>' } }] } })
    const revert = vi.spyOn(agentApi, 'revert').mockResolvedValue({})
    render(<AgentInbox onClose={() => {}} />)
    const card = screen.getByText('Norwegian + tidy').closest('section')!
    await userEvent.click(within(card).getByRole('button', { name: /Revert/ }))
    await resolveConfirm('confirm')
    await waitFor(() => expect(revert).toHaveBeenCalledWith('cs1', { reverted: [0], stale: [] }))
    expect(useStore.getState().data.projects[0].long_description).toEqual({ en: '<p>Built it.</p>' })
  })

  it('offers no decisions on a resume the person may only read', () => {
    seed([pending()], false)
    render(<AgentInbox onClose={() => {}} />)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Apply/ })).not.toBeInTheDocument()
  })

  it('lets the owner refuse agents on this resume', async () => {
    seed([])
    const set = vi.spyOn(agentApi, 'setResumeAccess').mockResolvedValue({})
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Refuse agents here' }))
    await waitFor(() => expect(set).toHaveBeenCalledWith('r1', 'blocked'))
  })
})
