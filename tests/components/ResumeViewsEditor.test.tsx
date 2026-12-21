/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ResumeViewsEditor } from '../../src/components/editor/ResumeViewsEditor'
import { Sidebar } from '../../src/components/layout/Sidebar'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { resolveConfirm } from '../helpers/confirm'
import { HEADER_TOOLBAR_SLOT_ID } from '../../src/components/layout/headerSlot'
import { emptyStore, makeView, makeCourse, makeProject } from '../fixtures'
import { buildViewHtml } from '../../src/lib/export/viewHtml'
import { buildViewSections } from '../../src/lib/views/viewSectionPlan'
import { DEFAULT_VIEW_STYLE } from '../../src/lib/views/viewStyle'

/**
 * Stub the lazily-imported PDF module.
 *
 * ViewEditor runs a 700 ms debounced `import('lib/export/pdfExporter')` to get the
 * exact page count. Unmocked, every test that mounts the editor pulls in
 * pdfmake (~1.2 MB plus ~0.9 MB of font vfs) and lays out a real PDF —
 * synchronous CPU work that starves the timer queue `waitFor`/`findBy` poll
 * on. Under a full 143-file parallel run that was enough to blow the whole
 * 15 s test budget, which is why the pop-out tests failed intermittently here
 * while passing in isolation on identical code.
 *
 * Nothing in this file asserts on the page count, so stubbing it removes the
 * work rather than hiding a behaviour.
 */
vi.mock('../../src/lib/export/pdfExporter', () => ({
  fitPdfLayout: vi.fn().mockResolvedValue({ pages: 1, fit: {} }),
  exportPdf: vi.fn().mockResolvedValue(undefined),
}))

// The list-page export tests assert on the download call (file per view, one
// per pick) — jsdom would otherwise silently "download" via a blob anchor.
const downloadText = vi.fn()
vi.mock('../../src/lib/core/download', () => ({
  downloadText: (...args: unknown[]) => downloadText(...args),
  downloadBlob: vi.fn(),
}))

// Wrap (not replace) buildViewText so the locale each export ran with is
// observable while the real output still flows to the download mock.
const buildViewTextSpy = vi.fn()
vi.mock('../../src/lib/export/viewText', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/lib/export/viewText')>()
  return {
    ...mod,
    buildViewText: (...args: Parameters<typeof mod.buildViewText>) => {
      buildViewTextSpy(...args)
      return mod.buildViewText(...args)
    },
  }
})

function seed() {
  useStore.setState({
    data: emptyStore(), hasData: true, primaryLocale: 'en', secondaryLocale: null,
    activeSection: 'views', expandedItemId: null, mutationCount: 0,
  })
}

/**
 * Per-test budget for this file, replacing the global 8s.
 *
 * Every test here mounts the whole view editor including the LIVE PREVIEW —
 * the largest tree in the app, and timer-driven on top: a debounced rebuild of
 * the view HTML, a 400ms re-measure after each iframe load, and a debounced
 * page count. That is the thing under test, so it can't be mocked away — the
 * cheap fat was already removed (pdfExporter is stubbed above, see the note
 * there).
 *
 * It stays the suite's slowest file by a wide margin, and v8 coverage
 * instrumentation multiplies it. Its slowest test, measured 2026-12-20: 1.82s
 * under coverage (1.09s without) on the 4-vCPU Linux CI runner; on the
 * 12-core Windows desktop, with nothing else running, 7.4s in the full suite
 * under coverage and 8.6s with this file and ItemSelectTools alone. 10s would
 * leave about a second of headroom on the desktop, so it stays at 20s.
 *
 * It was 40s while each role query also paid for jsdom's CSS cascade over
 * every style block the editor mounts (tests/helpers/componentCss.ts), 74% of
 * this file's CPU. If the numbers above drift back toward the budget, profile
 * before raising it.
 *
 * Applied to the WHOLE FILE. It was once scoped to the pop-out block, whose
 * note predicted exactly what then happened: raising it for the slowest tests
 * only moves the failure to the next-slowest sibling.
 */
const FILE_TIMEOUT_MS = 20_000

