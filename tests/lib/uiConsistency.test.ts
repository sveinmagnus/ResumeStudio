/**
 * The behaviours behind the UI-consistency pass: each one a place where the
 * editor said one thing and the document, or another part of the editor, did
 * another. Grouped by the fix, so a regression names the promise it breaks.
 */
import { describe, it, expect } from 'vitest'
import { skillMatrixRows, matrixRowStyle, MATRIX_SORT_MODES, MATRIX_SORT_LABELS } from '../../src/lib/views/skillMatrix'
import { showcaseGroups } from '../../src/lib/views/showcase'
import { contactOrder, withHeaderDefaults } from '../../src/lib/views/viewHeader'
import { sectionPlacement } from '../../src/lib/views/viewSectionPlan'
import { applyView, sectionStarredOnly } from '../../src/lib/views/viewFilter'
import { buildViewHtml } from '../../src/lib/export/viewHtml'
import { usageOfSkill, skillUsageCount } from '../../src/lib/core/usage'
import { removeCompetency, deleteItemNote } from '../../src/lib/core/merge'
import { canStarSection, viewSectionLabel, sectionLabel } from '../../src/lib/core/sections'
import { bulkSpec, mapBulkItems, validateBulkImport, BULK_IMPORT_SCHEMA, type BulkSectionSpec } from '../../src/lib/import/bulkImport'
import { mergeRuns, attributionRuns } from '../../src/lib/views/itemLayout'
import { SECTION_CATALOG, type CatalogCtx } from '../../src/lib/views/sectionCatalog'
import { xs, EXPORT_STRINGS } from '../../src/lib/export/exportStrings'
import { LOCALE_CODES } from '../../src/lib/core/locales'
import {
  emptyStore, makeResume, makeSkill, makeSkillCategory, makeView, makeKQ, makeKeyCompetency,
  makeCourse, makeCertification, makeProject, makeProjectSkill, makeSpokenLanguage, makeReference, makeAward,
} from '../fixtures'
import type { ResumeStore, ResumeView } from '../../shared/types'

const html: CatalogCtx = { locale: 'en' }

// ─── A2: a profile's competencies print in the bundle's order ────────────────

describe('competencies print in the order the profile bundle holds them', () => {
  const store = (): ResumeStore => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'T' })
    // Library order (sort_order) is the REVERSE of the bundle order.
    s.key_competencies = [
      makeKeyCompetency({ id: 'a', title: { en: 'Alphacomp' }, sort_order: 2 }),
      makeKeyCompetency({ id: 'b', title: { en: 'Betacomp' }, sort_order: 1 }),
      makeKeyCompetency({ id: 'c', title: { en: 'Gammacomp' }, sort_order: 0 }),
    ]
    s.key_qualifications = [makeKQ({ id: 'kq', summary: { en: 'x' }, competency_ids: ['a', 'b', 'c'] })]
    return s
  }
  const view = makeView({ sections: [{ key: 'key_competencies', detail: 'full', sort_order: 0 }] }) as ResumeView

  it('in the preview, whatever the library order', () => {
    const out = buildViewHtml(store(), view, 'en')
    const at = (t: string) => out.indexOf(t)
    expect(at('Alphacomp')).toBeLessThan(at('Betacomp'))
    expect(at('Betacomp')).toBeLessThan(at('Gammacomp'))
  })
})

// ─── A5: starred-only and the sections that cannot be starred ───────────────

describe('a view\u2019s "starred only"', () => {
  const s = emptyStore()
  s.resume = makeResume()
  s.spoken_languages = [makeSpokenLanguage({ id: 'l' })]
  s.references = [makeReference({ id: 'r', include_in_exports: true })]
  s.honor_awards = [makeAward({ id: 'a1', starred: true }), makeAward({ id: 'a2' })]
  const view = makeView({ starred_only: true }) as ResumeView

  it('passes over sections whose items cannot be starred, rather than emptying them', () => {
    expect(canStarSection('spoken_languages')).toBe(false)
    expect(canStarSection('references')).toBe(false)
    expect(sectionStarredOnly(view, 'spoken_languages')).toBe(false)
    const out = applyView(s, view)
    expect(out.spoken_languages.map((x) => x.id)).toEqual(['l'])
    expect(out.references.map((x) => x.id)).toEqual(['r'])
  })

  it('filters awards by their star, now that an award can carry one', () => {
    expect(canStarSection('honor_awards')).toBe(true)
    expect(applyView(s, view).honor_awards.map((x) => x.id)).toEqual(['a1'])
  })
})

