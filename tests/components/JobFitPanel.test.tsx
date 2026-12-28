/**
 * @vitest-environment jsdom
 *
 * The fit report is read as complete, so a posting that was cut has to say so.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { JobFitPanel } from '../../src/components/ui/JobFitPanel'
import { useStore } from '../../src/store/useStore'
import { useAdvisors } from '../../src/store/useAdvisors'
import { resetStore } from '../helpers/store-reset'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { api } from '../../src/lib/sync/api'
import { emptyStore } from '../fixtures'

function show(input: string) {
  useAdvisors.setState({
    runs: {
      'resume-1::jobfit': {
        id: 'jobfit', resumeId: 'resume-1', status: 'done', startedAt: Date.now(), input, resolved: {}, seen: true,
        raw: JSON.stringify({ verdict: 'Worth a try.', requirements: [{ requirement: 'Go', weight: 'essential', status: 'missing' }] }),
      },
    },
  })
  render(<JobFitPanel />)
}

beforeEach(() => {
  resetStore()
  localStorage.clear()
  useStore.setState({ currentResumeId: 'resume-1', data: emptyStore(), hasData: true, primaryLocale: 'en' })
  resetLlmAvailability()
  vi.spyOn(api, 'llmStatus').mockResolvedValue({ configured: false, provider: '', model: '', local: false, highEnd: false })
})

describe('<JobFitPanel>', () => {
  it('says the posting was cut, in a live region', () => {
    show('x'.repeat(20_001))
    expect(screen.getByText('Worth a try.')).toBeInTheDocument()
    expect(screen.getByText(/only the first 20,000 were read/)).toHaveAttribute('role', 'status')
  })

  it('says nothing about a posting read whole', () => {
    show('x'.repeat(20_000))
    expect(screen.getByText('Worth a try.')).toBeInTheDocument()
    expect(screen.queryByText(/were read/)).toBeNull()
  })
})
