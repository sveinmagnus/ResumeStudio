import { describe, it, expect } from 'vitest'
import {
  decideBoot, selectDrainTargets, decideConflict, resolveConflictDocument, retryDelayMs, isRetryableStatus,
  type BootInput, type BootAction,
} from '../../../src/lib/sync/syncEngine'
import { emptyStore, makeProject } from '../../fixtures'
import type { ResumeStore } from '../../../shared/types'

describe('decideBoot', () => {
  const cases: Array<[string, BootInput, BootAction['kind']]> = [
    ['server hit + dirty local → flush-local',
      { server: 'hit', pending: { dirty: true } }, 'flush-local'],
    ['server hit + clean local → load-server',
      { server: 'hit', pending: { dirty: false } }, 'load-server'],
    ['server hit + no local → load-server',
      { server: 'hit', pending: null }, 'load-server'],
    ['server 404 → not-found (no cache fallback for ghosts)',
      { server: 'not-found', pending: { dirty: true } }, 'not-found'],
    ['server 404 + no local → not-found',
      { server: 'not-found', pending: null }, 'not-found'],
    ['unreachable + dirty local → offline-local',
      { server: 'unreachable', pending: { dirty: true } }, 'offline-local'],
    ['unreachable + clean local → offline-local',
      { server: 'unreachable', pending: { dirty: false } }, 'offline-local'],
    ['unreachable + no local → not-found',
      { server: 'unreachable', pending: null }, 'not-found'],
  ]

  it.each(cases)('%s', (_label, input, expected) => {
    expect(decideBoot(input).kind).toBe(expected)
  })
})

describe('selectDrainTargets', () => {
  it('splits the active resume from the background set', () => {
    expect(selectDrainTargets(['a', 'b', 'c'], 'b')).toEqual({
      active: true,
      background: ['a', 'c'],
    })
  })

  it('marks active false when the active id is not dirty', () => {
    expect(selectDrainTargets(['a', 'c'], 'b')).toEqual({
      active: false,
      background: ['a', 'c'],
    })
  })

  it('handles an empty dirty set', () => {
    expect(selectDrainTargets([], 'b')).toEqual({ active: false, background: [] })
  })

  it('handles only-the-active-resume-dirty', () => {
    expect(selectDrainTargets(['b'], 'b')).toEqual({ active: true, background: [] })
  })
})

describe('decideConflict', () => {
  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
  const doc = (customer: string, extra?: string): ResumeStore => ({
    ...emptyStore(),
    projects: [
      makeProject({ id: 'a', customer: { en: customer } }),
      makeProject({ id: 'b', customer: { en: extra ?? 'B' } }),
    ],
  })

  it('recognises the server holding our own unacknowledged write', () => {
    const base = doc('Hello')
    const sent = doc('Hello wor')
    const mine = doc('Hello world')            // typed on after the send
    const theirs = clone(sent)                 // the write landed, the answer did not
    const out = decideConflict({ base, mine, theirs, unacknowledged: [sent] })
    expect(out.kind).toBe('own-write')
  })

  it('does not take an unacknowledged write as the base unless the server holds exactly it', () => {
    const base = doc('Hello')
    const sent = doc('Hello wor')
    const theirs = doc('Hello', 'Their edit')  // our write never landed; theirs did
    const out = decideConflict({ base, mine: doc('Hello world'), theirs, unacknowledged: [sent] })
    expect(out.kind).toBe('merged')
    if (out.kind !== 'merged') return
    expect(out.merged.projects[0].customer).toEqual({ en: 'Hello world' })
    expect(out.merged.projects[1].customer).toEqual({ en: 'Their edit' })
  })

  it('merges against the document as it is now, so text typed during the save survives', () => {
    const base = doc('Hello')
    const now = doc('Hello world, typed during the save')
    const theirs = doc('Hello', 'Their edit')
    const out = decideConflict({ base, mine: now, theirs, unacknowledged: [] })
    expect(out.kind).toBe('merged')
    if (out.kind !== 'merged') return
    expect(out.merged.projects[0].customer).toEqual({ en: 'Hello world, typed during the save' })
  })

  it('asks with the contested values when both sides changed the same one', () => {
    const out = decideConflict({ base: doc('X'), mine: doc('Mine'), theirs: doc('Theirs'), unacknowledged: [] })
    expect(out.kind).toBe('ask')
    if (out.kind !== 'ask') return
    expect(out.conflicts).toHaveLength(1)
  })

  it('asks for a whole-document choice when there is no base', () => {
    expect(decideConflict({ base: null, mine: doc('Mine'), theirs: doc('Theirs'), unacknowledged: [] }))
      .toEqual({ kind: 'ask', conflicts: null })
  })
})

describe('resolveConflictDocument', () => {
  const base: ResumeStore = {
    ...emptyStore(),
    projects: [makeProject({ id: 'a', customer: { en: 'A' } }), makeProject({ id: 'b', customer: { en: 'B' } })],
  }
  const mine: ResumeStore = {
    ...base,
    projects: [makeProject({ id: 'a', customer: { en: 'A mine' } }), makeProject({ id: 'b', customer: { en: 'B mine' } })],
  }
  const theirs: ResumeStore = {
    ...base,
    projects: [
      makeProject({ id: 'a', customer: { en: 'A theirs' } }), makeProject({ id: 'b', customer: { en: 'B' } }),
      makeProject({ id: 'c', customer: { en: 'C theirs' } }),
    ],
  }
  const customers = (s: ResumeStore) => Object.fromEntries(s.projects.map((p) => [p.id, p.customer.en]))

  it('keep mine: my contested value, plus their uncontested addition', () => {
    expect(customers(resolveConflictDocument({ base, mine, theirs, choice: 'keep' })))
      .toEqual({ a: 'A mine', b: 'B mine', c: 'C theirs' })
  })

  it('discard mine: their contested value, plus my uncontested edit', () => {
    expect(customers(resolveConflictDocument({ base, mine, theirs, choice: 'discard' })))
      .toEqual({ a: 'A theirs', b: 'B mine', c: 'C theirs' })
  })

  it('falls back to a whole document without a base', () => {
    expect(resolveConflictDocument({ base: null, mine, theirs, choice: 'keep' })).toBe(mine)
    expect(resolveConflictDocument({ base: null, mine, theirs, choice: 'discard' })).toBe(theirs)
  })
})

describe('retryDelayMs / isRetryableStatus', () => {
  it('doubles from two seconds and stops at a minute', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map(retryDelayMs))
      .toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000])
  })

  it('retries a 5xx and a 429, never a 413 or another 4xx', () => {
    expect(isRetryableStatus(500)).toBe(true)
    expect(isRetryableStatus(503)).toBe(true)
    expect(isRetryableStatus(429)).toBe(true)
    expect(isRetryableStatus(413)).toBe(false)
    expect(isRetryableStatus(400)).toBe(false)
  })
})
