/**
 * @vitest-environment jsdom
 *
 * Resuming an interrupted bulk summarize, and pacing it under a provider's
 * request limit. A REPLACE pass leaves no empty field behind, so what is left
 * is the stored remainder — never "the ones still empty".
 */
// jsdom: localStorage, and the source check flattens rich text via DOMParser.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  loadBulkRun, saveBulkRun, startBulkRun, continueTargets, remainderAfter, runSummaryBatch,
  autoPacingMs, emptySummaryTargets, MAX_FIELD_FAILURES, MAX_QUOTA_WAIT_MS, QUOTA_BACKOFF_MS,
  type BulkRun, type SummaryTarget, type BatchHooks,
} from '../src/lib/ai/summarizeBatch'
import { getBulkPacing, setBulkPacing } from '../src/lib/core/appPrefs'
import { emptyStore, makeResume, makeCourse } from './fixtures'
import type { ResumeStore } from '../shared/types'

beforeEach(() => localStorage.clear())

function store(courses: ResumeStore['courses']): ResumeStore {
  return { ...emptyStore(), resume: makeResume({ id: 'r1' }), courses }
}
const filled = () => store([
  makeCourse({ id: 'c1', description: { no: 'A' }, short_description: { no: 'Old A' } }),
  makeCourse({ id: 'c2', description: { no: 'B' }, short_description: { no: 'Old B' } }),
  makeCourse({ id: 'c3', description: { no: 'C' }, short_description: { no: 'Old C' } }),
])
const t = (id: string, locale = 'no'): SummaryTarget => ({ id, locale, source: id, context: [] })

describe('the stored pass', () => {
  it('round-trips, and an empty remainder clears it', () => {
    const s = filled()
    const run = startBulkRun(s, 'courses', emptySummaryTargets(s, 'courses', ['no'], true), ['no'], true)
    saveBulkRun('r1', 'courses', run)
    expect(loadBulkRun('r1', 'courses')).toEqual(run)
    expect(loadBulkRun('r1', 'projects')).toBeNull()
    expect(loadBulkRun('r2', 'courses')).toBeNull()
    saveBulkRun('r1', 'courses', { ...run, pending: [] })
    expect(loadBulkRun('r1', 'courses')).toBeNull()
  })

  it('snapshots each field as it was when the pass started', () => {
    const s = filled()
    const run = startBulkRun(s, 'courses', [t('c1'), t('c2')], ['no'], true, new Date('2026-12-03T10:00:00Z'))
    expect(run.pending).toEqual([
      { id: 'c1', locale: 'no', before: 'Old A' },
      { id: 'c2', locale: 'no', before: 'Old B' },
    ])
    expect(run.startedAt).toBe('2026-12-03T10:00:00.000Z')
  })

  it('reads anything malformed as no pass at all', () => {
    for (const raw of ['nope', '{}', '{"v":2,"pending":[],"locales":[]}', '{"v":1,"pending":[{"id":1}],"locales":["no"]}']) {
      localStorage.setItem('rs.bulkRun.r1.courses', raw)
      expect(loadBulkRun('r1', 'courses')).toBeNull()
    }
  })
})

describe('continuing a REPLACE pass', () => {
  it('offers exactly the fields the pass did not reach, though none is empty', () => {
    const s = filled()
    const run = startBulkRun(s, 'courses', emptySummaryTargets(s, 'courses', ['no'], true), ['no'], true)
    const rest = remainderAfter(run, [{ id: 'c1', locale: 'no' }], { id: 'c2', locale: 'no' })
    // The first finished (its text is new now); nothing about the CV says so.
    const after = store([{ ...s.courses[0], short_description: { no: 'New A' } }, s.courses[1], s.courses[2]])
    expect(emptySummaryTargets(after, 'courses', ['no'])).toEqual([])
    expect(continueTargets(after, 'courses', rest).targets.map((x) => x.id)).toEqual(['c2', 'c3'])
  })

  it('leaves alone a field edited by hand since the pass started', () => {
    const s = filled()
    const run = startBulkRun(s, 'courses', [t('c1'), t('c2')], ['no'], true)
    const edited = store([{ ...s.courses[0], short_description: { no: 'Mine now' } }, s.courses[1], s.courses[2]])
    const c = continueTargets(edited, 'courses', run)
    expect(c.targets.map((x) => x.id)).toEqual(['c2'])
    expect(c.edited).toBe(1)
  })

  it('drops a field whose item or source is gone', () => {
    const s = filled()
    const run = startBulkRun(s, 'courses', [t('c1'), t('c2'), t('c3')], ['no'], true)
    const changed = store([s.courses[0], { ...s.courses[1], description: {} }])
    const c = continueTargets(changed, 'courses', run)
    expect(c.targets.map((x) => x.id)).toEqual(['c1'])
    expect(c.gone).toBe(2)
  })

  it(`skips a field that has failed ${MAX_FIELD_FAILURES} times`, () => {
    const s = filled()
    let run: BulkRun = startBulkRun(s, 'courses', [t('c1'), t('c2')], ['no'], true)
    run = remainderAfter(run, [], { id: 'c1', locale: 'no' })
    expect(continueTargets(s, 'courses', run).targets.map((x) => x.id)).toEqual(['c1', 'c2'])
    run = remainderAfter(run, [], { id: 'c1', locale: 'no' })
    const c = continueTargets(s, 'courses', run)
    expect(c.targets.map((x) => x.id)).toEqual(['c2'])
    expect(c.failing).toEqual([{ id: 'c1', locale: 'no' }])
  })

  it('keeps the locales apart: one language done is not the other done', () => {
    const run: BulkRun = {
      v: 1, overwrite: true, locales: ['no', 'en'], startedAt: '',
      pending: [{ id: 'c1', locale: 'no', before: '' }, { id: 'c1', locale: 'en', before: '' }],
    }
    expect(remainderAfter(run, [{ id: 'c1', locale: 'no' }], null).pending).toEqual([{ id: 'c1', locale: 'en', before: '' }])
  })
})

