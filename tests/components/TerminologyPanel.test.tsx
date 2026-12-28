// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TerminologyPanel } from '../../src/components/editor/TerminologyPanel'
import { Overview } from '../../src/components/editor/Overview'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeProject } from '../fixtures'

const seed = (...texts: string[]) => useStore.setState({
  data: { ...emptyStore(), projects: texts.map((t, i) => makeProject({ id: `p${i}`, customer: { en: `Client ${i}` }, description: {}, long_description: { en: t } })) },
  hasData: true, primaryLocale: 'en', secondaryLocale: null, activeSection: 'overview',
})

beforeEach(() => resetStore())

describe('TerminologyPanel', () => {
  it('shows each form with the places that use it, and opens one', async () => {
    seed('On GitHub.', 'On Github.')
    render(<TerminologyPanel />)
    expect(screen.getByText('Written 2 ways in English')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Open Client 1, Description (Projects)' }))
    expect(useStore.getState()).toMatchObject({ activeSection: 'projects', expandedItemId: 'p1' })
  })

  it('dismisses a finding, and then says nothing is left', async () => {
    seed('On GitHub.', 'On Github.')
    render(<TerminologyPanel />)
    await userEvent.click(screen.getByRole('button', { name: /^Dismiss for a year/ }))
    expect(screen.getByText(/No term is written or translated in two ways/)).toBeInTheDocument()
  })

  it('is on the Overview page', async () => {
    seed('On GitHub.')
    render(<Overview />)
    expect(await screen.findByRole('heading', { name: 'Terminology check' })).toBeInTheDocument()
  })
})
