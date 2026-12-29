// @vitest-environment jsdom
/**
 * How the PDF lays the parts of an item, a quote, a summary line and a grid
 * into pdfmake nodes, and how many layouts a page count costs. Sizes and gaps
 * from the tokens are in pdfExporter.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { buildPdfDocDefinition, buildCoverLetterPdfDef, __resetPdfMakeForTests } from '../../../src/lib/export/pdfExporter'
import { DEFAULT_VIEW_STYLE, deriveTokens, stepPt } from '../../../src/lib/views/viewStyle'
import {
  emptyStore, makeResume, makeProject, makeProjectSkill, makeWork, makeCourse, makeEducation, makeKQ, makeRecommendation, makeReference,
  makeSkill, makeSkillCategory, makeSpokenLanguage, makeView, makeCoverLetter,
} from '../../fixtures'
import type { ResumeStore, ResumeView, SectionDetail, SectionStyle, ViewStyle } from '../../../shared/types'

const t = deriveTokens(DEFAULT_VIEW_STYLE)
const SUBTLE = '#666666'

type Node = Record<string, unknown>
type Fn = (i: number, node?: unknown) => unknown

const only = (over: Partial<ResumeStore>): ResumeStore => ({ ...emptyStore(), resume: null, ...over })
const viewOf = (key: string, detail: SectionDetail, style: SectionStyle = {}, viewStyle: Partial<ViewStyle> = {}): ResumeView =>
  makeView({ sections: [{ key, detail, sort_order: 0, style: { item_divider: false, ...style } }], style: { ...DEFAULT_VIEW_STYLE, ...viewStyle } })

/** The document's nodes; `rest` leaves out the section's heading. */
async function contentOf(store: ResumeStore, view: ResumeView): Promise<{ all: Node[]; rest: Node[] }> {
  const all = (await buildPdfDocDefinition(store, view, 'en')).content as Node[]
  return { all, rest: all.slice(1) }
}

const runs = (n: Node): Node[] => (Array.isArray(n.text) ? n.text as Node[] : [n])
/** A node's words; a line cut into runs is read as one. */
const words = (n: unknown): string => {
  if (typeof n === 'string') return n
  if (Array.isArray(n)) return n.map(words).join('')
  if (!n || typeof n !== 'object') return ''
  const r = n as Node
  return [r.text, r.stack, r.columns, (r.table as Node | undefined)?.body].filter((x) => x !== undefined).map(words).join('')
}
/** Each run with only the emphasis that is on. */
const emphasis = (n: Node) => runs(n).map((r) => [r.text, !!r.bold, !!(r.italics ?? n.italics)])
const bottom = (n: Node): number => (n.margin as number[])[3]

type PartList = NonNullable<SectionStyle['full_parts']>
const parts = (list: Array<Omit<PartList[number], 'show'>>): PartList =>
  list.map((p) => ({ ...p, show: true, head: p.group === 'heading' }))

