import { describe, it, expect } from 'vitest'
import {
  cvStyleSheet, letterStyleSheet, runOptions, paraOptions, greyStyle, styleOptions, corePropertiesXml,
  SUBTLE_HEX, FAINT_HEX,
} from '../../../src/lib/export/docxStyles'
import { DEFAULT_VIEW_STYLE, deriveTokens, withDefaults } from '../../../src/lib/views/viewStyle'
import { withHeaderDefaults } from '../../../src/lib/views/viewHeader'
import { makeView } from '../../fixtures'

const tokens = deriveTokens(withDefaults(DEFAULT_VIEW_STYLE))
const header = withHeaderDefaults(makeView().header)
const sheet = cvStyleSheet(tokens, header)
const body = { font: tokens.bodyFontDocx, size: tokens.bodyFontSizePt * 2 }

describe('runOptions: a run states only what its styles do not', () => {
  const heading = { font: tokens.headingFontDocx, size: tokens.h2Pt * 2, bold: true, color: tokens.headingHex, allCaps: true }

  it('states nothing for a run that looks exactly like its paragraph style', () => {
    expect(runOptions(sheet, 'heading1', heading)).toEqual({})
  })

  it('states each difference, and only that', () => {
    expect(runOptions(sheet, 'heading1', { ...heading, size: 40 })).toEqual({ size: 40 })
    expect(runOptions(sheet, 'heading1', { ...heading, color: 'AA0000' })).toEqual({ color: 'AA0000' })
    expect(runOptions(sheet, 'heading1', { ...heading, font: 'Georgia' })).toEqual({ font: 'Georgia' })
  })

  it('switches OFF what the style turns on, instead of leaving it to be inherited', () => {
    // The note beside a heading is neither bold nor in capitals; saying nothing
    // would have it inherit both.
    expect(runOptions(sheet, 'heading1', { ...body, color: SUBTLE_HEX }))
      .toEqual({ ...body, size: body.size, bold: false, allCaps: false, color: SUBTLE_HEX })
    expect(runOptions(sheet, 'details', { size: sheet.para.details!.run.size, color: SUBTLE_HEX })).toEqual({ italics: false })
  })

  it('returns a run to the default ink where the style colours it', () => {
    expect(runOptions(sheet, 'tags', { size: sheet.para.tags!.run.size })).toEqual({ color: 'auto' })
  })

  it('reads an absent font or size as the document default, not as the style', () => {
    expect(runOptions(sheet, 'heading1', { bold: true, color: tokens.headingHex, allCaps: true }))
      .toEqual({ font: body.font, size: body.size })
  })

  it('states everything that is not the default for a paragraph with no style', () => {
    expect(runOptions(sheet, null, { ...body })).toEqual({})
    expect(runOptions(sheet, null, { ...body, bold: true, italics: true, color: 'AA0000', size: 2 }))
      .toEqual({ bold: true, italics: true, color: 'AA0000', size: 2 })
  })

  it('names the character style and states only what that style lacks', () => {
    const fine = sheet.para.tags!.run.size
    const chip = sheet.char.chip!.run
    expect(runOptions(sheet, 'tags', { size: fine, color: chip.color, shading: chip.shading }, 'chip')).toEqual({ style: 'CVTag' })
    expect(runOptions(sheet, 'tags', { size: fine, color: chip.color, shading: chip.shading, bold: true }, 'chip'))
      .toEqual({ style: 'CVTag', bold: true })
    expect(runOptions(sheet, 'link', { size: sheet.para.link!.run.size, color: SUBTLE_HEX, underline: true }, 'hyperlink'))
      .toEqual({ style: 'Hyperlink' })
  })

  it('turns an underline or a fill off where the style has one', () => {
    expect(runOptions(sheet, 'link', { size: sheet.para.link!.run.size, color: SUBTLE_HEX }, 'hyperlink'))
      .toEqual({ style: 'Hyperlink', underline: { type: 'none' } })
    expect(runOptions(sheet, 'tags', { size: sheet.para.tags!.run.size, color: tokens.accentHex }, 'chip'))
      .toEqual({ style: 'CVTag', shading: { type: 'clear', fill: 'auto', color: 'auto' } })
  })

  it('writes an underline and a fill the style does not have', () => {
    expect(runOptions(sheet, 'body', { size: sheet.para.body!.run.size, underline: true })).toEqual({ underline: {} })
    expect(runOptions(sheet, 'body', { size: sheet.para.body!.run.size, shading: 'EEEEEE' }))
      .toEqual({ shading: { type: 'solid', fill: 'EEEEEE', color: 'auto' } })
  })

  it('states the whole look, and names no style, for a style the sheet does not have', () => {
    const letter = letterStyleSheet(tokens)
    expect(runOptions(letter, 'heading1', { ...body, bold: true })).toEqual({ bold: true })
    expect(runOptions(letter, 'body', { ...body, color: SUBTLE_HEX }, 'subtle')).toEqual({ color: SUBTLE_HEX })
  })

  it('states only width and drawing for a blank run: colour and weight do not show on a space', () => {
    expect(runOptions(sheet, 'heading1', { ...body }, undefined, true)).toEqual({ font: body.font, size: body.size })
    expect(runOptions(sheet, 'tags', { size: sheet.para.tags!.run.size, underline: true }, undefined, true)).toEqual({ underline: {} })
  })
})

