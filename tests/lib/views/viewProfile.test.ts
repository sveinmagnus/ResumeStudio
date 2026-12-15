// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import {
  customizeFrom, copyVariant, masterChanges, customizedFields, takeFromMaster, keepMine,
  setVariantField, variantsIn, promoteVariant, mergeIntoMaster, viewVariant,
} from '../../../src/lib/views/viewProfile'
import { applyDraftToVariant } from '../../../src/lib/views/viewProfileDraft'
import { normalizeViewProfile, withViewProfile } from '../../../shared/viewProfile'
import { applyView, buildViewHtml, selectedViewProfile, viewProfileTagLine } from '../../../src/lib/views/viewFilter'
import { buildViewText } from '../../../src/lib/export/viewText'
import { scopeToView } from '../../../server/mcp/viewScope'
import { emptyStore, makeKQ, makeKeyCompetency, makeResume, makeView } from '../../fixtures'
import type { ResumeStore, ResumeView } from '../../../shared/types'

const master = () => makeKQ({
  id: 'kq1', label: { en: 'Architect' }, tag_line: { en: 'Cloud architect' },
  summary: { en: '<p>Master summary.</p>' }, summary_short: { en: 'Master short.' }, competency_ids: ['c1', 'c2'],
})

function store(view?: Partial<ResumeView>): ResumeStore {
  const s = emptyStore()
  s.resume = makeResume({ full_name: 'Test Person' })
  s.key_qualifications = [master(), makeKQ({ id: 'kq2', tag_line: { en: 'Board member' }, competency_ids: [] })]
  s.key_competencies = [
    makeKeyCompetency({ id: 'c1', title: { en: 'Comp one' } }),
    makeKeyCompetency({ id: 'c2', title: { en: 'Comp two' } }),
    makeKeyCompetency({ id: 'c3', title: { en: 'Comp three' } }),
  ]
  s.views = [makeView({
    id: 'v1', name: 'Equinor bid', excluded_item_ids: ['kq2'],
    sections: [
      { key: 'key_qualifications', detail: 'full', sort_order: 0 },
      { key: 'key_competencies', detail: 'summary', sort_order: 1 },
    ],
    ...view,
  }) as ResumeView]
  return s
}

const variant = () => setVariantField(
  setVariantField(customizeFrom(master(), '2026-12-01T00:00:00Z'), 'tag_line', { en: 'Energy cloud architect' }),
  'competency_ids', ['c3', 'c1'],
)

describe('a view’s own profile copy', () => {
  it('starts as an exact copy that records what the master said', () => {
    const v = customizeFrom(master(), 'T')
    expect(v.source_id).toBe('kq1')
    expect(v.tag_line).toEqual({ en: 'Cloud architect' })
    expect(v.base).toEqual({ tag_line: v.tag_line, summary: v.summary, summary_short: v.summary_short, competency_ids: ['c1', 'c2'] })
    expect(customizedFields(master(), v)).toEqual([])
    expect(masterChanges(master(), v)).toEqual([])
  })

  it('knows which fields differ from the master, and which the master changed since', () => {
    const v = variant()
    expect(customizedFields(master(), v)).toEqual(['tag_line', 'competency_ids'])
    const moved = { ...master(), summary: { en: '<p>Rewritten.</p>' } }
    expect(masterChanges(moved, v)).toEqual(['summary'])
    // Taking the master's text clears that field's flag; keeping mine clears them all.
    expect(masterChanges(moved, takeFromMaster(v, moved, 'summary'))).toEqual([])
    expect(takeFromMaster(v, moved, 'summary').summary).toEqual({ en: '<p>Rewritten.</p>' })
    expect(masterChanges(moved, keepMine(v, moved))).toEqual([])
    expect(keepMine(v, moved).summary).toEqual(v.summary)
  })

  it('copies another view’s variant with its base, so the master’s later changes still show', () => {
    const v = variant()
    const copy = copyVariant(v, 'later')
    expect(copy.tag_line).toEqual(v.tag_line)
    expect(copy.base).toEqual(v.base)
    expect(copy.copied_at).toBe('later')
  })

  it('is what every export prints, and the master is untouched', () => {
    const s = store({ profile: variant() })
    const view = s.views[0]
    expect(viewProfileTagLine(s, view, 'en')).toBe('Energy cloud architect')
    expect(selectedViewProfile(s, view)?.competency_ids).toEqual(['c3', 'c1'])
    const filtered = applyView(s, view)
    expect(filtered.key_qualifications[0].tag_line).toEqual({ en: 'Energy cloud architect' })
    expect(filtered.key_competencies.map((c) => c.id)).toEqual(['c3', 'c1'])
    expect(s.key_qualifications[0].tag_line).toEqual({ en: 'Cloud architect' })
    for (const out of [buildViewHtml(s, view, 'en'), buildViewText(s, view, 'en')]) {
      expect(out).toContain('Energy cloud architect')
      expect(out).toContain('Comp three')
      expect(out).not.toContain('Comp two')
    }
  })

  it('reads the same to an agent bound to the view', () => {
    const s = store({ profile: variant() })
    const scoped = scopeToView(s as unknown as Record<string, unknown>, 'v1')!
    const kqs = scoped.key_qualifications as Array<{ tag_line: unknown }>
    expect(kqs[0].tag_line).toEqual({ en: 'Energy cloud architect' })
    expect((scoped.key_competencies as Array<{ id: string }>).map((c) => c.id)).toEqual(['c3', 'c1'])
  })

  it('is inert when the view presents a different master, and ignores junk', () => {
    const s = store({ profile: variant(), excluded_item_ids: ['kq1'] })
    expect(viewProfileTagLine(s, s.views[0], 'en')).toBe('Board member')
    expect(normalizeViewProfile(null)).toBeNull()
    expect(normalizeViewProfile({ source_id: 7 })).toBeNull()
    const odd = normalizeViewProfile({ source_id: 'kq1', tag_line: { en: 5, no: 'Arkitekt' }, competency_ids: ['a', 3] })!
    expect(odd.tag_line).toEqual({ no: 'Arkitekt' })
    expect(odd.competency_ids).toEqual(['a'])
    expect(withViewProfile(master(), 'nonsense')).toEqual(master())
  })
})

