/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SummarizeAllButton } from '../../src/components/ui/SummarizeAllButton'
import { SortBar } from '../../src/components/ui/SortBar'
import { api } from '../../src/lib/sync/api'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { resolveConfirm } from '../helpers/confirm'
import { emptyStore, makeResume, makeCourse, makeRecommendation } from '../fixtures'
import type { ResumeStore } from '../../shared/types'

/** Seed the store with courses and set the visible language columns. */
function seed(courses: ResumeStore['courses'], secondary: string | null = null) {
  useStore.setState({
    data: { ...emptyStore(), resume: makeResume({ id: 'r1' }), courses },
    hasData: true,
    primaryLocale: 'no',
    secondaryLocale: secondary,
  })
}

/** Pretend the server has a summarize backend (or not). */
function backend(configured: boolean) {
  resetLlmAvailability()
  vi.spyOn(api, 'llmStatus').mockResolvedValue(
    configured
      ? { configured: true, provider: 'ollama', model: 'llama3.2:3b', local: true, highEnd: false }
      : { configured: false, provider: '', model: '', local: false, highEnd: false },
  )
}

beforeEach(() => {
  resetStore()
  vi.restoreAllMocks()
  resetLlmAvailability()
})

describe('SummarizeAllButton — when it shows', () => {
  it('shows with the count of empty fields it can fill', async () => {
    backend(true)
    seed([
      makeCourse({ id: 'c1', description: { no: 'Lang tekst' } }),
      makeCourse({ id: 'c2', description: { no: 'Mer tekst' } }),
    ])
    render(<SummarizeAllButton section="courses" />)
    expect(await screen.findByRole('button', { name: /Bulk summarize \(2\)/ })).toBeInTheDocument()
  })

  it('stays hidden when no summarize backend is configured', async () => {
    backend(false)
    seed([makeCourse({ id: 'c1', description: { no: 'Lang tekst' } })])
    render(<SummarizeAllButton section="courses" />)
    await waitFor(() => expect(api.llmStatus).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: /Bulk summarize/ })).not.toBeInTheDocument()
  })

  it('stays offered, without a count, when every summary is filled — redoing them is a choice', async () => {
    backend(true)
    seed([makeCourse({ id: 'c1', description: { no: 'Tekst' }, short_description: { no: 'Fylt' } })])
    render(<SummarizeAllButton section="courses" />)
    expect(await screen.findByRole('button', { name: /^Bulk summarize$/ })).toBeInTheDocument()
  })

  it('stays hidden when there is nothing to summarize from', async () => {
    backend(true)
    seed([makeCourse({ id: 'c1', description: {} })])
    render(<SummarizeAllButton section="courses" />)
    await waitFor(() => expect(api.llmStatus).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: /Bulk summarize/ })).not.toBeInTheDocument()
  })

  it('counts both visible columns when a secondary language is shown', async () => {
    backend(true)
    seed([makeCourse({ id: 'c1', description: { no: 'Norsk tekst', en: 'English text' } })], 'en')
    render(<SummarizeAllButton section="courses" />)
    expect(await screen.findByRole('button', { name: /Bulk summarize \(2\)/ })).toBeInTheDocument()
  })

  it('counts only the primary column when the secondary is hidden', async () => {
    backend(true)
    seed([makeCourse({ id: 'c1', description: { no: 'Norsk tekst', en: 'English text' } })], null)
    render(<SummarizeAllButton section="courses" />)
    expect(await screen.findByRole('button', { name: /Bulk summarize \(1\)/ })).toBeInTheDocument()
  })

  it('renders nothing at all for a section with no summary field', async () => {
    backend(true)
    seed([])
    const { container } = render(<SummarizeAllButton section="spoken_languages" />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('SummarizeAllButton — confirmation gate', () => {
  it('asks for confirmation before running and does nothing if cancelled', async () => {
    backend(true)
    const spy = vi.spyOn(api, 'summarize').mockResolvedValue('Nope')
    seed([makeCourse({ id: 'c1', description: { no: 'A' } })])
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(1\)/ }))

    // A confirm dialog appears describing the run; cancelling runs nothing.
    await resolveConfirm('cancel')
    expect(spy).not.toHaveBeenCalled()
    expect(useStore.getState().data.courses[0].short_description ?? {}).toEqual({})
  })
})

