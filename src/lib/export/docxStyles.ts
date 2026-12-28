/**
 * The named Word styles an export carries, and the one rule for using them:
 * a paragraph or run states only what DIFFERS from its style.
 *
 * Formatting written on every run cannot be restyled in Word: changing
 * "Heading 1" does nothing when each heading overrides it. So the look of the
 * view lives in the styles (built here from the view's own tokens), and the
 * exporter asks {@link paraOptions} / {@link runOptions} what is left to say.
 * A section that overrides the view (its own density, a resized group) comes
 * out as direct formatting on that section alone.
 *
 * Types only from `docx`: this module holds data, so it stays out of the lazy
 * chunk's way and can be tested without building a document.
 */
import type { IStylesOptions, IParagraphStyleOptions, ICharacterStyleOptions } from 'docx'
import type { ViewHeaderConfig } from '../../../shared/types'
import { resolveFontDocx, stepPt, tagChipHex, type StyleTokens } from '../views/viewStyle'
import { groupSizeOf } from '../views/itemParts'
import { escapeHtml } from '../../../shared/plainText'

export const SUBTLE_HEX = '666666'
export const FAINT_HEX = '888888'

export type Align = 'left' | 'center' | 'right' | 'both'

/** A run's look. Sizes are half-points, colours 'RRGGBB', as Word stores them. */
export interface RunLook {
  font?: string
  size?: number
  bold?: boolean
  italics?: boolean
  color?: string
  allCaps?: boolean
  underline?: boolean
  /** Background fill, 'RRGGBB' (a tag chip). */
  shading?: string
}

export interface BottomBorder { color: string; size: number; style: 'single'; space: number }

/** A paragraph's look. Distances are twips. */
export interface ParaLook {
  before?: number
  after?: number
  left?: number
  hanging?: number
  align?: Align
  keepNext?: boolean
  border?: BottomBorder
}

export interface WordStyle {
  id: string
  name: string
  run: RunLook
  para?: ParaLook
  /** Heading level for Word's navigation pane and table of contents (0 = top). */
  outline?: number
}

export type CvParaStyle =
  | 'title' | 'subtitle' | 'contact' | 'intro' | 'heading1' | 'sectionNote' | 'heading2'
  | 'details' | 'facts' | 'body' | 'listBullet' | 'listNumber' | 'point' | 'tags' | 'line' | 'link'
  | 'quote' | 'attribution' | 'summary' | 'summaryDetail' | 'compact'
  | 'tableText' | 'tableHead' | 'matrixText' | 'footer'

export type LetterParaStyle =
  | 'letterSender' | 'letterContact' | 'date' | 'recipient' | 'subject' | 'salutation' | 'body' | 'closing' | 'signature'

export type ParaStyleKey = CvParaStyle | LetterParaStyle
export type CharStyleKey = 'hyperlink' | 'chip' | 'label' | 'subtle'

export interface StyleSheet {
  /** The document defaults every style and every unstyled run starts from. */
  base: { font: string; size: number }
  para: Partial<Record<ParaStyleKey, WordStyle>>
  char: Partial<Record<CharStyleKey, WordStyle>>
}

const CHAR_STYLES = (tokens: StyleTokens): Record<CharStyleKey, WordStyle> => ({
  hyperlink: { id: 'Hyperlink', name: 'Hyperlink', run: { color: SUBTLE_HEX, underline: true } },
  chip: { id: 'CVTag', name: 'CV Tag', run: { color: tokens.accentHex, shading: tagChipHex(tokens.accentHex) } },
  label: { id: 'CVLabel', name: 'CV Label', run: { color: FAINT_HEX } },
  subtle: { id: 'CVSubtle', name: 'CV Subtle Text', run: { color: SUBTLE_HEX } },
})