describe('greyStyle: secondary text takes its grey from a character style', () => {
  it('names the subtle style where the paragraph is not already that grey', () => {
    expect(greyStyle(sheet, 'summary', SUBTLE_HEX)).toBe('subtle')
    expect(greyStyle(sheet, 'heading1', SUBTLE_HEX)).toBe('subtle')
    expect(greyStyle(sheet, null, SUBTLE_HEX)).toBe('subtle')
  })

  it('names nothing where the paragraph style already holds that grey', () => {
    expect(greyStyle(sheet, 'details', SUBTLE_HEX)).toBeUndefined()
    expect(greyStyle(sheet, 'footer', FAINT_HEX)).toBeUndefined()
  })

  it('names the label style for the fainter grey', () => {
    expect(greyStyle(sheet, 'contact', FAINT_HEX)).toBe('label')
  })

  it('names nothing for any other colour, or none', () => {
    expect(greyStyle(sheet, 'summary', undefined)).toBeUndefined()
    expect(greyStyle(sheet, 'summary', '444444')).toBeUndefined()
  })

  it('names nothing in a sheet that has no such style', () => {
    expect(greyStyle(letterStyleSheet(tokens), 'letterSender', SUBTLE_HEX)).toBeUndefined()
    expect(greyStyle(letterStyleSheet(tokens), 'letterSender', FAINT_HEX)).toBeUndefined()
  })
})

