import { describe, it, expect } from 'vitest'
import {
  spillBlocks, breakKeys, blockSpans, fitSpills, breakRecorder, withFitStep, sameFit,
  BREAK_ID_PREFIX, NO_FIT, type SpillFit,
} from '../../../src/lib/views/pageBreaks'
import { resolveSectionStyle, DEFAULT_VIEW_STYLE, deriveTokens, MAX_FIT_STEP } from '../../../src/lib/views/viewStyle'
import { makeView } from '../../fixtures'
import type { ResumeView } from '../../../shared/types'

const view = (sections: Array<{ key: string; style?: Record<string, unknown> }>): ResumeView =>
  makeView({ sections: sections.map((s, i) => ({ key: s.key, detail: 'full', sort_order: i, style: s.style })) }) as ResumeView

describe('spillBlocks / breakKeys', () => {
  it('closes one block per break, holding the sections since the previous break', () => {
    const v = view([
      { key: 'projects' }, { key: 'work_experiences' },
      { key: 'educations', style: { page_break_before: true } },
      { key: 'courses' },
      { key: 'certifications', style: { page_break_before: true } },
    ])
    expect(breakKeys(v)).toEqual(['educations', 'certifications'])
    expect(spillBlocks(v)).toEqual([
      { breakKey: 'educations', members: ['projects', 'work_experiences'] },
      // The previous break's section opens the next block, so it is tightened with it.
      { breakKey: 'certifications', members: ['educations', 'courses'] },
    ])
  })

  it('skips a break with the fit turned off, which still bounds the next block', () => {
    const v = view([
      { key: 'projects' },
      { key: 'educations', style: { page_break_before: true, spill_fit: false } },
      { key: 'courses', style: { page_break_before: true } },
    ])
    expect(breakKeys(v)).toEqual(['educations', 'courses'])
    expect(spillBlocks(v)).toEqual([{ breakKey: 'courses', members: ['educations'] }])
  })

  it('has nothing to tighten before a break at the very top', () => {
    expect(spillBlocks(view([{ key: 'projects', style: { page_break_before: true } }]))).toEqual([])
  })

  it('reads the stored flags strictly — an imported truthy string is not a break', () => {
    expect(breakKeys(view([{ key: 'projects', style: { page_break_before: 'yes' } }]))).toEqual([])
  })
})

describe('blockSpans', () => {
  it('counts each block from where the previous break section started', () => {
    const log = new Map([
      ['educations', { startPage: 4, lastPage: 3 }],
      ['courses', { startPage: 6, lastPage: 5 }],
    ])
    expect([...blockSpans(['educations', 'courses'], log)]).toEqual([['educations', 3], ['courses', 2]])
  })

  it('ignores a break whose section rendered nothing', () => {
    const log = new Map([['courses', { startPage: 3, lastPage: 2 }]])
    expect([...blockSpans(['educations', 'courses'], log)]).toEqual([['courses', 2]])
  })
})

describe('breakRecorder', () => {
  it('breaks a section that is not at the top of a page, and records both sides of it', () => {
    const { pageBreakBefore, log } = breakRecorder()
    expect(pageBreakBefore({ id: `${BREAK_ID_PREFIX}educations`, startPosition: { pageNumber: 3, verticalRatio: 0.2 } })).toBe(true)
    expect(log.get('educations')).toEqual({ startPage: 4, lastPage: 3 })
  })

  it('does not break a section already at the top of a page', () => {
    const { pageBreakBefore, log } = breakRecorder()
    expect(pageBreakBefore({ id: `${BREAK_ID_PREFIX}educations`, startPosition: { pageNumber: 3, verticalRatio: 0.01 } })).toBe(false)
    expect(log.get('educations')).toEqual({ startPage: 3, lastPage: 2 })
  })

  it('leaves every other node alone', () => {
    const { pageBreakBefore, log } = breakRecorder()
    expect(pageBreakBefore({ id: 'something-else', startPosition: { pageNumber: 2, verticalRatio: 0.5 } })).toBe(false)
    expect(pageBreakBefore({})).toBe(false)
    expect(log.size).toBe(0)
  })
})

describe('fitSpills', () => {
  const blocks = [
    { breakKey: 'educations', members: ['projects'] },
    { breakKey: 'courses', members: ['educations'] },
  ]

  it('keeps the smallest step that saves each block a page, and no step that saves nothing', async () => {
    // projects shrinks at step 2; the educations block never does.
    const seen: SpillFit[] = []
    const { fit, trials } = await fitSpills(blocks, async (f) => {
      seen.push(f)
      return new Map([
        ['educations', (f.projects ?? 0) >= 2 ? 2 : 3],
        ['courses', 2],
      ])
    })
    expect(fit).toEqual({ projects: 2 })
    // Base layout, then steps until nothing is pending or the steps run out.
    expect(trials).toBe(1 + MAX_FIT_STEP)
    expect(seen[0]).toEqual(NO_FIT)
  })

  it('does not try at all when no block runs past one page', async () => {
    let calls = 0
    const { fit } = await fitSpills(blocks, async () => { calls++; return new Map([['educations', 1], ['courses', 1]]) })
    expect(fit).toEqual({})
    expect(calls).toBe(1)
  })

  it('does not lay anything out for a view without blocks', async () => {
    const { fit, trials } = await fitSpills([], async () => { throw new Error('no layout expected') })
    expect(fit).toBe(NO_FIT)
    expect(trials).toBe(0)
  })
})

describe('fit steps on a section style', () => {
  const base = resolveSectionStyle(DEFAULT_VIEW_STYLE, undefined, 'projects')

  it('tightens line height and gaps, a step at a time, and nothing else', () => {
    const t0 = deriveTokens(base)
    const t1 = deriveTokens(withFitStep(base, { projects: 1 }, 'projects'))
    const t3 = deriveTokens(withFitStep(base, { projects: 3 }, 'projects'))
    expect(t1.lineHeight).toBeLessThan(t0.lineHeight)
    expect(t3.lineHeight).toBeLessThan(t1.lineHeight)
    expect(t3.itemGapTwips).toBeLessThan(t1.itemGapTwips)
    expect(t3.sectionHeadingAfterPx).toBeLessThan(t0.sectionHeadingAfterPx)
    // Spacing only — never the text size.
    expect(t3.bodyFontSizePt).toBe(t0.bodyFontSizePt)
    expect(t3.h2Pt).toBe(t0.h2Pt)
  })

  it('clamps an out-of-range or non-integer step, since it rides on a style object', () => {
    const at = (step: unknown) => deriveTokens({ ...base, fit_step: step as number }).lineHeight
    expect(at(99)).toBe(at(MAX_FIT_STEP))
    expect(at(-2)).toBe(deriveTokens(base).lineHeight)
    expect(at(1.5)).toBe(deriveTokens(base).lineHeight)
    expect(at('2')).toBe(deriveTokens(base).lineHeight)
  })

  it('looks the step up safely — a section key named like an Object method is just a key', () => {
    expect(withFitStep(base, {}, 'toString')).toBe(base)
    expect(withFitStep(base, NO_FIT, 'projects')).toBe(base)
  })

  it('compares fits by their non-zero steps', () => {
    expect(sameFit({ a: 1, b: 0 }, { a: 1 })).toBe(true)
    expect(sameFit({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameFit({}, NO_FIT)).toBe(true)
  })
})