describe('carrying a variant back', () => {
  it('promotes it to a new profile, last and excluded from every view', () => {
    const s = store({ profile: variant() })
    const { store: next, profile } = promoteVariant(s, master(), viewVariant(s.views[0])!, 'Equinor bid', 'en')
    expect(next.key_qualifications.at(-1)).toBe(profile)
    expect(profile.tag_line).toEqual({ en: 'Energy cloud architect' })
    expect(profile.label).toEqual({ en: 'Architect — Equinor bid' })
    expect(profile.competency_ids).toEqual(['c3', 'c1'])
    expect(next.views.every((v) => v.excluded_item_ids.includes(profile.id))).toBe(true)
    // The view keeps presenting what it presented.
    expect(viewProfileTagLine(next, next.views[0], 'en')).toBe('Energy cloud architect')
  })

  it('merges chosen fields into the master and stops reporting them as differences', () => {
    const s = store({ profile: variant() })
    const next = mergeIntoMaster(s, 'v1', ['tag_line'])
    expect(next.key_qualifications[0].tag_line).toEqual({ en: 'Energy cloud architect' })
    expect(next.key_qualifications[0].competency_ids).toEqual(['c1', 'c2'])
    const v = viewVariant(next.views[0])!
    expect(customizedFields(next.key_qualifications[0], v)).toEqual(['competency_ids'])
    expect(masterChanges(next.key_qualifications[0], v)).toEqual([])
    expect(mergeIntoMaster(s, 'v1', [])).toBe(s)
  })

  it('lists the views that customized a master', () => {
    const s = store({ profile: variant() })
    expect(variantsIn(s, 'kq1').map((r) => r.view.id)).toEqual(['v1'])
    expect(variantsIn(s, 'kq2')).toEqual([])
  })
})

describe('an AI draft into a view', () => {
  it('fills the copy in the draft’s language, creating new competencies in the library', () => {
    const s = store()
    const next = applyDraftToVariant(s, 'v1', {
      key: 'd1', tagLine: 'Grid architect', summary: 'Drafted.', summaryShort: '', rationale: '', evidence: [],
      bundle: [{ id: 'c2', title: 'Comp two', isNew: false }, { title: 'Grid modelling', description: 'x', isNew: true }],
    } as never, 'en', master())
    const v = viewVariant(next.views[0])!
    expect(v.tag_line).toEqual({ en: 'Grid architect' })
    expect(v.summary_short).toEqual({ en: 'Master short.' })
    expect(v.competency_ids[0]).toBe('c2')
    expect(next.key_competencies).toHaveLength(4)
    expect(next.key_qualifications[0].tag_line).toEqual({ en: 'Cloud architect' })
  })
})

describe('the paged exports', () => {
  it('print the view’s copy in the PDF too', async () => {
    const { buildPdfDocDefinition } = await import('../../../src/lib/export/pdfExporter')
    const s = store({ profile: setVariantField(variant(), 'summary', { en: '<p>Bid summary.</p>' }) })
    const text = JSON.stringify((await buildPdfDocDefinition(s, s.views[0], 'en')).content)
    expect(text).toContain('Energy cloud architect')
    expect(text).toContain('Bid summary.')
    expect(text).not.toContain('Master summary.')
  })
})