describe('paraOptions: a paragraph states only what its style does not', () => {
  const h1 = sheet.para.heading1!.para!

  it('names the style and nothing else when the paragraph is the style', () => {
    expect(paraOptions(sheet, 'heading1', { before: h1.before, after: h1.after, border: h1.border })).toEqual({ style: 'Heading1' })
  })

  it('states the side of the spacing that differs, and only that side', () => {
    expect(paraOptions(sheet, 'heading1', { before: 999, after: h1.after })).toEqual({ style: 'Heading1', spacing: { before: 999 } })
    expect(paraOptions(sheet, 'heading1', { before: h1.before, after: 7 })).toEqual({ style: 'Heading1', spacing: { after: 7 } })
  })

  it('writes a zero where the style has a gap the paragraph does not want', () => {
    expect(paraOptions(sheet, 'heading1', {})).toEqual({ style: 'Heading1', spacing: { before: 0, after: 0 } })
  })

  it('states an indent that differs from the style, both edges together', () => {
    expect(paraOptions(sheet, 'listBullet', { after: 30, left: 360 })).toEqual({ style: 'ListBullet' })
    expect(paraOptions(sheet, 'listBullet', { after: 30, left: 720 })).toEqual({ style: 'ListBullet', indent: { left: 720, hanging: 0 } })
    expect(paraOptions(sheet, 'listBullet', { after: 30 })).toEqual({ style: 'ListBullet', indent: { left: 0, hanging: 0 } })
    expect(paraOptions(sheet, 'heading2', { after: 40, left: 260, hanging: 260 })).toEqual({ style: 'Heading2', indent: { left: 260, hanging: 260 } })
    expect(paraOptions(sheet, 'listBullet', { after: 30, left: 360, hanging: 360 })).toEqual({ style: 'ListBullet', indent: { left: 360, hanging: 360 } })
  })

  it('states an alignment that differs, and returns a centred style to the left', () => {
    expect(paraOptions(sheet, 'footer', { align: 'center' })).toEqual({ style: 'CVClosingLine' })
    expect(paraOptions(sheet, 'footer', {})).toEqual({ style: 'CVClosingLine', alignment: 'left' })
    expect(paraOptions(sheet, 'sectionNote', { align: 'right' })).toEqual({ style: 'CVSectionNote', alignment: 'right' })
    expect(paraOptions(sheet, 'sectionNote', { align: 'left' })).toEqual({ style: 'CVSectionNote' })
  })

  it('says keep-with-next only when asked and only when the style differs', () => {
    expect(paraOptions(sheet, 'point', { after: 60, keepNext: true })).toEqual({ style: 'CVKeyPoint', keepNext: true })
    expect(paraOptions(sheet, 'point', { after: 60, keepNext: false })).toEqual({ style: 'CVKeyPoint' })
    expect(paraOptions(sheet, 'heading2', { after: 40, keepNext: true })).toEqual({ style: 'Heading2' })
    expect(paraOptions(sheet, 'heading2', { after: 40, keepNext: false })).toEqual({ style: 'Heading2', keepNext: false })
  })

  it('states a rule that differs from the style in any one of its four facts', () => {
    const same = { before: h1.before, after: h1.after }
    for (const change of [{ color: 'AA0000' }, { size: 16 }, { space: 4 }] as const) {
      const border = { ...h1.border!, ...change }
      expect(paraOptions(sheet, 'heading1', { ...same, border })).toEqual({ style: 'Heading1', border: { bottom: border } })
    }
    expect(paraOptions(sheet, 'heading2', { after: 40, border: h1.border })).toEqual({ style: 'Heading2', border: { bottom: h1.border } })
  })

  it('states everything for a paragraph with no style, and names none', () => {
    expect(paraOptions(sheet, null, {})).toEqual({})
    expect(paraOptions(sheet, null, { before: 10, after: 20, left: 5, align: 'center' }))
      .toEqual({ spacing: { before: 10, after: 20 }, indent: { left: 5, hanging: 0 }, alignment: 'center' })
  })
})

describe('the CV style sheet follows the view', () => {
  it('takes the name and title looks from the header settings', () => {
    const custom = cvStyleSheet(tokens, { ...header, name_style: { size_pt: 30, font: 'serif' }, title_style: { size_pt: 13, font: 'inherit' } })
    expect(custom.para.title!.run.size).toBe(60)
    expect(custom.para.subtitle!.run.size).toBe(26)
    expect(custom.para.title!.run.font).not.toBe(sheet.para.title!.run.font)
    expect(sheet.para.title!.run.size).toBe(tokens.h1Pt * 2)
    expect(sheet.para.subtitle!.run.size).toBe((tokens.smallFontSizePt + 1) * 2)
  })

  it('puts the heading look, the capitals and the rule in Heading 1', () => {
    expect(sheet.para.heading1).toMatchObject({
      id: 'Heading1', name: 'Heading 1', outline: 0,
      run: { font: tokens.headingFontDocx, size: tokens.h2Pt * 2, bold: true, color: tokens.headingHex, allCaps: true },
      para: {
        before: tokens.itemGapTwips * 2, after: tokens.sectionHeadingAfterTwips, keepNext: true,
        border: { color: tokens.accentHex, size: 8, style: 'single', space: 1 },
      },
    })
  })

  it('follows a different accent, heading colour and size', () => {
    const t = deriveTokens(withDefaults({ ...DEFAULT_VIEW_STYLE, accent_color: '#225588', heading_color: '#AA3300', body_size: 'large' }))
    const s = cvStyleSheet(t, header)
    expect(s.para.heading1!.run.color).toBe('AA3300')
    expect(s.para.heading1!.para!.border!.color).toBe('225588')
    expect(s.char.chip!.run.color).toBe('225588')
    expect(s.para.tableHead!.run.color).toBe('225588')
    expect(s.base.size).toBe(t.bodyFontSizePt * 2)
    expect(s.base.size).toBeGreaterThan(sheet.base.size)
  })

  it('gives every style its own id and its own name', () => {
    for (const s of [sheet, letterStyleSheet(tokens)]) {
      const all = [...Object.values(s.para), ...Object.values(s.char)]
      expect(new Set(all.map((x) => x.id)).size).toBe(all.length)
      expect(new Set(all.map((x) => x.name)).size).toBe(all.length)
      for (const x of all) expect(x.id).toMatch(/^[A-Za-z0-9]+$/)
    }
  })

  it('sizes the letter styles from the body size', () => {
    const l = letterStyleSheet(tokens)
    expect(l.para.letterSender!.run).toEqual({ bold: true, color: tokens.accentHex, size: body.size + 10 })
    expect(l.para.letterContact!.run.size).toBe(body.size - 2)
    expect(l.para.body!.para).toEqual({ after: 200, align: 'both' })
    expect(l.char).toEqual({})
  })
})

