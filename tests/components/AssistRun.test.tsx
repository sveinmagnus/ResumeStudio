/**
 * @vitest-environment jsdom
 *
 * AssistRun is where the app's two AI promises are made — where your content
 * goes, and that the manual path is always yours. These tests pin both.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AssistRun, resetAssistConsent } from '../../src/components/ui/AssistRun'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { selectRun, useAdvisors, type AdvisorRef } from '../../src/store/useAdvisors'
import { api } from '../../src/lib/sync/api'
import { onOpenSettings } from '../../src/lib/core/settingsBus'

const LOCAL = { configured: true, provider: 'ollama', model: 'llama3.2:3b', local: true, highEnd: false }
const REMOTE = { configured: true, provider: 'openai', model: 'gpt-4o-mini', local: false, highEnd: false }
const OFF = { configured: false, provider: '', model: '', local: false, highEnd: false }

function backend(status: typeof LOCAL | typeof OFF) {
  resetLlmAvailability()
  resetAssistConsent()
  vi.spyOn(api, 'llmStatus').mockResolvedValue(status)
}

/** A caller WITH a manual path, rendering its steps as children (tailor modal). */
function setup(over: Partial<Parameters<typeof AssistRun>[0]> = {}) {
  const onResult = vi.fn()
  render(
    <AssistRun buildPrompt={() => 'PROMPT'} onResult={onResult} hasManualPath {...over}>
      <button>Copy prompt for your LLM</button>
    </AssistRun>,
  )
  return { onResult }
}

/**
 * A caller with NO manual path — the in-editor panels (key points, writing
 * coach, skill suggest, anon check, page fit) offer no copy-prompt steps at all.
 */
function setupNoManual(over: Partial<Parameters<typeof AssistRun>[0]> = {}) {
  const onResult = vi.fn()
  render(<AssistRun buildPrompt={() => 'PROMPT'} onResult={onResult} hasManualPath={false} {...over} />)
  return { onResult }
}