/** The styles of a CV export, from the VIEW's tokens (not a section's). */
export function cvStyleSheet(tokens: StyleTokens, header: ViewHeaderConfig): StyleSheet {
  const body = tokens.bodyFontSizePt * 2
  const meta = tokens.metaFontSizePt * 2
  const small = tokens.smallFontSizePt * 2
  const content = groupSizeOf('item', 'content')
  const text = stepPt(tokens, content) * 2
  const fine = stepPt(tokens, content - 1) * 2
  return {
    base: { font: tokens.bodyFontDocx, size: body },
    para: {
      title: {
        id: 'Title', name: 'Title',
        run: {
          font: resolveFontDocx(header.name_style.font, tokens.bodyFontId),
          size: (header.name_style.size_pt ?? tokens.h1Pt) * 2, bold: true, color: tokens.headingHex,
        },
        para: { after: 60 },
      },
      subtitle: {
        id: 'Subtitle', name: 'Subtitle',
        run: {
          font: resolveFontDocx(header.title_style.font, tokens.bodyFontId),
          size: (header.title_style.size_pt ?? tokens.smallFontSizePt + 1) * 2, color: '444444',
        },
        para: { after: 120 },
      },
      contact: { id: 'CVContact', name: 'CV Contact', run: { size: meta, color: SUBTLE_HEX }, para: { after: 30 } },
      intro: { id: 'CVIntroduction', name: 'CV Introduction', run: { italics: true, color: '333333' }, para: { after: tokens.paraGapTwips } },
      heading1: {
        id: 'Heading1', name: 'Heading 1', outline: 0,
        run: { font: tokens.headingFontDocx, size: tokens.h2Pt * 2, bold: true, color: tokens.headingHex, allCaps: true },
        para: {
          before: tokens.itemGapTwips * 2, after: tokens.sectionHeadingAfterTwips, keepNext: true,
          border: { color: tokens.accentHex, space: 1, style: 'single', size: 8 },
        },
      },
      sectionNote: { id: 'CVSectionNote', name: 'CV Section Note', run: { size: meta, color: SUBTLE_HEX } },
      heading2: {
        id: 'Heading2', name: 'Heading 2', outline: 1,
        run: { size: stepPt(tokens, groupSizeOf('item', 'heading'), true) * 2 },
        para: { after: 40, keepNext: true },
      },
      details: {
        id: 'CVItemDetails', name: 'CV Item Details',
        run: { size: stepPt(tokens, groupSizeOf('item', 'details')) * 2, italics: true, color: SUBTLE_HEX },
        para: { after: 80 },
      },
      facts: { id: 'CVItemFacts', name: 'CV Item Facts', run: { size: fine, color: SUBTLE_HEX }, para: { after: 80 } },
      body: { id: 'BodyText', name: 'Body Text', run: { size: text }, para: { after: tokens.paraGapTwips } },
      listBullet: { id: 'ListBullet', name: 'List Bullet', run: { size: text }, para: { after: 30, left: 360 } },
      listNumber: { id: 'ListNumber', name: 'List Number', run: { size: text }, para: { after: 30, left: 360 } },
      point: { id: 'CVKeyPoint', name: 'CV Key Point', run: { size: text }, para: { after: 60 } },
      tags: { id: 'CVTags', name: 'CV Tags', run: { size: fine, color: SUBTLE_HEX }, para: { before: 60, after: 100 } },
      line: { id: 'CVItemLine', name: 'CV Item Line', run: { size: fine, color: SUBTLE_HEX }, para: { after: 40 } },
      link: {
        id: 'CVLinkLine', name: 'CV Link Line', run: { size: fine, color: SUBTLE_HEX },
        para: { before: tokens.paraGapTwips, after: Math.round(tokens.paraGapTwips / 2) },
      },
      quote: { id: 'Quote', name: 'Quote', run: { italics: true }, para: { after: 120 } },
      attribution: { id: 'CVAttribution', name: 'CV Attribution', run: { color: SUBTLE_HEX }, para: { after: 120 } },
      summary: {
        id: 'CVSummary', name: 'CV Summary Line',
        run: { size: stepPt(tokens, groupSizeOf('line', 'heading')) * 2 },
        para: { after: Math.max(30, tokens.itemGapTwips / 3) },
      },
      summaryDetail: {
        id: 'CVSummaryDetail', name: 'CV Summary Detail',
        run: { size: stepPt(tokens, groupSizeOf('line', 'details')) * 2, color: SUBTLE_HEX },
        para: { after: 60 },
      },
      compact: { id: 'CVCompactItem', name: 'CV Compact Item', run: {}, para: { after: 30 } },
      tableText: { id: 'CVTableText', name: 'CV Table Text', run: { size: small } },
      tableHead: { id: 'CVTableHeading', name: 'CV Table Heading', run: { size: small, bold: true, color: tokens.accentHex } },
      matrixText: { id: 'CVMatrixText', name: 'CV Matrix Text', run: { size: small, color: '374151' } },
      footer: { id: 'CVClosingLine', name: 'CV Closing Line', run: { size: meta, color: FAINT_HEX }, para: { align: 'center' } },
    },
    char: CHAR_STYLES(tokens),
  }
}

