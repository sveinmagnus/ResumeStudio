/**
 * @vitest-environment jsdom
 *
 * "Draft the letter body" writes into the one document here a person usually
 * writes themselves, so it waits for a decision: never written unseen, and never
 * lost by walking away from it.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CoverLettersEditor } from '../../src/components/editor/CoverLettersEditor'
import { resetAssistConsent } from '../../src/components/ui/AssistRun'
import { AdvisorToast } from '../../src/components/ui/AdvisorToast'
import { ADVISOR_RUNS_KEY } from '../../src/lib/sync/localCache'
import { useAdvisors } from '../../src/store/useAdvisors'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { api } from '../../src/lib/sync/api'
import { emptyStore, makeCoverLetter, makeResume } from '../fixtures'
import type { LocalizedString } from '../../shared/types'

const REPLY = 'Dear Hiring Manager,\n\nDrafted text.\n\nKind regards,\nKari'
const body = () => useStore.getState().data.cover_letters![0].body
const bodyField = () => screen.getByRole('textbox', { name: /^Body/ })

async function open(initial: LocalizedString) {
  useStore.setState({
    currentResumeId: 'resume-1', hasData: true, primaryLocale: 'en', secondaryLocale: null,
    data: { ...emptyStore(), resume: makeResume(), cover_letters: [makeCoverLetter({ id: 'l1', body: initial })] },
  })
  const view = render(<CoverLettersEditor />)
  await userEvent.click(screen.getByRole('button', { name: /Edit/ }))
  return view
}
const run = async () => userEvent.click(await screen.findByRole('button', { name: 'Draft the letter body' }))

beforeEach(() => {
  resetStore()
  useAdvisors.setState({ runs: {}, reveal: null })
  vi.restoreAllMocks()
  localStorage.clear()
  resetLlmAvailability()
  resetAssistConsent()
  vi.spyOn(api, 'llmStatus').mockResolvedValue({ configured: true, provider: 'ollama', model: 'm', local: true, highEnd: false })
})

describe('<CoverLettersEditor> drafting the body', () => {
  it('fills an empty body only when told to, without the greeting or sign-off', async () => {
    vi.spyOn(api, 'llmComplete').mockResolvedValue(REPLY)
    await open({ no: 'Norsk brev.' })
    await run()
    expect(await screen.findByText('Drafted text.')).toBeInTheDocument()
    expect(screen.queryByText('Yours now')).toBeNull()
    expect(body()).toEqual({ no: 'Norsk brev.' })
    await userEvent.click(screen.getByRole('button', { name: 'Use this letter' }))
    expect(body()).toEqual({ no: 'Norsk brev.', en: 'Drafted text.' })
    expect(screen.queryByText('Suggested')).toBeNull()
  })

  it('shows the draft beside a written body and replaces it only on request', async () => {
    vi.spyOn(api, 'llmComplete').mockResolvedValue(REPLY)
    await open({ en: 'My own letter.' })
    await run()
    expect(await screen.findByText('Drafted text.')).toBeInTheDocument()
    expect(screen.getByText('Yours now')).toBeInTheDocument()
    expect(body()).toEqual({ en: 'My own letter.' })
    await userEvent.click(screen.getByRole('button', { name: /Replace my letter/ }))
    expect(body()).toEqual({ en: 'Drafted text.' })
    expect(screen.queryByText('Suggested')).toBeNull()
  })

  it('leaves the letter alone when the draft is discarded', async () => {
    vi.spyOn(api, 'llmComplete').mockResolvedValue(REPLY)
    await open({ en: 'My own letter.' })
    await run()
    await userEvent.click(await screen.findByRole('button', { name: /Discard/ }))
    expect(body()).toEqual({ en: 'My own letter.' })
    expect(screen.queryByText('Suggested')).toBeNull()
  })

  it('keeps what was typed while the run was going', async () => {
    let finish = (_: string) => {}
    vi.spyOn(api, 'llmComplete').mockReturnValue(new Promise((r) => { finish = r }))
    await open({})
    await run()
    fireEvent.change(bodyField(), { target: { value: 'Typed meanwhile.' } })
    finish(REPLY)
    expect(await screen.findByText('Suggested')).toBeInTheDocument()
    expect(body()).toEqual({ en: 'Typed meanwhile.' })
  })

  it('reports a reply with nothing in it', async () => {
    vi.spyOn(api, 'llmComplete').mockResolvedValue('<think>Hmm')
    await open({})
    await run()
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing usable')
    expect(body()).toEqual({})
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps an undecided draft when the letter is left and opened again', async () => {
    vi.spyOn(api, 'llmComplete').mockResolvedValue(REPLY)
    const view = await open({ en: 'My own letter.' })
    await run()
    await screen.findByText('Drafted text.')
    // What a reload reads back.
    expect(localStorage.getItem(ADVISOR_RUNS_KEY)).toContain('Drafted text.')
    view.unmount()
    render(<CoverLettersEditor />)
    await userEvent.click(screen.getByRole('button', { name: /Edit/ }))
    expect(screen.getByText('Drafted text.')).toBeInTheDocument()
    expect(body()).toEqual({ en: 'My own letter.' })
  })

  it('writes the draft into the language it was made for', async () => {
    vi.spyOn(api, 'llmComplete').mockResolvedValue(REPLY)
    await open({ en: 'My own letter.', no: 'Norsk brev.' })
    await run()
    await screen.findByText('Drafted text.')
    act(() => useStore.setState({ primaryLocale: 'no' }))
    await userEvent.click(screen.getByRole('button', { name: /Replace my letter/ }))
    expect(body()).toEqual({ en: 'Drafted text.', no: 'Norsk brev.' })
  })

  it('opens the right letter from the notice, and forgets the draft with the letter', async () => {
    useStore.setState({
      currentResumeId: 'resume-1', hasData: true, primaryLocale: 'en', secondaryLocale: null,
      data: {
        ...emptyStore(), resume: makeResume(),
        cover_letters: [makeCoverLetter({ id: 'l1' }), makeCoverLetter({ id: 'l2' })],
      },
    })
    await useAdvisors.getState().start(
      { id: 'letter', resumeId: 'resume-1', scope: 'l2', takeBaseline: () => ({ locale: 'en', fields: {} }) },
      async () => REPLY,
    )
    render(<><AdvisorToast /><CoverLettersEditor /></>)
    expect(screen.getByText('Cover letter draft is ready')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Show me/ }))
    expect(await screen.findByText('Drafted text.')).toBeInTheDocument()
    expect(useStore.getState().activeSection).toBe('cover_letters')

    await userEvent.click(screen.getByRole('button', { name: /Delete this letter/ }))
    expect(useStore.getState().data.cover_letters!.map((l) => l.id)).toEqual(['l1'])
    expect(useAdvisors.getState().runs).toEqual({})
  })
})
