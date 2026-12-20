/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ResumeViewsEditor } from '../../src/components/editor/ResumeViewsEditor'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeView, makeCourse, makeWork } from '../fixtures'

// The page count would lazy-load pdfmake; nothing here reads it.
vi.mock('../../src/lib/export/pdfExporter', () => ({
  fitPdfLayout: vi.fn().mockResolvedValue({ pages: 1, fit: {} }),
  exportPdf: vi.fn().mockResolvedValue(undefined),
}))

// jsdom lays nothing out, so the scroll itself is the seam: the lib function is
// unit-tested (tests/lib/views/previewJump.test.ts); this file tests when the
// editor calls it, and on which window.
const scrollPreviewToSection = vi.fn((_win: Window | null | undefined, _key: string, _smooth: boolean): number | null => 0)
vi.mock('../../src/lib/views/previewJump', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/lib/views/previewJump')>()
  return {
    ...mod,
    scrollPreviewToSection: (win: Window | null | undefined, key: string, smooth: boolean) =>
      scrollPreviewToSection(win, key, smooth),
  }
})

const jumpedTo = () => scrollPreviewToSection.mock.calls.map((c) => c[1])

function seed() {
  const data = emptyStore()
  data.work_experiences.push(makeWork({ employer: { en: 'Acme' } }))
  data.courses.push(makeCourse(), makeCourse({ name: { en: 'Second course' } }))
  data.views.push(makeView({
    id: 'v1',
    sections: [
      { key: 'work_experiences', detail: 'full', sort_order: 0 },
      { key: 'courses', detail: 'summary', sort_order: 1 },
      { key: 'spoken_languages', detail: 'off', sort_order: 2 },
    ],
  }))
  useStore.setState({
    data, hasData: true, primaryLocale: 'en', secondaryLocale: null,
    activeSection: 'views', expandedItemId: null, mutationCount: 0, activeViewId: 'v1',
  })
}

const frame = () => screen.getByTitle('Resume View preview') as HTMLIFrameElement
const rowOf = (name: RegExp) => screen.getByRole('button', { name }).closest('.rv-sec-row') as HTMLElement

/** Wait for the debounced rebuild to reach the iframe, then let it "load". */
async function rebuiltAndLoaded(before: string | null) {
  await waitFor(() => expect(frame().getAttribute('srcdoc')).not.toBe(before))
  fireEvent.load(frame())
}

