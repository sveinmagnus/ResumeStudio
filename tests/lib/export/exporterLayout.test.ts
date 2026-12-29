// @vitest-environment jsdom
/**
 * What each kind of paragraph in the Word file IS: its named style, what it
 * states beside that style, and how the parts of an item are laid into runs.
 * The style-level tests and the measurements are in exporter.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { effectiveDocumentXml } from '../../helpers/docxEffective'
import { exportDocx, exportCoverLetterDocx } from '../../../src/lib/export/exporter'
import { DEFAULT_VIEW_STYLE, deriveTokens, stepPt } from '../../../src/lib/views/viewStyle'
import { withFooterDefaults } from '../../../src/lib/views/viewHeader'
import {
  viewPackage, emptyStore, makeResume, makeProject, makeProjectSkill, makeWork, makeEducation, makeCourse, makeKQ,
  makeRecommendation, makeReference, makeSkill, makeSkillCategory, makeSpokenLanguage, makeView, makeCoverLetter,
} from '../../fixtures'
import type { ResumeStore, ResumeView, SectionDetail, SectionStyle, ViewStyle } from '../../../shared/types'

let lastBlob: Blob | null = null
beforeEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(URL, 'createObjectURL', { writable: true, value: (b: Blob) => { lastBlob = b; return 'blob:fake' } })
  Object.defineProperty(URL, 'revokeObjectURL', { writable: true, value: () => {} })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

const t = deriveTokens(DEFAULT_VIEW_STYLE)
const SUBTLE = '666666'

interface Run {
  text: string; bold: boolean; italic: boolean; color: string; size: number; underline: boolean; fill: string
  link: boolean; brk: boolean; tab: boolean
  /** The character style it names, and the formatting it states itself. */
  style: string; direct: string
}
interface Para {
  style: string; text: string; runs: Run[]
  /** What it states beside its style: spacing, indent, alignment, tabs, border. */
  direct: string
  before: number; after: number; left: number; hanging: number; keepNext: boolean; align: string
  tabs: number[]; bottom: string; pageBreak: boolean
}
interface Cell { paras: Para[]; xml: string }
interface Doc { paras: Para[]; tables: Cell[][][]; xml: string }

const PARA = /<w:p(?: [^>]*)?>[\s\S]*?<\/w:p>|<w:p\/>/g
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
const attr = (el: string, name: string): string => new RegExp(` ${name}="([^"]*)"`).exec(el)?.[1] ?? ''
const val = (xml: string, tag: string): string => attr(new RegExp(`<${tag}(?: [^>]*)?/>`).exec(xml)?.[0] ?? '', 'w:val')