describe('the rows of a full item', () => {
  const DATES = 'Jan 2021 – Feb 2022'
  const course = () => only({ courses: [makeCourse({
    id: 'c1', name: { en: 'Kubernetes' }, program: { en: 'CNCF' }, description: { en: 'Clusters.' },
    start: { year: 2021, month: 1 }, end: { year: 2022, month: 2 },
  })] })
  const rows = async (list: PartList, style: SectionStyle = {}) =>
    (await contentOf(course(), viewOf('courses', 'full', { full_parts: list, ...style }))).rest

  it('keeps each heading part’s own weight, with a bold joiner, and one run when they agree', async () => {
    const heading = async (program: object) =>
      emphasis((await rows(parts([{ key: 'name', group: 'heading', bold: true }, { key: 'program', group: 'heading', ...program }])))[0])
    expect(await heading({ bold: true })).toEqual([['Kubernetes • CNCF', true, false]])
    expect(await heading({ bold: false })).toEqual([['Kubernetes', true, false], [' • ', true, false], ['CNCF', false, false]])
    expect(await heading({ bold: true, italic: true })).toEqual([['Kubernetes', true, false], [' • ', true, false], ['CNCF', true, true]])
  })

  it('breaks a heading into two lines of one node', async () => {
    const [heading, ...rest] = await rows(parts([{ key: 'name', group: 'heading', bold: true }, { key: 'program', group: 'heading', bold: true, br: true }]))
    expect(words(heading)).toBe('Kubernetes\nCNCF')
    expect(runs(heading).map((r) => r.fontSize)).toEqual([t.h3Pt, t.h3Pt, t.h3Pt])
    expect(rest).toEqual([])
  })

  it('sets details in italics as a whole only when every part is', async () => {
    const details = async (program: object, dates: object) => (await rows(parts([
      { key: 'name', group: 'heading' }, { key: 'program', group: 'details', ...program }, { key: 'dates', group: 'details', ...dates },
    ])))[1]
    expect(emphasis(await details({}, {}))).toEqual([[`CNCF · ${DATES}`, false, true]])
    expect(emphasis(await details({ bold: true }, {}))).toEqual([['CNCF', true, true], [' · ', false, true], [DATES, false, true]])
    expect(emphasis(await details({}, { italic: false }))).toEqual([['CNCF', false, true], [' · ', false, false], [DATES, false, false]])
    // On two lines, one of them upright.
    const mixed = await details({}, { italic: false, br: true })
    expect(words(mixed)).toBe(`CNCF\n${DATES}`)
    expect(emphasis(mixed).map((r) => r[2])).toEqual([true, false, false])
    // Two italic lines, one part bold: the bold survives and so does the break.
    const bold = await details({}, { bold: true, br: true })
    expect(emphasis(bold)).toEqual([['CNCF', false, true], ['\n', false, true], [DATES, true, true]])
    expect(words(await details({}, { br: true }))).toBe(`CNCF\n${DATES}`)
  })

  it('prints facts placed after the description as a quiet line a step under it', async () => {
    const list = (dates: object) => parts([
      { key: 'name', group: 'heading' }, { key: 'description', group: 'content' }, { key: 'program', group: 'content' }, { key: 'dates', group: 'content', ...dates },
    ])
    const out = await rows(list({}))
    expect(out.map(words)).toEqual(['Kubernetes', 'Clusters.', `CNCF · ${DATES}`])
    expect(out[2]).toMatchObject({ color: SUBTLE, fontSize: stepPt(t, -2), italics: true, margin: [0, 0, 0, 5] })
    expect(emphasis(out[2])).toEqual([['CNCF', false, true], [' · ', false, true], [DATES, false, true]])
    expect(emphasis((await rows(list({ italic: false })))[2])).toEqual([['CNCF', false, true], [' · ', false, false], [DATES, false, false]])
  })

  it('draws each detail line once, in the group its part was moved to', async () => {
    const store = only({ references: [makeReference({ id: 'r', name: 'Jo', title: '', company: '', relationship: {}, include_in_exports: true, email: 'jo@x.test', phone: '555' })] })
    const lines = async (list: PartList) =>
      (await contentOf(store, viewOf('references', 'full', { extras: ['contact'], full_parts: list }))).rest.slice(1).map((n) => words(n).replace(/^.*: /, ''))
    const name = { key: 'name', group: 'heading' as const }
    expect(await lines(parts([name, { key: 'email', group: 'details' }, { key: 'phone', group: 'content' }]))).toEqual(['jo@x.test', '555'])
    expect(await lines(parts([name, { key: 'phone', group: 'details' }, { key: 'email', group: 'content' }]))).toEqual(['555', 'jo@x.test'])
  })
})

