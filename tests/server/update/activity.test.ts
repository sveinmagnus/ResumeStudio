import { describe, it, expect, vi, beforeEach } from 'vitest'

describe('write activity — the quiet spell an automatic install waits for', () => {
  beforeEach(() => { vi.resetModules() })

  it('reads as infinitely quiet until something writes', async () => {
    const { msSinceWriteActivity } = await import('../../../server/update/activity')
    expect(msSinceWriteActivity(1_000)).toBe(Number.POSITIVE_INFINITY)
  })

  it('measures from the latest write', async () => {
    const { msSinceWriteActivity, noteWriteActivity } = await import('../../../server/update/activity')
    noteWriteActivity(5_000)
    expect(msSinceWriteActivity(5_250)).toBe(250)
    noteWriteActivity(6_000)
    expect(msSinceWriteActivity(6_100)).toBe(100)
  })
})
