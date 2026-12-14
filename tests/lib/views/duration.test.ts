/**
 * The duration written after a date range: the span arithmetic, the three
 * styles in the export language, the view/section precedence, and that it
 * reaches the exports.
 */
import { describe, it, expect } from 'vitest'
import {
  spanMonths, fmtDuration, durationSuffix, resolveDuration, normalizeDurationSetting,
} from '../../../src/lib/views/duration'
import { resolveSectionStyle, DEFAULT_VIEW_STYLE } from '../../../src/lib/views/viewStyle'
import { buildViewText } from '../../../src/lib/export/viewText'
import { buildViewHtml } from '../../../src/lib/views/viewFilter'
import { emptyStore, makeResume, makeWork, makeView } from '../../fixtures'
import type { ResumeView } from '../../../shared/types'

const now = new Date(2026, 11, 15)

describe('spanMonths — inclusive, as a CV reads it', () => {
  it('counts March to May as three months', () => {
    expect(spanMonths({ year: 2024, month: 3 }, { year: 2024, month: 5 }, now)).toBe(3)
  })

  it('counts a bare year from January when it starts, to December when it ends', () => {
    expect(spanMonths({ year: 2020, month: null }, { year: 2021, month: null }, now)).toBe(24)
  })

  it('counts an ongoing item to now', () => {
    expect(spanMonths({ year: 2026, month: 1 }, null, now)).toBe(12)
  })

  it('has nothing to measure without a start, or with an end before it', () => {
    expect(spanMonths(null, { year: 2024, month: 1 }, now)).toBeNull()
    expect(spanMonths({ year: 2024, month: 5 }, { year: 2024, month: 1 }, now)).toBeNull()
  })
})

describe('fmtDuration — compact, mid and full', () => {
  it('writes the three English styles', () => {
    expect(fmtDuration(38, 'compact', 'en')).toBe('3y 2m')
    expect(fmtDuration(38, 'mid', 'en')).toMatch(/^3 yrs 2 mths?$/)
    expect(fmtDuration(38, 'full', 'en')).toBe('3 years 2 months')
  })

  it('drops a zero part and uses the singular', () => {
    expect(fmtDuration(12, 'full', 'en')).toBe('1 year')
    expect(fmtDuration(1, 'full', 'en')).toBe('1 month')
    expect(fmtDuration(0, 'full', 'en')).toBe('')
  })

  it('writes the export language', () => {
    expect(fmtDuration(26, 'full', 'no')).toBe('2 år 2 måneder')
  })
})

describe('the setting', () => {
  it('takes the section’s own setting over the view’s, and "off" turns a view default off', () => {
    expect(resolveDuration(undefined, 'mid')).toBe('mid')
    expect(resolveDuration('full', 'mid')).toBe('full')
    expect(resolveDuration('off', 'mid')).toBeUndefined()
    expect(resolveDuration(undefined, undefined)).toBeUndefined()
  })

  it('reads anything unknown as no setting (untrusted view JSON)', () => {
    expect(normalizeDurationSetting('toString')).toBeUndefined()
    expect(normalizeDurationSetting(3)).toBeUndefined()
  })

  it('resolves through the section style', () => {
    expect(resolveSectionStyle({ ...DEFAULT_VIEW_STYLE, duration: 'compact' }, undefined, 'projects').duration).toBe('compact')
  })

  it('writes a parenthesised suffix only when there is a style', () => {
    expect(durationSuffix({ year: 2024, month: 1 }, { year: 2024, month: 3 }, 'compact', 'en', now)).toBe(' (3m)')
    expect(durationSuffix({ year: 2024, month: 1 }, { year: 2024, month: 3 }, undefined, 'en', now)).toBe('')
  })
})

describe('the duration in the exports', () => {
  const store = () => ({
    ...emptyStore(),
    resume: makeResume({ full_name: 'Ada' }),
    work_experiences: [makeWork({ id: 'w1', employer: { en: 'Acme' }, start: { year: 2020, month: 1 }, end: { year: 2022, month: 6 } })],
  })
  const view = (viewDuration?: string, sectionDuration?: string): ResumeView => makeView({
    style: { ...DEFAULT_VIEW_STYLE, duration: viewDuration },
    sections: [{ key: 'work_experiences', detail: 'full', sort_order: 0, style: sectionDuration ? { duration: sectionDuration } : {} }],
  }) as ResumeView

  it('writes the span after the dates in the text and the HTML', () => {
    expect(buildViewText(store(), view('full'), 'en')).toContain('(2 years 6 months)')
    expect(buildViewHtml(store(), view('compact'), 'en')).toContain('(2y 6m)')
  })

  it('writes nothing when off, view-wide or by the section', () => {
    expect(buildViewText(store(), view(), 'en')).not.toMatch(/\(\d/)
    expect(buildViewText(store(), view('full', 'off'), 'en')).not.toContain('2 years 6 months')
  })
})
