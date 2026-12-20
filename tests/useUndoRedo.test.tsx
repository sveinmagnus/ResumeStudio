/**
 * @vitest-environment jsdom
 *
 * The undo stack against a document replaced from outside. `loadStore` (a
 * reload of a newer server copy, "discard mine", a resume switch) resets the
 * mutation counter; every snapshot taken before it describes a document that
 * no longer exists, and restoring one would save it over the newer state at
 * the new version — with no conflict to stop it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useUndoRedo } from '../src/store/useUndoRedo'
import { useStore } from '../src/store/useStore'
import { resetStore } from './helpers/store-reset'
import { emptyStore, makeProject, makeResume } from './fixtures'
import type { ResumeStore } from '../shared/types'

const doc = (customer: string): ResumeStore => ({
  ...emptyStore(),
  resume: makeResume(),
  projects: [makeProject({ id: 'p1', customer: { en: customer } })],
})

beforeEach(() => { resetStore(); vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('useUndoRedo', () => {
  it('undoes a burst of edits as one step', () => {
    useStore.getState().loadStore(doc('Original'))
    const { result } = renderHook(() => useUndoRedo())
    act(() => { useStore.getState().updateItem('projects', 'p1', { customer: { en: 'Edited' } }) })
    act(() => { vi.advanceTimersByTime(600) })
    expect(result.current.canUndo).toBe(true)
    act(() => { result.current.undo() })
    expect(useStore.getState().data.projects[0].customer).toEqual({ en: 'Original' })
  })

  it('forgets every step once the document is reloaded from outside', () => {
    useStore.getState().loadStore(doc('Original'))
    const { result } = renderHook(() => useUndoRedo())
    act(() => { useStore.getState().updateItem('projects', 'p1', { customer: { en: 'Edited' } }) })
    act(() => { vi.advanceTimersByTime(600) })
    expect(result.current.canUndo).toBe(true)

    // The newer server copy, with another machine's work in it.
    act(() => { useStore.getState().loadStore(doc('From the other machine')) })
    expect(result.current.canUndo).toBe(false)

    act(() => { result.current.undo() })
    expect(useStore.getState().data.projects[0].customer).toEqual({ en: 'From the other machine' })
    expect(useStore.getState().mutationCount).toBe(0)
  })

  it('drops a burst still open when the reload lands', () => {
    useStore.getState().loadStore(doc('Original'))
    const { result } = renderHook(() => useUndoRedo())
    act(() => { useStore.getState().updateItem('projects', 'p1', { customer: { en: 'Typing' } }) })
    act(() => { useStore.getState().loadStore(doc('Reloaded')) })
    act(() => { vi.advanceTimersByTime(600) })
    expect(result.current.canUndo).toBe(false)
  })
})