/** The styles of a cover letter, in the fonts and accent of the view it goes with. */
export function letterStyleSheet(tokens: StyleTokens): StyleSheet {
  const body = tokens.bodyFontSizePt * 2
  return {
    base: { font: tokens.bodyFontDocx, size: body },
    para: {
      letterSender: { id: 'LetterSender', name: 'Letter Sender', run: { bold: true, color: tokens.accentHex, size: body + 10 }, para: { after: 40 } },
      letterContact: { id: 'LetterContact', name: 'Letter Contact', run: { color: '333333', size: body - 2 }, para: { after: 320 } },
      date: { id: 'Date', name: 'Date', run: {}, para: { after: 320 } },
      recipient: { id: 'LetterRecipient', name: 'Letter Recipient', run: {}, para: { after: 40 } },
      subject: { id: 'LetterSubject', name: 'Letter Subject', run: { bold: true }, para: { after: 280 } },
      salutation: { id: 'Salutation', name: 'Salutation', run: {}, para: { after: 200 } },
      body: { id: 'BodyText', name: 'Body Text', run: {}, para: { after: 200, align: 'both' } },
      closing: { id: 'Closing', name: 'Closing', run: {}, para: { after: 40 } },
      signature: { id: 'Signature', name: 'Signature', run: { bold: true }, para: { after: 120 } },
    },
    char: {},
  }
}

/** A run's direct formatting, in the `docx` library's option names. */
export interface RunDirect {
  style?: string
  font?: string
  size?: number
  bold?: boolean
  italics?: boolean
  color?: string
  allCaps?: boolean
  underline?: { type?: 'none' }
  shading?: { type: 'solid' | 'clear'; fill: string; color: 'auto' }
}

const styleRun = (sheet: StyleSheet, key: ParaStyleKey | null, char?: CharStyleKey): RunLook => ({
  ...sheet.base,
  ...(key ? sheet.para[key]?.run : {}),
  ...(char ? sheet.char[char]?.run : {}),
})

/**
 * The grey a run wants, as the character style that holds it: restyling
 * "CV Subtle Text" then recolours every secondary run that does not already
 * sit in a grey paragraph style.
 */
export function greyStyle(sheet: StyleSheet, key: ParaStyleKey | null, color: string | undefined): CharStyleKey | undefined {
  const own = styleRun(sheet, key).color
  if (color === SUBTLE_HEX && own !== SUBTLE_HEX && sheet.char.subtle) return 'subtle'
  if (color === FAINT_HEX && own !== FAINT_HEX && sheet.char.label) return 'label'
  return undefined
}

/**
 * What a run must state itself, given the look it should have and the styles
 * it sits in. `blank` is for a run of spaces or a tab: only what changes its
 * WIDTH or draws on it is worth stating.
 */
export function runOptions(
  sheet: StyleSheet, key: ParaStyleKey | null, want: RunLook, char?: CharStyleKey, blank = false,
): RunDirect {
  const has = styleRun(sheet, key, char)
  const out: RunDirect = {}
  if (char && sheet.char[char]) out.style = sheet.char[char].id
  const font = want.font ?? sheet.base.font
  if (font !== has.font) out.font = font
  const size = want.size ?? sheet.base.size
  if (size !== has.size) out.size = size
  if (!!want.underline !== !!has.underline) out.underline = want.underline ? {} : { type: 'none' }
  if ((want.shading ?? null) !== (has.shading ?? null)) {
    out.shading = want.shading ? { type: 'solid', fill: want.shading, color: 'auto' } : { type: 'clear', fill: 'auto', color: 'auto' }
  }
  if (blank) return out
  if (!!want.bold !== !!has.bold) out.bold = !!want.bold
  if (!!want.italics !== !!has.italics) out.italics = !!want.italics
  if (!!want.allCaps !== !!has.allCaps) out.allCaps = !!want.allCaps
  const color = want.color ?? 'auto'
  if (color !== (has.color ?? 'auto')) out.color = color
  return out
}

/** A paragraph's direct formatting, in the `docx` library's option names. */
export interface ParaDirect {
  style?: string
  spacing?: { before?: number; after?: number }
  indent?: { left: number; hanging: number }
  alignment?: Align
  keepNext?: boolean
  border?: { bottom: BottomBorder }
}

const sameBorder = (a: BottomBorder | undefined, b: BottomBorder | undefined): boolean =>
  !!a && !!b && a.color === b.color && a.size === b.size && a.style === b.style && a.space === b.space

/** What a paragraph must state itself. With no style (`key` null) that is everything it wants. */
export function paraOptions(sheet: StyleSheet, key: ParaStyleKey | null, want: ParaLook): ParaDirect {
  const style = key ? sheet.para[key] : undefined
  const has = style?.para ?? {}
  const out: ParaDirect = {}
  if (style) out.style = style.id
  const before = want.before ?? 0
  const after = want.after ?? 0
  if (before !== (has.before ?? 0) || after !== (has.after ?? 0)) {
    out.spacing = {
      ...(before !== (has.before ?? 0) ? { before } : {}),
      ...(after !== (has.after ?? 0) ? { after } : {}),
    }
  }
  const left = want.left ?? 0
  const hanging = want.hanging ?? 0
  if (left !== (has.left ?? 0) || hanging !== (has.hanging ?? 0)) out.indent = { left, hanging }
  const align = want.align ?? 'left'
  if (align !== (has.align ?? 'left')) out.alignment = align
  if (want.keepNext !== undefined && want.keepNext !== !!has.keepNext) out.keepNext = want.keepNext
  if (want.border && !sameBorder(want.border, has.border)) out.border = { bottom: want.border }
  return out
}

