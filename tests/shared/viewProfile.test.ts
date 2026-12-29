/**
 * The view package applier every export and the MCP view scope read through.
 *
 * A wrong answer here shows a view's title or introduction on a profile it was
 * never written for, or hands an agent's override the wrong `base` so a later
 * master change is applied silently. The view-editor flows are covered in
 * tests/lib/views/viewProfile.test.ts; this suite pins the shared functions
 * directly, including the ones only the server calls (`overridePart`).
 */

import { describe, it, expect } from 'vitest'
import {
  normalizeViewProfile, withViewProfile, selectedMasterOf, resolveViewPackage,
  overridePart, overriddenKeys, profileFieldsOf, sameParts, hasPart, liftLegacyViewFields,
} from '../../shared/viewProfile'
import { plainToRich } from '../../shared/plainText'

type Rec = Record<string, unknown>

const master = (id: string, over: Rec = {}): Rec => ({
  id,
  tag_line: { en: `${id} title` },
  summary: { en: `<p>${id} description</p>` },
  summary_short: { en: `<p>${id} intro</p>` },
  competency_ids: ['k1', 'k2'],
  ...over,
})

describe('normalizeViewProfile — a stored package is untrusted', () => {
  it('keeps only the parts present, as own string values', () => {
    const p = normalizeViewProfile({
      source_id: 'm1', copied_at: '2026-01-01',
      tag_line: { en: 'T', no: 3, ['__proto__']: 'x' },
      summary: 'not a map',
      competency_ids: ['a', 2, 'b'],
      base: { tag_line: { en: 'old' }, summary: [] },
    })
    expect(p).toEqual({
      source_id: 'm1', copied_at: '2026-01-01',
      tag_line: { en: 'T' }, competency_ids: ['a', 'b'],
      base: { tag_line: { en: 'old' } },
    })
  })

  it('keeps an empty part: an empty override means "none here"', () => {
    expect(normalizeViewProfile({ source_id: 'm1', summary_short: {} })?.summary_short).toEqual({})
  })

  it('reads a missing, empty or non-text source as a view-only package', () => {
    for (const source_id of [undefined, '', 7, null]) {
      expect(normalizeViewProfile({ source_id, tag_line: { en: 'T' } })?.source_id).toBeNull()
    }
  })

  it('defaults copied_at and base', () => {
    const p = normalizeViewProfile({ source_id: 'm1', tag_line: {}, copied_at: 5, base: 'x' })
    expect(p?.copied_at).toBe('')
    expect(p?.base).toEqual({})
  })

  it('is null when it holds no part, or is not a record', () => {
    expect(normalizeViewProfile({ source_id: 'm1', base: { tag_line: { en: 'x' } } })).toBeNull()
    expect(normalizeViewProfile(null)).toBeNull()
    expect(normalizeViewProfile(['tag_line'])).toBeNull()
  })
})

describe('withViewProfile — overrides apply only to their own master', () => {
  it('lays the view\'s parts over the master and keeps everything else', () => {
    const m: Rec = { ...master('m1'), disabled: false, label: 'L' }
    const out = withViewProfile(m, { source_id: 'm1', tag_line: { en: 'Mine' }, summary_short: {} }) as Rec
    expect(out.tag_line).toEqual({ en: 'Mine' })
    expect(out.summary_short).toEqual({})
    expect(out.summary).toEqual(m.summary)
    expect(out.label).toBe('L')
  })

  it('is inert on another master, and for a view-only package', () => {
    const m = master('m1')
    expect(withViewProfile(m, { source_id: 'm2', tag_line: { en: 'Other' } })).toBe(m)
    expect(withViewProfile(m, { source_id: null, tag_line: { en: 'Own' } })).toBe(m)
    expect(withViewProfile(m, undefined)).toBe(m)
  })

  it('copies the override, so editing the result cannot reach the stored view', () => {
    const profile = { source_id: 'm1', tag_line: { en: 'Mine' }, competency_ids: ['k9'] }
    const out = withViewProfile(master('m1'), profile) as { tag_line: Rec; competency_ids: string[] }
    out.tag_line.en = 'changed'
    out.competency_ids.push('k10')
    expect(profile.tag_line.en).toBe('Mine')
    expect(profile.competency_ids).toEqual(['k9'])
  })
})

