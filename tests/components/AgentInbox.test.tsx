/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgentInbox } from '../../src/components/ui/AgentInbox'
import { useStore } from '../../src/store/useStore'
import { useAgentInbox } from '../../src/store/useAgentInbox'
import { agentApi, type Changeset } from '../../src/lib/agents/agentApi'
import { resetStore } from '../helpers/store-reset'
import { resolveConfirm } from '../helpers/confirm'
import { emptyStore, makeProject, makePosition, makeRole } from '../fixtures'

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
  // What the server holds when the person decides: the same list, read once
  // more before anything lands. The refresh after it reads the default (empty).
  vi.mocked(agentApi.resumeState).mockResolvedValueOnce({ agents: 'allowed', can_write: canWrite, changesets })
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
    await waitFor(() => expect(resolve).toHaveBeenCalledWith('cs1', { accepted: [0, 1], rejected: [], stale: [] }))
    expect(useStore.getState().mutationCount).toBe(before + 1)
    expect(useStore.getState().data.projects[0].long_description).toEqual({ en: '<p>Built the whole thing.</p>', no: '<p>Bygde det.</p>' })
    expect(useStore.getState().data.projects).toHaveLength(1)
  })

  it('lands nothing from a changeset the agent withdrew since the list was read', async () => {
    // The list on screen is up to a poll old. Accepting a withdrawn changeset
    // would put its text in the resume with nothing recording where it came from.
    seed([pending()])
    vi.mocked(agentApi.resumeState).mockReset().mockResolvedValue({ agents: 'allowed', can_write: true, changesets: [{ ...pending(), status: 'withdrawn' as Changeset['status'] }] })
    const resolve = vi.spyOn(agentApi, 'resolve').mockResolvedValue({})
    const before = useStore.getState().mutationCount
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /Apply 1 selected/ }))
    expect(await screen.findByText(/1 no longer waiting/)).toBeInTheDocument()
    expect(resolve).not.toHaveBeenCalled()
    expect(useStore.getState().mutationCount).toBe(before)
    expect(useStore.getState().data.projects[0].long_description).toEqual({ en: '<p>Built it.</p>' })
  })

  it('takes an accepted change out again when the server will not record it', async () => {
    seed([pending()])
    vi.spyOn(agentApi, 'resolve').mockRejectedValue(new Error('Changeset is withdrawn.'))
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /Apply 1 selected/ }))
    expect(await screen.findByText(/Changeset is withdrawn\. What could not be recorded was taken out of the resume again\./)).toBeInTheDocument()
    expect(useStore.getState().data.projects[0].long_description).toEqual({ en: '<p>Built it.</p>' })
  })

  it('a refused rejection changes nothing and says only what the server said', async () => {
    seed([pending()])
    vi.spyOn(agentApi, 'resolve').mockRejectedValue(new Error('Changeset is withdrawn.'))
    const before = useStore.getState().mutationCount
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Reject all' }))
    expect(await screen.findByText('Changeset is withdrawn.')).toBeInTheDocument()
    expect(useStore.getState().mutationCount).toBe(before)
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
    await waitFor(() => expect(revert).toHaveBeenCalledWith('cs1', { reverted: [0] }))
    expect(useStore.getState().data.projects[0].long_description).toEqual({ en: '<p>Built it.</p>' })
  })

  it('says what a whole revert left alone, and that it stays flagged', async () => {
    const cs = pending()
    const beta = { ...cs.entries[0], label: 'Fill Description (no) — Beta', state: 'applied' as const,
      patches: [{ kind: 'set_text' as const, section: 'projects' as const, itemId: 'p2', field: 'long_description', locale: 'no', before: '', after: '<p>Beta.</p>' }] }
    const applied: Changeset = { ...cs, status: 'applied', entries: [{ ...cs.entries[0], state: 'applied' }, beta] }
    seed([applied])
    const data = useStore.getState().data
    useStore.setState({ data: { ...data, projects: [
      { ...data.projects[0], long_description: { en: '<p>Built it.</p>', no: '<p>Bygde det.</p>' } },
      makeProject({ id: 'p2', long_description: { no: '<p>Beta, edited since.</p>' } }),
    ] } })
    const revert = vi.spyOn(agentApi, 'revert').mockResolvedValue({})
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /Revert all/ }))
    await resolveConfirm('confirm')
    expect(await screen.findByText('Reverted 1; 1 left alone because they were edited since. They stay flagged until you mark them Looks right.')).toBeInTheDocument()
    expect(revert).toHaveBeenCalledWith('cs1', { reverted: [0] })
    expect(useStore.getState().data.projects[1].long_description).toEqual({ no: '<p>Beta, edited since.</p>' })
  })

  it('records nothing when a whole revert could revert nothing', async () => {
    const cs = pending()
    const applied: Changeset = { ...cs, status: 'applied', entries: [{ ...cs.entries[0], state: 'applied' }] }
    seed([applied])
    const data = useStore.getState().data
    useStore.setState({ data: { ...data, projects: [{ ...data.projects[0], long_description: { en: '<p>Built it.</p>', no: '<p>Edited since.</p>' } }] } })
    const revert = vi.spyOn(agentApi, 'revert').mockResolvedValue({})
    const before = useStore.getState().mutationCount
    render(<AgentInbox onClose={() => {}} />)
    const card = screen.getByText('Norwegian + tidy').closest('section')!
    await userEvent.click(within(card).getByRole('button', { name: /Revert/ }))
    await resolveConfirm('confirm')
    expect(await screen.findByText(/^Nothing reverted: everything here was edited since\./)).toBeInTheDocument()
    expect(revert).not.toHaveBeenCalled()
    expect(useStore.getState().mutationCount).toBe(before)
  })

  it('accepts one item whole, leaving another item\u2019s changes from the same call waiting', async () => {
    const cs = pending()
    cs.entries.push({ op: 'set_text', label: 'Fill Description (en) — Beta', why: '', cls: 'add', state: 'pending',
      patches: [{ kind: 'set_text', section: 'projects', itemId: 'p2', field: 'long_description', locale: 'en', before: '', after: '<p>Beta</p>' }] })
    seed([cs])
    const resolve = vi.spyOn(agentApi, 'resolve').mockResolvedValue({})
    render(<AgentInbox onClose={() => {}} />)
    const beta = screen.getByRole('region', { name: /Beta/ })
    await userEvent.click(within(beta).getByRole('button', { name: 'Reject' }))
    await waitFor(() => expect(resolve).toHaveBeenCalledWith('cs1', { accepted: [], rejected: [3], stale: [] }))
  })

  it('accepts or rejects ONE change of an item, leaving the rest waiting', async () => {
    seed([pending()])
    const resolve = vi.spyOn(agentApi, 'resolve').mockResolvedValue({})
    const { unmount } = render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /^Accept: Rewrite Description/ }))
    await waitFor(() => expect(resolve).toHaveBeenCalledWith('cs1', { accepted: [1], rejected: [], stale: [] }))
    expect(useStore.getState().data.projects[0].long_description).toEqual({ en: '<p>Built the whole thing.</p>' })
    unmount()
    seed([pending()])
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /^Reject: Remove projects/ }))
    await waitFor(() => expect(resolve).toHaveBeenLastCalledWith('cs1', { accepted: [], rejected: [2], stale: [] }))
  })

  it('checks or reverts ONE of several additions, and nothing else', async () => {
    const e = pending().entries[0]
    const beta = { ...e, label: 'Fill Description (no) — Beta', patches: [{ ...e.patches[0], itemId: 'p2' }] } as typeof e
    seed([{ ...pending(), status: 'applied', entries: [{ ...e, state: 'applied' }, { ...beta, state: 'applied' }] }])
    const text = { en: '<p>Built it.</p>', no: '<p>Bygde det.</p>' }
    useStore.setState({ data: { ...useStore.getState().data, projects: ['p1', 'p2'].map((id) => makeProject({ id, long_description: text })) } })
    const review = vi.spyOn(agentApi, 'review').mockResolvedValue({})
    const revert = vi.spyOn(agentApi, 'revert').mockResolvedValue({})
    const { unmount } = render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /^Revert: .*Beta/ }))
    await resolveConfirm('confirm')
    await waitFor(() => expect(revert).toHaveBeenCalledWith('cs1', { reverted: [1] }))
    expect(useStore.getState().data.projects.map((p) => p.long_description?.no)).toEqual(['<p>Bygde det.</p>', undefined])
    unmount()
    seed([{ ...pending(), status: 'applied', entries: [{ ...e, state: 'applied' }, { ...beta, state: 'applied' }] }])
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /^Looks right: .*Acme/ }))
    await waitFor(() => expect(review).toHaveBeenCalledWith('cs1', [0]))
  })

  it('asks before accepting everything when that rewrites the person\u2019s text', async () => {
    seed([pending()])
    const resolve = vi.spyOn(agentApi, 'resolve').mockResolvedValue({})
    render(<AgentInbox onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /Accept all/ }))
    await resolveConfirm('cancel')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('a role an agent adds to a position reads as an added role, by name, and accepting it warns about nothing (the reported bug)', async () => {
    const cs: Changeset = { ...pending(), entries: [
      { op: 'set_field', label: 'Set Roles — Lead', why: '', cls: 'replace', state: 'pending',
        patches: [{ kind: 'set_value', section: 'positions', itemId: 'pos1', field: 'role_ids', before: ['r1'], after: ['r1', 'r2'] }] },
    ] }
    seed([cs])
    const data = useStore.getState().data
    useStore.setState({ data: { ...data,
      positions: [makePosition({ id: 'pos1', name: { en: 'Lead' }, role_ids: ['r1'] })],
      roles: [makeRole({ id: 'r1', name: { en: 'Developer' } }), makeRole({ id: 'r2', name: { en: 'Architect' } })] } })
    const resolve = vi.spyOn(agentApi, 'resolve').mockResolvedValue({})
    render(<AgentInbox onClose={() => {}} />)
    expect(screen.getByText('Add roles')).toBeInTheDocument()
    expect(screen.getByText('adds')).toBeInTheDocument()
    expect(screen.getByText('Architect')).toBeInTheDocument()
    expect(screen.queryByText('r2')).not.toBeInTheDocument()
    expect(screen.queryByText(/replaces|rewrite/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Accept all/ }))
    await waitFor(() => expect(resolve).toHaveBeenCalledWith('cs1', { accepted: [0], rejected: [], stale: [] }))
    expect(useStore.getState().data.positions[0].role_ids).toEqual(['r1', 'r2'])
  })

  it('shows an item\u2019s languages together, the primary one first', () => {
    useStore.setState({ primaryLocale: 'no', secondaryLocale: 'en' })
    seed([pending()])
    render(<AgentInbox onClose={() => {}} />)
    const boxes = screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))
    expect(boxes.slice(0, 2)).toEqual(['Apply: Fill Description (no) — Acme', 'Apply: Rewrite Description (en) — Acme'])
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