describe('<ResumeViewsEditor>', { timeout: FILE_TIMEOUT_MS }, () => {
  beforeEach(() => resetStore())

  it('shows an empty state when there are no views', () => {
    seed()
    render(<ResumeViewsEditor />)
    expect(screen.getByText(/no views yet/i)).toBeInTheDocument()
  })

  it('docks the toolbar in the app header’s slot, so it stays in view while the page scrolls', async () => {
    seed()
    useStore.setState({ data: { ...emptyStore(), views: [makeView({ id: 'v1', name: 'Board CV' })] }, activeViewId: 'v1' })
    const slot = document.createElement('div')
    slot.id = HEADER_TOOLBAR_SLOT_ID
    document.body.appendChild(slot)
    try {
      render(<ResumeViewsEditor />)
      const back = await screen.findByRole('button', { name: /all views/i })
      expect(slot).toContainElement(back)
      expect(within(slot).getByRole('button', { name: /hide preview/i })).toBeInTheDocument()
    } finally {
      slot.remove()
    }
  })

  it('creates a view and opens the editor', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    expect(useStore.getState().data.views).toHaveLength(1)
    // Editor is now showing — the "All views" back button appears.
    expect(screen.getByRole('button', { name: /all views/i })).toBeInTheDocument()
  })

  it('opens the editor by clicking anywhere on the card, not just the Edit button', async () => {
    seed()
    useStore.setState({
      data: { ...emptyStore(), views: [makeView({ id: 'v1', name: 'Board CV', purpose: 'For board roles' })] },
    })
    render(<ResumeViewsEditor />)

    // The purpose text sits in the card body, far from the Edit button.
    await userEvent.click(screen.getByText('For board roles'))
    expect(useStore.getState().activeViewId).toBe('v1')
    expect(screen.getByRole('button', { name: /all views/i })).toBeInTheDocument()
  })

  it('the card body is a real link, so a view can open in its own tab', () => {
    seed()
    useStore.setState({
      data: { ...emptyStore(), views: [makeView({ id: 'v1', name: 'Board CV' })] },
      currentResumeId: 'resume-1',
    })
    render(<ResumeViewsEditor />)

    const link = screen.getByRole('link', { name: /board cv/i })
    expect(link).toHaveAttribute('href', '/r/resume-1/views/v1')
  })

  it('exports a view straight from the list, in the SELECTOR’s language, without opening it', async () => {
    seed()
    const store = emptyStore()
    store.resume = { ...store.resume!, supported_locales: ['en', 'no'] }
    // The view's own persisted export language differs from the selector on
    // purpose: on this page the visible selector wins, so one choice explains
    // every file the page produces (the editor still honours export_locale).
    store.views.push(makeView({ id: 'v1', name: 'Board CV', export_locale: 'no' }))
    useStore.setState({ data: store, primaryLocale: 'en', secondaryLocale: 'no' })
    downloadText.mockClear()
    buildViewTextSpy.mockClear()
    render(<ResumeViewsEditor />)

    await userEvent.click(screen.getByRole('button', { name: /^export$/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /text \(ats\)/i }))

    await waitFor(() => expect(downloadText).toHaveBeenCalledTimes(1))
    expect(buildViewTextSpy).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ id: 'v1' }), 'en',
    )
    // The export stamps the view and never opened the editor.
    expect(useStore.getState().data.views[0].last_exported_at).toBeTruthy()
    expect(useStore.getState().activeViewId).toBeNull()
  })

  it('a ROW export follows the selector too — "both" from one row is two locale-named files', async () => {
    seed()
    const store = emptyStore()
    store.resume = { ...store.resume!, supported_locales: ['en', 'no'] }
    store.views.push(
      makeView({ id: 'v1', name: 'Board CV' }),
      makeView({ id: 'v2', name: 'Consultant CV' }),
    )
    useStore.setState({ data: store, primaryLocale: 'en', secondaryLocale: 'no' })
    downloadText.mockClear()
    buildViewTextSpy.mockClear()
    render(<ResumeViewsEditor />)

    await userEvent.selectOptions(screen.getByLabelText(/export language/i), 'both')
    await userEvent.click(screen.getAllByRole('button', { name: /^export$/i })[0])
    await userEvent.click(screen.getByRole('menuitem', { name: /text \(ats\)/i }))

    // Two files — the FIRST view only; the row never exports its neighbours.
    await waitFor(() => expect(downloadText).toHaveBeenCalledTimes(2))
    const names = downloadText.mock.calls.map((c) => c[1] as string)
    expect(names.some((n) => n.includes('EN'))).toBe(true)
    expect(names.some((n) => n.includes('NO'))).toBe(true)
    for (const call of buildViewTextSpy.mock.calls) {
      expect((call[1] as { id: string }).id).toBe('v1')
    }
    expect(useStore.getState().data.views[0].last_exported_at).toBeTruthy()
    expect(useStore.getState().data.views[1].last_exported_at).toBeNull()
  })

  it('Export all downloads every view in the picked format and stamps each one', async () => {
    seed()
    const store = emptyStore()
    store.views.push(
      makeView({ id: 'v1', name: 'Board CV' }),
      makeView({ id: 'v2', name: 'Consultant CV' }),
    )
    useStore.setState({ data: store })
    downloadText.mockClear()
    render(<ResumeViewsEditor />)

    await userEvent.click(screen.getByRole('button', { name: /export all/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /markdown/i }))

    await waitFor(() => expect(downloadText).toHaveBeenCalledTimes(2))
    // One file per view, told apart by the view name in the filename.
    const names = downloadText.mock.calls.map((c) => c[1] as string)
    expect(names[0]).not.toBe(names[1])
    for (const v of useStore.getState().data.views) {
      expect(v.last_exported_at).toBeTruthy()
    }
  })

  it('hides the export language selector while only one language is being edited', () => {
    seed()
    const store = emptyStore()
    store.views.push(makeView({ id: 'v1', name: 'Board CV' }))
    useStore.setState({ data: store, secondaryLocale: null })
    render(<ResumeViewsEditor />)

    expect(screen.getByRole('button', { name: /export all/i })).toBeInTheDocument()
    expect(screen.queryByLabelText(/export language/i)).not.toBeInTheDocument()
  })

  it('Export all in the SECONDARY language exports every view in it', async () => {
    seed()
    const store = emptyStore()
    store.resume = { ...store.resume!, supported_locales: ['en', 'no'] }
    store.views.push(makeView({ id: 'v1', name: 'Board CV' }))
    useStore.setState({ data: store, primaryLocale: 'en', secondaryLocale: 'no' })
    downloadText.mockClear()
    buildViewTextSpy.mockClear()
    render(<ResumeViewsEditor />)

    await userEvent.selectOptions(screen.getByLabelText(/export language/i), 'secondary')
    await userEvent.click(screen.getByRole('button', { name: /export all/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /text \(ats\)/i }))

    await waitFor(() => expect(downloadText).toHaveBeenCalledTimes(1))
    expect(buildViewTextSpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'no')
  })

  it('Export all in BOTH languages: one file per view per language, locale in the name', async () => {
    seed()
    const store = emptyStore()
    store.resume = { ...store.resume!, supported_locales: ['en', 'no'] }
    store.views.push(
      makeView({ id: 'v1', name: 'Board CV' }),
      makeView({ id: 'v2', name: 'Consultant CV' }),
    )
    useStore.setState({ data: store, primaryLocale: 'en', secondaryLocale: 'no' })
    downloadText.mockClear()
    buildViewTextSpy.mockClear()
    render(<ResumeViewsEditor />)

    await userEvent.selectOptions(screen.getByLabelText(/export language/i), 'both')
    await userEvent.click(screen.getByRole('button', { name: /export all/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /text \(ats\)/i }))

    await waitFor(() => expect(downloadText).toHaveBeenCalledTimes(4))
    // The locale in the filename is what keeps the pair from colliding in the
    // download folder — without it the browser dedupes one into "…(1)".
    const names = downloadText.mock.calls.map((c) => c[1] as string)
    expect(new Set(names).size).toBe(4)
    expect(names.filter((n) => n.includes('EN'))).toHaveLength(2)
    expect(names.filter((n) => n.includes('NO'))).toHaveLength(2)
    const localesUsed = buildViewTextSpy.mock.calls.map((c) => c[2] as string)
    expect(localesUsed.filter((l) => l === 'en')).toHaveLength(2)
    expect(localesUsed.filter((l) => l === 'no')).toHaveLength(2)
    for (const v of useStore.getState().data.views) {
      expect(v.last_exported_at).toBeTruthy()
    }
  })

  it('renames the active view', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // The name is display-only until opened with the edit pencil.
    await userEvent.click(screen.getByRole('button', { name: /edit view name/i }))
    const nameInput = screen.getByDisplayValue('New View')
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, 'Board CV')
    expect(useStore.getState().data.views[0].name).toBe('Board CV')
  })

  it('records a purpose note on the view and shows it on the card', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // Purpose is read-only until the edit pencil is clicked (like the name).
    await userEvent.click(screen.getByRole('button', { name: /edit purpose/i }))
    await userEvent.type(screen.getByLabelText(/purpose/i), 'For the Equinor architect role')
    expect(useStore.getState().data.views[0].purpose).toBe('For the Equinor architect role')

    // Back on the list, the note is what tells the views apart.
    await userEvent.click(screen.getByRole('button', { name: /all views/i }))
    expect(screen.getByText('For the Equinor architect role')).toBeInTheDocument()
  })

  it('shows the purpose read-only with a pencil; the "never exported" caveat only in edit mode', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // Read-only: the "Purpose" label shows, but there's no editable textbox and
    // no "never exported" caveat until you open it.
    expect(screen.getByText('Purpose')).toBeInTheDocument()
    expect(screen.queryByText(/never exported/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /purpose/i })).not.toBeInTheDocument()

    // The pencil opens edit mode → the textbox and the caveat appear.
    await userEvent.click(screen.getByRole('button', { name: /edit purpose/i }))
    expect(screen.getByRole('textbox', { name: /purpose/i })).toBeInTheDocument()
    expect(screen.getByText(/never exported/i)).toBeInTheDocument()
  })

  it('keeps the purpose note out of the exported document', async () => {
    // The note sits right above the exported Introduction field; it is a note
    // to self and must never reach a render path.
    seed()
    useStore.setState({
      data: {
        ...emptyStore(),
        views: [makeView({ purpose: 'SECRET-INTERNAL-NOTE', sections: buildViewSections() })],
      },
    })
    const view = useStore.getState().data.views[0]
    const html = buildViewHtml(useStore.getState().data, view, 'en')
    expect(html).not.toContain('SECRET-INTERNAL-NOTE')
  })

  it('section rows are collapsed by default and expand to reveal style overrides + items', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // Collapsed by default: no style-overrides panels are rendered yet.
    expect(screen.queryAllByText(/section settings/i)).toHaveLength(0)

    // Expanding one section reveals its style overrides immediately (no second
    // click) — they are almost always what needs adjusting.
    const expandBtns = screen.getAllByRole('button', { name: /^expand .* settings$/i })
    expect(expandBtns.length).toBeGreaterThan(0)
    await userEvent.click(expandBtns[0])
    expect(screen.getAllByText(/section settings/i)).toHaveLength(1)
  })

  it('expands and collapses a section by clicking its box (not just the arrow)', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // Collapsed by default — no style-override panels rendered.
    expect(screen.queryAllByText(/section settings/i)).toHaveLength(0)

    // Click the section TITLE (outside the off/summary/full toggle) → expands.
    const expandBtn = screen.getAllByRole('button', { name: /^expand .* settings$/i })[0]
    const row = expandBtn.closest('.rv-sec-row') as HTMLElement
    await userEvent.click(row.querySelector('.rv-sec-title') as HTMLElement)
    expect(within(row).getAllByText(/section settings/i).length).toBeGreaterThan(0)

    // Click the title again → collapses.
    await userEvent.click(row.querySelector('.rv-sec-title') as HTMLElement)
    expect(within(row).queryAllByText(/section settings/i)).toHaveLength(0)
  })

  it('the Tabulated mode maps to summary detail + tabulate, and Summary clears it', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // Projects supports all four modes (unlike the professional summary).
    const row = screen.getByText('Projects').closest('.rv-sec-row') as HTMLElement
    const secOf = () => useStore.getState().data.views[0].sections.find((s) => s.key === 'projects')!

    await userEvent.click(within(row).getByRole('radio', { name: /^tabulated$/i }))
    expect(secOf().detail).toBe('summary')
    expect(secOf().style?.tabulate).toBe(true)

    await userEvent.click(within(row).getByRole('radio', { name: /^summary$/i }))
    expect(secOf().detail).toBe('summary')
    expect(secOf().style?.tabulate).toBeFalsy()
  })

  it('the professional summary offers Off, Summary and Full modes (no Tabulated)', async () => {
    // The prose block has no tabulated column layout, so that mode is excluded.
    // In the view editor the row goes by its profile-package name.
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    const row = screen.getAllByText('Profile description')
      .map((el) => el.closest('.rv-sec-row')).find(Boolean) as HTMLElement
    const names = within(row).getAllByRole('radio').map((r) => r.textContent)
    expect(names).toEqual(['Off', 'Summary', 'Full'])
  })

  it('lays the item parts out in the groups the mode has', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    const row = screen.getByText('Projects').closest('.rv-sec-row') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: /^expand .* settings$/i }))
    // Full mode: the parts sit in groups, the heading first.
    expect(within(row).getByRole('button', { name: 'Move Heading group' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Move Content group' })).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('radio', { name: /^summary$/i }))
    expect(within(row).getByRole('button', { name: 'Move Content group' })).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'Move More details group' })).not.toBeInTheDocument()
    // A grid has columns, not lines: no groups to draw.
    await userEvent.click(within(row).getByRole('radio', { name: /^tabulated$/i }))
    expect(within(row).queryByRole('button', { name: /^Move .* group$/ })).not.toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Move Project name' })).toBeInTheDocument()
  })

  it('stores the whole parts list on the first edit', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    const row = screen.getByText('Projects').closest('.rv-sec-row') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: /^expand .* settings$/i }))
    await userEvent.click(within(row).getByRole('button', { name: 'Hide Customer' }))
    const view = useStore.getState().data.views[0]
    const parts = view.sections.find((x) => x.key === 'projects')!.style!.full_parts!
    expect(parts.find((p) => p.key === 'customer')!.show).toBe(false)
    expect(parts.find((p) => p.key === 'name')).toMatchObject({ show: true, head: true })
    expect(parts.length).toBeGreaterThan(10)
  })

  it('offers a per-section item sort in the expanded panel', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    const expandBtn = screen.getAllByRole('button', { name: /^expand .* settings$/i })[0]
    await userEvent.click(expandBtn)
    expect(screen.getAllByLabelText(/section item sort/i).length).toBeGreaterThan(0)
  })

  it('an Off section keeps its expander and expands to items but hides style overrides', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    // Turn the first section off.
    await userEvent.click(screen.getAllByRole('radio', { name: /^off$/i })[0])
    // Off sections keep an expander (labelled "… items", not "… settings").
    const expandBtn = screen.getAllByRole('button', { name: /^expand .* items$/i })[0]
    const row = expandBtn.closest('.rv-sec-row') as HTMLElement
    await userEvent.click(expandBtn)
    // Expanded, but with no style-overrides panel (nothing to style when hidden).
    expect(within(row).queryAllByText(/section settings/i)).toHaveLength(0)
  })

  it('clicking the detail toggle does not expand the section', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    // Clicking "summary" changes the detail but must NOT expand the box.
    const summaryBtns = screen.getAllByRole('radio', { name: /^summary$/i })
    await userEvent.click(summaryBtns[0])
    expect(screen.queryAllByText(/section settings/i)).toHaveLength(0)
  })

  it('switches a section to off via the detail toggle', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // promoted_projects defaults to 'off', so a fresh view already has one
    // 'off' section. The first section row (Profile & Summary) is 'full'.
    const offBefore = useStore.getState().data.views[0].sections.filter((s) => s.detail === 'off').length

    // Click the first section's "off" radio button.
    const offBtns = screen.getAllByRole('radio', { name: /^off$/i })
    await userEvent.click(offBtns[0])

    const offAfter = useStore.getState().data.views[0].sections.filter((s) => s.detail === 'off').length
    expect(offAfter).toBe(offBefore + 1)
  })

  it('switches a section to summary via the detail toggle', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    const summaryBtns = screen.getAllByRole('radio', { name: /^summary$/i })
    await userEvent.click(summaryBtns[0])

    const summaryCount = useStore.getState().data.views[0].sections.filter((s) => s.detail === 'summary').length
    expect(summaryCount).toBe(1)
  })

  it('lists every project under Promoted Projects once it shows all items, and finds one by text', async () => {
    seed()
    useStore.setState({ data: { ...emptyStore(), projects: [
      makeProject({ id: 'p1', sort_order: 0, customer: { en: 'Acme' }, starred: true }),
      ...['Borealis', 'Cobalt', 'Delta', 'Eider', 'Fjord'].map((c, i) =>
        makeProject({ id: `p${i + 2}`, sort_order: i + 1, customer: { en: c } })),
    ] } })
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    const v = useStore.getState().data.views[0]
    useStore.getState().updateItem('views', v.id, {
      sections: v.sections.map((s) => (s.key === 'promoted_projects' ? { ...s, detail: 'full' } : s)),
    })
    await userEvent.click(screen.getByRole('button', { name: /^Expand Promoted Projects/ }))
    const list = screen.getByRole('group', { name: 'Promoted Projects items' })
    expect(within(list).getAllByRole('checkbox', { name: /Acme|Borealis|Fjord/ })).toHaveLength(1)

    await userEvent.selectOptions(within(list).getByLabelText('Section item selection'), 'all')
    expect(within(list).getByRole('checkbox', { name: /Fjord/ })).toBeInTheDocument()

    await userEvent.type(within(list).getByRole('searchbox', { name: 'Find Promoted Projects items' }), 'fjo')
    expect(within(list).getByRole('checkbox', { name: /Fjord/ })).toBeInTheDocument()
    expect(within(list).queryByRole('checkbox', { name: /Acme/ })).not.toBeInTheDocument()
  })

  it('sets a Promoted Projects note and where it sits', async () => {
    seed()
    useStore.setState({ data: { ...emptyStore(), projects: [
      makeProject({ id: 'p1', sort_order: 0, customer: { en: 'Acme' }, starred: true }),
    ] } })
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    const v = useStore.getState().data.views[0]
    useStore.getState().updateItem('views', v.id, {
      sections: v.sections.map((s) => (s.key === 'promoted_projects' ? { ...s, detail: 'full' } : s)),
    })
    await userEvent.click(screen.getByRole('button', { name: /^Expand Promoted Projects/ }))
    const promoted = () => useStore.getState().data.views[0].sections.find((s) => s.key === 'promoted_projects')!

    await userEvent.type(screen.getByRole('textbox', { name: /^Section note/ }), 'See Projects')
    expect(promoted().style?.note_text?.en).toBe('See Projects')
    expect(promoted().style?.note_position).toBeUndefined()

    await userEvent.click(screen.getByRole('button', { name: /^Section note placement/ }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Under the project list' }))
    expect(promoted().style?.note_position).toBe('after')

    await userEvent.click(screen.getByRole('button', { name: 'Bold note' }))
    await userEvent.click(screen.getByRole('button', { name: 'Italic note' }))
    await userEvent.click(screen.getByRole('button', { name: 'Centre note' }))
    expect(promoted().style).toMatchObject({ note_bold: true, note_italic: false, note_align: 'center' })
    await userEvent.click(screen.getByRole('button', { name: 'Align left note' }))
    expect(promoted().style?.note_align).toBeUndefined()
    // Only Promoted Projects offers a note.
    expect(screen.getAllByRole('textbox', { name: /^Section note/ })).toHaveLength(1)
  })

  it('arranges a section in this view only, starting from the order on screen', async () => {
    seed()
    useStore.setState({ data: { ...emptyStore(), courses: [
      makeCourse({ id: 'c1', sort_order: 0, name: { en: 'Alpha' } }),
      makeCourse({ id: 'c2', sort_order: 1, name: { en: 'Beta' } }),
    ] } })
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Expand Courses settings' }))
    await userEvent.selectOptions(screen.getByLabelText('Section item sort'), 'view')
    const courses = () => useStore.getState().data.views[0].sections.find((s) => s.key === 'courses')!
    expect(courses().sort).toBe('view')
    expect(courses().order).toEqual(['c1', 'c2'])
    // The master order is untouched, and the rows can be dragged.
    expect(useStore.getState().data.courses.map((c) => c.sort_order)).toEqual([0, 1])
    expect(screen.getByRole('button', { name: 'Move Alpha in this view' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reset to master order' }))
    expect(courses().order).toBeUndefined()
  })

  it('changes view-level density via the styling controls', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // The styling is folded under Document setup; open it, and scope to it —
    // sections also have a density override control.
    await userEvent.click(screen.getByRole('button', { name: /^Styling/ }))
    const stylingBlock = screen.getByText('Document setup').closest('.rv-section-block') as HTMLElement
    const densitySelect = within(stylingBlock).getByLabelText(/density/i)
    await userEvent.selectOptions(densitySelect, 'compact')

    expect(useStore.getState().data.views[0].style.density).toBe('compact')
  })

  it('tailors a view from a pasted LLM response (paste → review → create)', async () => {
    seed()
    const store = useStore.getState().data
    useStore.setState({
      data: {
        ...store,
        projects: [
          ...store.projects,
          {
            ...((await import('../fixtures')).makeProject({ id: 'p-keep', customer: { en: 'KeepCo' } })),
          },
          {
            ...((await import('../fixtures')).makeProject({ id: 'p-drop', customer: { en: 'DropCo' } })),
          },
        ],
      },
    })
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /tailor from job posting/i }))

    const response = JSON.stringify({
      $schema: 'resumestudio-tailor/v1',
      view_name: 'Platform CV',
      introduction: 'A strong fit.',
      section_detail: { educations: 'off' },
      exclude_item_ids: ['p-drop'],
      gaps: ['Kubernetes'],
    })
    await userEvent.click(screen.getByPlaceholderText(/"\$schema": "resumestudio-tailor\/v1"/i))
    await userEvent.paste(response)
    await userEvent.click(screen.getByRole('button', { name: /review proposal/i }))

    // Preview shows the diff: excluded item title + gap list.
    expect(screen.getByText('DropCo')).toBeInTheDocument()
    expect(screen.getByText('Kubernetes')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /create this view/i }))
    const views = useStore.getState().data.views
    expect(views).toHaveLength(1)
    expect(views[0].name).toBe('Platform CV')
    expect(views[0].excluded_item_ids).toEqual(['p-drop'])
    expect(views[0].profile?.summary_short?.en).toBe('<p>A strong fit.</p>')
    expect(views[0].sections.find((s) => s.key === 'educations')?.detail).toBe('off')
    // Applying opened the new view in the editor.
    expect(screen.getByRole('button', { name: /all views/i })).toBeInTheDocument()
  })

  it('applies an export template: seeds style/header/footer + records template_id', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    await userEvent.click(screen.getByRole('button', { name: /^Styling/ }))
    const templateSelect = screen.getByLabelText(/template/i)
    await userEvent.selectOptions(templateSelect, 'minimal-one-pager')

    const view = useStore.getState().data.views[0]
    expect(view.template_id).toBe('minimal-one-pager')
    expect(view.style.density).toBe('compact')
    expect(view.header.photo_placement).toBe('none')
    expect(view.footer.separator).toBe('none')
    // Section detail got seeded (recommendations off on the one-pager).
    expect(view.sections.find((s) => s.key === 'recommendations')?.detail).toBe('off')
    // Style stays user-tweakable after applying a template.
    const stylingBlock = screen.getByText('Document setup').closest('.rv-section-block') as HTMLElement
    await userEvent.selectOptions(within(stylingBlock).getByLabelText(/density/i), 'spacious')
    expect(useStore.getState().data.views[0].style.density).toBe('spacious')
  })

  it('seeds the export language from the view and persists a change', async () => {
    const { makeView, makeResume } = await import('../fixtures')
    const view = makeView({ id: 'v1', name: 'Board CV', export_locale: 'no' })
    useStore.setState({
      data: {
        ...emptyStore(),
        resume: makeResume({ supported_locales: ['en', 'no'] }),
        views: [view],
      },
      hasData: true, primaryLocale: 'en', secondaryLocale: null,
      activeSection: 'views', activeViewId: 'v1', expandedItemId: null, mutationCount: 0,
    })
    render(<ResumeViewsEditor />)

    const select = screen.getByLabelText(/export language/i) as HTMLSelectElement
    // Seeded from the persisted view locale
    expect(select.value).toBe('no')

    await userEvent.selectOptions(select, 'en')
    expect(useStore.getState().data.views[0].export_locale).toBe('en')
  })

  it('lists Skills Showcase categories (not raw skills) as excludable items', async () => {
    const { makeSkill, makeSkillCategory } = await import('../fixtures')
    const store = emptyStore()
    store.skill_categories = [makeSkillCategory({ id: 'cat1', name: { en: 'Languages' } })]
    store.skills = [makeSkill({ id: 'sk1', name: { en: 'TypeScript' }, category_id: 'cat1', is_highlighted: true })]
    useStore.setState({
      data: store, hasData: true, primaryLocale: 'en', secondaryLocale: null,
      activeSection: 'views', expandedItemId: null, mutationCount: 0,
    })
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // Scope to the Skills Showcase section row (its title is unique).
    const showcaseTitle = screen.getByText('Skills Showcase')
    const sectionRow = showcaseTitle.closest('.rv-sec-row')!
    // Section rows are collapsed by default — expand to reveal the item list.
    await userEvent.click(within(sectionRow as HTMLElement).getByRole('button', { name: /expand skills showcase/i }))
    // The category name appears as an excludable item; the raw skill name does not.
    expect(sectionRow.textContent).toContain('Languages')
    expect(sectionRow.textContent).not.toContain('TypeScript')

    const checkbox = Array.from(sectionRow.querySelectorAll('label.rv-item-row'))
      .find((el) => el.textContent?.includes('Languages'))!
      .querySelector('input[type="checkbox"]')!
    await userEvent.click(checkbox)
    expect(useStore.getState().data.views[0].excluded_item_ids).toContain('cat1')
  })

  it('a CV with no profile writes the view’s own title directly', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    await userEvent.type(await screen.findByLabelText(/^Title \(this view\)/), 'Board member')
    const v = useStore.getState().data.views[0]
    expect(v.profile?.source_id).toBeNull()
    expect(v.profile?.tag_line?.en).toBe('Board member')
  })

  describe('preview pop-out / pop-in', () => {
    // A stand-in for the popped-out window: jsdom doesn't implement window.open.
    function fakeWindow() {
      return {
        document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
        focus: vi.fn(), close: vi.fn(), closed: false,
      }
    }

    afterEach(() => vi.restoreAllMocks())

    async function openViewEditor() {
      seed()
      render(<ResumeViewsEditor />)
      await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    }

    it('pops out to a window (hiding the inline pane) and pops back in, killing the window', async () => {
      const win = fakeWindow()
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window)
      await openViewEditor()

      // Inline preview visible to start.
      expect(screen.getByTitle('Resume View preview')).toBeInTheDocument()

      // Pop out: opens a window, writes the HTML, hides the inline pane, and the
      // button flips to "Pop in". (The pane unmounts a tick after the click, so
      // wait for the button flip / iframe removal rather than asserting sync.)
      await userEvent.click(screen.getByRole('button', { name: /^pop out$/i }))
      expect(openSpy).toHaveBeenCalledTimes(1)
      expect(win.document.write).toHaveBeenCalled()
      await screen.findByRole('button', { name: /^pop in$/i })
      await waitFor(() => expect(screen.queryByTitle('Resume View preview')).not.toBeInTheDocument())

      // Pop in: closes the window and restores the inline pane.
      await userEvent.click(screen.getByRole('button', { name: /^pop in$/i }))
      expect(win.close).toHaveBeenCalledTimes(1)
      expect(await screen.findByTitle('Resume View preview')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^pop out$/i })).toBeInTheDocument()
    })

    it('can re-show the inline preview while the pop-out window is still active', async () => {
      const win = fakeWindow()
      vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window)
      await openViewEditor()

      await userEvent.click(screen.getByRole('button', { name: /^pop out$/i }))
      // Inline hidden, but the window is still open (still showing "Pop in").
      await screen.findByRole('button', { name: /^pop in$/i })
      await waitFor(() => expect(screen.queryByTitle('Resume View preview')).not.toBeInTheDocument())

      // Show preview brings the inline pane back WITHOUT closing the window.
      await userEvent.click(screen.getByRole('button', { name: /show preview/i }))
      expect(await screen.findByTitle('Resume View preview')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^pop in$/i })).toBeInTheDocument()
      expect(win.close).not.toHaveBeenCalled()
    })

    it('surfaces a clear error when the browser blocks the pop-up', async () => {
      vi.spyOn(window, 'open').mockReturnValue(null)
      await openViewEditor()
      await userEvent.click(screen.getByRole('button', { name: /^pop out$/i }))
      expect(screen.getByRole('alert')).toHaveTextContent(/allow pop-ups/i)
      // The inline preview stays put when the window couldn't open.
      expect(screen.getByTitle('Resume View preview')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^pop out$/i })).toBeInTheDocument()
    })
  })

  it('exposes export actions via the top "Export view" dropdown', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))

    // The export controls now live at the top, beside the preview toggle: an
    // "Export view" dropdown and the language selector (which also drives the
    // live preview).
    expect(screen.getByLabelText(/export language/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /export view/i }))
    expect(screen.getByRole('menuitem', { name: /^pdf$/i })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /word \(\.docx\)/i })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /text \(ats\)/i })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /markdown/i })).toBeInTheDocument()
  })
})