describe('what each style is called and looks like', () => {
  const large = deriveTokens(withDefaults({ ...DEFAULT_VIEW_STYLE, accent_color: '#225588', heading_color: '#AA3300', body_size: 'large', density: 'spacious' }))
  const cv = cvStyleSheet(large, header)
  const letter = letterStyleSheet(large)
  const names = (styles: object) => Object.fromEntries(Object.values(styles).map((s) => [s.id, s.name]))
  const looks = (styles: object) => Object.fromEntries(Object.values(styles).map((s) => [s.id, { run: s.run, para: s.para }]))

  it('uses Word\'s own style names wherever Word has one, so its gallery and its outline know them', () => {
    expect(names(cv.para)).toEqual({
      Title: 'Title', Subtitle: 'Subtitle', Heading1: 'Heading 1', Heading2: 'Heading 2', BodyText: 'Body Text',
      ListBullet: 'List Bullet', ListNumber: 'List Number', Quote: 'Quote',
      CVContact: 'CV Contact', CVIntroduction: 'CV Introduction', CVSectionNote: 'CV Section Note',
      CVItemDetails: 'CV Item Details', CVItemFacts: 'CV Item Facts', CVKeyPoint: 'CV Key Point', CVTags: 'CV Tags',
      CVItemLine: 'CV Item Line', CVLinkLine: 'CV Link Line', CVAttribution: 'CV Attribution',
      CVSummary: 'CV Summary Line', CVSummaryDetail: 'CV Summary Detail', CVCompactItem: 'CV Compact Item',
      CVTableText: 'CV Table Text', CVTableHeading: 'CV Table Heading', CVMatrixText: 'CV Matrix Text',
      CVClosingLine: 'CV Closing Line',
    })
    expect(names(cv.char)).toEqual({ Hyperlink: 'Hyperlink', CVTag: 'CV Tag', CVLabel: 'CV Label', CVSubtle: 'CV Subtle Text' })
    expect(names(letter.para)).toEqual({
      LetterSender: 'Letter Sender', LetterContact: 'Letter Contact', Date: 'Date', LetterRecipient: 'Letter Recipient',
      LetterSubject: 'Letter Subject', Salutation: 'Salutation', BodyText: 'Body Text', Closing: 'Closing', Signature: 'Signature',
    })
    expect(cv.para.heading2!.outline).toBe(1)
  })

  it('keeps the two greys apart', () => {
    expect(SUBTLE_HEX).toBe('666666')
    expect(FAINT_HEX).toBe('888888')
  })

  it('sizes and spaces the CV styles from a large, spacious view (12 pt body: sizes in half-points, gaps in twips)', () => {
    expect(cv.base.size).toBe(24)
    const { Title, Subtitle, Heading1, ...rest } = looks(cv.para)
    expect(Title).toEqual({ run: { font: cv.para.title!.run.font, size: 68, bold: true, color: 'AA3300' }, para: { after: 60 } })
    expect(Subtitle).toEqual({ run: { font: cv.para.subtitle!.run.font, size: 24, color: '444444' }, para: { after: 120 } })
    expect(Heading1.para).toMatchObject({ before: 400, after: 180 })
    expect(rest).toEqual({
      CVContact: { run: { size: 20, color: '666666' }, para: { after: 30 } },
      CVIntroduction: { run: { italics: true, color: '333333' }, para: { after: 210 } },
      CVSectionNote: { run: { size: 20, color: '666666' }, para: undefined },
      Heading2: { run: { size: 24 }, para: { after: 40, keepNext: true } },
      CVItemDetails: { run: { size: 20, italics: true, color: '666666' }, para: { after: 80 } },
      CVItemFacts: { run: { size: 20, color: '666666' }, para: { after: 80 } },
      BodyText: { run: { size: 22 }, para: { after: 210 } },
      ListBullet: { run: { size: 22 }, para: { after: 30, left: 360 } },
      ListNumber: { run: { size: 22 }, para: { after: 30, left: 360 } },
      CVKeyPoint: { run: { size: 22 }, para: { after: 60 } },
      CVTags: { run: { size: 20, color: '666666' }, para: { before: 60, after: 100 } },
      CVItemLine: { run: { size: 20, color: '666666' }, para: { after: 40 } },
      CVLinkLine: { run: { size: 20, color: '666666' }, para: { before: 210, after: 105 } },
      Quote: { run: { italics: true }, para: { after: 120 } },
      CVAttribution: { run: { color: '666666' }, para: { after: 120 } },
      CVSummary: { run: { size: 22 }, para: { after: 200 / 3 } },
      CVSummaryDetail: { run: { size: 20, color: '666666' }, para: { after: 60 } },
      CVCompactItem: { run: {}, para: { after: 30 } },
      CVTableText: { run: { size: 22 }, para: undefined },
      CVTableHeading: { run: { size: 22, bold: true, color: '225588' }, para: undefined },
      CVMatrixText: { run: { size: 22, color: '374151' }, para: undefined },
      CVClosingLine: { run: { size: 20, color: '888888' }, para: { align: 'center' } },
    })
    expect(looks(cv.char)).toMatchObject({
      Hyperlink: { run: { color: '666666', underline: true } },
      CVLabel: { run: { color: '888888' } },
      CVSubtle: { run: { color: '666666' } },
    })
  })

  it('sizes the item heading from the heading scale and the text under it from the body scale', () => {
    const t = { ...large, h3Pt: 15 }
    const s = cvStyleSheet(t, header)
    expect(s.para.heading2!.run.size).toBe(30)
    expect(s.para.summary!.run.size).toBe(22)
    expect(s.para.details!.run.size).toBe(20)
  })

  it('never lets a summary line sit closer than 30 twips to the next', () => {
    expect(cvStyleSheet({ ...large, itemGapTwips: 60 }, header).para.summary!.para!.after).toBe(30)
  })

  it('spaces the letter styles', () => {
    expect(looks(letter.para)).toEqual({
      LetterSender: { run: { bold: true, color: '225588', size: 34 }, para: { after: 40 } },
      LetterContact: { run: { color: '333333', size: 22 }, para: { after: 320 } },
      Date: { run: {}, para: { after: 320 } },
      LetterRecipient: { run: {}, para: { after: 40 } },
      LetterSubject: { run: { bold: true }, para: { after: 280 } },
      Salutation: { run: {}, para: { after: 200 } },
      BodyText: { run: {}, para: { after: 200, align: 'both' } },
      Closing: { run: {}, para: { after: 40 } },
      Signature: { run: { bold: true }, para: { after: 120 } },
    })
    expect(letter.base).toEqual({ font: large.bodyFontDocx, size: 24 })
  })
})

