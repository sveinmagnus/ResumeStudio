// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useCopyFlash } from '../../src/components/ui/useCopyFlash'

const setClipboard = (clipboard: unknown) => Object.assign(navigator, { clipboard })

afterEach(() => { vi.useRealTimers() })

describe('useCopyFlash', () => {
  it('copies, flags it, and clears the flag after the delay', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue(undefined)
    setClipboard({ writeText })
    const { result } = renderHook(() => useCopyFlash(1500))

    let ok = false
    await act(async () => { ok = await result.current[1]('hello') })
    expect(ok).toBe(true)
    expect(writeText).toHaveBeenCalledWith('hello')
    expect(result.current[0]).toBe(true)

    act(() => { vi.advanceTimersByTime(1500) })
    expect(result.current[0]).toBe(false)
  })

  it('keeps the flag until the next attempt when the delay is 0', async () => {
    vi.useFakeTimers()
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) })
    const { result } = renderHook(() => useCopyFlash(0))

    await act(async () => { await result.current[1]('x') })
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(result.current[0]).toBe(true)
  })

  it('never claims a copy the clipboard refused', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) })
    const { result } = renderHook(() => useCopyFlash())

    let ok = true
    await act(async () => { ok = await result.current[1]('x') })
    expect(ok).toBe(false)
    expect(result.current[0]).toBe(false)
  })

  it('answers false, without throwing, where there is no clipboard at all', async () => {
    setClipboard(undefined)
    const { result } = renderHook(() => useCopyFlash())

    let ok = true
    await act(async () => { ok = await result.current[1]('x') })
    expect(ok).toBe(false)
    expect(result.current[0]).toBe(false)
  })

  it('drops an earlier flag when a later copy is refused', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'))
    setClipboard({ writeText })
    const { result } = renderHook(() => useCopyFlash(0))

    await act(async () => { await result.current[1]('a') })
    expect(result.current[0]).toBe(true)
    await act(async () => { await result.current[1]('b') })
    expect(result.current[0]).toBe(false)
  })
})