describe('SummarizeAllButton — running the batch', () => {
  it('fills every empty field and writes the results into the store', async () => {
    backend(true)
    vi.spyOn(api, 'summarize').mockImplementation(async (text: string) => `summary of ${text}`)
    seed([
      makeCourse({ id: 'c1', description: { no: 'Første' } }),
      makeCourse({ id: 'c2', description: { no: 'Andre' } }),
    ])
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(2\)/ }))
    await resolveConfirm('confirm')

    await waitFor(() => {
      const courses = useStore.getState().data.courses
      expect(courses[0].short_description).toEqual({ no: 'summary of Første' })
      expect(courses[1].short_description).toEqual({ no: 'summary of Andre' })
    })
  })

  it('summarizes each locale from that locale — the model writes what it reads', async () => {
    backend(true)
    const spy = vi.spyOn(api, 'summarize').mockImplementation(async (t, l) => `[${l}] ${t}`)
    seed([makeCourse({ id: 'c1', description: { no: 'Norsk kilde', en: 'English source' } })], 'en')
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(2\)/ }))
    await resolveConfirm('confirm')

    await waitFor(() => {
      expect(useStore.getState().data.courses[0].short_description).toEqual({
        no: '[no] Norsk kilde', en: '[en] English source',
      })
    })
    expect(spy).toHaveBeenCalledWith('Norsk kilde', 'no', ['Course name: A Course'], 'summary')
    expect(spy).toHaveBeenCalledWith('English source', 'en', ['Course name: A Course'], 'summary')
  })

  it('sends the item heading so the draft does not just restate it', async () => {
    // The reported failure was a summary that repeated the customer and title.
    // The model can only know those are already on screen if we tell it, and the
    // batch has to send the same context the per-field button does.
    backend(true)
    const spy = vi.spyOn(api, 'summarize').mockResolvedValue('Drafted')
    seed([makeCourse({
      id: 'c1',
      name: { en: 'Kubernetes Fundamentals' },
      program: { en: 'CNCF' },
      description: { en: 'Three days of hands-on cluster work' },
    })], 'en')
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(1\)/ }))
    await resolveConfirm('confirm')

    await waitFor(() => expect(spy).toHaveBeenCalled())
    expect(spy).toHaveBeenCalledWith(
      'Three days of hands-on cluster work',
      'en',
      ['Course name: Kubernetes Fundamentals', 'Provider: CNCF'],
      'summary',
    )
  })

  it('applies the whole batch as ONE undo step', async () => {
    backend(true)
    vi.spyOn(api, 'summarize').mockResolvedValue('A summary')
    seed([
      makeCourse({ id: 'c1', description: { no: 'A' } }),
      makeCourse({ id: 'c2', description: { no: 'B' } }),
      makeCourse({ id: 'c3', description: { no: 'C' } }),
    ])
    const before = useStore.getState().mutationCount
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(3\)/ }))
    await resolveConfirm('confirm')

    await waitFor(() => {
      expect(useStore.getState().data.courses[2].short_description).toEqual({ no: 'A summary' })
    })
    // Three fields filled, one mutation — not three.
    expect(useStore.getState().mutationCount).toBe(before + 1)
  })

  it('does not touch a summary the user already wrote', async () => {
    backend(true)
    vi.spyOn(api, 'summarize').mockResolvedValue('Drafted')
    seed([
      makeCourse({ id: 'c1', description: { no: 'A' }, short_description: { no: 'Håndskrevet' } }),
      makeCourse({ id: 'c2', description: { no: 'B' } }),
    ])
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(1\)/ }))
    await resolveConfirm('confirm')

    await waitFor(() => {
      expect(useStore.getState().data.courses[1].short_description).toEqual({ no: 'Drafted' })
    })
    expect(useStore.getState().data.courses[0].short_description).toEqual({ no: 'Håndskrevet' })
  })

  it('drops the count once there is nothing left to fill', async () => {
    backend(true)
    vi.spyOn(api, 'summarize').mockResolvedValue('Done')
    seed([makeCourse({ id: 'c1', description: { no: 'A' } })])
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(1\)/ }))
    await resolveConfirm('confirm')
    expect(await screen.findByRole('button', { name: /^Bulk summarize$/ })).toBeInTheDocument()
  })

  it('replaces existing text when the user chooses all fields', async () => {
    backend(true)
    const spy = vi.spyOn(api, 'summarize').mockResolvedValue('Fresh')
    seed([
      makeCourse({ id: 'c1', description: { no: 'A' }, short_description: { no: 'Old' } }),
      makeCourse({ id: 'c2', description: { no: 'B' } }),
    ])
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(1\)/ }))
    // Empty-only is the default; switch to all.
    expect(await screen.findByRole('radio', { name: /Only empty fields — 1 field/ })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: /All fields — 2 fields/ }))
    await resolveConfirm('confirm')
    await waitFor(() => expect(useStore.getState().data.courses[0].short_description).toEqual({ no: 'Fresh' }))
    expect(useStore.getState().data.courses[1].short_description).toEqual({ no: 'Fresh' })
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('offers only "all fields" when none is empty', async () => {
    backend(true)
    seed([makeCourse({ id: 'c1', description: { no: 'A' }, short_description: { no: 'Old' } })])
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /^Bulk summarize$/ }))
    expect(await screen.findByRole('radio', { name: /Only empty fields/ })).toBeDisabled()
    expect(screen.getByRole('radio', { name: /All fields — 1 field/ })).toBeChecked()
    await resolveConfirm('cancel')
  })

  it('keeps what succeeded when the backend fails partway, and says so', async () => {
    backend(true)
    vi.spyOn(api, 'summarize')
      .mockResolvedValueOnce('First one')
      .mockRejectedValue(new Error('Model not found'))
    seed([
      makeCourse({ id: 'c1', description: { no: 'A' } }),
      makeCourse({ id: 'c2', description: { no: 'B' } }),
      makeCourse({ id: 'c3', description: { no: 'C' } }),
    ])
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(3\)/ }))
    await resolveConfirm('confirm')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Model not found')
    expect(alert).toHaveTextContent('Kept the 1 that finished')
    expect(alert).toHaveTextContent('2 fields are left')
    expect(useStore.getState().data.courses[0].short_description).toEqual({ no: 'First one' })
    expect(useStore.getState().data.courses[1].short_description ?? {}).toEqual({})
  })

  it('reports a failure with nothing kept when the first call fails', async () => {
    backend(true)
    vi.spyOn(api, 'summarize').mockRejectedValue(new Error('Backend down'))
    seed([makeCourse({ id: 'c1', description: { no: 'A' } })])
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(1\)/ }))
    await resolveConfirm('confirm')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Backend down')
    expect(alert).not.toHaveTextContent('Kept')
    // Nothing applied
    expect(useStore.getState().mutationCount).toBe(0)
  })

  it('shows progress while running and lets the user stop', async () => {
    backend(true)
    let release: (v: string) => void = () => {}
    vi.spyOn(api, 'summarize')
      .mockImplementationOnce(() => new Promise((res) => { release = res }))
      .mockResolvedValue('Later one')
    seed([
      makeCourse({ id: 'c1', description: { no: 'A' } }),
      makeCourse({ id: 'c2', description: { no: 'B' } }),
    ])
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk summarize \(2\)/ }))
    await resolveConfirm('confirm')

    const progress = await screen.findByRole('button', { name: /Summarizing 1 of 2/ })
    // Stop
    await userEvent.click(progress)
    release('First one')

    await waitFor(() => {
      // The in-flight one is kept; the second was never requested.
      expect(useStore.getState().data.courses[0].short_description).toEqual({ no: 'First one' })
      expect(useStore.getState().data.courses[1].short_description ?? {}).toEqual({})
    })
  })
})