// ─── B2: a language's Europass levels on a plain summary line ───────────────

describe('a language\u2019s Europass levels in Summary', () => {
  const lang = makeSpokenLanguage({
    name: { en: 'Norwegian' }, level: { en: 'Native' },
    cefr: { listening: 'C2', reading: 'C2', spoken_interaction: 'C1', spoken_production: 'C1', writing: 'B2' },
  }) as unknown as Record<string, unknown>
  const cefrPart = (ctx: CatalogCtx) =>
    SECTION_CATALOG.spoken_languages.summary!(lang as never, ctx)!.parts.find((p) => p.part === 'cefr')

  it('stay off a plain line by default, so the line reads as it always did', () => {
    expect(cefrPart(html)).toBeUndefined()
  })

  it('print in a row on the line when the view turns them on', () => {
    const summaryParts = {
      parts: [
        { key: 'name', show: true, bold: true, head: true },
        { key: 'level', show: true, bold: false, head: true },
        { key: 'cefr', show: true, bold: false, head: true },
      ],
      detailsFirst: false,
    }
    const p = cefrPart({ ...html, summaryParts })!
    expect(p.value).toContain(' · ')
    expect(p.value).not.toContain('\n')
  })

  it('keep their own column in the grid by default, one level per line', () => {
    const p = cefrPart({ ...html, detail: 'tabulated' })!
    expect(p.value).toContain('\n')
  })
})

// ─── B5: the skill matrix honours sort, density and divider ─────────────────

describe('the skill matrix', () => {
  const store = (): ResumeStore => {
    const s = emptyStore()
    s.skills = [
      makeSkill({ id: 'go', name: { en: 'Go' }, total_duration_in_years: 8 }),
      makeSkill({ id: 'ada', name: { en: 'Ada' }, total_duration_in_years: 2 }),
      makeSkill({ id: 'zig', name: { en: 'Zig' }, total_duration_in_years: 1, is_highlighted: true }),
      makeSkill({ id: 'old', name: { en: 'Cobol' }, total_duration_in_years: 20, disabled: true }),
    ]
    s.projects = [
      makeProject({ id: 'p1', start: { year: 2015, month: 1 }, end: { year: 2016, month: 1 }, skills: [makeProjectSkill({ skill_id: 'go' })] }),
      makeProject({ id: 'p2', start: { year: 2020, month: 1 }, end: null, skills: [makeProjectSkill({ skill_id: 'ada' })] }),
    ]
    return s
  }
  const names = (sort?: Parameters<typeof skillMatrixRows>[3] extends infer O ? O extends { sort?: infer S } ? S : never : never) =>
    skillMatrixRows(store(), makeView() as ResumeView, 'en', { sort }).map((r) => r.name)

  it('keeps its tender order by default: highlighted, then the most experience', () => {
    expect(names()[0]).toBe('Zig')
  })

  it('sorts by name, either way', () => {
    expect(names('alpha')).toEqual(['Ada', 'Go', 'Zig'])
    expect(names('alpha_desc')).toEqual(['Zig', 'Go', 'Ada'])
  })

  it('sorts by when a skill was last used, a running project first', () => {
    expect(names('date')[0]).toBe('Ada')
    expect(names('date').indexOf('Go')).toBeLessThan(names('date').indexOf('Zig'))
  })

  it('offers its own sort names, every mode labelled', () => {
    for (const m of MATRIX_SORT_MODES) expect(MATRIX_SORT_LABELS[m]).toBeTruthy()
  })

  it('leaves a hidden (retired) skill out', () => {
    expect(names()).not.toContain('Cobol')
  })

  it('pads its rows by density and rules them with the section divider', () => {
    const r = (density: number) => matrixRowStyle({ item_divider: true, divider_style: 'dashed' }, { itemGapPx: density, accentHex: '002E6E' })
    expect(r(9).padPt).toBeLessThan(r(20).padPt)
    expect(r(14).rule.kind).toBe('dashed')
    expect(r(14).rule.widthPt).toBeNull()
    expect(matrixRowStyle({ item_divider: false, divider_style: 'line' }, { itemGapPx: 14, accentHex: '002E6E' }).rule.kind).toBe('none')
  })
})

