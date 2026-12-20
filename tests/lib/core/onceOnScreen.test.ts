import { describe, it, expect, vi } from 'vitest'
import { claimNotice, noticeOwner, releaseNotice, subscribeNotices } from '../../../src/lib/core/onceOnScreen'

describe('onceOnScreen', () => {
  it('gives the notice to the earliest claimant, then hands it on when that one leaves', () => {
    claimNotice('k1', 'a')
    claimNotice('k1', 'b')
    claimNotice('k1', 'a')
    expect(noticeOwner('k1')).toBe('a')
    releaseNotice('k1', 'a')
    expect(noticeOwner('k1')).toBe('b')
    releaseNotice('k1', 'b')
    expect(noticeOwner('k1')).toBeNull()
  })

  it('keeps keys apart and tells subscribers about every change', () => {
    const heard = vi.fn()
    const stop = subscribeNotices(heard)
    claimNotice('k2', 'x')
    claimNotice('k3', 'y')
    expect(noticeOwner('k2')).toBe('x')
    expect(noticeOwner('k3')).toBe('y')
    releaseNotice('k2', 'nobody')
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
    releaseNotice('k2', 'x')
    expect(heard).toHaveBeenCalledTimes(2)
    releaseNotice('k3', 'y')
  })
})