describe('selectedMasterOf', () => {
  it('is the first profile neither disabled nor excluded, comparing ids as text', () => {
    const ps = [{ id: 1, disabled: true }, { id: 2 }, { id: 3 }]
    expect(selectedMasterOf(ps, [])).toEqual({ id: 2 })
    expect(selectedMasterOf(ps, ['2'])).toEqual({ id: 3 })
    expect(selectedMasterOf(ps, [2, 3])).toBeUndefined()
    expect(selectedMasterOf(undefined, undefined)).toBeUndefined()
  })

  it('treats only disabled === true as disabled', () => {
    expect(selectedMasterOf([{ id: 'a', disabled: 'yes' }], [])).toEqual({ id: 'a', disabled: 'yes' })
  })
})

describe('resolveViewPackage', () => {
  it('resolves the presented master with the view\'s overrides', () => {
    const data = { key_qualifications: ['junk', master('m0', { disabled: true }), master('m1')] }
    const pkg = resolveViewPackage(data, { profile: { source_id: 'm1', tag_line: { en: 'Mine' } } })
    expect(pkg).toEqual({
      tag_line: { en: 'Mine' }, summary: { en: '<p>m1 description</p>' },
      summary_short: { en: '<p>m1 intro</p>' }, competency_ids: ['k1', 'k2'], hasMaster: true,
    })
  })

  it('honours the view\'s exclusions when picking the master', () => {
    const data = { key_qualifications: [master('m1'), master('m2')] }
    expect(resolveViewPackage(data, { excluded_item_ids: ['m1'] }).tag_line).toEqual({ en: 'm2 title' })
  })

  it('uses a view-only package when no master is presented, and nothing else', () => {
    const data = { key_qualifications: [master('m1')] }
    const own = { source_id: null, tag_line: { en: 'Own' }, summary_short: { en: '<p>Hi</p>' }, competency_ids: ['k5'] }
    expect(resolveViewPackage(data, { excluded_item_ids: ['m1'], profile: own })).toEqual({
      tag_line: { en: 'Own' }, summary: {}, summary_short: { en: '<p>Hi</p>' }, competency_ids: ['k5'], hasMaster: false,
    })
    const stray = { source_id: 'm1', tag_line: { en: 'Stray' } }
    expect(resolveViewPackage(data, { excluded_item_ids: ['m1'], profile: stray })).toEqual({
      tag_line: {}, summary: {}, summary_short: {}, competency_ids: [], hasMaster: false,
    })
  })

  it('copies the view-only package rather than sharing it', () => {
    const own = { source_id: null, competency_ids: ['k5'], tag_line: { en: 'Own' } }
    const pkg = resolveViewPackage({}, { profile: own })
    pkg.competency_ids.push('x')
    pkg.tag_line.en = 'y'
    expect(own).toEqual({ source_id: null, competency_ids: ['k5'], tag_line: { en: 'Own' } })
  })
})

describe('overridePart — how an agent\'s override records what it replaced', () => {
  const NOW = '2026-12-20T00:00:00.000Z'
  const data = { key_qualifications: [master('m1')] }

  it('starts a package on the presented master, with that master\'s text as the base', () => {
    expect(overridePart(data, {}, 'tag_line', { en: 'New' }, NOW)).toEqual({
      source_id: 'm1', copied_at: NOW, tag_line: { en: 'New' }, base: { tag_line: { en: 'm1 title' } },
    })
  })

  it('adds to a package already on this master, keeping its parts, copy time and bases', () => {
    const view = { profile: { source_id: 'm1', copied_at: 'then', tag_line: { en: 'Mine' }, base: { tag_line: { en: 'old title' } } } }
    const out = overridePart(data, view, 'competency_ids', ['k2'], NOW)
    expect(out).toEqual({
      source_id: 'm1', copied_at: 'then', tag_line: { en: 'Mine' }, competency_ids: ['k2'],
      base: { tag_line: { en: 'old title' }, competency_ids: ['k1', 'k2'] },
    })
  })

  it('does not move the base of a part already overridden', () => {
    const view = { profile: { source_id: 'm1', tag_line: { en: 'Mine' }, base: { tag_line: { en: 'what it said then' } } } }
    expect(overridePart(data, view, 'tag_line', { en: 'Again' }, NOW).base).toEqual({ tag_line: { en: 'what it said then' } })
  })

  it('starts over when the stored package belongs to another master', () => {
    const view = { profile: { source_id: 'm9', summary: { en: 'theirs' } } }
    const out = overridePart(data, view, 'tag_line', { en: 'New' }, NOW)
    expect(hasPart(out, 'summary')).toBe(false)
    expect(out.source_id).toBe('m1')
  })

  it('writes a view-only package, with no base, when the view presents no master', () => {
    expect(overridePart(data, { excluded_item_ids: ['m1'] }, 'summary_short', { en: '<p>Hi</p>' }, NOW)).toEqual({
      source_id: null, copied_at: NOW, summary_short: { en: '<p>Hi</p>' }, base: {},
    })
  })
})

