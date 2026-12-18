// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { recordHygieneRun, newEntriesSinceRun, startFolded, FEW_NEW_ENTRIES } from '../src/lib/ai/advanced/hygieneLastRun'
import { emptyStore, makeSkill, makeRole } from './fixtures'
import type { ResumeStore } from '../shared/types'

function store(skills: number): ResumeStore {
  return {
    ...emptyStore(),
    skills: Array.from({ length: skills }, (_, i) => makeSkill({ id: `s${i}` })),
    roles: [makeRole({ id: 'r0' })],
  }
}

describe('hygieneLastRun', () => {
  beforeEach(() => localStorage.clear())

  it('knows nothing before a run, and the card starts open', () => {
    expect(newEntriesSinceRun('cv1', store(3))).toBeNull()
    expect(startFolded(null)).toBe(false)
    expect(newEntriesSinceRun(null, store(3))).toBeNull()
  })

  it('counts entries added since the run, per resume', () => {
    recordHygieneRun('cv1', 1, store(3))
    expect(newEntriesSinceRun('cv1', store(3))).toBe(0)
    expect(newEntriesSinceRun('cv1', store(5))).toBe(2)
    expect(newEntriesSinceRun('cv2', store(5))).toBeNull()
  })

  it('records a run once: a remount does not mark later entries as seen', () => {
    recordHygieneRun('cv1', 7, store(2))
    recordHygieneRun('cv1', 7, store(4))
    expect(newEntriesSinceRun('cv1', store(4))).toBe(2)
    recordHygieneRun('cv1', 8, store(4))
    expect(newEntriesSinceRun('cv1', store(4))).toBe(0)
  })

  it('folds at a few new entries, opens past that', () => {
    expect(startFolded(0)).toBe(true)
    expect(startFolded(FEW_NEW_ENTRIES)).toBe(true)
    expect(startFolded(FEW_NEW_ENTRIES + 1)).toBe(false)
  })

  it('treats an unreadable record as no record', () => {
    localStorage.setItem('rs.hygieneLastRun.cv1', '{not json')
    expect(newEntriesSinceRun('cv1', store(1))).toBeNull()
    localStorage.setItem('rs.hygieneLastRun.cv1', '{"ids":"nope"}')
    expect(newEntriesSinceRun('cv1', store(1))).toBeNull()
  })
})