function readRuns(raw: string, eff: string): Run[] {
  const runs = (p: string) => [...p.matchAll(/<w:r>[\s\S]*?<\/w:r>/g)]
  const rawRuns = runs(raw)
  const links = [...eff.matchAll(/<w:hyperlink[\s\S]*?<\/w:hyperlink>/g)].map((m) => [m.index, m.index + m[0].length])
  return runs(eff).map((m, i) => {
    const own = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(rawRuns[i][0])?.[1] ?? ''
    return {
      text: unescape([...m[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((x) => x[1]).join('')),
      bold: m[0].includes('<w:b/>'), italic: m[0].includes('<w:i/>'), color: val(m[0], 'w:color'), size: Number(val(m[0], 'w:sz')),
      underline: m[0].includes('<w:u '), fill: attr(/<w:shd [^>]*>/.exec(m[0])?.[0] ?? '', 'w:fill'),
      link: links.some(([a, b]) => m.index > a && m.index < b), brk: m[0].includes('<w:br/>'), tab: m[0].includes('<w:tab/>'),
      style: val(own, 'w:rStyle'), direct: own.replace(/<w:rStyle [^>]*\/>/, ''),
    }
  })
}

function readPara(raw: string, eff: string): Para {
  const own = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(raw)?.[1] ?? ''
  const pPr = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(eff)?.[1] ?? ''
  const spacing = /<w:spacing [^>]*>/.exec(pPr)?.[0] ?? ''
  const ind = /<w:ind [^>]*>/.exec(pPr)?.[0] ?? ''
  const runs = readRuns(raw, eff)
  return {
    style: val(own, 'w:pStyle'), text: runs.map((r) => (r.tab ? '\t' : '') + (r.brk ? '\n' : '') + r.text).join(''), runs,
    direct: own.replace(/<w:pStyle [^>]*\/>/, ''),
    before: Number(attr(spacing, 'w:before')), after: Number(attr(spacing, 'w:after')),
    left: Number(attr(ind, 'w:left')), hanging: Number(attr(ind, 'w:hanging')),
    keepNext: pPr.includes('<w:keepNext/>'), align: val(pPr, 'w:jc'), pageBreak: pPr.includes('<w:pageBreakBefore/>'),
    tabs: [...pPr.matchAll(/<w:tab [^>]*>/g)].map((m) => Number(attr(m[0], 'w:pos'))),
    bottom: /<w:pBdr>[\s\S]*?<w:bottom ([^>]*)>/.exec(pPr)?.[1] ?? '',
  }
}

/** The last exported file, read back paragraph by paragraph. */
async function read(): Promise<Doc> {
  const files = unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))
  const raw = strFromU8(files['word/document.xml'])
  const eff = effectiveDocumentXml(raw, strFromU8(files['word/styles.xml']))
  const paras = (a: string, b: string): Para[] => {
    const effective = b.match(PARA) ?? []
    return (a.match(PARA) ?? []).map((p, i) => readPara(p, effective[i]))
  }
  const cut = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}(?: [^>]*)?>[\\s\\S]*?</${tag}>`, 'g')) ?? []
  const effTables = cut(eff, 'w:tbl')
  return {
    xml: raw, paras: paras(raw, eff),
    tables: cut(raw, 'w:tbl').map((tbl, ti) => cut(tbl, 'w:tr').map((row, ri) => cut(row, 'w:tc').map((c, ci) => ({
      xml: c, paras: paras(c, cut(cut(effTables[ti], 'w:tr')[ri], 'w:tc')[ci]),
    })))),
  }
}

async function docOf(store: ResumeStore, view: ResumeView): Promise<Doc> {
  await exportDocx(store, view, 'en')
  return read()
}

/** A store with no resume record, so its one section is the whole document. */
const only = (over: Partial<ResumeStore>): ResumeStore => ({ ...emptyStore(), resume: null, ...over })
const viewOf = (key: string, detail: SectionDetail, style: SectionStyle = {}, viewStyle: Partial<ViewStyle> = {}): ResumeView =>
  makeView({ sections: [{ key, detail, sort_order: 0, style }], style: { ...DEFAULT_VIEW_STYLE, ...viewStyle } })

const paraOf = (doc: Doc, text: string): Para => {
  const hit = doc.paras.find((p) => p.text.includes(text))
  if (!hit) throw new Error(`no paragraph holds "${text}" in:\n${doc.paras.map((p) => `${p.style}: ${p.text}`).join('\n')}`)
  return hit
}
const runOf = (p: Para, text: string): Run => {
  const hit = p.runs.find((r) => r.text.includes(text))
  if (!hit) throw new Error(`no run holds "${text}" in: ${p.runs.map((r) => `[${r.text}]`).join('')}`)
  return hit
}

function everything(): ResumeStore {
  const s = emptyStore()
  s.resume = makeResume({ full_name: 'Ada Example', title: { en: 'Architect' }, email: 'ada@example.test', phone: '+47 1' })
  s.projects = [makeProject({
    id: 'p1', description: { en: 'Payments' }, short_description: { en: 'The short of it.' },
    long_description: { en: '<p>Rebuilt it.</p><ul><li>Dot item</li></ul><ol><li>Numbered item</li></ol>' },
    highlights: [{ en: 'Halved the cost' }], skills: [makeProjectSkill({ name: { en: 'Kotlin' } }), makeProjectSkill({ name: { en: 'Go' } })],
    external_url: 'https://case.test/x', team_size: 7,
  })]
  s.work_experiences = [makeWork({ id: 'w1', short_description: { en: 'Ran the platform.' } })]
  s.educations = [makeEducation({ id: 'e1', grade: 'A' })]
  s.courses = [makeCourse({ id: 'c1', program: { en: 'CNCF' } })]
  s.recommendations = [makeRecommendation({ id: 'r1', contact_url: 'https://rec.test/y' })]
  s.spoken_languages = [makeSpokenLanguage({ id: 'l1', cefr: { listening: 'C1', reading: 'C1', spoken_interaction: 'B2', spoken_production: 'B2', writing: 'B1' } })]
  s.skill_categories = [makeSkillCategory({ id: 'k', name: { en: 'Platform' } })]
  s.skills = [makeSkill({ id: 's1', name: { en: 'Kubernetes' }, category_id: 'k', is_highlighted: true })]
  return s
}

const everythingView = (viewStyle: Partial<ViewStyle> = {}): ResumeView => makeView({
  style: { ...DEFAULT_VIEW_STYLE, ...viewStyle },
  sections: [
    { key: 'projects', detail: 'full', sort_order: 0, style: { extras: ['metrics', 'lead', 'highlights', 'links'], link_lead: 'Read more:', highlights_lead: 'Results:' } },
    { key: 'work_experiences', detail: 'summary', sort_order: 1, style: {} },
    { key: 'educations', detail: 'full', sort_order: 2, style: { extras: ['grade'], note_text: { en: 'A note' } } },
    { key: 'courses', detail: 'summary', sort_order: 3, style: { tabulate: true } },
    { key: 'recommendations', detail: 'full', sort_order: 4, style: { extras: ['links'] } },
    { key: 'spoken_languages', detail: 'full', sort_order: 5, style: {} },
    { key: 'technology_categories', detail: 'summary', sort_order: 6, style: {} },
    { key: 'skill_matrix', detail: 'full', sort_order: 7, style: {} },
  ],
  profile: viewPackage({ summary_short: { en: 'An introduction.' } }),
  footer: withFooterDefaults({ ...makeView().footer!, separator: 'none', note: { en: 'Closing note' } }),
})

describe('what a paragraph states beside its named style', () => {
  /** Style, text and the formatting a run or paragraph states itself, for the ones that state any. */
  const stated = (doc: Doc) => ({
    runs: doc.paras.flatMap((p) => p.runs.filter((r) => r.direct).map((r) => `${r.text}: ${r.direct.replace(/<w:\w+Cs[^>]*>/g, '')}`)),
    paras: doc.paras.filter((p) => p.direct).map((p) => `${p.style}: ${p.direct}`),
  })
  const BOLD = '<w:b/>'

  it('is only what sets that one apart, in a view left at its defaults', async () => {
    const doc = await docOf(everything(), everythingView())
    expect(doc.paras.filter((p) => !p.style && p.text)).toEqual([])
    const { runs, paras } = stated(doc)
    // A project's title is a point above the other items'; every other run
    // that states anything states an emphasis the view chose.
    expect(runs).toEqual([
      `Payments: ${BOLD}<w:sz w:val="${stepPt(t, 0, true) * 2 + 2}"/>`,
      `Engineer: ${BOLD}`, 'A note: <w:i/>', `University: ${BOLD}`, `A Course: ${BOLD}`, `English: ${BOLD}`, `Platform: ${BOLD}`,
    ])
    // Nothing but gaps, a list of levels' indent, and the lead-in's keep-with-next.
    expect(paras.filter((p) => !/^\w+: (<w:keepNext\/>)?<w:spacing [^>]*\/>(<w:ind [^>]*\/>)?$/.test(p))).toEqual([])
    expect(paras.map((p) => p.split(':')[0])).toEqual([
      'CVContact', 'CVIntroduction', 'Heading2', 'BodyText', 'CVKeyPoint', 'CVSectionNote', 'Heading2', 'Quote',
      'CVItemLine', 'CVItemLine', 'CVItemLine', 'CVClosingLine',
    ])
  })

  it('names the style of every kind of paragraph', async () => {
    const doc = await docOf(everything(), everythingView())
    const styleOf = (text: string) => paraOf(doc, text).style
    expect([
      'An introduction.', 'Team of 7', 'The short of it.', 'Dot item', 'Numbered item', 'Results:', 'Halved the cost', 'Kotlin', 'case.test',
      'Engineer', 'Ran the platform.', 'A note', 'Grade: A', 'A Course', 'A pleasure', 'Jane Colleague', 'English •', 'Written: B1', 'Proficiency', 'Closing note',
    ].map(styleOf)).toEqual([
      'CVIntroduction', 'CVItemDetails', 'BodyText', 'ListBullet', 'ListNumber', 'CVKeyPoint', 'CVKeyPoint', 'CVTags', 'CVLinkLine',
      'CVSummary', 'CVSummaryDetail', 'CVSectionNote', 'CVItemLine', 'CVTableText', 'Quote', 'CVAttribution', 'CVCompactItem', 'CVItemLine', 'CVTableHeading', 'CVClosingLine',
    ])
  })

  it('names the character style of a link, a tag, a label and a secondary fact', async () => {
    const doc = await docOf(everything(), everythingView())
    expect(runOf(paraOf(doc, 'case.test'), 'case.test')).toMatchObject({ style: 'Hyperlink', link: true, underline: true })
    expect(runOf(paraOf(doc, 'Kotlin'), 'Kotlin')).toMatchObject({ style: 'CVTag', text: ' Kotlin ' })
    expect(runOf(paraOf(doc, 'ada@'), 'Email')).toMatchObject({ style: 'CVLabel' })
    expect(runOf(paraOf(doc, 'ada@'), ' | ')).toMatchObject({ style: 'CVLabel' })
    expect(runOf(paraOf(doc, 'Engineer'), 'BigCo')).toMatchObject({ style: 'CVSubtle', color: SUBTLE })
  })

  it('stays so with bullets and an inline tag list', async () => {
    const doc = await docOf(everything(), everythingView({ item_bullets: true, tag_style: 'inline' }))
    const { runs } = stated(doc)
    const plain = [`Payments: ${BOLD}<w:sz w:val="${stepPt(t, 0, true) * 2 + 2}"/>`]
    expect(runs.filter((r) => /<w:(sz|rFonts|color|shd)/.test(r))).toEqual([
      `•\t: ${BOLD}<w:sz w:val="${stepPt(t, 0, true) * 2 + 2}"/>`, ...plain,
    ])
    const tags = paraOf(doc, 'Kotlin')
    expect(tags.runs.map((r) => [r.text, r.italic, r.color])).toEqual([['Skills: ', true, SUBTLE], ['Kotlin, Go', false, SUBTLE]])
  })

  it('is nothing at all in a letter', async () => {
    const letter = makeCoverLetter({
      name: 'Tender', place_dated: 'Oslo, 1 May', recipient: { en: 'Kari Hansen' }, company: { en: 'BigCo' }, role_applied: { en: 'Architect' },
      greeting: { en: 'Dear Kari,' }, body: { en: 'One.\n\nTwo.' }, closing: { en: 'Regards,' },
    })
    await exportCoverLetterDocx(everything(), letter, 'en')
    const doc = await read()
    expect(stated(doc).runs).toEqual([])
    expect(doc.paras.map((p) => [p.style, p.text])).toEqual([
      ['LetterSender', 'Ada Example'], ['LetterContact', 'ada@example.test  ·  +47 1'], ['Date', 'Oslo, 1 May'],
      ['LetterRecipient', 'Kari Hansen'], ['LetterRecipient', 'BigCo'], ['LetterSubject', 'Application for Architect'],
      ['Salutation', 'Dear Kari,'], ['BodyText', 'One.'], ['BodyText', 'Two.'], ['Closing', 'Regards,'], ['Signature', 'Ada Example'],
    ])
    // The addressee's last line opens the gap to the subject; nothing else differs.
    expect(stated(doc).paras).toEqual(['LetterRecipient: <w:spacing w:after="320"/>'])
  })
})

describe('the names on the file', () => {
  const coreTitle = async (): Promise<string> =>
    /<dc:title>([^<]*)<\/dc:title>/.exec(strFromU8(unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))['docProps/core.xml']))?.[1] ?? ''
  const downloads = () => {
    const names: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
    return names
  }

  it('titles a letter with the sender and the letter’s own name', async () => {
    await exportCoverLetterDocx(everything(), makeCoverLetter({ name: 'Tender' }), 'en')
    expect(await coreTitle()).toBe('Ada Example - Tender')
  })

  it('falls back to words for a letter without a name, in the title and the file name', async () => {
    const names = downloads()
    await exportCoverLetterDocx(everything(), makeCoverLetter({ name: '' }), 'en')
    expect(await coreTitle()).toBe('Ada Example - Cover letter')
    expect(names).toHaveLength(1)
    expect(names[0]).toMatch(/cover[-_ ]letter.*\.docx$/i)
  })

  it('leaves no dangling dash in the title of a resume without a name', async () => {
    await exportDocx(only({}), makeView({ name: 'Tender' }), 'en')
    expect(await coreTitle()).toBe('Tender')
  })
})

describe('section headings and notes', () => {
  const courses = () => only({ courses: [makeCourse({ id: 'c1' })] })
  const noted = (style: SectionStyle) => docOf(courses(), viewOf('courses', 'full', { note_text: { en: 'A note' }, ...style }))

  it('draws the section icon at the height of the heading, set off from it', async () => {
    const doc = await docOf(courses(), viewOf('courses', 'full', {}, { section_icons: true } as Partial<ViewStyle>))
    const heading = doc.paras[0]
    expect(heading.style).toBe('Heading1')
    const extent = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(doc.xml)!
    // Pixels in EMU.
    expect([Number(extent[1]), Number(extent[2])]).toEqual([t.h2Pt * 9525, t.h2Pt * 9525])
    expect(heading.runs.filter((r) => r.text).map((r) => r.text)).toEqual(['  ', 'COURSES'])
    expect(heading.runs.filter((r) => r.direct)).toEqual([])
  })

  it('puts a note below the heading over a full gap, and one after the items under half of it', async () => {
    const below = await noted({ note_position: 'below' })
    expect(below.paras.map((p) => p.style)).toEqual(['Heading1', 'CVSectionNote', 'Heading2', 'CVItemDetails'].slice(0, below.paras.length))
    expect(paraOf(below, 'A note')).toMatchObject({ before: 0, after: t.itemGapTwips })

    const after = await noted({ note_position: 'after' })
    expect(after.paras.at(-1)).toMatchObject({ text: 'A note', before: t.itemGapTwips / 2, after: 0 })
  })

  it('scales the note’s gap as the section asks', async () => {
    expect(paraOf(await noted({ note_space: 'tight' }), 'A note').after).toBe(t.itemGapTwips / 2)
    expect(paraOf(await noted({ note_space: 'loose' }), 'A note').after).toBe(Math.round(t.itemGapTwips * 1.75))
  })

  it('sets a note beside the heading in small body type on the heading’s own line', async () => {
    const doc = await noted({ note_position: 'beside' })
    expect(doc.paras.filter((p) => p.text.toLowerCase().includes('a note'))).toHaveLength(1)
    const note = runOf(doc.paras[0], '   ')
    expect(note).toMatchObject({ size: t.metaFontSizePt * 2, color: SUBTLE, italic: true, bold: false })
  })

  it('breaks the page with a paragraph too small to see', async () => {
    const doc = await docOf(courses(), viewOf('courses', 'full', { page_break_before: true }))
    expect(doc.paras[0]).toMatchObject({ pageBreak: true, text: '', before: 0, after: 0 })
    expect(doc.paras[0].direct).toMatch(/w:line="20"/)
    expect(doc.paras[0].runs.map((r) => r.size)).toEqual([2])
    expect(doc.paras[1].style).toBe('Heading1')
  })

  it('tightens only the section the spill fit names', async () => {
    const store = only({ courses: [makeCourse({ id: 'c1' })], educations: [makeEducation({ id: 'e1' })] })
    const view = makeView({ sections: [{ key: 'courses', detail: 'full', sort_order: 0 }, { key: 'educations', detail: 'full', sort_order: 1 }] })
    await exportDocx(store, view, 'en', undefined, { courses: 1 })
    const doc = await read()
    expect(paraOf(doc, 'COURSES').before).toBeLessThan(t.itemGapTwips * 2)
    expect(paraOf(doc, 'EDUCATION').before).toBe(t.itemGapTwips * 2)
  })
})

/** A stored part list of just these parts, in this order. */
type PartList = NonNullable<SectionStyle['full_parts']>
const parts = (list: Array<Omit<PartList[number], 'show'>>): PartList =>
  list.map((p) => ({ ...p, show: true, head: p.group === 'heading' }))

describe('the rows of a full item', () => {
  const course = () => only({ courses: [makeCourse({
    id: 'c1', name: { en: 'Kubernetes' }, program: { en: 'CNCF' }, description: { en: 'Clusters.' },
    start: { year: 2021, month: 1 }, end: { year: 2022, month: 2 },
  })] })
  const rows = async (list: PartList, style: SectionStyle = {}) =>
    (await docOf(course(), viewOf('courses', 'full', { full_parts: list, ...style }))).paras.slice(1)
  const DATES = 'Jan 2021 – Feb 2022'

  it('joins two heading parts with a joiner as bold as they are', async () => {
    const [heading] = await rows(parts([{ key: 'name', group: 'heading', bold: true }, { key: 'program', group: 'heading', bold: false }]))
    expect(heading.runs.map((r) => [r.text, r.bold])).toEqual([['Kubernetes', true], [' • ', true], ['CNCF', false]])
  })

  it('breaks the heading inside its paragraph where a part starts a new line', async () => {
    const [heading, ...rest] = await rows(parts([{ key: 'name', group: 'heading', bold: true }, { key: 'program', group: 'heading', br: true }]))
    expect(heading.text).toBe('Kubernetes\nCNCF')
    expect(heading.keepNext).toBe(true)
    expect(rest).toEqual([])
  })

  it('sets details in italics as a whole only when every part is, and each part its own way otherwise', async () => {
    const heading = { key: 'name', group: 'heading' as const, bold: true }
    const details = async (program: object, dates: object) =>
      (await rows(parts([heading, { key: 'program', group: 'details', ...program }, { key: 'dates', group: 'details', ...dates }])))[1]
        .runs.map((r) => [r.text, r.bold, r.italic, r.color, r.size])
    const size = stepPt(t, -2) * 2
    expect(await details({}, {})).toEqual([[`CNCF · ${DATES}`, false, true, SUBTLE, size]])
    expect(await details({ bold: true }, {})).toEqual([['CNCF', true, true, SUBTLE, size], [' · ', false, true, SUBTLE, size], [DATES, false, true, SUBTLE, size]])
    expect(await details({}, { italic: false })).toEqual([['CNCF', false, true, SUBTLE, size], [' · ', false, false, SUBTLE, size], [DATES, false, false, SUBTLE, size]])
  })

  it('keeps every line of a two-line details row, in one paragraph', async () => {
    const [, details, ...rest] = await rows(parts([
      { key: 'name', group: 'heading' }, { key: 'program', group: 'details' }, { key: 'dates', group: 'details', br: true },
    ]))
    expect(details.text).toBe(`CNCF\n${DATES}`)
    expect(details.runs.every((r) => r.italic)).toBe(true)
    expect(rest).toEqual([])
    // Italic on one of the lines is not italic on the other.
    const mixed = (await rows(parts([
      { key: 'name', group: 'heading' }, { key: 'program', group: 'details' }, { key: 'dates', group: 'details', br: true, italic: false },
    ])))[1]
    expect(mixed.runs.map((r) => r.italic)).toEqual([true, false])
  })

  it('prints facts placed after the description on a small line of their own', async () => {
    const list = (dates: object) => parts([
      { key: 'name', group: 'heading' }, { key: 'description', group: 'content' }, { key: 'program', group: 'content' }, { key: 'dates', group: 'content', ...dates },
    ])
    const out = await rows(list({}))
    expect(out.map((p) => p.text)).toEqual(['Kubernetes', 'Clusters.', `CNCF · ${DATES}`])
    expect(out[2]).toMatchObject({ style: 'CVItemFacts', after: 80, left: 0 })
    expect(out[2].runs.map((r) => [r.italic, r.color, r.size])).toEqual(Array(3).fill([true, SUBTLE, stepPt(t, -2) * 2]))
    // The style gives all of it but the italics.
    expect(out[2].runs.every((r) => !/<w:(sz|color|rFonts)/.test(r.direct))).toBe(true)
    expect((await rows(list({ italic: false })))[2].runs.map((r) => r.italic)).toEqual([true, false, false])
  })

  it('indents everything under a bulleted title to the title’s own text', async () => {
    const out = await rows(parts([
      { key: 'name', group: 'heading' }, { key: 'program', group: 'details' }, { key: 'description', group: 'content' }, { key: 'dates', group: 'content' },
    ]), { item_bullets: true })
    expect(out[0].text).toMatch(/^•\s*Kubernetes$/)
    expect(out[0].hanging).toBe(out[0].left)
    expect(out[0].left).toBeGreaterThan(0)
    expect(out.slice(1).map((p) => [p.left, p.hanging])).toEqual(Array(3).fill([out[0].left, 0]))
  })

  it('draws each detail line once, in the group its part was moved to', async () => {
    const store = only({ references: [makeReference({ id: 'r', name: 'Jo', title: '', company: '', relationship: {}, include_in_exports: true, email: 'jo@x.test', phone: '555' })] })
    const lines = async (list: PartList) =>
      (await docOf(store, viewOf('references', 'full', { extras: ['contact'], full_parts: list }))).paras.slice(2).map((p) => [p.text.replace(/^.*: /, ''), p.runs[0].size])
    const small = stepPt(t, -2) * 2
    const name = { key: 'name', group: 'heading' as const }
    expect(await lines(parts([name, { key: 'email', group: 'details' }, { key: 'phone', group: 'content' }]))).toEqual([['jo@x.test', small], ['555', small]])
    expect(await lines(parts([name, { key: 'phone', group: 'details' }, { key: 'email', group: 'content' }]))).toEqual([['555', small], ['jo@x.test', small]])
  })

  it('writes a labelled point as label, separator and text, each weighted as the view says', async () => {
    const store = only({ key_qualifications: [makeKQ({ id: 'q', summary: {}, key_points: [
      { id: 'k1', name: { en: 'Scale' }, long_description: { en: '<p>Ran <u>big</u></p><ul><li>one</li></ul>' }, sort_order: 0, disabled: false },
      { id: 'k2', name: { en: 'Alone' }, long_description: {}, sort_order: 1, disabled: false },
    ] })] })
    const doc = await docOf(store, viewOf('key_qualifications', 'full'))
    const point = paraOf(doc, 'Scale')
    expect(point.runs.map((r) => [r.text, r.bold, r.underline])).toEqual([
      ['• Scale', true, false], [': ', false, false], ['Ran ', false, false], ['big', false, true], [' ', false, false], ['• ', false, false], ['one', false, false],
    ])
    expect(paraOf(doc, 'Alone').text).toBe('• Alone')
    expect(new Set(point.runs.map((r) => r.size))).toEqual(new Set([stepPt(t, -1) * 2]))
  })
})

describe('a quote', () => {
  const quote = (over: Parameters<typeof makeRecommendation>[0], first: boolean, links = false) => docOf(
    only({ recommendations: [makeRecommendation({ id: 'r', recommender_title: {}, recommender_company: '', relationship: {}, text: { en: '<p>Solid work.</p>' }, ...over })] }),
    viewOf('recommendations', 'full', {
      extras: links ? ['links'] : [],
      full_parts: [
        { key: 'description', show: true, head: first }, { key: 'recommender', show: true, head: true }, { key: 'date', show: false }, { key: 'link', show: links },
      ],
    }),
  )
  const shape = (doc: Doc) => doc.paras.slice(1).map((p) => [p.style, p.text, p.after])

  it('is signed with a dash below, close to the text', async () => {
    expect(shape(await quote({}, true))).toEqual([['Quote', 'Solid work.', 40], ['CVAttribution', '— Jane Colleague', 120]])
  })

  it('has its name above without a dash when the name leads', async () => {
    const doc = await quote({}, false)
    expect(shape(doc)).toEqual([['CVAttribution', 'Jane Colleague', 40], ['Quote', 'Solid work.', 120]])
    expect(doc.paras[2].runs.every((r) => r.italic)).toBe(true)
  })

  it('stands alone, over the full gap, when nobody signed it', async () => {
    for (const first of [true, false]) {
      expect(shape(await quote({ recommender_name: '' }, first))).toEqual([['Quote', 'Solid work.', 120]])
    }
  })

  it('prints a name with nothing quoted under it as one line over the full gap', async () => {
    for (const first of [true, false]) {
      expect(shape(await quote({ text: {} }, first))).toEqual([['CVAttribution', 'Jane Colleague', 120]])
    }
  })

  it('joins the link to the name with a dot, and lets it sign alone', async () => {
    const contact_url = 'https://rec.test/y'
    expect((await quote({ contact_url }, false, true)).paras[1].text).toBe('Jane Colleague · rec.test/y')
    expect((await quote({ contact_url, recommender_name: '' }, true, true)).paras[2].runs.map((r) => r.text)).toEqual(['— ', 'rec.test/y'])
    expect((await quote({ contact_url, recommender_name: '' }, false, true)).paras[1].text).toBe('rec.test/y')
  })
})

describe('summary lines', () => {
  const works = (over: Parameters<typeof makeWork>[0] = {}) => only({ work_experiences: [
    makeWork({ id: 'w1', role_title: { en: 'Engineer' }, short_description: { en: 'Ran the platform.' }, ...over }),
    makeWork({ id: 'w2', role_title: { en: 'Lead' }, employer: { en: 'SmallCo' }, sort_order: 1 }),
  ] })
  const SUMMARY_IND = 220
  /** Without the rule a default view draws between items, which has its own tests. */
  const summaries = (style: SectionStyle = {}) => docOf(works(), viewOf('work_experiences', 'summary', { item_divider: false, ...style }))

  it('draws no table for one column', async () => {
    const doc = await summaries()
    expect(doc.tables).toEqual([])
    expect(doc.paras.map((p) => p.style)).toEqual(['Heading1', 'CVSummary', 'CVSummaryDetail', 'CVSummary'])
  })

  it('hangs the bullet in the indent and lines the rows under it up with the text', async () => {
    const doc = await summaries({ item_bullets: true })
    const [line, below, second] = doc.paras.slice(1)
    expect(line).toMatchObject({ left: SUMMARY_IND, hanging: SUMMARY_IND, tabs: [SUMMARY_IND] })
    expect(line.runs.slice(0, 2).map((r) => [r.text, r.bold, r.tab])).toEqual([['•', true, false], ['', false, true]])
    expect(below).toMatchObject({ text: 'Ran the platform.', left: SUMMARY_IND, hanging: 0 })
    expect(second.text).toMatch(/^•\t/)
  })

  it('leaves a line without bullets on the margin, with no tab stops', async () => {
    const doc = await summaries()
    for (const p of doc.paras.slice(1)) expect(p).toMatchObject({ left: 0, hanging: 0, tabs: [] })
  })

  it('starts a tabbed column at the same stop in every item, past the widest entry', async () => {
    const style: SectionStyle = { summary_parts: [
      { key: 'title', show: true, head: true, bold: true, tab: true }, { key: 'employer', show: true, head: true, tab: true }, { key: 'dates', show: true, head: true },
    ] }
    const doc = await summaries(style)
    const lines = doc.paras.slice(1)
    expect(lines.map((p) => p.text)).toEqual(['Engineer\tBigCo\tJan 2020 – Present', 'Lead\tSmallCo\tJan 2020 – Present'])
    expect(lines[0].tabs).toHaveLength(2)
    expect(lines[1].tabs).toEqual(lines[0].tabs)
    // Roughly the width of "Engineer" at this size: on the page, not past it.
    expect(lines[0].tabs[0]).toBeGreaterThan(600)
    expect(lines[0].tabs[1]).toBeGreaterThan(lines[0].tabs[0] + 400)
    expect(lines[0].tabs[1]).toBeLessThan(4000)

    const bulleted = (await summaries({ ...style, item_bullets: true })).paras[1]
    expect(bulleted.tabs).toEqual([SUMMARY_IND, ...lines[0].tabs.map((x) => x + SUMMARY_IND)])
    expect(bulleted.text).toBe('•\tEngineer\tBigCo\tJan 2020 – Present')
  })

  it('prints a tag list as words unless the view asked for chips', async () => {
    const store = only({
      skill_categories: [makeSkillCategory({ id: 'k', name: { en: 'Platform' } })],
      skills: [makeSkill({ id: 's1', name: { en: 'Kubernetes' }, category_id: 'k', is_highlighted: true }), makeSkill({ id: 's2', name: { en: 'Nomad' }, category_id: 'k', is_highlighted: true })],
    })
    const line = async (tag_style: 'chips' | 'inline', tabulate = false) =>
      (await docOf(store, viewOf('technology_categories', 'summary', { tabulate }, { tag_style }))).paras.slice(1)
    expect((await line('inline'))[0].text).toBe('Platform: Kubernetes, Nomad')
    const chips = (await line('chips'))[0]
    expect(chips.runs.filter((r) => r.fill).map((r) => r.text)).toEqual([' Kubernetes ', ' Nomad '])
    expect(chips.text).toBe('Platform:  Kubernetes   Nomad ')
    // The same in a grid's cell.
    expect((await line('inline', true)).map((p) => p.text)).toEqual(['Platform', 'Kubernetes, Nomad'])
    const cell = (await line('chips', true))[1]
    expect(cell.runs.filter((r) => r.fill).map((r) => r.text)).toEqual([' Kubernetes ', ' Nomad '])
    expect(cell.runs.every((r) => !r.direct)).toBe(true)
  })

  it('flows columns side by side in equal shares of the text width, gapped between and not after', async () => {
    const doc = await summaries({ summary_columns: 2 })
    const grid = [...doc.xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]))
    const content = 11906 - t.pageMarginTwips.left - t.pageMarginTwips.right
    expect(grid).toEqual([Math.floor(content / 2), Math.floor(content / 2)])
    const margins = doc.tables[0][0].map((c) => Number(/<w:tcMar>[\s\S]*?<w:(?:right|end) [^>]*w:w="(\d+)"/.exec(c.xml)?.[1] ?? 0))
    expect(margins).toEqual([1.5 * t.bodyFontSizePt * 20, 0])
  })
})

describe('the aligned grid', () => {
  const store = () => only({ courses: [
    makeCourse({ id: 'c1', name: { en: 'Kubernetes' }, program: { en: 'CNCF' }, start: { year: 2021, month: 1 }, end: { year: 2022, month: 2 } }),
    makeCourse({ id: 'c2', name: { en: 'Terraform' }, program: { en: 'HashiCorp' }, sort_order: 1 }),
  ] })

  it('sets only the columns the view made italic in italics, at the small size', async () => {
    const doc = await docOf(store(), viewOf('courses', 'summary', { tabulate: true, summary_parts: [
      { key: 'name', show: true, head: true, bold: true }, { key: 'program', show: true, head: true, italic: true }, { key: 'dates', show: true, head: true },
    ] }))
    const cells = doc.tables[0][0].map((c) => c.paras[0].runs[0])
    expect(cells.map((r) => [r.text, r.bold, r.italic])).toEqual([
      ['Kubernetes', true, false], ['CNCF', false, true], ['Jan 2021', false, false], ['·', false, false], ['Feb 2022', false, false],
    ])
    expect(new Set(cells.map((r) => r.size))).toEqual(new Set([t.smallFontSizePt * 2]))
  })

  it('fills the text width with its columns and keeps them apart', async () => {
    const doc = await docOf(store(), viewOf('courses', 'summary', { tabulate: true }))
    const grid = [...doc.xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]))
    const content = 11906 - t.pageMarginTwips.left - t.pageMarginTwips.right
    expect(grid.reduce((a, b) => a + b, 0)).toBeGreaterThan(content * 0.97)
    expect(grid.reduce((a, b) => a + b, 0)).toBeLessThan(content * 1.03)
    for (const c of doc.tables[0][0]) expect(c.xml).toMatch(/<w:tcMar>[\s\S]*w:w="120"[\s\S]*<\/w:tcMar>/)
  })
})

describe('the rule between items', () => {
  const store = () => only({ courses: [makeCourse({ id: 'c1' }), makeCourse({ id: 'c2', name: { en: 'Second' }, sort_order: 1 })] })
  const half = Math.round(t.itemGapTwips / 2)

  it('sits a half gap from each item and takes no line of its own', async () => {
    const doc = await docOf(store(), viewOf('courses', 'full', { item_divider: true, divider_style: 'line' }))
    const rule = doc.paras.find((p) => !p.style)!
    expect(rule).toMatchObject({ text: '', before: half, after: half })
    expect(rule.direct).toContain('w:line="20"')
    expect(rule.runs.map((r) => r.size)).toEqual([1])
  })

  it('is a bordered cell no taller than that when it is short', async () => {
    const doc = await docOf(store(), viewOf('courses', 'full', { item_divider: true, divider_style: 'short' }))
    expect(doc.tables).toHaveLength(1)
    expect(doc.xml).toMatch(/<w:tblBorders>[\s\S]*<w:bottom w:val="single"/)
    const [[[cell]]] = doc.tables
    expect(cell.paras).toHaveLength(1)
    expect(cell.paras[0]).toMatchObject({ text: '', before: half, after: half })
    expect(cell.paras[0].direct).toContain('w:line="20"')
    expect(cell.paras[0].runs.map((r) => r.size)).toEqual([1])
  })

  it('adds nothing at all for the spacing-only style', async () => {
    const doc = await docOf(store(), viewOf('courses', 'full', { item_divider: true, divider_style: 'space' }))
    expect(doc.paras.map((p) => p.style)).toEqual(['Heading1', 'Heading2', 'Heading2'])
    expect(doc.tables).toEqual([])
  })
})

describe('the rows of the skill matrix', () => {
  const store = () => only({ skills: ['Ada', 'Go', 'Rust'].map((n, i) => makeSkill({ id: `s${i}`, name: { en: n } })) })
  const rules = async (style: SectionStyle) =>
    (await docOf(store(), viewOf('skill_matrix', 'full', style))).tables[0].map((row) => row.map((c) => /<w:tcBorders>[\s\S]*?<w:bottom ([^>]*)\/>/.exec(c.xml)?.[1] ?? ''))

  it('are parted by the section’s divider, never under the header or the last row', async () => {
    const [header, first, second, last] = await rules({ item_divider: true, divider_style: 'thick' })
    expect([...header, ...last].filter(Boolean)).toEqual([])
    expect(first.length).toBeGreaterThan(1)
    for (const rule of [...first, ...second]) {
      expect(attr(` ${rule}`, 'w:val')).toBe('single')
      expect(attr(` ${rule}`, 'w:sz')).toBe('8')
      expect(attr(` ${rule}`, 'w:color')).toMatch(/^[0-9a-f]{6}$/i)
    }
  })

  it('keep a hairline that Word can still draw, in the divider’s own kind', async () => {
    const [, first] = await rules({ item_divider: true, divider_style: 'dashed' })
    expect(attr(` ${first[0]}`, 'w:val')).toBe('dashed')
    expect(Number(attr(` ${first[0]}`, 'w:sz'))).toBeGreaterThanOrEqual(2)
  })

  it('are unruled when the divider is off', async () => {
    expect((await rules({ item_divider: false })).flat().filter(Boolean)).toEqual([])
  })
})

describe('a language in full', () => {
  it('runs its level and its one Europass level on after the name', async () => {
    const all = 'C1' as const
    const doc = await docOf(only({ spoken_languages: [makeSpokenLanguage({
      id: 'l', cefr: { listening: all, reading: all, spoken_interaction: all, spoken_production: all, writing: all },
    })] }), viewOf('spoken_languages', 'full', { full_parts: ['name', 'level', 'cefr'].map((key, i) => ({ key, show: true, head: i === 0 })) }))
    expect(doc.paras[1].text).toMatch(/^English • Native · .*C1$/)
    expect(doc.paras).toHaveLength(2)
  })
})
