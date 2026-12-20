/**
 * @vitest-environment jsdom
 *
 * The introduction-draft assist folds to one line once the view has an
 * introduction (the field is then usually edited by hand), stays open for an
 * empty one when a high-end model can draft it, starts folded as a copy-a-prompt
 * panel otherwise, and can be folded either way.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IntroDraftPanel } from '../../src/components/ui/IntroDraftPanel'
import { useStore } from '../../src/store/useStore'
import { useAdvisors } from '../../src/store/useAdvisors'
import { resetStore } from '../helpers/store-reset'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { api } from '../../src/lib/sync/api'
import { emptyStore, makeView } from '../fixtures'
import type { ResumeView } from '../../shared/types'

beforeEach(() => {
  resetStore()
  localStorage.clear()
  useAdvisors.setState({ runs: {}, reveal: null })
  useStore.setState({
    currentResumeId: 'resume-1', data: emptyStore(), hasData: true, primaryLocale: 'en', secondaryLocale: null,
  })
  resetLlmAvailability()
  vi.spyOn(api, 'llmStatus').mockResolvedValue({ configured: false, provider: '', model: '', local: false, highEnd: false })
})

// The fold toggle, not the Run button that shares its words once a model can run.
const toggle = () => screen.getAllByRole('button', { name: /Draft the introduction/ }).find((b) => b.hasAttribute('aria-expanded'))!
const audience = () => screen.queryByLabelText('Who is reading this version?')

describe('<IntroDraftPanel>', () => {
  it('starts folded without a high-end model: a copy-a-prompt panel does not lead the page', () => {
    render(<IntroDraftPanel view={makeView() as ResumeView} intro={{}} onApply={() => {}} />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(audience()).toBeNull()
  })

  it('is open when the view has no introduction yet and a high-end model can draft one, and folds on request', async () => {
    resetLlmAvailability()
    vi.spyOn(api, 'llmStatus').mockResolvedValue({ configured: true, provider: 'anthropic', model: 'claude-opus', local: false, highEnd: true })
    render(<IntroDraftPanel view={makeView() as ResumeView} intro={{}} onApply={() => {}} />)
    await waitFor(() => expect(toggle()).toHaveAttribute('aria-expanded', 'true'))
    expect(audience()).toBeInTheDocument()
    await userEvent.click(toggle())
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(audience()).toBeNull()
  })

  it('starts folded when the view already has an introduction, in any language', async () => {
    render(<IntroDraftPanel view={makeView() as ResumeView} intro={{ no: '<p>Erfaren arkitekt.</p>' }} onApply={() => {}} />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(audience()).toBeNull()
    await userEvent.click(toggle())
    expect(audience()).toBeInTheDocument()
  })
})