describe('highlights and key points', () => {
  const project = (highlights: string[], style: SectionStyle) => contentOf(
    only({ projects: [makeProject({ id: 'p', long_description: {}, description: { en: 'Payments' }, short_description: {}, highlights: highlights.map((h) => ({ en: h })) })] }),
    viewOf('projects', 'full', { extras: ['highlights'], ...style }),
  )
  const last = async (highlights: string[], style: SectionStyle) => (await project(highlights, style)).rest.slice(2)

  it('keeps the lead-in with the first highlight, and prints each highlight once', async () => {
    const out = await last(['One', 'Two', 'Three'], { highlights_lead: 'Results:' })
    expect(out.map(words)).toEqual(['Results:• One', '• Two', '• Three'])
    expect(out[0].unbreakable).toBe(true)
    expect((out[0].stack as Node[]).map(words)).toEqual(['Results:', '• One'])
    expect((await last(['One', 'Two'], {})).map(words)).toEqual(['• One', '• Two'])
  })

  it('adds the view’s emphasis to a highlight’s own', async () => {
    const list = (look: object): PartList => parts([{ key: 'name', group: 'heading' }, { key: 'highlights', group: 'content', ...look }])
    const line = async (look: object) =>
      emphasis((await project(['<p>a <strong>b</strong> <em>c</em></p>'], { full_parts: list(look) })).rest[1])
    expect(await line({})).toEqual([['• ', false, false], ['a ', false, false], ['b', true, false], [' ', false, false], ['c', false, true]])
    expect((await line({ italic: true })).every((r) => r[2])).toBe(true)
    expect((await line({ bold: true })).every((r) => r[1])).toBe(true)
  })

  it('writes a label’s separator only when there is a text to part it from', async () => {
    const kq = makeKQ({ id: 'q', summary: {}, key_points: [
      { id: 'k1', name: { en: 'Scale' }, long_description: { en: 'Ran big' }, sort_order: 0, disabled: false },
      { id: 'k2', name: { en: 'Alone' }, long_description: {}, sort_order: 1, disabled: false },
    ] })
    const { rest } = await contentOf(only({ key_qualifications: [kq] }), viewOf('key_qualifications', 'full'))
    expect(rest.map(words)).toEqual(['• Scale: Ran big', '• Alone'])
  })
})

describe('a quote', () => {
  const quote = async (over: Parameters<typeof makeRecommendation>[0], first: boolean, links = false) => (await contentOf(
    only({ recommendations: [makeRecommendation({ id: 'r', recommender_title: {}, recommender_company: '', relationship: {}, text: { en: '<p>Solid work.</p>' }, ...over })] }),
    viewOf('recommendations', 'full', {
      extras: links ? ['links'] : [],
      full_parts: [{ key: 'description', show: true, head: first }, { key: 'recommender', show: true, head: true }, { key: 'date', show: false }, { key: 'link', show: links }],
    }),
  )).rest
  const shape = (nodes: Node[]) => nodes.map((n) => [words(n), bottom(n)])

  it('is signed below with a dash, or led by the name without one', async () => {
    expect(shape(await quote({}, true))).toEqual([['Solid work.', 3], ['— Jane Colleague', 8]])
    const led = await quote({}, false)
    expect(shape(led)).toEqual([['Jane Colleague', 3], ['Solid work.', 8]])
    expect(emphasis(led[1])).toEqual([['Solid work.', false, true]])
  })

  it('stands alone, over the full gap, when nobody signed it', async () => {
    for (const first of [true, false]) expect(shape(await quote({ recommender_name: '' }, first))).toEqual([['Solid work.', 8]])
  })

  it('leaves the full gap under a name with nothing quoted', async () => {
    expect(shape(await quote({ text: {} }, false))).toEqual([['Jane Colleague', 8]])
  })

  it('joins an underlined link to the name with a dot, and lets it sign alone', async () => {
    const contact_url = 'https://rec.test/y'
    const led = await quote({ contact_url }, false, true)
    expect(words(led[0])).toBe('Jane Colleague · rec.test/y')
    expect(runs(led[0]).at(-1)).toMatchObject({ link: contact_url, decoration: 'underline', color: SUBTLE })
    const alone = await quote({ contact_url, recommender_name: '' }, true, true)
    expect(shape(alone)).toEqual([['Solid work.', 3], ['— rec.test/y', 8]])
    expect(words((await quote({ contact_url, recommender_name: '' }, false, true))[0])).toBe('rec.test/y')
  })
})

