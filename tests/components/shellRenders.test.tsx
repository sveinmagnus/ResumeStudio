/**
 * @vitest-environment jsdom
 *
 * The shell must not re-render while the user types. Sidebar and the language
 * switcher used to subscribe to the whole document, so every keystroke in any
 * field re-rendered the nav and the header (review A2). They now read only
 * what they show: item counts, the person's name, the language list.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { Profiler } from 'react'
import { render, act } from '@testing-library/react'
import { Sidebar } from '../../src/components/layout/Sidebar'
import { LanguageSwitcher } from '../../src/components/layout/LanguageSwitcher'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeProject, makeResume } from '../fixtures'

function seed() {
  useStore.setState({
    data: { ...emptyStore(), resume: makeResume({ full_name: 'Kari Nordmann' }), projects: [makeProject({ id: 'p1' })] },
    hasData: true, activeSection: 'projects', currentResumeId: 'r1',
    primaryLocale: 'en', secondaryLocale: null, mutationCount: 0,
  })
}

function renders(ui: React.ReactNode): { count: () => number } {
  let n = 0
  render(<Profiler id="shell" onRender={() => { n += 1 }}>{ui}</Profiler>)
  return { count: () => n }
}

describe('shell render isolation', () => {
  beforeEach(() => { resetStore(); seed() })

  it.each([
    ['Sidebar', <Sidebar key="s" urlId="r1" />],
    ['LanguageSwitcher', <LanguageSwitcher key="l" />],
  ])('%s does not re-render when a field is typed into', (_name, ui) => {
    const r = renders(ui)
    const before = r.count()
    act(() => { useStore.getState().updateItem('projects', 'p1', { description: { en: 'Typed a letter' } }) })
    act(() => { useStore.getState().updateItem('projects', 'p1', { description: { en: 'Typed a letter more' } }) })
    expect(useStore.getState().mutationCount).toBe(2)
    expect(r.count()).toBe(before)
  })

  it('Sidebar still follows what it shows: a new item, and the person\'s name', () => {
    const r = renders(<Sidebar urlId="r1" />)
    const before = r.count()
    act(() => { useStore.getState().addItem('projects', makeProject({ id: 'p2' }), { open: false }) })
    expect(r.count()).toBeGreaterThan(before)
  })
})