describe('jumping the view preview to a section', () => {
  beforeEach(() => {
    resetStore()
    scrollPreviewToSection.mockClear()
    seed()
  })

  it('"Show in preview" scrolls the preview to that section without changing the view', async () => {
    render(<ResumeViewsEditor />)
    const before = useStore.getState().data.views[0]
    fireEvent.click(screen.getByRole('button', { name: /show courses in preview/i }))
    expect(scrollPreviewToSection).toHaveBeenCalledWith(frame().contentWindow, 'courses', true)
    expect(useStore.getState().data.views[0]).toBe(before)
  })

  it('offers no jump for a section that is off, and says why', async () => {
    render(<ResumeViewsEditor />)
    const btn = screen.getByRole('button', { name: /^show languages in preview$/i })
    expect(btn).toHaveAttribute('aria-disabled', 'true')
    expect(btn).toHaveAttribute('title', expect.stringMatching(/not printed/i))
    fireEvent.click(btn)
    expect(scrollPreviewToSection).not.toHaveBeenCalled()
    // Clicking it does not expand the row either.
    expect(screen.getByRole('button', { name: /expand languages items/i })).toHaveAttribute('aria-expanded', 'false')
  })

  it('a change to a section’s config shows that section once the rebuilt preview loads', async () => {
    render(<ResumeViewsEditor />)
    const before = frame().getAttribute('srcdoc')
    fireEvent.click(within(rowOf(/show courses in preview/i)).getByRole('radio', { name: /^full$/i }))
    // Nothing jumps before the new document is there to jump in.
    expect(scrollPreviewToSection).not.toHaveBeenCalled()
    await rebuiltAndLoaded(before)
    expect(jumpedTo()).toContain('courses')
    expect(scrollPreviewToSection).toHaveBeenCalledWith(frame().contentWindow, 'courses', true)
  })

  it('a later rebuild that nobody asked to jump keeps the reader’s place', async () => {
    render(<ResumeViewsEditor />)
    let before = frame().getAttribute('srcdoc')
    fireEvent.click(within(rowOf(/show courses in preview/i)).getByRole('radio', { name: /^full$/i }))
    await rebuiltAndLoaded(before)
    expect(jumpedTo()).toContain('courses')
    // 400 ms after the load the section is pinned again, instantly, so a
    // smooth scroll cut short by the settling layout still lands; after that
    // the jump is done with.
    await waitFor(() => expect(scrollPreviewToSection).toHaveBeenLastCalledWith(frame().contentWindow, 'courses', false))
    scrollPreviewToSection.mockClear()

    // A view-wide change (not one section's config) rebuilds without jumping.
    before = frame().getAttribute('srcdoc')
    fireEvent.click(screen.getByRole('checkbox', { name: /starred items only/i }))
    await rebuiltAndLoaded(before)
    expect(scrollPreviewToSection).not.toHaveBeenCalled()
  })

  it('typing in a section’s text field jumps once, when the field is left, not per keystroke', async () => {
    render(<ResumeViewsEditor />)
    fireEvent.click(screen.getByRole('button', { name: /expand courses settings/i }))
    const heading = screen.getByRole('textbox', { name: /custom heading/i })
    const before = frame().getAttribute('srcdoc')
    await userEvent.type(heading, 'Tr')
    await rebuiltAndLoaded(before)
    expect(scrollPreviewToSection).not.toHaveBeenCalled()

    // Leaving the field commits, and the rebuild has already landed, so the
    // section is shown in the document that is there.
    fireEvent.blur(heading)
    expect(scrollPreviewToSection).toHaveBeenCalledTimes(1)
    expect(scrollPreviewToSection).toHaveBeenCalledWith(frame().contentWindow, 'courses', true)
  })

  it('does not jump while the preview is hidden; "Show in preview" brings it back and jumps', async () => {
    render(<ResumeViewsEditor />)
    fireEvent.click(screen.getAllByRole('button', { name: /hide preview/i })[0])
    await waitFor(() => expect(screen.queryByTitle('Resume View preview')).not.toBeInTheDocument())

    fireEvent.click(within(rowOf(/show courses in preview/i)).getByRole('radio', { name: /^full$/i }))
    fireEvent.click(screen.getByRole('button', { name: /show preview/i }))
    fireEvent.load(await screen.findByTitle('Resume View preview'))
    expect(scrollPreviewToSection).not.toHaveBeenCalled()

    fireEvent.click(screen.getAllByRole('button', { name: /hide preview/i })[0])
    await waitFor(() => expect(screen.queryByTitle('Resume View preview')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /show courses in preview/i }))
    fireEvent.load(await screen.findByTitle('Resume View preview'))
    expect(scrollPreviewToSection).toHaveBeenCalledWith(frame().contentWindow, 'courses', true)
  })

  it('jumps a popped-out preview window too', async () => {
    const doc = document.implementation.createHTMLDocument('pop')
    const win = {
      closed: false, focus: vi.fn(), close: vi.fn(), scrollTo: vi.fn(),
      document: { open: vi.fn(), write: vi.fn(), close: vi.fn(), get body() { return doc.body } },
    }
    vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window)
    render(<ResumeViewsEditor />)
    fireEvent.click(screen.getByRole('button', { name: /^pop out$/i }))
    await screen.findByRole('button', { name: /^pop in$/i })

    fireEvent.click(within(rowOf(/show courses in preview/i)).getByRole('radio', { name: /^full$/i }))
    await waitFor(() => expect(scrollPreviewToSection).toHaveBeenCalledWith(win, 'courses', true))

    scrollPreviewToSection.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /show courses in preview/i }))
    expect(scrollPreviewToSection).toHaveBeenCalledWith(win, 'courses', true)
    vi.restoreAllMocks()
  })
})