describe('<ResumeViewsEditor> — list order', () => {
  beforeEach(() => {
    resetStore()
    useStore.setState({
      data: { ...emptyStore(), views: [
        makeView({ id: 'v1', name: 'Board CV', created_at: '2026-03-01T00:00:00Z' }),
        makeView({ id: 'v2', name: 'Acme bid', created_at: '2026-01-01T00:00:00Z' }),
        makeView({ id: 'v3', name: 'Consulting', created_at: '2026-02-01T00:00:00Z' }),
      ] },
      hasData: true, primaryLocale: 'en', secondaryLocale: null, currentResumeId: 'r1',
      activeSection: 'views', activeViewId: null, mutationCount: 0, sectionSort: {},
    })
    localStorage.clear()
  })

  const cardNames = () => [...document.querySelectorAll('.rv-card-name')].map((n) => n.textContent)
  const menuNames = () => [...document.querySelectorAll('.sb-subitem .sb-item-label')].map((n) => n.textContent)

  it('applies the chosen order to the overview page and the sidebar menu alike', async () => {
    render(<><Sidebar /><ResumeViewsEditor /></>)
    expect(cardNames()).toEqual(['Board CV', 'Acme bid', 'Consulting'])
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'alpha')
    expect(cardNames()).toEqual(['Acme bid', 'Board CV', 'Consulting'])
    expect(menuNames()).toEqual(['Acme bid', 'Board CV', 'Consulting'])
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'created')
    expect(cardNames()).toEqual(['Board CV', 'Consulting', 'Acme bid'])
    expect(menuNames()).toEqual(['Board CV', 'Consulting', 'Acme bid'])
  })

  it('moves a view by hand, which switches the list to Custom order and survives as sort_order', async () => {
    render(<><Sidebar /><ResumeViewsEditor /></>)
    await userEvent.click(screen.getByRole('button', { name: 'Move Consulting up' }))
    expect(cardNames()).toEqual(['Board CV', 'Consulting', 'Acme bid'])
    expect(menuNames()).toEqual(['Board CV', 'Consulting', 'Acme bid'])
    expect(screen.getByRole('button', { name: 'Move Board CV up' })).toBeDisabled()
    expect(useStore.getState().data.views.map((v) => [v.id, v.sort_order])).toEqual([['v1', 0], ['v3', 1], ['v2', 2]])
  })

  it('asks before a hand move replaces an alphabetical order, and keeps it on cancel', async () => {
    // The view arrows called reorderItem straight, so an alphabetical list
    // silently became Custom: the one reorder control that skipped the guard.
    render(<><Sidebar /><ResumeViewsEditor /></>)
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'alpha')
    await userEvent.click(screen.getByRole('button', { name: 'Move Consulting up' }))
    await resolveConfirm('cancel')
    expect(useStore.getState().sectionSort.views).toBe('alpha')
    expect(cardNames()).toEqual(['Acme bid', 'Board CV', 'Consulting'])
    expect(useStore.getState().mutationCount).toBe(0)
  })

  it('switches to Custom only once the move is confirmed', async () => {
    render(<><Sidebar /><ResumeViewsEditor /></>)
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'alpha')
    await userEvent.click(screen.getByRole('button', { name: 'Move Consulting up' }))
    await resolveConfirm('confirm')
    expect(useStore.getState().sectionSort.views).toBe('custom')
    expect(cardNames()).toEqual(['Acme bid', 'Consulting', 'Board CV'])
  })
})

