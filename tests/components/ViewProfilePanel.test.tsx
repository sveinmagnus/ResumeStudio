/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ViewProfilePanel } from '../../src/components/editor/views/ViewProfilePanel'
import { ProfileVariants } from '../../src/components/editor/sections/ProfileVariants'
import { useStore } from '../../src/store/useStore'
import { useAdvisors } from '../../src/store/useAdvisors'
import { resetStore } from '../helpers/store-reset'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { api } from '../../src/lib/sync/api'
import { customizeFrom, setVariantField } from '../../src/lib/views/viewProfile'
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

describe('<ViewProfilePanel>', () => {
  it('customizes the selected profile for the view without touching the master', async () => {
    const onUpdate = vi.fn()
    seed([view()])
    render(<ViewProfilePanel view={view()} onUpdate={onUpdate} />)
    expect(screen.getByLabelText('Profile for this view')).toHaveValue('m:kq1')
    await userEvent.click(screen.getByRole('button', { name: 'Customize for this view' }))
    const patch = onUpdate.mock.calls[0][0]
    expect(patch.profile.source_id).toBe('kq1')
    expect(patch.profile.tag_line).toEqual({ en: 'Cloud architect' })
  })

  it('edits the copy’s bundle and switches profile, dropping a copy of the old one', async () => {
    const onUpdate = vi.fn()
    const v = view({ profile: customizeFrom(kq1) })
    seed([v])
    render(<ViewProfilePanel view={v} onUpdate={onUpdate} />)
    expect(screen.getByText('Customized for this view')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Add a competency to this view'), 'c2')
    expect(onUpdate.mock.calls.at(-1)![0].profile.competency_ids).toEqual(['c1', 'c2'])
    await userEvent.selectOptions(screen.getByLabelText('Profile for this view'), 'm:kq2')
    const last = onUpdate.mock.calls.at(-1)![0]
    expect(last.excluded_item_ids).toContain('kq1')
    expect('profile' in last && last.profile === undefined).toBe(true)
  })

  it('starts from another view’s customized copy', async () => {
    const onUpdate = vi.fn()
    const other = view({ id: 'v2', name: 'Equinor', profile: setVariantField(customizeFrom(kq1), 'tag_line', { en: 'Energy architect' }) })
    seed([view(), other])
    render(<ViewProfilePanel view={view()} onUpdate={onUpdate} />)
    await userEvent.selectOptions(screen.getByLabelText('Profile for this view'), 'v:v2')
    expect(onUpdate.mock.calls[0][0].profile.tag_line).toEqual({ en: 'Energy architect' })
  })

  it('shows what the master changed since, and takes the master’s text on request', async () => {
    const onUpdate = vi.fn()
    const stale = customizeFrom({ ...kq1, tag_line: { en: 'Old tag line' } })
    const v = view({ profile: stale })
    seed([v])
    render(<ViewProfilePanel view={v} onUpdate={onUpdate} />)
    const notice = screen.getByRole('status')
    await userEvent.click(within(notice).getByRole('button', { name: /master’s tag line/i }))
    expect(onUpdate.mock.calls[0][0].profile.tag_line).toEqual({ en: 'Cloud architect' })
  })
})

describe('<ProfileVariants>', () => {
  it('lists the views using a profile and promotes a customized copy', async () => {
    const custom = view({ profile: setVariantField(customizeFrom(kq1), 'tag_line', { en: 'Energy architect' }) })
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
    const custom = view({ profile: setVariantField(customizeFrom(kq1), 'tag_line', { en: 'Energy architect' }) })
    seed([custom])
    render(<ProfileVariants kq={kq1} />)
    await userEvent.click(screen.getByRole('button', { name: 'Copy into this profile…' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Tag line' }))
    await userEvent.click(screen.getByRole('button', { name: 'Copy selected' }))
    await resolveConfirm('confirm')
    expect(useStore.getState().data.key_qualifications[0].tag_line).toEqual({ en: 'Energy architect' })
  })
})