describe('SummarizeAllButton — continuing an interrupted pass', () => {
  beforeEach(() => localStorage.clear())

  function seedFilled() {
    seed([
      makeCourse({ id: 'c1', description: { no: 'A' }, short_description: { no: 'Old A' } }),
      makeCourse({ id: 'c2', description: { no: 'B' }, short_description: { no: 'Old B' } }),
      makeCourse({ id: 'c3', description: { no: 'C' }, short_description: { no: 'Old C' } }),
    ])
    useStore.setState({ currentResumeId: 'r1' })
  }

  it('resumes a REPLACE pass over only the fields it did not reach', async () => {
    // Every field had text before the pass and still does after it, so nothing
    // about the CV can say where it stopped — the stored remainder does.
    backend(true)
    const spy = vi.spyOn(api, 'summarize')
      .mockResolvedValueOnce('New A')
      .mockRejectedValueOnce(new Error('Quota exhausted'))
    seedFilled()
    const { unmount } = render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /^Bulk summarize$/ }))
    await resolveConfirm('confirm')
    expect(await screen.findByRole('alert')).toHaveTextContent('2 fields are left')
    expect(useStore.getState().data.courses[0].short_description).toEqual({ no: 'New A' })
    unmount()

    // A reload later: the button says there is a pass to finish, and the
    // dialog defaults to finishing it.
    spy.mockReset().mockImplementation(async (text: string) => `New ${text}`)
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Continue bulk summarize \(2 left\)/ }))
    expect(await screen.findByRole('radio', { name: /Continue the unfinished replace pass — 2 fields left/ })).toBeChecked()
    await resolveConfirm('confirm')

    await waitFor(() => expect(useStore.getState().data.courses[2].short_description).toEqual({ no: 'New C' }))
    expect(spy.mock.calls.map((c) => c[0])).toEqual(['B', 'C'])
    expect(useStore.getState().data.courses[1].short_description).toEqual({ no: 'New B' })
    expect(await screen.findByRole('button', { name: /^Bulk summarize$/ })).toBeInTheDocument()
    expect(localStorage.getItem('rs.bulkRun.r1.courses')).toBeNull()
  })

  it('starting a new pass instead discards the unfinished one', async () => {
    backend(true)
    vi.spyOn(api, 'summarize').mockResolvedValueOnce('New A').mockRejectedValueOnce(new Error('Quota exhausted'))
    seedFilled()
    const { unmount } = render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /^Bulk summarize$/ }))
    await resolveConfirm('confirm')
    await screen.findByRole('alert')
    unmount()

    const spy = vi.mocked(api.summarize)
    spy.mockReset().mockResolvedValue('Fresh')
    render(<SummarizeAllButton section="courses" />)
    await userEvent.click(await screen.findByRole('button', { name: /Continue bulk summarize/ }))
    await userEvent.click(await screen.findByRole('radio', { name: /All fields — 3 fields/ }))
    await resolveConfirm('confirm')
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(3))
    expect(await screen.findByRole('button', { name: /^Bulk summarize$/ })).toBeInTheDocument()
  })
})