describe('<ResumeViewsEditor> — layout', () => {
  beforeEach(() => resetStore())

  it('opens on the job — name, template, sections — then the package, then the set-once setup (U9)', async () => {
    seed()
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    const blocks = [...document.querySelectorAll('.rv-section-block .rv-block-heading')].map((h) => h.textContent)
    expect(blocks).toEqual(['Template', 'Sections', 'Title and contact', 'Introduction', 'Profile description', 'Competencies', 'This export', 'Document setup'])
    // A new view no longer opens on the logo override: the photo and logo are
    // set once, under Document setup, folded until asked for.
    const first = document.querySelector('.rv-section-block') as HTMLElement
    expect(within(first).queryByText('Photo override (this view)')).toBeNull()
    expect(screen.getByRole('button', { name: /^Photo and logo/ })).toHaveAttribute('aria-expanded', 'false')
    const titleBlock = screen.getByText('Title and contact').closest('.rv-section-block') as HTMLElement
    expect(within(titleBlock).getByText('Email override (this view)')).toBeInTheDocument()
    const exportBlock = screen.getByText('This export').closest('.rv-section-block') as HTMLElement
    expect(within(exportBlock).getByRole('checkbox', { name: 'Anonymize clients' })).toBeInTheDocument()
    // Set once, so folded until asked for.
    for (const name of [/^Styling/, /^Header layout/, /^Footer/]) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'false')
    }
    expect(screen.queryByLabelText('Accent colour')).toBeNull()
  })
})

