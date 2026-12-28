/**
 * @vitest-environment jsdom
 *
 * "Fill a language" from the button to the CV: nothing is written before the
 * person applies, what they ticked and typed survives closing the dialog, and
 * one undo step covers the batch.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FillLanguageButton } from '../../src/components/editor/FillLanguageButton'
import { useStore } from '../../src/store/useStore'
import { useAdvisors, selectRun } from '../../src/store/useAdvisors'
import { useFillProgress } from '../../src/store/useFillLanguage'
import { resetStore } from '../helpers/store-reset'
import { resetTranslationAvailability } from '../../src/lib/ai/translateClient'
import { onOpenSettings } from '../../src/lib/core/settingsBus'
import { api } from '../../src/lib/sync/api'
import { emptyStore, makeProject, makeResume } from '../fixtures'

const project = () => useStore.getState().data.projects[0]
const run = () => selectRun(useAdvisors.getState().runs, 'fill', 'r1', 'no')

beforeEach(() => {
  resetStore()
  localStorage.clear()
  useAdvisors.setState({ runs: {}, reveal: null })
  useFillProgress.setState({ runs: {} })
  resetTranslationAvailability()
  const data = emptyStore()
  data.resume = makeResume()
  data.projects = [makeProject({ id: 'p1', description: { en: 'Billing' }, long_description: { en: '<p>One.</p><p>Two.</p>' } })]
  useStore.setState({ currentResumeId: 'r1', data, hasData: true, primaryLocale: 'en', secondaryLocale: 'no' })
  vi.spyOn(api, 'translateStatus').mockResolvedValue(true)
  vi.spyOn(api, 'translate').mockImplementation(async (t) => `no:${t}`)
})
afterEach(() => vi.restoreAllMocks())

let closePage = () => {}
async function open() {
  closePage = render(<FillLanguageButton />).unmount
  await userEvent.click(screen.getByRole('button', { name: /Fill a language|Review the drafts|Drafting/ }))
  return screen.findByRole('dialog', { name: 'Fill a language' })
}
async function drafted() {
  const dialog = await open()
  await userEvent.click(await within(dialog).findByRole('button', { name: 'Draft 2 fields' }))
  await within(dialog).findByRole('button', { name: /Tick all/ })
  return dialog
}

describe('Fill a language', () => {
  it('drafts into the language that lacks text, and writes nothing until told', async () => {
    const before = useStore.getState().data
    const dialog = await drafted()
    expect(within(dialog).getByLabelText('Into')).toHaveValue('no')
    expect(within(dialog).getByLabelText(/Draft for Acme, Project name/)).toHaveValue('no:Billing')
    expect(within(dialog).getByLabelText(/Draft for Acme, Description/)).toHaveAttribute('lang', 'no')
    expect(within(dialog).getAllByRole('checkbox').some((c) => (c as HTMLInputElement).checked)).toBe(false)
    expect(within(dialog).getByRole('button', { name: /^Use/ })).toBeDisabled()
    expect(useStore.getState().data).toBe(before)
  })

  it('applies the ticked drafts as one change, and leaves the rest', async () => {
    const dialog = await drafted()
    const before = useStore.getState().mutationCount
    await userEvent.click(within(dialog).getByRole('button', { name: /Tick all/ }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Project name/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use 1 ticked' }))
    expect(project().long_description.no).toBe('<p>no:One.</p><p>no:Two.</p>')
    expect(project().description.no).toBeUndefined()
    expect(useStore.getState().mutationCount).toBe(before + 1)
    expect(within(dialog).getByText(/Filled 1 field\./)).toHaveAttribute('role', 'status')
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1)
  })

  it('writes several drafts in one change', async () => {
    const dialog = await drafted()
    const before = useStore.getState().mutationCount
    await userEvent.click(within(dialog).getByRole('button', { name: /Tick all/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use 2 ticked' }))
    expect(project().description.no).toBe('no:Billing')
    expect(useStore.getState().mutationCount).toBe(before + 1)
    expect(within(dialog).getByText(/Nothing is missing in Norsk/)).toBeInTheDocument()
    expect(run()).toBeUndefined()
  })

  it('keeps edits and ticks across closing the dialog, in the stored run too', async () => {
    let dialog = await drafted()
    await userEvent.type(within(dialog).getByLabelText(/Project name/, { selector: 'textarea' }), ' og mer')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Description/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    closePage()
    expect(localStorage.getItem('rs-advisor-runs-v1')).toContain('no:Billing og mer')

    dialog = await open()
    expect(within(dialog).getByLabelText(/Project name/, { selector: 'textarea' })).toHaveValue('no:Billing og mer')
    expect(within(dialog).getByRole('button', { name: 'Use 2 ticked' })).toBeEnabled()
  })

  it('keeps an edit when Esc closes the dialog from inside the box', async () => {
    const dialog = await drafted()
    await userEvent.type(within(dialog).getByLabelText(/Project name/, { selector: 'textarea' }), '!{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(run()?.raw).toContain('no:Billing!')
  })

  it('will not apply over text written since', async () => {
    const dialog = await drafted()
    await userEvent.click(within(dialog).getByRole('button', { name: /Tick all/ }))
    act(() => useStore.getState().updateItem('projects', 'p1', { description: { en: 'Billing', no: 'Min egen' } }))
    expect(within(dialog).getByText(/has text now/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use 1 ticked' }))
    expect(project().description.no).toBe('Min egen')
    expect(project().long_description.no).toBeTruthy()
  })

  it('shows progress, and Cancel keeps what was drafted', async () => {
    let release = () => {}
    vi.mocked(api.translate).mockImplementation((t) => (t === 'Billing' ? Promise.resolve('Fakturering')
      : new Promise((r) => { release = () => r('sent') })))
    const dialog = await open()
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Draft 2 fields' }))
    await within(dialog).findByText('1 of 2')
    expect(within(dialog).getByText('Drafting, 50 percent done.')).toHaveAttribute('role', 'status')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await act(async () => release())
    expect(await within(dialog).findByText(/You stopped the run/)).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/Project name/, { selector: 'textarea' })).toHaveValue('Fakturering')
    // "One." was in flight; "Two." was never asked for, so the field is not half a draft.
    expect(vi.mocked(api.translate).mock.calls.map((c) => c[0])).not.toContain('Two.')
    expect(within(dialog).queryByLabelText(/Description/, { selector: 'textarea' })).toBeNull()
  })

  it('goes on with the dialog closed', async () => {
    let release = () => {}
    vi.mocked(api.translate).mockImplementation(() => new Promise((r) => { const prev = release; release = () => { prev(); r('ok') } }))
    const dialog = await open()
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Draft 2 fields' }))
    closePage()
    await act(async () => { release(); await new Promise((r) => setTimeout(r)); release() })
    await waitFor(() => expect(run()?.status).toBe('done'))
    expect(run()?.seen).toBe(false)
  })

  it('stops asking when the run is discarded', async () => {
    let release = () => {}
    vi.mocked(api.translate).mockImplementation((t) => (t === 'Billing' ? Promise.resolve('x') : new Promise((r) => { release = () => r('ok') })))
    const dialog = await open()
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Draft 2 fields' }))
    await within(dialog).findByText('1 of 2')
    act(() => useAdvisors.getState().clear({ id: 'fill', resumeId: 'r1', scope: 'no' }))
    await act(async () => release())
    expect(vi.mocked(api.translate).mock.calls.map((c) => c[0])).not.toContain('Two.')
    expect(run()).toBeUndefined()
  })

  it('says what to set up when no translator is configured, with no dead button', async () => {
    vi.mocked(api.translateStatus).mockResolvedValue(false)
    const opened = vi.fn()
    const off = onOpenSettings(opened)
    const dialog = await open()
    expect(await within(dialog).findByText(/needs a translation service/)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /^Draft/ })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Open translation settings' }))
    expect(opened).toHaveBeenCalledWith('translation')
    off()
  })

  it('opens itself for the notice’s Show me', async () => {
    render(<FillLanguageButton />)
    act(() => useAdvisors.getState().requestReveal({ id: 'fill', resumeId: 'r1', scope: 'no' }))
    expect(await screen.findByRole('dialog', { name: 'Fill a language' })).toBeInTheDocument()
    expect(useAdvisors.getState().reveal).toBeNull()
  })

  it('is not offered with one language, or to a reader', () => {
    const { rerender } = render(<FillLanguageButton />)
    act(() => useStore.setState({ readOnly: true }))
    expect(screen.queryByRole('button')).toBeNull()
    const data = { ...useStore.getState().data, resume: makeResume({ supported_locales: ['en'] }) }
    act(() => useStore.setState({ readOnly: false, data }))
    rerender(<FillLanguageButton />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
