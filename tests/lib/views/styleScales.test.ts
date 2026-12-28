/**
 * The numbers a view prints at before anyone changes it. They are written out
 * here on purpose: a changed default resizes every existing CV that never
 * picked its own, so it has to be a decision and not a slip.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_VIEW_STYLE, BODY_SCALE, DEFAULT_GROUP_SIZE, SUMMARY_GROUP_SIZE, PAGE_MARGIN_MAP,
} from '../../../src/lib/views/styleScales'
import { deriveTokens, stepPt } from '../../../src/lib/views/viewStyle'
import type { FullGroupId, SizeStep } from '../../../shared/types'

describe('the style of an untouched view', () => {
  it('is the Cartavio look, with the fonts left to the app-wide default', () => {
    expect(DEFAULT_VIEW_STYLE).toEqual({
      density: 'normal',
      body_size: 'normal',
      heading_font: 'inherit',
      body_font: 'inherit',
      accent_color: '#002E6E',
      page_margin: 'normal',
      tag_style: 'chips',
      item_divider: true,
      divider_style: 'line',
      item_bullets: false,
      bullet_style: 'disc',
    })
  })
})

describe('text sizes', () => {
  it('sets the body and the three heading levels for each body size', () => {
    expect(BODY_SCALE).toEqual({
      small: { bodyPt: 9, h1Pt: 24, h2Pt: 13, h3Pt: 10 },
      normal: { bodyPt: 11, h1Pt: 30, h2Pt: 15, h3Pt: 11 },
      large: { bodyPt: 12, h1Pt: 34, h2Pt: 17, h3Pt: 12 },
    })
  })

  /** The points each group prints at in a view at the normal body size. */
  const printed = (sizes: Record<FullGroupId, SizeStep>, itemHeading: boolean) => {
    const tokens = deriveTokens(DEFAULT_VIEW_STYLE)
    return Object.fromEntries((Object.keys(sizes) as FullGroupId[])
      .map((id) => [id, stepPt(tokens, sizes[id], itemHeading && id === 'heading')]))
  }

  it('prints a full item\'s heading at 11 pt, its content at 10 and its details at 9', () => {
    expect(DEFAULT_GROUP_SIZE).toEqual({ heading: 0, details: -2, details2: -2, content: -1 })
    expect(printed(DEFAULT_GROUP_SIZE, true)).toEqual({ heading: 11, details: 9, details2: 9, content: 10 })
  })

  it('prints a summary\'s first line at 10 pt and whatever follows it at 9', () => {
    expect(SUMMARY_GROUP_SIZE).toEqual({ heading: -1, details: -2, details2: -2, content: -2 })
    expect(printed(SUMMARY_GROUP_SIZE, false)).toEqual({ heading: 10, details: 9, details2: 9, content: 9 })
  })
})

describe('page margins', () => {
  it('gives each choice its preview padding and its paged margins', () => {
    expect(PAGE_MARGIN_MAP).toEqual({
      tight: { cssPadding: '20px 36px', marginTwips: { top: 720, bottom: 720, left: 864, right: 864 } },
      normal: { cssPadding: '32px 48px', marginTwips: { top: 1080, bottom: 1080, left: 1224, right: 1224 } },
      generous: { cssPadding: '48px 72px', marginTwips: { top: 1440, bottom: 1440, left: 1584, right: 1584 } },
    })
  })
})