describe('styleOptions: the sheet as the library takes it', () => {
  const opts = styleOptions(sheet, 372)

  it('sets the document font, size and line spacing as the defaults', () => {
    expect(opts.default?.document).toEqual({
      run: { font: body.font, size: body.size },
      paragraph: { spacing: { line: 372, lineRule: 'auto' } },
    })
    expect(styleOptions(sheet).default?.document).toEqual({ run: { font: body.font, size: body.size } })
  })

  it('overrides the styles the library declares itself rather than declaring them twice', () => {
    const ids = (opts.paragraphStyles ?? []).map((s) => s.id)
    for (const id of ['Title', 'Heading1', 'Heading2']) expect(ids).not.toContain(id)
    expect((opts.characterStyles ?? []).map((s) => s.id)).not.toContain('Hyperlink')
    expect(opts.default?.heading1?.run).toMatchObject({ font: tokens.headingFontDocx, bold: true, allCaps: true, size: tokens.h2Pt * 2 })
    expect(opts.default?.heading1?.paragraph).toMatchObject({
      keepNext: true, outlineLevel: 0, border: { bottom: { color: tokens.accentHex, size: 8, style: 'single', space: 1 } },
    })
    expect(opts.default?.heading2?.paragraph).toMatchObject({ keepNext: true, outlineLevel: 1, spacing: { after: 40 } })
    expect(opts.default?.title?.run).toMatchObject({ bold: true, size: tokens.h1Pt * 2 })
    expect(opts.default?.hyperlink?.run).toEqual({ color: SUBTLE_HEX, underline: {} })
  })

  it('declares every other style once, based on Normal and offered in the gallery', () => {
    const declared = opts.paragraphStyles ?? []
    expect(declared.map((s) => s.id).sort()).toEqual(
      Object.values(sheet.para).map((s) => s.id).filter((id) => !['Title', 'Heading1', 'Heading2'].includes(id)).sort(),
    )
    for (const s of declared) expect(s).toMatchObject({ basedOn: 'Normal', next: 'Normal', quickFormat: true })
    expect((opts.characterStyles ?? []).map((s) => s.id).sort()).toEqual(['CVLabel', 'CVSubtle', 'CVTag'])
    for (const s of opts.characterStyles ?? []) expect(s).toMatchObject({ basedOn: 'DefaultParagraphFont', quickFormat: true })
  })

  it('writes only what a style sets', () => {
    const find = (id: string) => (opts.paragraphStyles ?? []).find((s) => s.id === id)!
    expect(find('CVCompactItem').run).toEqual({})
    expect(find('CVCompactItem').paragraph).toStrictEqual({ spacing: { after: 30 } })
    expect(find('ListBullet').paragraph).toEqual({ spacing: { after: 30 }, indent: { left: 360, hanging: 0 } })
    expect(find('CVClosingLine').paragraph).toEqual({ alignment: 'center' })
    expect(find('CVTags').paragraph).toEqual({ spacing: { before: 60, after: 100 } })
    expect(find('CVItemDetails').run).toEqual({ size: sheet.para.details!.run.size, italics: true, color: SUBTLE_HEX })
    expect((opts.characterStyles ?? []).find((s) => s.id === 'CVTag')!.run)
      .toEqual({ color: tokens.accentHex, shading: { type: 'solid', fill: sheet.char.chip!.run.shading, color: 'auto' } })
  })

  it('leaves the hyperlink default alone in a sheet with no link style', () => {
    const letter = styleOptions(letterStyleSheet(tokens))
    expect(letter.default?.hyperlink).toBeUndefined()
    expect(letter.characterStyles).toEqual([])
    expect(letter.default?.heading1).toBeUndefined()
  })
})