const runStyle = (look: RunLook): NonNullable<IParagraphStyleOptions['run']> => ({
  ...(look.font ? { font: look.font } : {}),
  ...(look.size ? { size: look.size } : {}),
  ...(look.bold ? { bold: true } : {}),
  ...(look.italics ? { italics: true } : {}),
  ...(look.color ? { color: look.color } : {}),
  ...(look.allCaps ? { allCaps: true } : {}),
  ...(look.underline ? { underline: {} } : {}),
  ...(look.shading ? { shading: { type: 'solid', fill: look.shading, color: 'auto' } } : {}),
})

const paraStyle = (s: WordStyle): NonNullable<IParagraphStyleOptions['paragraph']> => {
  const p = s.para ?? {}
  return {
    ...(p.before || p.after ? { spacing: { ...(p.before ? { before: p.before } : {}), ...(p.after ? { after: p.after } : {}) } } : {}),
    ...(p.left || p.hanging ? { indent: { left: p.left ?? 0, hanging: p.hanging ?? 0 } } : {}),
    ...(p.align && p.align !== 'left' ? { alignment: p.align } : {}),
    ...(p.keepNext ? { keepNext: true } : {}),
    ...(p.border ? { border: { bottom: p.border } } : {}),
    ...(s.outline !== undefined ? { outlineLevel: s.outline } : {}),
  }
}

/** Styles the `docx` library already declares: overriding them is the only way not to write them twice. */
const BUILT_IN: ReadonlyMap<string, 'title' | 'heading1' | 'heading2'> = new Map([
  ['Title', 'title'], ['Heading1', 'heading1'], ['Heading2', 'heading2'],
])

/**
 * The sheet as the `docx` library's `styles` option. `lineTwips` is the
 * document's line spacing (density), which every style inherits.
 */
export function styleOptions(sheet: StyleSheet, lineTwips?: number): IStylesOptions {
  const paragraphStyles: IParagraphStyleOptions[] = []
  const builtIn: Record<string, { run: IParagraphStyleOptions['run']; paragraph: IParagraphStyleOptions['paragraph'] }> = {}
  for (const s of Object.values(sheet.para)) {
    const slot = BUILT_IN.get(s.id)
    if (slot) builtIn[slot] = { run: runStyle(s.run), paragraph: paraStyle(s) }
    else paragraphStyles.push({ id: s.id, name: s.name, basedOn: 'Normal', next: 'Normal', quickFormat: true, run: runStyle(s.run), paragraph: paraStyle(s) })
  }
  const characterStyles: ICharacterStyleOptions[] = []
  let hyperlink: { run: ICharacterStyleOptions['run'] } | undefined
  for (const s of Object.values(sheet.char)) {
    if (s.id === 'Hyperlink') hyperlink = { run: runStyle(s.run) }
    else characterStyles.push({ id: s.id, name: s.name, basedOn: 'DefaultParagraphFont', quickFormat: true, run: runStyle(s.run) })
  }
  return {
    default: {
      document: {
        run: { font: sheet.base.font, size: sheet.base.size },
        ...(lineTwips ? { paragraph: { spacing: { line: lineTwips, lineRule: 'auto' } } } : {}),
      },
      ...builtIn,
      ...(hyperlink ? { hyperlink } : {}),
    },
    paragraphStyles,
    characterStyles,
  }
}

/**
 * `docProps/core.xml` with whole-second timestamps. The library writes
 * milliseconds; Word writes none, and some readers refuse the fraction.
 */
export function corePropertiesXml(title: string, now: Date): string {
  // XML 1.0 has no way to write most control characters, escaped or not: one in
  // a name would make the whole package unreadable.
  const printable = [...title].filter((ch) => {
    const code = ch.charCodeAt(0)
    return code >= 32 || code === 9 || code === 10 || code === 13
  }).join('')
  const at = `${now.toISOString().slice(0, 19)}Z`
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"'
    + ' xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"'
    + ' xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<dc:title>${escapeHtml(printable)}</dc:title><dc:creator>Resume Studio</dc:creator>`
    + '<cp:lastModifiedBy>Resume Studio</cp:lastModifiedBy><cp:revision>1</cp:revision>'
    + `<dcterms:created xsi:type="dcterms:W3CDTF">${at}</dcterms:created>`
    + `<dcterms:modified xsi:type="dcterms:W3CDTF">${at}</dcterms:modified></cp:coreProperties>`
}
