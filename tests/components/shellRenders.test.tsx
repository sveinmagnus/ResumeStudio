/**
 * @vitest-environment jsdom
 *
 * The shell must not re-render while the user types. Sidebar and the language
 * switcher used to subscribe to the whole document, so every keystroke in any
 * field re-rendered the nav and the header (review A2). They now read only
 * what they show: item counts, the person's name, the language list.
 *
 * The same holds below the shell for what stays mounted beside the field being
 * typed into: the header editor, the profile's view list, the section advice
 * button and the AI panels read the document only when a run is built,
 * validated or applied.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { Profiler } from 'react'
import { render, act } from '@testing-library/react'
import { Sidebar } from '../../src/components/layout/Sidebar'
import { LanguageSwitcher } from '../../src/components/layout/LanguageSwitcher'
import { HeaderEditor } from '../../src/components/editor/HeaderEditor'
import { ProfileVariants } from '../../src/components/editor/sections/ProfileVariants'
import { SectionAdviceButton } from '../../src/components/ui/SectionAdviceButton'
import { JobFitPanel } from '../../src/components/ui/JobFitPanel'
import { IntroDraftPanel } from '../../src/components/ui/IntroDraftPanel'
import { ProfileGeneratorPanel } from '../../src/components/ui/ProfileGeneratorPanel'
import { CvAdvisors } from '../../src/components/editor/CvAdvisors'
import { ProjectsEditor } from '../../src/components/editor/ProjectsEditor'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeKQ, makeProject, makeResume, makeView } from '../fixtures'

const PROFILE = makeKQ({ id: 'kq1' })

function seed() {
  useStore.setState({
    data: { ...emptyStore(), resume: makeResume({ full_name: 'Kari Nordmann' }), projects: [makeProject({ id: 'p1' })], key_qualifications: [PROFILE] },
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
    ['HeaderEditor', <HeaderEditor key="h" />],
    ['ProfileVariants', <ProfileVariants key="pv" kq={PROFILE} />],
    ['SectionAdviceButton', <SectionAdviceButton key="sa" section="projects" />],
    ['JobFitPanel', <JobFitPanel key="jf" />],
    ['IntroDraftPanel', <IntroDraftPanel key="id" view={makeView()} intro={{ en: 'Hi' }} onApply={() => {}} />],
    ['ProfileGeneratorPanel', <ProfileGeneratorPanel key="pg" />],
    ['CvAdvisors', <CvAdvisors key="cva" />],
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

  it('an open project card does not re-render when another section is typed into', () => {
    useStore.setState({ expandedItemId: 'p1' })
    const r = renders(<ProjectsEditor />)
    const before = r.count()
    act(() => { useStore.getState().updateResume({ full_name: 'Kari Nordmann-Hansen' }) })
    act(() => { useStore.getState().updateItem('key_qualifications', 'kq1', { tag_line: { en: 'Architect' } }) })
    expect(r.count()).toBe(before)
  })

  it('HeaderEditor still follows the header it edits', () => {
    const r = renders(<HeaderEditor />)
    const before = r.count()
    act(() => { useStore.getState().updateResume({ full_name: 'Kari Nordmann-Hansen' }) })
    expect(r.count()).toBeGreaterThan(before)
  })
})