describe('a hidden skill', () => {
  it('drops out of the Skills Showcase', () => {
    const s = emptyStore()
    s.skill_categories = [makeSkillCategory({ id: 'c', name: { en: 'Cloud' } })]
    s.skills = [
      makeSkill({ id: 'a', name: { en: 'Shown' }, category_id: 'c', is_highlighted: true }),
      makeSkill({ id: 'b', name: { en: 'Retired' }, category_id: 'c', is_highlighted: true, disabled: true }),
    ]
    const groups = showcaseGroups(s, makeView() as ResumeView, 'en')
    expect(groups.flatMap((g) => g.skills.map((k) => k.name.en))).toEqual(['Shown'])
  })
})

// ─── D3/D4: the view editor in the document's order ─────────────────────────

describe('contactOrder — the overrides in the order the header prints them', () => {
  it('phone before email by default, as the header prints them', () => {
    expect(contactOrder(withHeaderDefaults(undefined)).map((x) => x.key)).toEqual(['phone', 'email'])
  })

  it('follows the view\u2019s own row order, and says when a row is hidden', () => {
    const h = withHeaderDefaults(undefined)
    const fields = h.fields.map((f) => (f.key === 'email' ? { ...f, sort_order: -1, show: false } : f))
    expect(contactOrder({ ...h, fields })).toEqual([{ key: 'email', shown: false }, { key: 'phone', shown: true }])
  })
})

describe('sectionPlacement — where a profile part edited at the top prints', () => {
  it('counts the printed sections only, in the view\u2019s order', () => {
    const view = makeView({
      sections: [
        { key: 'projects', detail: 'full', sort_order: 0 },
        { key: 'key_qualifications', detail: 'full', sort_order: 1 },
        { key: 'key_competencies', detail: 'off', sort_order: 2 },
      ],
    }) as ResumeView
    const at = sectionPlacement(view, 'key_qualifications')
    expect(at.off).toBe(false)
    if (!at.off) expect(at.position).toBe(2)
    expect(sectionPlacement(view, 'key_competencies')).toEqual({ off: true })
  })
})

describe('the view editor names the profile\u2019s sections by their package parts', () => {
  it('Profile description and Competencies — the pages keep their own names', () => {
    expect(viewSectionLabel('key_qualifications')).toBe('Profile description')
    expect(viewSectionLabel('key_competencies')).toBe('Competencies')
    expect(viewSectionLabel('projects')).toBe(sectionLabel('projects'))
    expect(viewSectionLabel('toString')).toBe(sectionLabel('toString'))
  })
})

// ─── F: registries and deleting ──────────────────────────────────────────────

describe('a skill\u2019s usage counts every kind that links it', () => {
  it('projects, courses and certifications — the same set a delete removes', () => {
    const s = emptyStore()
    s.skills = [makeSkill({ id: 'k' })]
    s.projects = [makeProject({ skills: [makeProjectSkill({ skill_id: 'k' })] })]
    s.courses = [makeCourse({ id: 'c', skill_ids: ['k'] })]
    s.certifications = [makeCertification({ id: 'z', skill_ids: ['k'] })]
    const u = usageOfSkill(s, 'k')
    expect(u.courses.map((x) => x.id)).toEqual(['c'])
    expect(u.certifications.map((x) => x.id)).toEqual(['z'])
    expect(skillUsageCount(u)).toBe(3)
    expect(deleteItemNote(s, 'skills', 'k')).toContain('3 places')
  })
})