describe('<AssistRun>', () => {
  beforeEach(() => { vi.restoreAllMocks(); resetAssistConsent() })

  describe('with a local model', () => {
    beforeEach(() => backend(LOCAL))

    /**
     * The model name is deliberately NOT on the button: it's in the provenance
     * line beside it, where it's only worth reading if you care. Repeating it on
     * every button made a project card read like a hardware inventory.
     */
    it('offers a clean Run label and promises locality', async () => {
      setup()
      const btn = await screen.findByRole('button', { name: /^run with my ai$/i })
      expect(btn).toBeInTheDocument()
      expect(btn.textContent).not.toMatch(/llama/i)
      expect(screen.getByText(/does not leave/i)).toBeInTheDocument()
      // …and the model IS named, once, in the line beside it.
      expect(screen.getByText(/llama3\.2:3b/)).toBeInTheDocument()
    })

    it('runs the prompt and hands the raw reply to the caller', async () => {
      const complete = vi.spyOn(api, 'llmComplete').mockResolvedValue('{"ok":1}')
      const { onResult } = setup()
      await userEvent.click(await screen.findByRole('button', { name: /run with my ai/i }))
      await waitFor(() => expect(onResult).toHaveBeenCalledWith('{"ok":1}'))
      // Third arg is the advanced flag — false unless the caller asks for it.
      expect(complete).toHaveBeenCalledWith('PROMPT', undefined, false)
    })

    /**
     * The advanced flag is what makes the server grant the high-end budget (and
     * what makes it 403 when the model isn't declared high-end), so a caller
     * setting it must actually reach the request.
     */
    it('forwards the advanced flag to the server', async () => {
      const complete = vi.spyOn(api, 'llmComplete').mockResolvedValue('{}')
      setup({ advanced: true })
      await userEvent.click(await screen.findByRole('button', { name: /run with my ai/i }))
      await waitFor(() => expect(complete).toHaveBeenCalledWith('PROMPT', undefined, true))
    })

    it('never confirms for a local model, even for a whole-CV task', async () => {
      vi.spyOn(api, 'llmComplete').mockResolvedValue('{}')
      const { onResult } = setup({ wholeCv: true })
      await userEvent.click(await screen.findByRole('button', { name: /run with my ai/i }))
      // Straight through — nothing left the machine, so nothing to ask about.
      await waitFor(() => expect(onResult).toHaveBeenCalled())
    })

    it('surfaces a backend failure instead of failing silently', async () => {
      vi.spyOn(api, 'llmComplete').mockRejectedValue(new Error('model is unreachable'))
      const { onResult } = setup()
      await userEvent.click(await screen.findByRole('button', { name: /run with my ai/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/unreachable/i)
      expect(onResult).not.toHaveBeenCalled()
    })

    it('keeps the manual path available behind a disclosure', async () => {
      setup()
      await screen.findByRole('button', { name: /run with my ai/i })
      // Hidden until asked for — but always reachable.
      expect(screen.queryByRole('button', { name: /copy prompt/i })).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: /do it manually/i }))
      expect(screen.getByRole('button', { name: /copy prompt/i })).toBeInTheDocument()
    })
  })

  describe('with a remote model', () => {
    beforeEach(() => backend(REMOTE))

    it('names the destination and never claims locality', async () => {
      setup()
      await screen.findByRole('button', { name: /run with my ai/i })
      expect(screen.getByText(/over the internet/i)).toBeInTheDocument()
      expect(screen.queryByText(/does not leave/i)).not.toBeInTheDocument()
    })

    it('confirms before the first whole-CV send, and aborts if declined', async () => {
      const complete = vi.spyOn(api, 'llmComplete').mockResolvedValue('{}')
      setup({ wholeCv: true })
      await userEvent.click(await screen.findByRole('button', { name: /run with my ai/i }))

      expect(await screen.findByText(/sends your cv content to openai/i)).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
      expect(complete).not.toHaveBeenCalled()
    })

    it('asks only once per session', async () => {
      const complete = vi.spyOn(api, 'llmComplete').mockResolvedValue('{}')
      setup({ wholeCv: true })
      const run = await screen.findByRole('button', { name: /run with my ai/i })

      await userEvent.click(run)
      await userEvent.click(await screen.findByRole('button', { name: /^send$/i }))
      await waitFor(() => expect(complete).toHaveBeenCalledTimes(1))

      // Second run: no dialog, straight through.
      await userEvent.click(run)
      await waitFor(() => expect(complete).toHaveBeenCalledTimes(2))
      expect(screen.queryByText(/sends your cv content/i)).not.toBeInTheDocument()
    })

    it('does not confirm for a per-item (non whole-CV) task', async () => {
      const complete = vi.spyOn(api, 'llmComplete').mockResolvedValue('{}')
      setup({ wholeCv: false })
      await userEvent.click(await screen.findByRole('button', { name: /run with my ai/i }))
      await waitFor(() => expect(complete).toHaveBeenCalled())
    })
  })

  describe('with no model configured', () => {
    beforeEach(() => backend(OFF))

    it('offers no Run at all and shows the manual path outright', async () => {
      setup()
      expect(await screen.findByRole('button', { name: /copy prompt/i })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /run with my ai/i })).not.toBeInTheDocument()
      // No disclosure to open — manual IS the path.
      expect(screen.queryByRole('button', { name: /do it manually/i })).not.toBeInTheDocument()
    })

    it('points at Settings rather than leaving a dead end', async () => {
      setup()
      expect(await screen.findByText(/no ai model is configured/i)).toBeInTheDocument()
    })

    it('offers the manual path in the copy when the caller has one', async () => {
      setup()
      expect(await screen.findByText(/use the manual path/i)).toBeInTheDocument()
    })

    it('gives a caller without its own steps the built-in copy/paste path', async () => {
      // An in-editor panel has no copy-prompt steps of its own, so AssistRun
      // supplies them — the manual path the blurb names is really on screen.
      setupNoManual()
      expect(await screen.findByText(/no ai model is configured/i)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /copy prompt/i })).toBeInTheDocument()
    })

    it('says it once per page, however many assists are on it, and hands over when the first goes', async () => {
      const { rerender } = render(
        <>
          <AssistRun key="a" buildPrompt={() => 'A'} onResult={vi.fn()} hasManualPath compact />
          <AssistRun key="b" buildPrompt={() => 'B'} onResult={vi.fn()} hasManualPath compact />
          <AssistRun key="c" buildPrompt={() => 'C'} onResult={vi.fn()} hasManualPath compact />
        </>,
      )
      await screen.findByText(/no ai model is configured/i)
      expect(screen.getAllByText(/no ai model is configured/i)).toHaveLength(1)
      rerender(
        <>
          <AssistRun key="b" buildPrompt={() => 'B'} onResult={vi.fn()} hasManualPath compact />
          <AssistRun key="c" buildPrompt={() => 'C'} onResult={vi.fn()} hasManualPath compact />
        </>,
      )
      await waitFor(() => expect(screen.getAllByText(/no ai model is configured/i)).toHaveLength(1))
    })

    it('opens Settings on the AI assist tab from the hint', async () => {
      const opened = vi.fn()
      const stop = onOpenSettings(opened)
      setup()
      await userEvent.click(await screen.findByRole('button', { name: /open ai settings/i }))
      expect(opened).toHaveBeenCalledWith('ai')
      stop()
    })

    it('still names the manual path when the caller renders its own steps', async () => {
      // The AI-import and bulk-add modals lay their copy/paste steps out as
      // numbered stages instead of passing them as children. Inferring "has a
      // manual path" from `children` denied those two a path that was on
      // screen — hence the explicit prop. Pin it.
      const onResult = vi.fn()
      render(
        <>
          <AssistRun buildPrompt={() => 'PROMPT'} onResult={onResult} hasManualPath />
          <button>Copy instructions</button>
        </>,
      )
      expect(await screen.findByText(/use the manual path/i)).toBeInTheDocument()
    })
  })

  describe('with no manual path (in-editor panels)', () => {
    it('still promises locality for a local model', async () => {
      backend(LOCAL)
      setupNoManual()
      expect(await screen.findByText(/does not leave/i)).toBeInTheDocument()
      // No children → no disclosure to reveal.
      expect(screen.queryByRole('button', { name: /do it manually/i })).not.toBeInTheDocument()
    })
  })

  describe('size steering', () => {
    it('warns on a long prompt but leaves Run enabled', async () => {
      backend(LOCAL)
      render(
        <AssistRun buildPrompt={() => 'x'.repeat(200_000)} onResult={vi.fn()} hasManualPath>
          <button>Copy prompt for your LLM</button>
        </AssistRun>,
      )
      expect(await screen.findByText(/truncate or garble/i)).toBeInTheDocument()
      // Informs, never decides — the user asked to keep the choice.
      expect(screen.getByRole('button', { name: /run with my ai/i })).toBeEnabled()
    })
  })
})