describe('overriddenKeys / profileFieldsOf', () => {
  it('lists the overridden parts in package order', () => {
    expect(overriddenKeys({ competency_ids: [], tag_line: {}, source_id: null, copied_at: '', base: {} })).toEqual(['tag_line', 'competency_ids'])
  })

  it('reads a missing or malformed part as empty', () => {
    expect(profileFieldsOf({ tag_line: 'x', competency_ids: 'k1' })).toEqual({ tag_line: {}, summary: {}, summary_short: {}, competency_ids: [] })
  })
})

describe('plainToRich', () => {
  it('makes every line a paragraph, trimmed and escaped, whatever the line ending', () => {
    expect(plainToRich('  One &\r\nTwo <b>\rThree\n\n')).toBe('<p>One &amp;</p><p>Two &lt;b&gt;</p><p>Three</p>')
    expect(plainToRich('   ')).toBe('')
  })
})

describe('sameParts', () => {
  it('compares id lists in order', () => {
    expect(sameParts(['a', 'b'], ['a', 'b'])).toBe(true)
    expect(sameParts(['a', 'b'], ['b', 'a'])).toBe(false)
    expect(sameParts(['a'], ['a', 'b'])).toBe(false)
    expect(sameParts(['a'], { en: 'a' })).toBe(false)
    expect(sameParts({ en: 'a' }, ['a'])).toBe(false)
  })

  it('compares text per locale ignoring outer whitespace, a missing locale reading empty', () => {
    expect(sameParts({ en: ' a ' }, { en: 'a' })).toBe(true)
    expect(sameParts({ en: 'a' }, { en: ' a\n' })).toBe(true)
    expect(sameParts({ en: 'a', no: '' }, { en: 'a' })).toBe(true)
    expect(sameParts({ en: 'a', no: 'b' }, { en: 'a' })).toBe(false)
    expect(sameParts({ en: 'a' }, { en: 'b' })).toBe(false)
  })
})

describe('liftLegacyViewFields — the old per-view introduction', () => {
  const data = { key_qualifications: [master('m1')] }

  it('an introduction of markup and non-breaking spaces alone is no introduction', () => {
    const view = { id: 'v', introduction: { en: '<p>&nbsp;</p>', no: ' &#160; ' }, sections: [] }
    const out = liftLegacyViewFields(view, data) as Rec
    expect(out.introduction).toBeUndefined()
    // The short summary was never printed, so it stays unprinted: an explicit empty override.
    expect((out.profile as Rec).summary_short).toEqual({})
  })

  it('a real introduction becomes the package introduction, as paragraphs', () => {
    const view = { id: 'v', introduction: { en: 'Hello\nthere', no: '<b></b>' }, sections: [] }
    const out = liftLegacyViewFields(view, data) as Rec
    expect((out.profile as Rec).summary_short).toEqual({ en: plainToRich('Hello\nthere') })
  })

  it('in Summary mode, joins the introduction and the short summary in reading order, per language', () => {
    const view = {
      id: 'v', introduction: { en: 'Lead' },
      sections: [{ key: 'key_qualifications', detail: 'summary' }],
    }
    const out = liftLegacyViewFields(view, { key_qualifications: [master('m1', { summary_short: { en: '<p>Short</p>', no: '<p>Kort</p>' } })] }) as Rec
    expect((out.profile as Rec).summary_short).toEqual({ en: `${plainToRich('Lead')}<p>Short</p>`, no: '<p>Kort</p>' })
    expect((out.sections as Rec[])[0].detail).toBe('off')
  })

  it('keeps the section on in Summary mode when it showed its tag line too', () => {
    const view = {
      id: 'v', introduction: { en: '' },
      sections: [{ key: 'key_qualifications', detail: 'summary', style: { kq_show_tagline: true } }, { key: 'projects' }],
    }
    const out = liftLegacyViewFields(view, data) as Rec
    expect((out.sections as Rec[]).map((s) => s.detail)).toEqual(['summary', undefined])
  })
})

