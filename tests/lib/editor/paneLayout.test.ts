import { describe, it, expect } from 'vitest'
import {
  CONTROLS_MIN, PREVIEW_MIN, SPLIT_GAP, DOCK_MIN, DOCK_MAX,
  clampWidth, previewSplit, dockMax,
} from '../../../src/lib/editor/paneLayout'

describe('previewSplit', () => {
  const tightest = CONTROLS_MIN + PREVIEW_MIN + SPLIT_GAP

  it('splits evenly until the user drags', () => {
    expect(previewSplit(1228, null)).toEqual({ fits: true, width: 600, max: 1228 - CONTROLS_MIN - SPLIT_GAP })
  })

  it('hides the preview when the form and a minimum preview cannot both fit', () => {
    expect(previewSplit(tightest - 1, null).fits).toBe(false)
    expect(previewSplit(tightest - 1, 900).width).toBe(0)
    expect(previewSplit(tightest, null)).toMatchObject({ fits: true, width: PREVIEW_MIN })
  })

  it('never squeezes the form below its minimum, whatever width was dragged to', () => {
    const r = previewSplit(1000, 5000)
    expect(r.width).toBe(1000 - CONTROLS_MIN - SPLIT_GAP)
    expect(1000 - r.width - SPLIT_GAP).toBe(CONTROLS_MIN)
  })

  it('keeps a dragged width once there is room for it again', () => {
    expect(previewSplit(1000, 700).width).toBe(492)
    expect(previewSplit(1600, 700).width).toBe(700)
  })

  it('never goes below the preview minimum', () => {
    expect(previewSplit(1600, 10).width).toBe(PREVIEW_MIN)
  })
})

describe('dockMax', () => {
  it('caps the dock at half the viewport, within its own limits', () => {
    expect(dockMax(1000)).toBe(500)
    expect(dockMax(400)).toBe(DOCK_MIN)
    expect(dockMax(4000)).toBe(DOCK_MAX)
  })
})

describe('clampWidth', () => {
  it('rounds, and lets the minimum win over a smaller maximum', () => {
    expect(clampWidth(333.6, 100, 500)).toBe(334)
    expect(clampWidth(50, 300, 200)).toBe(300)
  })
})
