/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RegistryHygienePanel } from '../../src/components/ui/RegistryHygienePanel'
import { useStore } from '../../src/store/useStore'
import { recordHygieneRun } from '../../src/lib/ai/advanced/hygieneLastRun'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeSkill } from '../fixtures'
import type { ResumeStore } from '../../shared/types'

function data(skills: number): ResumeStore {
  return { ...emptyStore(), skills: Array.from({ length: skills }, (_, i) => makeSkill({ id: `s${i}`, name: { en: `Skill ${i}` } })) }
}

function seed(d: ResumeStore) {
  useStore.setState({ data: d, hasData: true, currentResumeId: 'cv1', primaryLocale: 'en', secondaryLocale: null })
}

const toggle = () => screen.getByRole('button', { name: /tidy the registries/i })

describe('<RegistryHygienePanel> — folding', () => {
  beforeEach(() => { resetStore(); localStorage.clear() })

  it('starts open when it has never run on this resume', () => {
    seed(data(4))
    render(<RegistryHygienePanel />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/looks for entries that are the same thing/i)).toBeInTheDocument()
  })

  it('starts folded, saying how much is new, when few entries were added since the last run', async () => {
    recordHygieneRun('cv1', 1, data(4))
    seed(data(6))
    render(<RegistryHygienePanel />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(toggle()).toHaveTextContent('2 new entries since the last review')
    expect(screen.queryByText(/looks for entries that are the same thing/i)).not.toBeInTheDocument()
    await userEvent.click(toggle())
    expect(screen.getByText(/looks for entries that are the same thing/i)).toBeInTheDocument()
  })

  it('starts open again once many entries were added since', () => {
    recordHygieneRun('cv1', 1, data(2))
    seed(data(20))
    render(<RegistryHygienePanel />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(toggle()).toHaveTextContent('18 new entries since the last review')
  })
})