describe('runSummaryBatch()', () => {
  function hooks(call: BatchHooks['call'], over: Partial<BatchHooks> = {}) {
    const slept: number[] = []
    const h: BatchHooks = {
      call, cancelled: () => false, paceMs: 0,
      sleep: (ms) => { slept.push(ms); return Promise.resolve() },
      ...over,
    }
    return { h, slept }
  }
  const quota = (retryAfterMs?: number) => Object.assign(new Error('Rate-limited'), { status: 429, retryAfterMs })

  it('paces BETWEEN requests, not before the first', async () => {
    const { h, slept } = hooks(async (x) => `s ${x.id}`, { paceMs: 4500 })
    const out = await runSummaryBatch([t('a'), t('b'), t('c')], h)
    expect(slept).toEqual([4500, 4500])
    expect(out.results.map((r) => r.text)).toEqual(['s a', 's b', 's c'])
    expect(out.failure).toBeNull()
  })

  it('waits out a quota refusal for as long as the provider asked, then retries', async () => {
    const call = vi.fn().mockRejectedValueOnce(quota(37_000)).mockResolvedValue('ok')
    const waits: number[] = []
    const { h, slept } = hooks(call, { onWait: (ms) => waits.push(ms) })
    const out = await runSummaryBatch([t('a')], h)
    expect(slept).toEqual([37_000])
    expect(waits).toEqual([37_000, 0])
    expect(out.done).toEqual([{ id: 'a', locale: 'no' }])
  })

  it('backs off on its own when the provider names no wait, and gives up after the last step', async () => {
    const call = vi.fn().mockRejectedValue(quota())
    const { h, slept } = hooks(call)
    const out = await runSummaryBatch([t('a'), t('b')], h)
    expect(slept).toEqual([...QUOTA_BACKOFF_MS])
    expect(out.failed).toEqual({ id: 'a', locale: 'no' })
    expect(out.failure).toBe('Rate-limited')
    expect(call).toHaveBeenCalledTimes(QUOTA_BACKOFF_MS.length + 1)
  })

  it('stops rather than sit through a wait longer than the cap (a daily quota)', async () => {
    const { h, slept } = hooks(vi.fn().mockRejectedValue(quota(MAX_QUOTA_WAIT_MS + 1)))
    const out = await runSummaryBatch([t('a')], h)
    expect(slept).toEqual([])
    expect(out.failure).toBe('Rate-limited')
  })

  it('stops on any other failure, keeping what finished', async () => {
    const call = vi.fn().mockResolvedValueOnce('first').mockRejectedValue(new Error('Model not found'))
    const { h, slept } = hooks(call)
    const out = await runSummaryBatch([t('a'), t('b'), t('c')], h)
    expect(slept).toEqual([])
    expect(out.results).toEqual([{ id: 'a', locale: 'no', text: 'first' }])
    expect(out.failed).toEqual({ id: 'b', locale: 'no' })
    expect(out.failure).toBe('Model not found')
  })

  it('a Stop during a wait ends the pass with that field still pending, not failed', async () => {
    let stopped = false
    const { h } = hooks(vi.fn().mockRejectedValue(quota(10_000)), {
      cancelled: () => stopped,
      sleep: () => { stopped = true; return Promise.resolve() },
    })
    const out = await runSummaryBatch([t('a'), t('b')], h)
    expect(out.failed).toBeNull()
    expect(out.failure).toBeNull()
    expect(out.done).toEqual([])
  })

  it('counts an empty reply as done, but writes nothing for it', async () => {
    const { h } = hooks(async () => '  ')
    const out = await runSummaryBatch([t('a')], h)
    expect(out.done).toEqual([{ id: 'a', locale: 'no' }])
    expect(out.results).toEqual([])
  })
})

describe('pacing', () => {
  it('paces only Gemini automatically', () => {
    expect(autoPacingMs('gemini')).toBeGreaterThanOrEqual(4000)
    expect(autoPacingMs('openai')).toBe(0)
    expect(autoPacingMs('ollama')).toBe(0)
  })

  it('stores a chosen pause and forgets it for Auto', () => {
    expect(getBulkPacing()).toBe('auto')
    setBulkPacing(5)
    expect(getBulkPacing()).toBe(5)
    setBulkPacing(0)
    expect(getBulkPacing()).toBe(0)
    setBulkPacing('auto')
    expect(localStorage.getItem('rs.bulkPacing')).toBeNull()
  })

  it('reads a nonsense stored value as Auto', () => {
    for (const raw of ['soon', '-3', '9999', '']) {
      localStorage.setItem('rs.bulkPacing', raw)
      expect(getBulkPacing()).toBe('auto')
    }
  })
})
