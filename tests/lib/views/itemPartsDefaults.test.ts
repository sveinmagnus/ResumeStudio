/**
 * What a view nobody has touched prints, section by section: which facts, in
 * which order, on which side of the fold, and which wait to be switched on.
 * A change to one of these lines changes every CV exported from a fresh view.
 */
import { describe, it, expect } from 'vitest'
import {
  SECTION_PARTS, buildFull, buildSummary, defaultFullParts, defaultSummaryParts,
  type PartLayout,
} from '../../../src/lib/views/itemParts'
import { SECTION_EXTRAS } from '../../../src/lib/views/sectionExtras'
import { resolveSectionStyle, DEFAULT_VIEW_STYLE } from '../../../src/lib/views/viewStyle'
import type { SectionStyle } from '../../../shared/types'

/** The list as one line: `|` is the fold, `-` marks a part that is off. */
const line = (l: PartLayout): string => {
  const names = (head: boolean) => l.parts.filter((p) => p.head === head).map((p) => (p.show ? p.key : `-${p.key}`))
  return [...names(true), '|', ...names(false)].join(' ')
}
const fresh = (key: string, mode: 'full' | 'summary', style?: SectionStyle): PartLayout => {
  const r = resolveSectionStyle(DEFAULT_VIEW_STYLE, style, key)
  return (mode === 'full' ? r.full_parts : r.summary_parts)!
}

const FRESH: Record<string, { full: string; summary: string }> = {
  projects: {
    full: 'name | customer roles industries -location -team -allocation dates -short description -highlights skills -link -contact -other_contacts',
    summary: 'dates name roles customer | short -industries -location -team -allocation',
  },
  work_experiences: {
    full: 'employer | title -employment_type -location dates -short description -company_size -link',
    summary: 'dates title employer | short -employment_type -location',
  },
  educations: {
    full: 'school | degree -exchange -location dates -short description -grade',
    summary: 'dates degree school | short -exchange -location',
  },
  courses: { full: 'name | program dates -short description', summary: 'dates name program | short' },
  certifications: {
    full: 'name | organiser date -expiry -short description -link',
    summary: 'date name organiser | short -expiry',
  },
  positions: { full: 'organisation | name dates -short description', summary: 'dates name organisation | short' },
  presentations: { full: 'title | event dates -short description -link', summary: 'dates title event | short' },
  honor_awards: { full: 'name | issuer -for_work date -short description', summary: 'date name issuer | short -for_work' },
  publications: {
    full: 'title | publisher coauthors date -short description -link',
    summary: 'date title publisher | short -coauthors',
  },
  // A referee's contact details are someone else's data: off in both details.
  references: {
    full: 'name | person_title company -relationship -email -phone -link',
    summary: 'name -relationship person_title company |',
  },
  recommendations: {
    full: '-short description recommender title_company | relationship date -link',
    summary: 'short -description recommender title_company | relationship date',
  },
  spoken_languages: { full: 'name | level cefr', summary: 'name level -cefr |' },
  technology_categories: { full: 'name | skills', summary: 'name skills |' },
  key_competencies: { full: 'title | -short description', summary: 'title | short' },
  key_qualifications: { full: '-tagline | text points', summary: '-tagline | text -points' },
}

describe('a fresh view, section by section', () => {
  it('covers every section that has parts', () => {
    expect(Object.keys(SECTION_PARTS).sort()).toEqual(Object.keys(FRESH).sort())
  })

  it.each(Object.entries(FRESH))('%s', (key, want) => {
    expect(line(fresh(key, 'full'))).toBe(want.full)
    expect(line(fresh(key, 'summary'))).toBe(want.summary)
    expect(fresh(key, 'full').detailsFirst).toBe(false)
    expect(fresh(key, 'summary').detailsFirst).toBe(false)
  })

  it('sets the heading bold in full and the title alone in a summary, and no quote attribution', () => {
    for (const [key, sp] of Object.entries(SECTION_PARTS)) {
      const bold = (mode: 'full' | 'summary') => fresh(key, mode).parts.filter((p) => p.bold).map((p) => p.key)
      const heads = sp.parts.filter((p) => p.head).map((p) => p.key)
      const titles = sp.parts.filter((p) => p.slot === 'title').map((p) => p.key)
      expect(bold('full'), key).toEqual(sp.shape === 'quote' ? [] : heads)
      if (!sp.summaryFromFull) expect(bold('summary'), key).toEqual(titles)
    }
  })

  it('gives a language its Europass column in the grid only', () => {
    expect(line(fresh('spoken_languages', 'summary', { tabulate: true }))).toBe('name level cefr |')
  })

  it('puts the short description last among line two\u2019s facts before groups place it', () => {
    const l = defaultSummaryParts('projects', { summaryLayout: 'title-role-org-date' })!
    expect(l.parts.map((p) => p.key)).toEqual([
      'name', 'roles', 'customer', 'dates', 'industries', 'location', 'team', 'allocation', 'short',
    ])
    expect(l.parts.find((p) => p.key === 'industries')).toEqual({ key: 'industries', show: false, bold: false, head: false })
    expect(l.detailsFirst).toBe(false)
  })

  it('has no list for a section without parts', () => {
    expect(defaultFullParts('skill_matrix')).toBeNull()
    expect(defaultSummaryParts('toString')).toBeNull()
  })
})

