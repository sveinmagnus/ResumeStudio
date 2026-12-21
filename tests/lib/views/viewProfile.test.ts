// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import {
  activeVariant, copyVariant, customizedFields, effectiveField, keepMine, masterChanges, mergeIntoMaster,
  overrideField, promoteVariant, rebaseVariant, resetField, variantsIn, viewVariant,
} from '../../../src/lib/views/viewProfile'
import { applyDraftToVariant } from '../../../src/lib/views/viewProfileDraft'
import { normalizeViewProfile, resolveViewPackage, withViewProfile } from '../../../shared/viewProfile'
import { applyView, selectedViewProfile, viewIntroParagraphs, viewTitle } from '../../../src/lib/views/viewFilter'
import { buildViewHtml } from '../../../src/lib/export/viewHtml'
import { buildViewText } from '../../../src/lib/export/viewText'
import { scopeToView } from '../../../server/mcp/viewScope'
import { emptyStore, makeKQ, makeKeyCompetency, makeResume, makeView, viewPackage } from '../../fixtures'
import type { ResumeStore, ResumeView, ViewProfile } from '../../../shared/types'

const master = () => makeKQ({
  id: 'kq1', label: { en: 'Architect' }, tag_line: { en: 'Cloud architect' },
  summary: { en: '<p>Master summary.</p>' }, summary_short: { en: '<p>Master intro.</p>' }, competency_ids: ['c1', 'c2'],
})