describe('SortBar integration', () => {
  it('sits next to Bulk add in the section bar', async () => {
    backend(true)
    seed([makeCourse({ id: 'c1', description: { no: 'Tekst' } })])
    render(<SortBar section="courses" />)
    expect(await screen.findByRole('button', { name: /Bulk summarize \(1\)/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bulk add/ })).toBeInTheDocument()
  })

  it('leaves Bulk add alone on a section with no summary field', async () => {
    backend(true)
    useStore.setState({
      data: { ...emptyStore(), resume: makeResume({ id: 'r1' }) },
      hasData: true, primaryLocale: 'no', secondaryLocale: null,
    })
    render(<SortBar section="references" />)
    expect(screen.getByRole('button', { name: /Bulk add/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Bulk summarize/ })).not.toBeInTheDocument()
  })
})

describe('SummarizeAllButton — testimonials', () => {
  it('is "Bulk extract" on recommendations, and asks the server for an extract', async () => {
    backend(true)
    const spy = vi.spyOn(api, 'summarize').mockResolvedValue('“a rare calm under pressure”')
    useStore.setState({
      data: {
        ...emptyStore(), resume: makeResume({ id: 'r1' }),
        recommendations: [makeRecommendation({ id: 'rec1', text: { no: 'Hun har en sjelden ro under press.' } })],
      },
      hasData: true, primaryLocale: 'no', secondaryLocale: null,
    })
    render(<SummarizeAllButton section="recommendations" />)
    await userEvent.click(await screen.findByRole('button', { name: /Bulk extract \(1\)/ }))
    expect(await screen.findByText(/quoted from the testimonial itself/)).toBeInTheDocument()
    await resolveConfirm('confirm')
    await waitFor(() => expect(spy).toHaveBeenCalled())
    expect(spy.mock.calls[0][3]).toBe('extract')
  })
})