describe('<ResumeViewsEditor> — the editor says what the document does', () => {
  beforeEach(() => resetStore())

  const rowOf = (label: string) => screen.getAllByText(label)
    .map((el) => el.closest('.rv-sec-row')).find(Boolean) as HTMLElement

  // A new view, opened, then given the settings under test.
  const openView = async (patch: Record<string, unknown> = {}) => {
    useStore.setState({
      data: { ...emptyStore(), courses: [makeCourse({ id: 'c1' })] },
      hasData: true, primaryLocale: 'en', secondaryLocale: null,
      activeSection: 'views', expandedItemId: null, mutationCount: 0,
    })
    render(<ResumeViewsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /new view/i }))
    const v = useStore.getState().data.views[0]
    const sections = (patch.sections as Array<{ key: string }> | undefined)
    useStore.getState().updateItem('views', v.id, {
      ...patch,
      ...(sections ? { sections: v.sections.map((s) => sections.find((x) => x.key === s.key) ?? s) } : {}),
    } as never)
    await waitFor(() => expect(screen.getAllByText('Profile description').length).toBeGreaterThan(0))
  }

  it('shows a section inheriting the view\u2019s Tabulated as Tabulated, and Summary really leaves it', async () => {
    await openView({
      style: { ...DEFAULT_VIEW_STYLE, tabulate: true },
      sections: [{ key: 'courses', detail: 'summary', sort_order: 0 }],
    })
    const row = rowOf('Courses')
    expect(within(row).getByRole('radio', { name: 'Tabulated' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(within(row).getByRole('radio', { name: 'Summary' }))
    const sec = useStore.getState().data.views[0].sections.find((s) => s.key === 'courses')!
    expect(sec.style?.tabulate).toBe(false)
    expect(within(rowOf('Courses')).getByRole('radio', { name: 'Summary' })).toHaveAttribute('aria-checked', 'true')
  })

  it('tells the profile blocks at the top where, or whether, they print', async () => {
    await openView({
      sections: [
        { key: 'courses', detail: 'full', sort_order: 0 },
        { key: 'key_qualifications', detail: 'full', sort_order: 1 },
        { key: 'key_competencies', detail: 'off', sort_order: 2 },
      ],
    })
    expect(screen.getByText(/^Printed as section 2 of /)).toBeInTheDocument()
    expect(screen.getByText(/^Off in this view/)).toBeInTheDocument()
  })

  it('offers no "starred only" choice on a section whose items cannot be starred', async () => {
    await openView({ sections: [{ key: 'spoken_languages', detail: 'full', sort_order: 0 }] })
    const row = rowOf('Languages')
    await userEvent.click(within(row).getByRole('button', { name: /^expand .* (settings|items)$/i }))
    expect(within(row.parentElement!).queryByRole('combobox', { name: 'Section item selection' })).not.toBeInTheDocument()
  })
})
