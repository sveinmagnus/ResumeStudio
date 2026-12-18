/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ViewPackageField, ViewProfilePicker } from '../../src/components/editor/views/ViewProfilePanel'
import { ProfileVariants } from '../../src/components/editor/sections/ProfileVariants'
import { useStore } from '../../src/store/useStore'
import { useAdvisors } from '../../src/store/useAdvisors'
import { resetStore } from '../helpers/store-reset'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { api } from '../../src/lib/sync/api'
import { overrideField } from '../../src/lib/views/viewProfile'
import { resolveConfirm } from '../helpers/confirm'
import { emptyStore, makeKQ, makeKeyCompetency, makeView } from '../fixtures'
import type { ResumeView } from '../../shared/types'

const kq1 = makeKQ({ id: 'kq1', label: { en: 'Architect' }, tag_line: { en: 'Cloud architect' }, competency_ids: ['c1'] })
const kq2 = makeKQ({ id: 'kq2', label: { en: 'Board' }, tag_line: { en: 'Board member' }, competency_ids: [] })

function seed(views: ResumeView[]) {
  useStore.setState({
    currentResumeId: 'r1', hasData: true, primaryLocale: 'en', secondaryLocale: null,
    data: {
      ...emptyStore(), key_qualifications: [kq1, kq2],
      key_competencies: [makeKeyCompetency({ id: 'c1', title: { en: 'Comp one' } }), makeKeyCompetency({ id: 'c2', title: { en: 'Comp two' } })],
      views,
    },
  })
}

const view = (over: Partial<ResumeView> = {}) => makeView({ id: 'v1', name: 'Bid', excluded_item_ids: ['kq2'], ...over }) as ResumeView

beforeEach(() => {
  resetStore()
  localStorage.clear()
  useAdvisors.setState({ runs: {}, reveal: null })
  resetLlmAvailability()
  vi.spyOn(api, 'llmStatus').mockResolvedValue({ configured: false, provider: '', model: '', local: false, highEnd: false })
})

describe('<ViewProfilePicker> and <ViewPackageField>', () => {
  it('shows a part that follows the profile, and makes it the view’s own on request', async () => {
    const onUpdate = vi.fn()
    seed([view()])
    render(<ViewPackageField view={view()} part="tag_line" onUpdate={onUpdate} />)
    expect(screen.getByText('From “Architect”')).toBeInTheDocument()
    expect(screen.getByText('Cloud architect')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Write this view’s own/ }))
    const patch = onUpdate.mock.calls[0][0]
    expect(patch.profile.source_id).toBe('kq1')
    expect(patch.profile.tag_line).toEqual({ en: 'Cloud architect' })
    expect(patch.profile.summary).toBeUndefined()
  })

  it('edits an overridden part, and goes back to the profile’s', async () => {
    const onUpdate = vi.fn()
    const v = view({ profile: overrideField(null, kq1, 'competency_ids', ['c1']) })
    seed([v])
    render(<ViewPackageField view={v} part="competency_ids" onUpdate={onUpdate} />)
    expect(screen.getByText('This view’s own')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Add a competency to this view'), 'c2')
    expect(onUpdate.mock.calls.at(-1)![0].profile.competency_ids).toEqual(['c1', 'c2'])
    await userEvent.click(screen.getByRole('button', { name: /Use the profile’s/ }))
    expect(onUpdate.mock.calls.at(-1)![0].profile).toBeUndefined()
  })

  it('switching profile carries the view’s own parts along', async () => {
    const onUpdate = vi.fn()
    const v = view({ profile: overrideField(null, kq1, 'tag_line', { en: 'Energy architect' }) })
    seed([v])
    render(<ViewProfilePicker view={v} onUpdate={onUpdate} />)
    expect(screen.getByLabelText('Profile this view presents')).toHaveValue('m:kq1')
    await userEvent.selectOptions(screen.getByLabelText('Profile this view presents'), 'm:kq2')
    const last = onUpdate.mock.calls.at(-1)![0]
    expect(last.excluded_item_ids).toContain('kq1')
    expect(last.profile.source_id).toBe('kq2')
    expect(last.profile.tag_line).toEqual({ en: 'Energy architect' })
  })

  it('starts from another view’s version', async () => {
    const onUpdate = vi.fn()
    const other = view({ id: 'v2', name: 'Equinor', profile: overrideField(null, kq1, 'tag_line', { en: 'Energy architect' }) })
    seed([view(), other])
    render(<ViewProfilePicker view={view()} onUpdate={onUpdate} />)
    await userEvent.selectOptions(screen.getByLabelText('Profile this view presents'), 'v:v2')
    expect(onUpdate.mock.calls[0][0].profile.tag_line).toEqual({ en: 'Energy architect' })
  })

  it('says when the profile changed a part since the view wrote its own, and takes the profile’s on request', async () => {
    const onUpdate = vi.fn()
    const stale = overrideField(null, { ...kq1, tag_line: { en: 'Old title' } }, 'tag_line', { en: 'Mine' })
    const v = view({ profile: stale })
    seed([v])
    render(<ViewPackageField view={v} part="tag_line" onUpdate={onUpdate} />)
    const notice = screen.getByRole('status')
    expect(notice).toHaveTextContent('has changed its title')
    await userEvent.click(within(notice).getByRole('button', { name: 'Use the profile’s' }))
    expect(onUpdate.mock.calls[0][0].profile).toBeUndefined()
  })

  it('with no profile, title is the view’s own and description points to the Profiles page', () => {
    useStore.setState({ currentResumeId: 'r1', hasData: true, primaryLocale: 'en', secondaryLocale: null, data: { ...emptyStore(), views: [view()] } })
    const { unmount } = render(<ViewPackageField view={view()} part="tag_line" onUpdate={vi.fn()} />)
    expect(screen.getByLabelText(/^Title \(this view\)/)).toBeInTheDocument()
    unmount()
    render(<ViewPackageField view={view()} part="summary" onUpdate={vi.fn()} />)
    expect(screen.getByText(/Comes from a profile/)).toBeInTheDocument()
  })
})

describe('<ProfileVariants>', () => {
  it('lists the views using a profile and promotes a customized copy', async () => {
    const custom = view({ profile: overrideField(null, kq1, 'tag_line', { en: 'Energy architect' }) })
    seed([custom, view({ id: 'v3', name: 'Plain' })])
    render(<ProfileVariants kq={kq1} />)
    expect(screen.getByText('customized')).toBeInTheDocument()
    expect(screen.getByText('as written')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Make a new profile from it' }))
    await resolveConfirm('confirm')
    const kqs = useStore.getState().data.key_qualifications
    expect(kqs).toHaveLength(3)
    expect(kqs[2].tag_line).toEqual({ en: 'Energy architect' })
  })

  it('copies chosen fields back into the profile', async () => {
    const custom = view({ profile: overrideField(null, kq1, 'tag_line', { en: 'Energy architect' }) })
    seed([custom])
    render(<ProfileVariants kq={kq1} />)
    await userEvent.click(screen.getByRole('button', { name: 'Copy into this profile…' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Title' }))
    await userEvent.click(screen.getByRole('button', { name: 'Copy selected' }))
    await resolveConfirm('confirm')
    expect(useStore.getState().data.key_qualifications[0].tag_line).toEqual({ en: 'Energy architect' })
  })
})