describe('summary lines', () => {
  const works = () => only({ work_experiences: [
    makeWork({ id: 'w1', role_title: { en: 'Engineer' }, short_description: { en: 'Ran the platform.' } }),
    makeWork({ id: 'w2', role_title: { en: 'Lead' }, employer: {}, sort_order: 1 }),
  ] })
  const tabbed: SectionStyle = { summary_parts: [
    { key: 'title', show: true, head: true, bold: true, tab: true }, { key: 'employer', show: true, head: true, tab: true }, { key: 'dates', show: true, head: true },
  ] }

  it('gives a tabbed column the same width in every item, the last one the rest of the line', async () => {
    const { rest } = await contentOf(works(), viewOf('work_experiences', 'summary', tabbed))
    const [a, b] = rest.map((n) => n.columns as Node[])
    expect(a.map(words)).toEqual(['Engineer', 'BigCo', 'Jan 2020 – Present'])
    // An item without the part keeps the column, empty.
    expect(b.map(words)).toEqual(['Lead', '', 'Jan 2020 – Present'])
    expect(b.map((c) => c.width)).toEqual(a.map((c) => c.width))
    const [first, second, third] = a.map((c) => c.width)
    expect(third).toBe('*')
    // About the width of the words at this size, each measured from its own start.
    const size = stepPt(t, -1)
    expect(first).toBeGreaterThan(4 * size)
    expect(first).toBeLessThan(8 * size)
    expect(second).toBeGreaterThan(2.5 * size)
    expect(second).toBeLessThan(5.5 * size)
  })

  it('sizes the bullet and its column to the line beside it', async () => {
    const { rest } = await contentOf(works(), viewOf('work_experiences', 'summary', { item_bullets: true }))
    const size = stepPt(t, -1)
    expect(rest).toHaveLength(2)
    expect((rest[0].columns as Node[])[0]).toMatchObject({ text: '•', fontSize: size, width: size * 0.9 })
    const large = (await contentOf(works(), viewOf('work_experiences', 'summary', { item_bullets: true, summary_sizes: { line1: 1 } }))).rest
    expect((large[0].columns as Node[])[0]).toMatchObject({ fontSize: stepPt(t, 1) })
  })

  it('prints a short description on the line in the quiet colour, its joiner too', async () => {
    const { rest } = await contentOf(works(), viewOf('work_experiences', 'summary', { short_desc_line: 'inline' }))
    const [joiner, short] = runs(rest[0]).slice(-2)
    expect([joiner.text, joiner.color]).toEqual([' • ', SUBTLE])
    expect([short.text, short.color]).toEqual(['Ran the platform.', SUBTLE])
  })

  it('keeps the emphasis the view gave a part on the lines below', async () => {
    const below = async (look: object) => emphasis((await contentOf(works(), viewOf('work_experiences', 'summary', { summary_parts: [
      { key: 'title', show: true, head: true, bold: true }, { key: 'short', show: true, ...look },
    ] }))).rest[1])
    expect(await below({})).toEqual([['Ran the platform.', false, false]])
    expect(await below({ bold: true })).toEqual([['Ran the platform.', true, false]])
    expect(await below({ italic: true })).toEqual([['Ran the platform.', false, true]])
  })

  it('prints a tag list as chips only when the view asked for them, in a line and in a grid', async () => {
    const store = only({
      skill_categories: [makeSkillCategory({ id: 'k', name: { en: 'Platform' } })],
      skills: [makeSkill({ id: 's1', name: { en: 'Kubernetes' }, category_id: 'k', is_highlighted: true }), makeSkill({ id: 's2', name: { en: 'Nomad' }, category_id: 'k', is_highlighted: true })],
    })
    const chips = (n: Node) => runs(n).filter((r) => r.background).map((r) => r.text)
    const line = async (tag_style: 'chips' | 'inline') =>
      (await contentOf(store, viewOf('technology_categories', 'summary', {}, { tag_style }))).rest[0]
    expect(words(await line('chips'))).toBe('Platform:  Kubernetes   Nomad ')
    expect(chips(await line('chips'))).toEqual([' Kubernetes ', ' Nomad '])
    expect(words(await line('inline'))).toBe('Platform: Kubernetes, Nomad')

    const cell = async (tag_style: 'chips' | 'inline') =>
      ((await contentOf(store, viewOf('technology_categories', 'summary', { tabulate: true }, { tag_style }))).rest[0].table as { body: Node[][] }).body[0][1]
    expect(chips(await cell('chips'))).toEqual([' Kubernetes ', ' Nomad '])
    expect((await cell('inline')).text).toBe('Kubernetes, Nomad')
  })

  it('gaps side-by-side columns by the body size', async () => {
    const { rest } = await contentOf(works(), viewOf('work_experiences', 'summary', { summary_columns: 2 }))
    expect(rest).toHaveLength(1)
    expect((rest[0].columns as Node[]).map((c) => c.width)).toEqual(['*', '*'])
    expect(rest[0].columnGap).toBe(1.5 * t.bodyFontSizePt)
  })
})