describe('liftLegacyViewFields — an override that says what the master says', () => {
  const m = master('m1')
  const pkg = (part: Rec, base: Rec) => ({ source_id: 'm1', copied_at: '2026-01-01T00:00:00Z', base, ...part })

  it('is dropped when the base agrees too, so the part follows the master again', () => {
    const view = { id: 'v', introduction: {}, profile: pkg({ tag_line: { en: 'm1 title' } }, { tag_line: { en: 'm1 title' } }) }
    const out = liftLegacyViewFields(view, { key_qualifications: [m] }) as Rec
    expect(out.profile === undefined || !hasPart(out.profile as Rec, 'tag_line')).toBe(true)
  })

  it('is dropped when it has no base at all', () => {
    const view = { id: 'v', introduction: {}, profile: pkg({ tag_line: { en: 'm1 title' } }, {}) }
    const out = liftLegacyViewFields(view, { key_qualifications: [m] }) as Rec
    expect(out.profile === undefined || !hasPart(out.profile as Rec, 'tag_line')).toBe(true)
  })

  it('is kept when its base differs: the master changed under it and a person must see that', () => {
    const view = { id: 'v', introduction: {}, profile: pkg({ tag_line: { en: 'm1 title' } }, { tag_line: { en: 'older title' } }) }
    const out = liftLegacyViewFields(view, { key_qualifications: [m] }) as Rec
    expect((out.profile as Rec).tag_line).toEqual({ en: 'm1 title' })
    expect(((out.profile as Rec).base as Rec).tag_line).toEqual({ en: 'older title' })
  })

  it('an override that differs from the master is kept with its base', () => {
    const view = { id: 'v', introduction: {}, profile: pkg({ tag_line: { en: 'Mine' } }, { tag_line: { en: 'm1 title' } }) }
    const out = liftLegacyViewFields(view, { key_qualifications: [m] }) as Rec
    expect((out.profile as Rec).tag_line).toEqual({ en: 'Mine' })
  })

  it('an inert copy of another master stays as it was when the lift has nothing to say', () => {
    const other = { source_id: 'gone', copied_at: '2026-01-01T00:00:00Z', base: {}, tag_line: { en: 'm1 title' } }
    const view = { id: 'v', introduction: {}, profile: other }
    const out = liftLegacyViewFields(view, { key_qualifications: [master('m1', { summary_short: {} })] }) as Rec
    expect(out.profile).toEqual(other)
  })

  it('an inert copy gives way when the lift has something to say', () => {
    const other = { source_id: 'gone', copied_at: '2026-01-01T00:00:00Z', base: {}, tag_line: { en: 'x' } }
    const view = { id: 'v', introduction: { en: 'Hi' }, profile: other }
    const out = liftLegacyViewFields(view, { key_qualifications: [m] }) as Rec
    expect(out.profile).toMatchObject({ source_id: 'm1', summary_short: { en: plainToRich('Hi') } })
    expect(hasPart(out.profile as Rec, 'tag_line')).toBe(false)
  })
})

describe('a stored package or list of the wrong type', () => {
  it('a competency list that is not a list is no override, not an empty bundle', () => {
    expect(normalizeViewProfile({ source_id: 'm1', competency_ids: 'k1' })).toBeNull()
    const out = withViewProfile(master('m1'), { source_id: 'm1', tag_line: { en: 'Mine' }, competency_ids: 'k1' })
    expect(out.competency_ids).toEqual(['k1', 'k2'])
  })

  it('a profile with no usable sort_order sorts as 0', () => {
    for (const sort_order of [undefined, '-5', Number.NaN]) {
      expect(selectedMasterOf([{ id: 'odd', sort_order }, { id: 'top', sort_order: -1 }], [])?.id, String(sort_order)).toBe('top')
      expect(selectedMasterOf([{ id: 'odd', sort_order }, { id: 'below', sort_order: 1 }], [])?.id, String(sort_order)).toBe('odd')
    }
  })

  it('presents no master when the resume has no profile list', () => {
    const own = { source_id: null, tag_line: { en: 'Own' }, summary: { en: '<p>Mine</p>' } }
    for (const data of [{}, { key_qualifications: 'junk' }]) {
      expect(resolveViewPackage(data, { profile: own })).toEqual({
        tag_line: { en: 'Own' }, summary: { en: '<p>Mine</p>' }, summary_short: {}, competency_ids: [], hasMaster: false,
      })
      expect(overridePart(data, {}, 'tag_line', { en: 'T' }, 'now')).toEqual({
        source_id: null, copied_at: 'now', tag_line: { en: 'T' }, base: {},
      })
    }
  })

  it('steps over junk among the profiles', () => {
    const data = { key_qualifications: [null, 'junk', master('m1')] }
    expect(overridePart(data, {}, 'tag_line', { en: 'T' }, 'now').source_id).toBe('m1')
  })
})

