import { describe, it, expect } from 'vitest'
import { clearPageNotice, peekPageNotice, setPageNotice, unknownResumeNotice } from '../../../src/lib/core/pageNotice'

describe('pageNotice', () => {
  it('carries one message until it is cleared, and survives repeated reads', () => {
    expect(peekPageNotice()).toBeNull()
    setPageNotice(unknownResumeNotice('kari-example'))
    expect(peekPageNotice()).toMatch(/No resume found at “kari-example”/)
    expect(peekPageNotice()).toMatch(/kari-example/)
    clearPageNotice()
    expect(peekPageNotice()).toBeNull()
  })
})