describe('<AssistRun> — the built-in copy-prompt / paste-reply path', () => {
  beforeEach(() => { vi.restoreAllMocks(); resetAssistConsent() })

  it('copies the exact prompt and hands a pasted reply to onResult', async () => {
    backend(LOCAL)
    const { onResult } = setupNoManual()
    // After setup(): user-event installs its own clipboard stub.
    const user = userEvent.setup()
    const write = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
    await user.click(await screen.findByRole('button', { name: /use another ai/i }))
    await user.click(screen.getByRole('button', { name: /copy prompt/i }))
    expect(write).toHaveBeenCalledWith('PROMPT')
    await user.type(screen.getByLabelText(/the ai reply/i), 'REPLY')
    await user.click(screen.getByRole('button', { name: /use this reply/i }))
    expect(onResult).toHaveBeenCalledWith('REPLY')
  })

  it('checks a pasted reply against the texts as they stood when the prompt was copied', async () => {
    // The other AI answers the prompt it was given. An edit made while it was
    // writing has to count as made since the run, or the rewrite lands on it.
    backend(OFF)
    let text = 'as copied'
    const takeBaseline = vi.fn(() => ({ locale: 'en', fields: { 'projects/p1/long_description': text } }))
    const advisor: AdvisorRef = { id: 'voice', resumeId: 'r-copy', takeBaseline }
    render(<AssistRun buildPrompt={() => 'PROMPT'} hasManualPath={false} advanced advisor={advisor} />)
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true })
    await user.click(await screen.findByRole('button', { name: /copy prompt/i }))
    text = 'edited while the other AI was writing'
    await user.type(screen.getByLabelText(/the ai reply/i), 'REPLY')
    await user.click(screen.getByRole('button', { name: /use this reply/i }))
    await waitFor(() => expect(selectRun(useAdvisors.getState().runs, 'voice', 'r-copy')?.status).toBe('done'))
    expect(selectRun(useAdvisors.getState().runs, 'voice', 'r-copy')?.baseline?.fields).toEqual({ 'projects/p1/long_description': 'as copied' })
    expect(takeBaseline).toHaveBeenCalledTimes(1)
    useAdvisors.getState().clear(advisor)
  })

  it('shows the prompt for copying by hand when the clipboard is unavailable', async () => {
    backend(OFF)
    setupNoManual()
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true,
    })
    // No model: the path starts open, since it is the only one.
    await user.click(await screen.findByRole('button', { name: /copy prompt/i }))
    expect(await screen.findByLabelText(/the prompt, to copy by hand/i)).toHaveValue('PROMPT')
  })

  it('leaves a caller with its own manual steps alone', async () => {
    backend(LOCAL)
    setup()
    await screen.findByRole('button', { name: /^run with my ai$/i })
    expect(screen.queryByRole('button', { name: /use another ai/i })).toBeNull()
  })
})