describe('the tags of a full item', () => {
  it('parts two chips with a space outside their fill', async () => {
    const store = only({ projects: [makeProject({ id: 'p', skills: [makeProjectSkill({ name: { en: 'Kotlin' } }), makeProjectSkill({ name: { en: 'Go' } })] })] })
    const { rest } = await contentOf(store, viewOf('projects', 'full', {}, { tag_style: 'chips' }))
    const tags = rest.find((n) => words(n).includes('Kotlin'))!
    expect(runs(tags).map((r) => [r.text, !!r.background])).toEqual([[' Kotlin ', true], [' ', false], [' Go ', true]])
  })
})

describe('the aligned grid', () => {
  const grid = async (style: SectionStyle = {}) => (await contentOf(only({ courses: [
    makeCourse({ id: 'c1', name: { en: 'Kubernetes' }, program: { en: 'CNCF' } }), makeCourse({ id: 'c2', name: { en: 'Terraform' }, program: { en: 'HashiCorp' }, sort_order: 1 }),
  ] }), viewOf('courses', 'summary', { tabulate: true, ...style }))).rest[0]

  it('leaves the title in ink, greys the rest, and sets only what the view made italic in italics', async () => {
    const [name, program] = ((await grid({ summary_parts: [
      { key: 'name', show: true, head: true, bold: true }, { key: 'program', show: true, head: true, italic: true },
    ] })).table as { body: Node[][] }).body[0]
    expect(name.color).not.toBe(SUBTLE)
    expect(name).toMatchObject({ text: 'Kubernetes', bold: true })
    expect(name.italics).toBeFalsy()
    expect(program).toMatchObject({ text: 'CNCF', color: SUBTLE, italics: true })
    expect(program.bold).toBeFalsy()
  })

  it('rules its rows in the divider’s own weight and colour, and draws no upright line', async () => {
    const line = (await grid({ item_divider: true, divider_style: 'line' })).layout as Record<string, Fn>
    const thick = (await grid({ item_divider: true, divider_style: 'thick' })).layout as Record<string, Fn>
    expect(line.hLineWidth(1)).toBe(0.75)
    expect(thick.hLineWidth(1)).toBe(1.5)
    expect(line.hLineColor(1)).toMatch(/^#[0-9a-f]{6}$/i)
    // pdfmake draws and pads by its own defaults where a layout answers nothing.
    expect([line.vLineWidth(1), line.paddingRight(1), line.paddingTop(0), line.paddingBottom(0)]).toEqual([0, 0, 1, 2])
  })
})

describe('the double rule between items', () => {
  it('is two hairlines that still print, in empty rows with no padding', async () => {
    const { rest } = await contentOf(only({ courses: [makeCourse({ id: 'c1' }), makeCourse({ id: 'c2', name: { en: 'Second' }, sort_order: 1 })] }),
      viewOf('courses', 'full', { item_divider: true, divider_style: 'double' }))
    const rule = rest.find((n) => n.table)!
    const layout = rule.layout as Record<string, Fn>
    expect(layout.hLineWidth(1)).toBeGreaterThanOrEqual(0.5)
    expect((rule.table as { body: Node[][] }).body.map((row) => row.map((c) => c.text))).toEqual([[''], ['']])
    expect(['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'].map((k) => layout[k](0))).toEqual([0, 0, 0, 0])
  })
})

describe('the rows of the skill matrix', () => {
  const table = async (style: SectionStyle) => (await contentOf(only({ skills: ['Ada', 'Go', 'Rust'].map((n, i) => makeSkill({ id: `s${i}`, name: { en: n } })) }),
    viewOf('skill_matrix', 'full', style))).rest[0]
  const lines = async (style: SectionStyle) => {
    const node = await table(style)
    const { hLineWidth, hLineColor, hLineStyle } = node.layout as Record<string, Fn>
    return [0, 1, 2, 3, 4].map((i) => ({ w: hLineWidth(i, node), c: hLineColor(i, node), dash: !!hLineStyle(i, node) }))
  }

  it('keep the table’s own grey rules at its edges and the divider between body rows', async () => {
    const [top, header, a, b, foot] = await lines({ item_divider: true, divider_style: 'dashed' })
    for (const edge of [top, header, foot]) expect(edge).toEqual({ w: 0.5, c: '#d1d5db', dash: false })
    expect(b).toEqual(a)
    expect(a.dash).toBe(true)
    expect(a.c).not.toBe('#d1d5db')
    expect(a.c).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('weigh the divider as half its rule, and draw none when it is off', async () => {
    const at = async (style: SectionStyle) => (await lines(style)).map((l) => l.w)
    expect(await at({ item_divider: true, divider_style: 'thick' })).toEqual([0.5, 0.5, 1, 1, 0.5])
    expect(await at({ item_divider: false })).toEqual([0.5, 0.5, 0, 0, 0.5])
  })
})

describe('section headings and notes', () => {
  const courses = () => only({ courses: [makeCourse({ id: 'c1' })] })
  const heading = async (style: SectionStyle, viewStyle: Partial<ViewStyle> = {}) =>
    ((await contentOf(courses(), viewOf('courses', 'full', style, viewStyle))).all[0].table as { body: Node[][] }).body[0][0]

  it('puts the icon at the height of the heading beside its words, ruled once under both', async () => {
    const cell = await heading({}, { section_icons: true })
    const [icon, text] = cell.columns as Node[]
    expect(icon).toMatchObject({ width: t.h2Pt, height: t.h2Pt })
    expect(icon.svg).toContain('<svg')
    expect(text).toMatchObject({ width: '*', text: 'COURSES', bold: true, fontSize: t.h2Pt })
    expect(cell.border).toEqual([false, false, false, true])
    expect(cell.columnGap).toBeGreaterThan(0)
    expect(cell.columnGap).toBeLessThan(t.h2Pt)
  })

  it('sets a note beside the heading as small quiet body text', async () => {
    const cell = await heading({ note_text: { en: 'A note' }, note_position: 'beside' })
    expect(runs(cell).map((r) => r.text)).toEqual(['COURSES', '   A note'])
    expect(runs(cell)[1]).toMatchObject({ bold: false, italics: true, color: SUBTLE, fontSize: t.metaFontSizePt, font: t.bodyPdfFont })
  })

  it('scales the gap of a note as the section asks, half of it above one after the items', async () => {
    const gap = t.itemGapTwips / 20
    const note = async (style: SectionStyle) => {
      const { rest } = await contentOf(courses(), viewOf('courses', 'full', { note_text: { en: 'A note' }, ...style }))
      return { margin: rest.find((n) => n.text === 'A note')!.margin, at: rest.findIndex((n) => n.text === 'A note'), of: rest.length }
    }
    expect(await note({ note_space: 'tight' })).toMatchObject({ margin: [0, 0, 0, gap / 2], at: 0 })
    expect((await note({ note_space: 'loose' })).margin).toEqual([0, 0, 0, gap * 1.75])
    const after = await note({ note_position: 'after' })
    expect(after).toMatchObject({ margin: [0, gap / 2, 0, 0], at: after.of - 1 })
  })
})

describe('a language in full', () => {
  it('runs its levels on after the name, or drops a split passport below it', async () => {
    const levels = (writing: 'C1' | 'B1') => ({ listening: 'C1', reading: 'C1', spoken_interaction: 'C1', spoken_production: 'C1', writing } as const)
    const of = async (writing: 'C1' | 'B1') => (await contentOf(only({ spoken_languages: [makeSpokenLanguage({ id: 'l', cefr: levels(writing) })] }),
      viewOf('spoken_languages', 'full', { full_parts: ['name', 'level', 'cefr'].map((key, i) => ({ key, show: true, head: i === 0 })) }))).rest
    expect((await of('C1')).map(words)).toEqual([expect.stringMatching(/^English • Native · .*C1$/)])
    const split = await of('B1')
    expect(words(split[0])).toBe('English • Native')
    expect(split.length).toBeGreaterThan(2)
    expect(split.slice(1).every((n) => (n.margin as number[])[0] > 0)).toBe(true)
  })
})

describe('the header photo', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+P+/HgAFhAJ/wlseKgAAAABJRU5ErkJggg=='
  const header = async (photo_placement: 'left' | 'right' | 'left_of_name' | 'right_of_name') => {
    const store = { ...emptyStore(), resume: makeResume({ full_name: 'Ada', email: 'ada@x.test', profile_photo: PNG }) }
    const view = makeView({ header: { ...makeView().header!, photo_placement, photo_shape: 'square' } })
    return words((await contentOf(store, view)).all).match(/ada@x\.test/g)
  }

  it.each(['left', 'right', 'left_of_name', 'right_of_name'] as const)('prints the contact details once beside or below it (%s)', async (p) => {
    expect(await header(p)).toHaveLength(1)
  })
})

describe('the letter', () => {
  const letter = (over: Parameters<typeof makeCoverLetter>[0]) => buildCoverLetterPdfDef(
    { ...emptyStore(), resume: makeResume({ full_name: 'Ada', email: 'ada@x.test', phone: '+47 1' }) },
    makeCoverLetter({ place_dated: 'Oslo', body: { en: 'One.' }, ...over }), 'en',
  ).content as Node[]

  it('parts the contact details with a dot and justifies the body alone', () => {
    const nodes = letter({ closing: { en: 'Regards,' } })
    expect(nodes.map(words)).toEqual(['Ada', 'ada@x.test  ·  +47 1', 'Oslo', 'One.', 'Regards,', 'Ada'])
    expect(nodes.map((n) => n.alignment)).toEqual([undefined, undefined, undefined, 'justify', undefined, undefined])
  })

  it('signs a letter without a closing with no blank line above the name', () => {
    const nodes = letter({})
    expect(nodes.map(words)).toEqual(['Ada', 'ada@x.test  ·  +47 1', 'Oslo', 'One.', 'Ada'])
    // The gap the closing would have opened moves to the name.
    expect(nodes.at(-1)!.margin).toEqual([0, 6, 0, 0])
  })
})

describe('how many layouts a page count costs', () => {
  beforeEach(() => { vi.resetModules(); __resetPdfMakeForTests() })
  const FONTS = ['pdfmake/build/fonts/Roboto', 'pdfmake/build/standard-fonts/Times', 'pdfmake/build/standard-fonts/Helvetica', 'pdfmake/build/standard-fonts/Courier']
  afterEach(() => { for (const m of ['pdfmake/build/pdfmake', ...FONTS]) vi.doUnmock(m) })

  interface Layout { pages: number; breakOn: number }
  /** pdfmake as a counter: `lay` says how a document came out, given whether it was tightened. */
  async function load(lay: (tightened: boolean, n: number) => Layout) {
    const docs: string[] = []
    for (const m of FONTS) vi.doMock(m, () => ({ default: { vfs: {}, fonts: {} } }))
    vi.doMock('pdfmake/build/pdfmake', () => ({ default: {
      addFontContainer() {},
      createPdf: (doc: Node) => ({
        async getBlob() {
          docs.push(JSON.stringify(doc.content))
          const { pages, breakOn } = lay(docs.at(-1) !== docs[0], docs.length)
          const before = doc.pageBreakBefore as ((info: unknown) => boolean) | undefined
          for (const n of doc.content as Node[]) before?.({ id: n.id, startPosition: { pageNumber: breakOn, verticalRatio: 0.5 } })
          ;(doc.footer as (c: number, n: number) => unknown)(1, pages)
          return new Blob()
        },
      }),
    } }))
    const { fitPdfLayout } = await import('../../../src/lib/export/pdfExporter')
    return { fitPdfLayout, docs }
  }
  const store = () => only({ courses: [makeCourse({ id: 'c1' })], educations: [makeEducation({ id: 'e1' })] })
  const breaking = () => makeView({ sections: [
    { key: 'courses', detail: 'full', sort_order: 0 }, { key: 'educations', detail: 'full', sort_order: 1, style: { page_break_before: true } },
  ] })

  it('answers again from the last layout, and only for the very same document', async () => {
    const { fitPdfLayout, docs } = await load(() => ({ pages: 2, breakOn: 1 }))
    const [s, v] = [store(), makeView()]
    const fonts = { heading: 'ubuntu', body: 'ubuntu' }
    const layoutsFor = async (...args: Parameters<typeof fitPdfLayout>) => { const n = docs.length; await fitPdfLayout(...args); return docs.length - n }
    expect(await layoutsFor(s, v, 'en')).toBe(1)
    expect(await layoutsFor(s, v, 'en')).toBe(0)
    expect(await layoutsFor(s, v, 'no')).toBe(1)
    expect(await layoutsFor(s, v, 'no', fonts)).toBe(1)
    expect(await layoutsFor(s, makeView(), 'no', fonts)).toBe(1)
  })

  it('does not go on answering with a layout that failed', async () => {
    const { fitPdfLayout } = await load((_, n) => { if (n === 1) throw new Error('layout failed'); return { pages: 4, breakOn: 1 } })
    const [s, v] = [store(), makeView()]
    await expect(fitPdfLayout(s, v, 'en')).rejects.toThrow('layout failed')
    await expect(fitPdfLayout(s, v, 'en')).resolves.toMatchObject({ pages: 4 })
  })

  it('lays a document out once when nothing before its break spills over', async () => {
    const { fitPdfLayout, docs } = await load(() => ({ pages: 2, breakOn: 1 }))
    await expect(fitPdfLayout(store(), breaking(), 'en')).resolves.toEqual({ pages: 2, fit: {} })
    expect(docs).toHaveLength(1)
  })

  it('takes the count from the trial whose fit it keeps', async () => {
    const { fitPdfLayout, docs } = await load((tightened) => (tightened ? { pages: 2, breakOn: 1 } : { pages: 3, breakOn: 2 }))
    const { pages, fit } = await fitPdfLayout(store(), breaking(), 'en')
    expect(pages).toBe(2)
    expect(Object.keys(fit)).toEqual(['courses'])
    expect(docs).toHaveLength(2)
  })

  it('counts the document as it will print when no trial helped', async () => {
    const { fitPdfLayout, docs } = await load((tightened) => ({ pages: tightened ? 9 : 3, breakOn: 2 }))
    await expect(fitPdfLayout(store(), breaking(), 'en')).resolves.toEqual({ pages: 3, fit: {} })
    expect(docs.at(-1)).toBe(docs[0])
  })
})