describe('deleting a competency', () => {
  const s = emptyStore()
  s.key_competencies = [makeKeyCompetency({ id: 'kc' }), makeKeyCompetency({ id: 'other' })]
  s.key_qualifications = [
    makeKQ({ id: 'p1', competency_ids: ['kc', 'other'] }),
    makeKQ({ id: 'p2', competency_ids: ['kc'] }),
    makeKQ({ id: 'p3', competency_ids: ['other'] }),
  ]

  it('takes it out of the library and every bundle, in one step', () => {
    const out = removeCompetency(s, 'kc')
    expect(out.key_competencies.map((c) => c.id)).toEqual(['other'])
    expect(out.key_qualifications.map((q) => q.competency_ids)).toEqual([['other'], [], ['other']])
  })

  it('says the same thing wherever the delete starts', () => {
    expect(deleteItemNote(s, 'key_competencies', 'kc')).toBe(
      'This removes it from the competency library and from the 2 profiles that use it.')
    expect(deleteItemNote(s, 'key_competencies', 'nowhere')).toContain('No profile uses it')
    expect(deleteItemNote(s, 'courses', 'x')).toBe('This removes it from the resume.')
  })
})

// ─── A3/A4: bulk add puts each field where the editor shows it ──────────────

describe('bulk add maps each field to the one the editor edits', () => {
  const file = (section: string, items: unknown[]) => ({ $schema: BULK_IMPORT_SCHEMA, section, items })
  const store = () => { const s = emptyStore(); s.resume = makeResume(); return s }

  it('employment prose lands in the editor\u2019s Description', () => {
    const spec = bulkSpec('work_experiences') as BulkSectionSpec
    const f = validateBulkImport(file('work_experiences', [{ employer: 'Acme', description: 'Led delivery' }]), 'work_experiences')
    const { items } = mapBulkItems(f, spec, store(), 'en')
    expect(items[0]['long_description']).toEqual({ en: 'Led delivery' })
    expect(items[0]['description']).toEqual({})
  })

  it('an other-role type is one of the stored values — free text is refused, as for employment type', () => {
    const spec = bulkSpec('positions') as BulkSectionSpec
    expect(spec.fields.find((x) => x.name === 'position_type')?.kind).toBe('enum')
    const f = validateBulkImport(file('positions', [
      { organisation: 'Forum', name: 'Member', position_type: 'BOARD_MEMBER' },
      { organisation: 'Club', name: 'Helper' },
    ]), 'positions')
    const { items } = mapBulkItems(f, spec, store(), 'en')
    expect(items[0]['position_type']).toBe('board_member')
    expect(items[1]['position_type']).toBeNull()
    expect(() => validateBulkImport(file('positions', [{ organisation: 'Club', position_type: 'Board' }]), 'positions'))
      .toThrow(/position_type/)
  })
})

// ─── B3/C1: a quote's name line ─────────────────────────────────────────────

describe('a quote\u2019s name line', () => {
  it('joins the name\u2019s parts with commas and the rest with " · ", each part keeping its weight', () => {
    expect(attributionRuns({
      attribution: '', attributionMeta: ['(Manager)', 'Jan 2024'], attributionMetaBold: [false, true],
      attributionSegs: [{ text: 'Ada', bold: true }, { text: 'CTO, Acme', bold: false }],
    })).toEqual([
      { text: 'Ada', bold: true }, { text: ', ', bold: false }, { text: 'CTO, Acme', bold: false },
      { text: ' · ', bold: false }, { text: '(Manager)', bold: false },
      { text: ' · ', bold: false }, { text: 'Jan 2024', bold: true },
    ])
  })

  it('opens with the first fact when there is no name — never with a separator', () => {
    expect(attributionRuns({ attribution: '', attributionMeta: ['(Manager)'] }))
      .toEqual([{ text: '(Manager)', bold: false }])
  })

  it('merges runs that do not change weight, so an unbolded line stays one run', () => {
    expect(mergeRuns([{ text: '— ', bold: false }, { text: 'Ada', bold: false }, { text: ', x', bold: true }, { text: '', bold: false }]))
      .toEqual([{ text: '— Ada', bold: false }, { text: ', x', bold: true }])
  })
})

// ─── C3: the stand-in heading is in the export's language ───────────────────

describe('the Untitled stand-in', () => {
  it('is translated for every export locale', () => {
    for (const code of LOCALE_CODES) expect(EXPORT_STRINGS.untitled[code], code).toBeTruthy()
    expect(xs('untitled', 'de')).toBe('Ohne Titel')
  })
})
