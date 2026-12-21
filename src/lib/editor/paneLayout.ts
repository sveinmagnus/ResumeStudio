/**
 * Widths for the panes that share the screen: the side dock (keyword check,
 * advisors) and the view editor's preview column.
 *
 * The rule both follow: the content the user is EDITING keeps a usable width.
 * A dock or preview gives way before the form does; the preview hides itself
 * outright when what is left could not hold both columns.
 */

/** The narrowest the view editor's form column is allowed to get. */
export const CONTROLS_MIN = 480
export const PREVIEW_MIN = 320
/** The gap between the form and the preview; the drag handle sits in it. */
export const SPLIT_GAP = 28

export const DOCK_MIN = 320
export const DOCK_MAX = 760
export const DOCK_DEFAULT = 440

export function clampWidth(width: number, min: number, max: number): number {
  return Math.round(Math.min(Math.max(width, min), Math.max(min, max)))
}

export interface PreviewSplit {
  /** False when the form and a minimum preview cannot both fit. */
  fits: boolean
  /** The preview column's width; 0 when it does not fit. */
  width: number
  /** The widest the preview may be dragged to at this size. */
  max: number
}

/**
 * The preview's width inside a grid `available` pixels wide.
 *
 * `wanted` is the user's dragged width, or null for an even split. It is kept
 * as asked and clamped here on every layout, so narrowing the window and
 * widening it again gives the user's width back instead of the squeezed one.
 */
export function previewSplit(available: number, wanted: number | null): PreviewSplit {
  const max = available - CONTROLS_MIN - SPLIT_GAP
  if (max < PREVIEW_MIN) return { fits: false, width: 0, max: PREVIEW_MIN }
  const width = clampWidth(wanted ?? (available - SPLIT_GAP) / 2, PREVIEW_MIN, max)
  return { fits: true, width, max }
}

/** The widest the dock may be at this viewport width: never more than half of it. */
export function dockMax(viewport: number): number {
  return clampWidth(viewport / 2, DOCK_MIN, DOCK_MAX)
}
