/**
 * @vitest-environment jsdom
 *
 * The section sort follows the RESUME, not the browser address: the server's
 * record wins on load, a never-saved resume adopts what this browser
 * remembered, and each change is sent once, for the section that changed.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { api } from '../src/lib/sync/api'
import { useStore } from '../src/store/useStore'
import { adoptServerSort, watchSortChanges, pushSortChanges, resetSortSync } from '../src/store/sortSync'
import { loadSortPrefs } from '../src/lib/editor/sortPrefs'
import { resetStore } from './helpers/store-reset'
import { emptyStore, makeResume } from './fixtures'

const ID = 'row-1'
const record = (modes: Record<string, string>) => ({ modes, at: '2026-12-18T00:00:00.000Z' })
/** Let the chained sends settle. */
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

let stop: () => void = () => {}

beforeEach(() => {
  resetStore()
  resetSortSync()
  localStorage.clear()
  vi.restoreAllMocks()
  useStore.getState().setCurrentResumeId(ID)
  useStore.getState().loadStore({ ...emptyStore(), resume: makeResume({ id: 'r1' }) })
  stop = watchSortChanges(ID)
})
afterEach(() => stop())

describe('loading a resume', () => {
  it('takes the server record over what this browser remembers', async () => {
    const save = vi.spyOn(api, 'saveSectionSort').mockResolvedValue(record({}))
    localStorage.setItem(`rs.sectionSort.${ID}`, JSON.stringify({ courses: 'alpha' }))
    adoptServerSort(ID, record({ courses: 'end', projects: 'start' }), true)
    await settle()
    expect(useStore.getState().sectionSort).toEqual({ courses: 'end', projects: 'start' })
    expect(loadSortPrefs(ID)).toEqual({ courses: 'end', projects: 'start' })
    // Nothing differs from the server, so nothing is sent back.
    expect(save).not.toHaveBeenCalled()
  })

  it('uploads this browser\'s choices when the resume has never had a record', async () => {
    // The migration path: sorts chosen before the server stored them survive.
    const save = vi.spyOn(api, 'saveSectionSort').mockResolvedValue(record({}))
    localStorage.setItem(`rs.sectionSort.${ID}`, JSON.stringify({ courses: 'end' }))
    adoptServerSort(ID, null, true)
    await settle()
    expect(useStore.getState().sectionSort.courses).toBe('end')
    expect(save).toHaveBeenCalledWith(ID, 'courses', 'end')
  })

  it('keeps an empty server record, rather than resurrecting a stale browser copy', async () => {
    const save = vi.spyOn(api, 'saveSectionSort').mockResolvedValue(record({}))
    localStorage.setItem(`rs.sectionSort.${ID}`, JSON.stringify({ courses: 'end' }))
    adoptServerSort(ID, record({}), true)
    await settle()
    expect(useStore.getState().sectionSort.courses ?? 'custom').toBe('custom')
    expect(loadSortPrefs(ID)).toEqual({})
    expect(save).not.toHaveBeenCalled()
  })

  it('sorts a CV this person cannot write in their browser only', async () => {
    const save = vi.spyOn(api, 'saveSectionSort').mockResolvedValue(record({}))
    adoptServerSort(ID, record({ courses: 'end' }), false)
    useStore.getState().setSectionSort('projects', 'alpha')
    await settle()
    expect(save).not.toHaveBeenCalled()
    expect(loadSortPrefs(ID)).toEqual({ projects: 'alpha' })
  })

  it('stays browser-only when the server says nothing about sorting', async () => {
    const save = vi.spyOn(api, 'saveSectionSort').mockResolvedValue(record({}))
    adoptServerSort(ID, undefined, true)
    useStore.getState().setSectionSort('projects', 'alpha')
    await settle()
    expect(save).not.toHaveBeenCalled()
  })
})

describe('changing a sort', () => {
  it('sends just the section that changed, including a switch back to Custom', async () => {
    const save = vi.spyOn(api, 'saveSectionSort').mockResolvedValue(record({}))
    adoptServerSort(ID, record({ courses: 'end' }), true)
    useStore.getState().setSectionSort('projects', 'start')
    await settle()
    useStore.getState().setSectionSort('courses', 'custom')
    await settle()
    expect(save.mock.calls).toEqual([[ID, 'projects', 'start'], [ID, 'courses', 'custom']])
  })

  it('resends a change that failed once the connection is back', async () => {
    const save = vi.spyOn(api, 'saveSectionSort').mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(record({}))
    adoptServerSort(ID, record({}), true)
    useStore.getState().setSectionSort('courses', 'end')
    await settle()
    pushSortChanges(ID)
    await settle()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith(ID, 'courses', 'end')
    // Now known to the server: a further push sends nothing.
    pushSortChanges(ID)
    await settle()
    expect(save).toHaveBeenCalledTimes(2)
  })
})