function store(view?: Partial<ResumeView>): ResumeStore {
  const s = emptyStore()
  s.resume = makeResume({ full_name: 'Test Person', title: { en: 'Personal title' } })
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

/** A title and a bundle of this view's own; introduction and description follow the profile. */
const variant = (): ViewProfile => overrideField(
  overrideField(null, master(), 'tag_line', { en: 'Energy cloud architect' }, 'T'),
  master(), 'competency_ids', ['c3', 'c1'],
)

describe('a view’s profile package, part by part', () => {
  it('overrides one part at a time and records what the profile said for it', () => {
    const v = variant()
    expect(v.source_id).toBe('kq1')
    expect(Object.keys(v).filter((k) => !['source_id', 'copied_at', 'base'].includes(k))).toEqual(['tag_line', 'competency_ids'])
    expect(v.base).toEqual({ tag_line: { en: 'Cloud architect' }, competency_ids: ['c1', 'c2'] })
    expect(effectiveField(v, master(), 'summary')).toEqual({ en: '<p>Master summary.</p>' })
    expect(customizedFields(master(), v)).toEqual(['tag_line', 'competency_ids'])
  })

  it('a part that follows the profile follows its later edits; an overridden one flags them', () => {
    const v = variant()
    const moved = { ...master(), summary: { en: '<p>Rewritten.</p>' }, tag_line: { en: 'Platform architect' } }
    expect(effectiveField(v, moved, 'summary')).toEqual({ en: '<p>Rewritten.</p>' })
    expect(masterChanges(moved, v)).toEqual(['tag_line'])
    expect(masterChanges(moved, keepMine(v, moved, ['tag_line']))).toEqual([])
    expect(keepMine(v, moved).tag_line).toEqual({ en: 'Energy cloud architect' })
  })

  it('resets a part to follow the profile again, and drops an empty package', () => {
    const v = variant()
    const back = resetField(v, 'tag_line')!
    expect(back.tag_line).toBeUndefined()
    expect(back.base.tag_line).toBeUndefined()
    expect(resetField(back, 'competency_ids')).toBeUndefined()
  })

  it('an empty override is still an override: "no introduction in this view"', () => {
    const s = store({ profile: overrideField(null, master(), 'summary_short', {}) })
    expect(viewIntroParagraphs(s, s.views[0], 'en')).toEqual([])
    expect(viewIntroParagraphs(store(), store().views[0], 'en')).toEqual(['Master intro.'])
  })

  it('copies another view’s package with its base, so the profile’s later changes still show', () => {
    const copy = copyVariant(variant(), 'later')
    expect(copy.tag_line).toEqual({ en: 'Energy cloud architect' })
    expect(copy.base).toEqual(variant().base)
    expect(copy.copied_at).toBe('later')
    expect(copy.summary).toBeUndefined()
  })

  it('comes along when the view switches profile, written against the new one', () => {
    const board = store().key_qualifications[1]
    const moved = rebaseVariant(variant(), board)!
    expect(moved.source_id).toBe('kq2')
    expect(moved.tag_line).toEqual({ en: 'Energy cloud architect' })
    expect(moved.base.tag_line).toEqual({ en: 'Board member' })
    expect(rebaseVariant(null, board)).toBeUndefined()
  })

  it('is what every export prints, and the profile is untouched', () => {
    const s = store({ profile: variant() })
    const view = s.views[0]
    expect(viewTitle(s, view, 'en')).toBe('Energy cloud architect')
    expect(selectedViewProfile(s, view)?.competency_ids).toEqual(['c3', 'c1'])
    const filtered = applyView(s, view)
    expect(filtered.key_qualifications[0].summary).toEqual({ en: '<p>Master summary.</p>' })
    expect(filtered.key_competencies.map((c) => c.id)).toEqual(['c3', 'c1'])
    expect(s.key_qualifications[0].tag_line).toEqual({ en: 'Cloud architect' })
    for (const out of [buildViewHtml(s, view, 'en'), buildViewText(s, view, 'en')]) {
      expect(out).toContain('Energy cloud architect')
      expect(out).toContain('Master intro.')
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

  it('is inert when the view presents a different profile, and ignores junk', () => {
    const s = store({ profile: variant(), excluded_item_ids: ['kq1'] })
    expect(viewTitle(s, s.views[0], 'en')).toBe('Board member')
    expect(activeVariant(s.views[0], s.key_qualifications[1])).toBeNull()
    expect(normalizeViewProfile(null)).toBeNull()
    expect(normalizeViewProfile({ source_id: 'kq1' })).toBeNull()
    const odd = normalizeViewProfile({ source_id: 'kq1', tag_line: { en: 5, no: 'Arkitekt' }, competency_ids: ['a', 3] })!
    expect(odd.tag_line).toEqual({ no: 'Arkitekt' })
    expect(odd.competency_ids).toEqual(['a'])
    expect(odd.summary).toBeUndefined()
    expect(withViewProfile(master(), 'nonsense')).toEqual(master())
  })
})

describe('a CV with no profile', () => {
  it('keeps the view’s own title and introduction', () => {
    const s = emptyStore()
    s.resume = makeResume({ title: { en: 'Personal title' } })
    s.views = [makeView({ id: 'v1', profile: viewPackage({ tag_line: { en: 'Interim CTO' }, summary_short: { en: 'Here to help.' } }) })]
    expect(viewTitle(s, s.views[0], 'en')).toBe('Interim CTO')
    expect(viewIntroParagraphs(s, s.views[0], 'en')).toEqual(['Here to help.'])
    expect(resolveViewPackage(s, s.views[0]).hasMaster).toBe(false)
    expect(viewTitle(s, makeView(), 'en')).toBe('Personal title')
  })

  it('a view-only package goes quiet once the view presents a profile', () => {
    const s = store({ excluded_item_ids: ['kq2'], profile: viewPackage({ tag_line: { en: 'Orphan' } }) })
    expect(viewTitle(s, s.views[0], 'en')).toBe('Cloud architect')
  })
})

describe('carrying a package back', () => {
  it('promotes it to a new profile, last and excluded from every view', () => {
    const s = store({ profile: variant() })
    const { store: next, profile } = promoteVariant(s, master(), viewVariant(s.views[0])!, 'Equinor bid', 'en')
    expect(next.key_qualifications.at(-1)).toBe(profile)
    expect(profile.tag_line).toEqual({ en: 'Energy cloud architect' })
    expect(profile.summary).toEqual({ en: '<p>Master summary.</p>' })
    expect(profile.label).toEqual({ en: 'Architect — Equinor bid' })
    expect(profile.competency_ids).toEqual(['c3', 'c1'])
    expect(next.views.every((v) => v.excluded_item_ids.includes(profile.id))).toBe(true)
    expect(viewTitle(next, next.views[0], 'en')).toBe('Energy cloud architect')
  })

  it('merges chosen parts into the profile; those parts then follow it', () => {
    const s = store({ profile: variant() })
    const next = mergeIntoMaster(s, 'v1', ['tag_line'])
    expect(next.key_qualifications[0].tag_line).toEqual({ en: 'Energy cloud architect' })
    expect(next.key_qualifications[0].competency_ids).toEqual(['c1', 'c2'])
    const v = viewVariant(next.views[0])!
    expect(v.tag_line).toBeUndefined()
    expect(customizedFields(next.key_qualifications[0], v)).toEqual(['competency_ids'])
    expect(mergeIntoMaster(s, 'v1', [])).toBe(s)
  })

  it('lists the views with a package written against a profile', () => {
    const s = store({ profile: variant() })
    expect(variantsIn(s, 'kq1').map((r) => r.view.id)).toEqual(['v1'])
    expect(variantsIn(s, 'kq2')).toEqual([])
  })
})

describe('an AI draft into a view', () => {
  it('makes the drafted parts the view’s own, creating new competencies in the library', () => {
    const s = store()
    const next = applyDraftToVariant(s, 'v1', {
      key: 'd1', tagLine: 'Grid architect', summary: 'Drafted.', summaryShort: '', rationale: '', evidence: [],
      bundle: [{ id: 'c2', title: 'Comp two', isNew: false }, { title: 'Grid modelling', description: 'x', isNew: true }],
    } as never, 'en', master())
    const v = viewVariant(next.views[0])!
    expect(v.tag_line).toEqual({ en: 'Grid architect' })
    expect(v.summary_short).toBeUndefined()
    expect(v.competency_ids![0]).toBe('c2')
    expect(next.key_competencies).toHaveLength(4)
    expect(next.key_qualifications[0].tag_line).toEqual({ en: 'Cloud architect' })
  })
})

describe('the paged exports', () => {
  it('print the view’s own parts in the PDF too', async () => {
    const { buildPdfDocDefinition } = await import('../../../src/lib/export/pdfExporter')
    const s = store({ profile: overrideField(variant(), master(), 'summary', { en: '<p>Bid summary.</p>' }) })
    const text = JSON.stringify((await buildPdfDocDefinition(s, s.views[0], 'en')).content)
    expect(text).toContain('Energy cloud architect')
    expect(text).toContain('Bid summary.')
    expect(text).toContain('Master intro.')
    expect(text).not.toContain('Master summary.')
  })
})

describe('which profile a view presents (one decision, A1)', () => {
  it('follows the profiles\' own order, not array position — a new profile sorts to the top', () => {
    const s = emptyStore()
    // addItem appends to the array but gives the new item the lowest sort_order.
    s.key_qualifications = [
      makeKQ({ id: 'old', sort_order: 0, summary: { en: '<p>Old.</p>' } }),
      makeKQ({ id: 'new', sort_order: -1, summary: { en: '<p>New.</p>' } }),
    ]
    const view = makeView({ sections: [{ key: 'key_qualifications', detail: 'full', sort_order: 0 }] }) as ResumeView
    expect(selectedViewProfile(s, view)?.id).toBe('new')
    expect(applyView(s, view).key_qualifications.map((k) => k.id)).toEqual(['new'])
    expect(resolveViewPackage(s, view).summary.en).toBe('<p>New.</p>')
  })

  it('is exempt from "Starred items only": the presented profile prints whole', () => {
    const s = store({ starred_only: true })
    s.key_qualifications[0].starred = false
    const view = s.views[0]
    expect(applyView(s, view).key_qualifications.map((k) => k.id)).toEqual(['kq1'])
    const text = buildViewText(s, view, 'en')
    expect(text).toContain('Master summary.')
    expect(text).toContain('Cloud architect')
  })

  it('prints no profile when the section is off, and the title still follows it', () => {
    const s = store({ sections: [{ key: 'key_qualifications', detail: 'off', sort_order: 0 }] })
    const view = s.views[0]
    expect(applyView(s, view).key_qualifications).toEqual([])
    expect(viewTitle(s, view, 'en')).toBe('Cloud architect')
  })
})

describe('the package editing functions, one by one', () => {
  const pkg = (over: Partial<ViewProfile> = {}): ViewProfile => ({
    source_id: 'kq1', copied_at: 't0',
    tag_line: { en: 'Bid title' }, summary: { en: '<p>Bid summary.</p>' },
    base: { tag_line: { en: 'Cloud architect' }, summary: { en: '<p>Master summary.</p>' } },
    ...over,
  })

  it('activeVariant: a package applies to its own master, or as view-only when there is none', () => {
    const v = (profile: unknown) => makeView({ id: 'v', profile } as Partial<ResumeView>) as ResumeView
    expect(activeVariant(v(pkg()), master())).toEqual(pkg())
    expect(activeVariant(v(pkg({ source_id: 'kq2' })), master())).toBeNull()
    expect(activeVariant(v(pkg({ source_id: null })), undefined)?.source_id).toBeNull()
    expect(activeVariant(v(pkg()), undefined)).toBeNull()
    expect(activeVariant(v(undefined), master())).toBeNull()
  })

  it('resetField keeps the other parts and their bases, and never touches the original', () => {
    const before = pkg()
    expect(resetField(before, 'tag_line')).toEqual({
      source_id: 'kq1', copied_at: 't0', summary: { en: '<p>Bid summary.</p>' }, base: { summary: { en: '<p>Master summary.</p>' } },
    })
    expect(before).toEqual(pkg())
  })

  it('copyVariant copies every part and only the bases that exist, sharing nothing', () => {
    const from = pkg({ competency_ids: ['c3'], base: { tag_line: { en: 'Cloud architect' } } })
    const out = copyVariant(from, 't1')
    expect(out).toEqual({ ...from, copied_at: 't1' })
    expect(Object.keys(out.base)).toEqual(['tag_line'])
    out.competency_ids!.push('x')
    out.base.tag_line!.en = 'y'
    expect(from.competency_ids).toEqual(['c3'])
    expect(from.base.tag_line).toEqual({ en: 'Cloud architect' })
  })

  it('masterChanges skips a part with no recorded base; customizedFields skips one that matches the profile', () => {
    const m = makeKQ({ ...master(), tag_line: { en: 'Moved on' } })
    const v = pkg({ summary: { en: '<p>Master summary.</p>' }, competency_ids: ['c1'], base: { tag_line: { en: 'Cloud architect' } } })
    expect(masterChanges(m, v)).toEqual(['tag_line'])
    expect(customizedFields(m, v)).toEqual(['tag_line', 'competency_ids'])
  })

  it('keepMine moves the base for the named parts only, and only for parts the view overrides', () => {
    const m = makeKQ({ ...master(), tag_line: { en: 'Moved on' }, summary: { en: '<p>New.</p>' } })
    const out = keepMine(pkg(), m, ['tag_line', 'summary_short'])
    expect(out.base).toEqual({ tag_line: { en: 'Moved on' }, summary: { en: '<p>Master summary.</p>' } })
    expect(keepMine(pkg(), m).base).toEqual({ tag_line: { en: 'Moved on' }, summary: { en: '<p>New.</p>' } })
  })

  it('rebaseVariant: nothing to carry, the same master, or the parts rewritten against the new one', () => {
    const other = makeKQ({ id: 'kq2', tag_line: { en: 'Board member' }, summary: { en: '<p>Board.</p>' } })
    expect(rebaseVariant(null, other)).toBeUndefined()
    const same = pkg()
    expect(rebaseVariant(same, master())).toBe(same)
    expect(rebaseVariant(pkg(), other)).toEqual({
      ...pkg(), source_id: 'kq2', base: { tag_line: { en: 'Board member' }, summary: { en: '<p>Board.</p>' } },
    })
  })

  it('variantsIn lists packages written against a master, optionally one master\'s', () => {
    const s = store()
    s.views = [
      makeView({ id: 'a', profile: pkg() } as Partial<ResumeView>) as ResumeView,
      makeView({ id: 'b', profile: pkg({ source_id: 'kq2' }) } as Partial<ResumeView>) as ResumeView,
      makeView({ id: 'c', profile: pkg({ source_id: null }) } as Partial<ResumeView>) as ResumeView,
      makeView({ id: 'd' }) as ResumeView,
    ]
    expect(variantsIn(s).map((r) => r.view.id)).toEqual(['a', 'b'])
    expect(variantsIn(s, 'kq2').map((r) => r.view.id)).toEqual(['b'])
    expect(variantsIn({ ...s, views: undefined } as unknown as ResumeStore)).toEqual([])
  })

  it('promoteVariant names the copy after the view in every language, and makes a clean new profile', () => {
    const s = store()
    s.key_qualifications[0] = makeKQ({
      ...master(), label: { en: 'Architect', no: 'Arkitekt', se: '  ' }, sort_order: 4,
      key_points: [{ id: 'kp', text: { en: 'x' } }] as never, starred: true, internal_notes: 'private',
    })
    s.key_qualifications[1] = makeKQ({ ...s.key_qualifications[1], sort_order: 7 })
    const { profile } = promoteVariant(s, s.key_qualifications[0], pkg({ competency_ids: ['c3'] }), '  Equinor bid ', 'en')
    expect(profile.label).toEqual({ en: 'Architect — Equinor bid', no: 'Arkitekt — Equinor bid' })
    expect(profile.tag_line).toEqual({ en: 'Bid title' })
    expect(profile.summary).toEqual({ en: '<p>Bid summary.</p>' })
    expect(profile.summary_short).toEqual({ en: '<p>Master intro.</p>' })
    expect(profile.competency_ids).toEqual(['c3'])
    expect(profile.sort_order).toBe(8)
    expect(profile.key_points).toEqual([])
    expect(profile.starred).toBe(false)
    expect(profile.internal_notes).toBeNull()
    expect(profile.id).not.toBe('kq1')
  })

  it('promoteVariant without a view name or a label, and with no profiles yet', () => {
    const s = { ...store(), key_qualifications: [] }
    const m = makeKQ({ ...master(), label: { en: ' ' } })
    const { profile } = promoteVariant(s, m, pkg(), '   ', 'no')
    expect(profile.label).toEqual({ no: 'Variant' })
    expect(profile.sort_order).toBe(0)
  })

  it('promoteVariant copies the parts, so the view and the new profile never share one', () => {
    const v = pkg({ competency_ids: ['c3'] })
    const { profile } = promoteVariant(store(), master(), v, 'Bid', 'en')
    profile.competency_ids.push('x')
    profile.tag_line.en = 'changed'
    ;(profile.summary as Record<string, string>).en = 'changed'
    expect(v.competency_ids).toEqual(['c3'])
    expect(v.tag_line).toEqual({ en: 'Bid title' })
    expect(v.summary).toEqual({ en: '<p>Bid summary.</p>' })
  })
})