describe('sameParts — the two sides are read alike', () => {
  it('counts a locale only the second side has, unless it is blank', () => {
    expect(sameParts({ en: 'a' }, { en: 'a', no: 'b' })).toBe(false)
    expect(sameParts({ en: 'a' }, { en: 'a', no: ' ' })).toBe(true)
  })

  it('compares ids exactly, and never takes an empty list for an empty text', () => {
    expect(sameParts(['a'], ['a '])).toBe(false)
    expect(sameParts([], {})).toBe(false)
  })
})

describe('liftLegacyViewFields — what it must leave alone', () => {
  const kq = (over: Rec = {}) => ({ key: 'key_qualifications', detail: 'summary', ...over })

  it('keeps every other header setting, and adds no header to a view without one', () => {
    const header = { title_override: { en: 'Board member' }, show_photo: false, fields: ['email'] }
    const out = liftLegacyViewFields({ id: 'v', header, sections: [] }, { key_qualifications: [master('m1')] }) as Rec
    expect(out.header).toEqual({ show_photo: false, fields: ['email'] })
    expect((out.profile as Rec).tag_line).toEqual({ en: 'Board member' })
    expect(header.title_override).toEqual({ en: 'Board member' })
    expect(hasPart(liftLegacyViewFields({ id: 'v', introduction: {} } as Rec, {}), 'header')).toBe(false)
  })

  it('switches off the profile section only', () => {
    const view = { id: 'v', introduction: { en: 'Hi' }, sections: [{ key: 'projects', detail: 'summary' }, kq(), { key: 'courses', detail: 'full' }] }
    const out = liftLegacyViewFields(view, { key_qualifications: [master('m1')] }) as Rec
    expect((out.sections as Rec[]).map((s) => s.detail)).toEqual(['summary', 'off', 'full'])
  })

  it('reads Summary mode off the profile section, not off whichever comes first', () => {
    const view = { id: 'v', introduction: { en: 'Hi' }, sections: [{ key: 'projects', detail: 'summary' }, kq({ detail: 'full' })] }
    const out = liftLegacyViewFields(view, { key_qualifications: [master('m1')] }) as Rec
    expect((out.sections as Rec[]).map((s) => s.detail)).toEqual(['summary', 'full'])
    expect((out.profile as Rec).summary_short).toEqual({ en: plainToRich('Hi') })
  })

  it('joins only what says something: no blank short summary, no language with neither', () => {
    const data = { key_qualifications: [master('m1', { summary_short: { en: '<p>&nbsp;</p>', no: '' } })] }
    const out = liftLegacyViewFields({ id: 'v', introduction: { en: 'Lead' }, sections: [kq()] }, data) as Rec
    expect((out.profile as Rec).summary_short).toEqual({ en: plainToRich('Lead') })
  })

  it('drops a package whose every part said what the profile says', () => {
    const profile = { source_id: 'm1', copied_at: 't', tag_line: { en: 'm1 title' }, base: {} }
    const data = { key_qualifications: [master('m1', { summary_short: {} })] }
    expect(hasPart(liftLegacyViewFields({ id: 'v', introduction: {}, profile } as Rec, data), 'profile')).toBe(false)
  })

  it('survives junk among the profiles and the sections, and a resume with no profiles', () => {
    const view = { id: 'v', introduction: { en: 'Hi' }, sections: [null, 'junk', kq()] }
    const out = liftLegacyViewFields(view, { key_qualifications: [null, master('m1')] }) as Rec
    expect((out.profile as Rec).source_id).toBe('m1')
    expect(out.sections).toEqual([{ ...kq(), detail: 'off' }])
    expect((liftLegacyViewFields(view, {}) as Rec).profile).toMatchObject({ source_id: null, summary_short: { en: plainToRich('Hi') } })
  })
})