describe('the older date settings', () => {
  const order = (key: string) => defaultFullParts(key, { datePosition: 'title-date-org' })!.parts.map((p) => p.key)

  it('lead the details with the date, after the heading, moving nothing else', () => {
    expect(order('courses')).toEqual(['name', 'dates', 'program', 'short', 'description'])
    expect(order('projects').slice(0, 4)).toEqual(['name', 'dates', 'customer', 'roles'])
  })

  it('leave a section without a date as it was', () => {
    expect(order('spoken_languages')).toEqual(['name', 'level', 'cefr'])
    expect(order('references')).toEqual(SECTION_PARTS.references.parts.map((p) => p.key))
  })

  it('hide a certificate\u2019s expiry with its issue date', () => {
    const show = (hideDates: boolean) =>
      defaultFullParts('certifications', { hideDates, extras: new Set(['expiry']) })!.parts.filter((p) => p.show).map((p) => p.key)
    expect(show(false)).toContain('expiry')
    expect(show(true)).toEqual(['name', 'organiser', 'description'])
  })
})

describe('an item with nothing to name it by', () => {
  /** Section → the fact that leads when the first one is empty: in full, and in a summary. */
  const STAND_IN: Record<string, [string, string]> = {
    projects: ['customer', 'roles'], work_experiences: ['title', 'employer'], educations: ['degree', 'school'],
    courses: ['program', 'program'], certifications: ['organiser', 'organiser'], positions: ['name', 'organisation'],
    presentations: ['event', 'event'], honor_awards: ['issuer', 'issuer'], publications: ['publisher', 'publisher'],
  }

  it.each(Object.entries(STAND_IN))('%s: the next fact leads, in both details', (key, [full, summary]) => {
    const v = buildFull(key, { [full]: 'Stand-in' }, fresh(key, 'full'), { untitled: 'Untitled' })
    expect(v.title).toBe('Stand-in')
    expect(v.rows).toHaveLength(1)
    const s = buildSummary(key, { [summary]: 'Stand-in' }, fresh(key, 'summary'), false, undefined, 'Untitled')
    expect(s.parts).toEqual([{ key: 'title', value: 'Stand-in', part: summary, bold: true, anchor: true }])
  })

  it('a project summary falls back past its roles to the client', () => {
    const s = buildSummary('projects', { customer: 'Acme' }, fresh('projects', 'summary'), false, undefined, 'Untitled')
    expect(s.parts.map((p) => [p.key, p.value])).toEqual([['title', 'Acme']])
  })

  it('reads "Untitled" when every candidate is empty, except a quote and the profile', () => {
    for (const [key, sp] of Object.entries(SECTION_PARTS)) {
      if (sp.summaryFromFull) {
        const v = buildFull(key, {}, fresh(key, 'full'), { untitled: 'Untitled' })
        expect(v.title + v.attribution, key).toBe('')
        continue
      }
      // An empty showcase group is skipped in full, so it needs no stand-in there.
      const full = buildFull(key, {}, fresh(key, 'full'), { untitled: 'Untitled' }).title
      expect(full, key).toBe(key === 'technology_categories' ? '' : 'Untitled')
      const s = buildSummary(key, {}, fresh(key, 'summary'), false, undefined, 'Untitled')
      expect(s.parts.map((p) => p.value), key).toEqual(['Untitled'])
    }
  })
})

describe('what the parts editor is told about each part', () => {
  it('names every part, no two alike within a section', () => {
    for (const [key, sp] of Object.entries(SECTION_PARTS)) {
      const labels = sp.parts.map((p) => p.label)
      expect(labels.every((l) => l.trim().length > 0), key).toBe(true)
      expect(new Set(labels).size, key).toBe(labels.length)
    }
  })

  it('offers each part\u2019s own setting on its row', () => {
    const byKey: Record<string, string> = {
      dates: 'date_format', date: 'date_format', location: 'country_display', link: 'link_lead', skills: 'tag_style',
      roles: 'role_separator', team: 'team_format', highlights: 'highlights_lead',
    }
    for (const [key, sp] of Object.entries(SECTION_PARTS)) {
      for (const p of sp.parts) expect(p.option, `${key}.${p.key}`).toBe(Object.hasOwn(byKey, p.key) ? byKey[p.key] : undefined)
    }
  })

  it('gates parts by exactly the optional groups the section declares', () => {
    for (const [key, sp] of Object.entries(SECTION_PARTS)) {
      const used = new Set(sp.parts.flatMap((p) => (p.group === undefined ? [] : [p.group])))
      const declared = (Object.hasOwn(SECTION_EXTRAS, key) ? SECTION_EXTRAS[key] : []).map((g) => g.key)
      expect([...used].sort(), key).toEqual([...declared].sort())
    }
  })
})
