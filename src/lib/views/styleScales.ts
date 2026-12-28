/**
 * PURE DATA: the view style's defaults and its size and margin scales — what
 * a view prints at before anyone changes it. Read by `viewStyle` (which turns
 * a style into tokens) and by the editor's short-description line budget,
 * which needs these numbers on first paint but none of the renderers.
 */

import type { ViewStyle, BodySize, PageMargin, FullGroupId, SizeStep } from '../../../shared/types'

/**
 * Cartavio brand defaults — what every view inherits unless the user changed
 * something. Match the original hardcoded styling so a fresh view looks
 * identical to the pre-styling-options output.
 */
export const DEFAULT_VIEW_STYLE: ViewStyle = {
  density: 'normal',
  body_size: 'normal',
  // Fonts inherit the app-wide default (which defaults to the brand fonts), so
  // changing the global default in Settings flows through to views that didn't
  // pick their own. `withResolvedFonts` maps 'inherit' → the concrete id.
  heading_font: 'inherit',
  body_font: 'inherit',
  accent_color: '#002E6E',
  page_margin: 'normal',
  tag_style: 'chips',
  item_divider: true,
  divider_style: 'line',
  item_bullets: false,
  bullet_style: 'disc',
}

/** Point sizes per body size: the body, the name (h1), section (h2) and item (h3) headings. */
export const BODY_SCALE: Record<BodySize, { bodyPt: number; h1Pt: number; h2Pt: number; h3Pt: number }> = {
  small:  { bodyPt:  9, h1Pt: 24, h2Pt: 13, h3Pt: 10 },
  normal: { bodyPt: 11, h1Pt: 30, h2Pt: 15, h3Pt: 11 },
  large:  { bodyPt: 12, h1Pt: 34, h2Pt: 17, h3Pt: 12 },
}

/** Each group's default text size in a full item, in steps from the body size (the preview's long-standing sizes). */
export const DEFAULT_GROUP_SIZE: Record<FullGroupId, SizeStep> = { heading: 0, details: -2, details2: -2, content: -1 }

/** A summary's: line one a step under the body, whatever follows it two. */
export const SUMMARY_GROUP_SIZE: Record<FullGroupId, SizeStep> = { heading: -1, details: -2, details2: -2, content: -2 }

/** Page margins per choice: the preview's CSS padding and the paged exports' twips. */
export const PAGE_MARGIN_MAP: Record<PageMargin, {
  cssPadding: string
  // twips for DOCX (1 inch = 1440 twips)
  marginTwips: { top: number; bottom: number; left: number; right: number }
}> = {
  // Vertical / horizontal in inches: 0.5/0.6, 0.75/0.85, 1/1.1.
  tight:    { cssPadding: '20px 36px', marginTwips: { top:  720, bottom:  720, left:  864, right:  864 } },
  normal:   { cssPadding: '32px 48px', marginTwips: { top: 1080, bottom: 1080, left: 1224, right: 1224 } },
  generous: { cssPadding: '48px 72px', marginTwips: { top: 1440, bottom: 1440, left: 1584, right: 1584 } },
}