describe('corePropertiesXml', () => {
  const xml = corePropertiesXml('Ada <Lovelace> & "Co" - CV', new Date('2026-12-28T12:56:56.119Z'))

  it('writes whole-second timestamps, as Word does', () => {
    expect(xml).toContain('<dcterms:created xsi:type="dcterms:W3CDTF">2026-12-28T12:56:56Z</dcterms:created>')
    expect(xml).toContain('<dcterms:modified xsi:type="dcterms:W3CDTF">2026-12-28T12:56:56Z</dcterms:modified>')
    expect(xml).not.toMatch(/\d\.\d+Z/)
  })

  it('drops the control characters XML cannot carry, and keeps tabs and line breaks', () => {
    const odd = corePropertiesXml(`A${String.fromCharCode(0)}B${String.fromCharCode(8)}C${String.fromCharCode(31)}D\tE\nF\rG H`, new Date(0))
    expect(odd).toContain('<dc:title>ABCD\tE\nF\rG H</dc:title>')
  })

  it('escapes the title and names the app, never the person, as creator', () => {
    expect(xml).toContain('<dc:title>Ada &lt;Lovelace&gt; &amp; &quot;Co&quot; - CV</dc:title>')
    expect(xml).toContain('<dc:creator>Resume Studio</dc:creator>')
    expect(xml).toContain('<cp:lastModifiedBy>Resume Studio</cp:lastModifiedBy>')
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties ')).toBe(true)
    expect(xml.endsWith('</cp:coreProperties>')).toBe(true)
  })
})
