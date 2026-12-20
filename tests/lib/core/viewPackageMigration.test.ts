// @vitest-environment jsdom
/**
 * Shape v15: a view's old title override and introduction join its profile
 * package. Each case pins that the view keeps printing what it printed — the
 * migration is only worth its risk if nobody's exports change under them.
 */
import { describe, it, expect } from 'vitest'
import { migrateStore, CURRENT_SHAPE_VERSION } from '../../../shared/migrate'
import { viewIntroParagraphs, viewTitle } from '../../../src/lib/views/viewFilter'
import { buildViewHtml } from '../../../src/lib/export/viewHtml'
import { liftLegacyViewFields } from '../../../shared/viewProfile'
import { scopeToView } from '../../../server/mcp/viewScope'
import { createResumeDb, SYSTEM_VIEWER } from '../../../server/persistence/db'
import { emptyStore, makeKQ, makeResume, makeView } from '../../fixtures'
import type { ResumeStore, ResumeView } from '../../../shared/types'

type Rec = Record<string, unknown>

const profile = (over: Rec = {}) => makeKQ({
  id: 'kq1', tag_line: { en: 'Cloud architect' }, summary: { en: '<p>Long text.</p>' },
  summary_short: { en: '<p>Short text.</p>' }, ...over,
})

/** A v14 store with one view carrying the legacy fields. */
function legacy(view: Rec, opts: { profiles?: ReturnType<typeof makeKQ>[] } = {}): ResumeStore {
  const s = emptyStore()
  s.shape_version = 14
  s.resume = makeResume({ title: { en: 'Personal title' } })
  s.key_qualifications = opts.profiles ?? [profile()]
  s.views = [{ ...makeView({ id: 'v1', sections: [{ key: 'key_qualifications', detail: 'full', sort_order: 0 }] }), ...view } as unknown as ResumeView]
  return s
}

const migrated = (s: ResumeStore) => {
  const m = migrateStore(s)
  return { m, view: m.views[0], raw: m.views[0] as unknown as Rec }
}

describe('shape v15 — title and introduction join the profile package', () => {
  it('stamps the store and removes both legacy fields', () => {
    const { m, raw } = migrated(legacy({ introduction: { en: 'Hello.' }, header: { ...makeView().header, title_override: { en: 'Board member' } } }))
    expect(m.shape_version).toBe(CURRENT_SHAPE_VERSION)
    expect(raw.introduction).toBeUndefined()
    expect((raw.header as Rec).title_override).toBeUndefined()
  })

  it('a title override becomes the view’s own title, and keeps winning', () => {
    const { m, view } = migrated(legacy({ header: { ...makeView().header, title_override: { en: 'Board member' } } }))
    expect(viewTitle(m, view, 'en')).toBe('Board member')
    expect(view.profile?.source_id).toBe('kq1')
    expect(view.profile?.base.tag_line).toEqual({ en: 'Cloud architect' })
  })

  it('an introduction becomes the view’s own introduction (Full mode: the short summary was never shown)', () => {
    const { m, view } = migrated(legacy({ introduction: { en: 'Line one.\nLine two.' } }))
    expect(viewIntroParagraphs(m, view, 'en')).toEqual(['Line one.', 'Line two.'])
    expect(view.profile?.summary_short).toEqual({ en: '<p>Line one.</p><p>Line two.</p>' })
  })

  it('no introduction in Full mode: the short summary it never printed stays out', () => {
    const { m, view } = migrated(legacy({ introduction: {} }))
    expect(viewIntroParagraphs(m, view, 'en')).toEqual([])
    expect(view.profile?.summary_short).toEqual({})
  })

  it('Summary mode with an introduction: both are kept, in reading order, and the section goes off', () => {
    const { m, view } = migrated(legacy({
      introduction: { en: 'Opening.' },
      sections: [{ key: 'key_qualifications', detail: 'summary', sort_order: 0 }],
    }))
    expect(viewIntroParagraphs(m, view, 'en')).toEqual(['Opening.', 'Short text.'])
    expect(view.sections[0].detail).toBe('off')
    const html = buildViewHtml(m, view, 'en')
    expect(html).toContain('Short text.')
    expect(html).not.toContain('Long text.')
  })

  it('Summary mode without an introduction: the introduction follows the profile', () => {
    const { m, view } = migrated(legacy({ introduction: {}, sections: [{ key: 'key_qualifications', detail: 'summary', sort_order: 0 }] }))
    expect(view.profile).toBeUndefined()
    expect(viewIntroParagraphs(m, view, 'en')).toEqual(['Short text.'])
    expect(view.sections[0].detail).toBe('off')
  })

  it('Summary mode that also showed its tag line keeps the section on', () => {
    const { view } = migrated(legacy({
      introduction: {},
      sections: [{ key: 'key_qualifications', detail: 'summary', sort_order: 0, style: { kq_show_tagline: true } }],
    }))
    expect(view.sections[0].detail).toBe('summary')
  })

  it('an old full copy that was never edited follows the profile again; an edited part stays', () => {
    const p = profile()
    const copy = {
      source_id: 'kq1', copied_at: 'T',
      tag_line: { en: 'Edited title' }, summary: p.summary, summary_short: p.summary_short, competency_ids: p.competency_ids,
      base: { tag_line: p.tag_line, summary: p.summary, summary_short: p.summary_short, competency_ids: p.competency_ids },
    }
    const { view } = migrated(legacy({ introduction: {}, sections: [{ key: 'key_qualifications', detail: 'summary', sort_order: 0 }], profile: copy }))
    expect(Object.keys(view.profile!).sort()).toEqual(['base', 'copied_at', 'source_id', 'tag_line'])
  })

  it('a CV with no profile gets a view-only package', () => {
    const { m, view } = migrated(legacy(
      { introduction: { en: 'Hi.' }, header: { ...makeView().header, title_override: { en: 'Interim CTO' } } },
      { profiles: [] },
    ))
    expect(view.profile?.source_id).toBeNull()
    expect(viewTitle(m, view, 'en')).toBe('Interim CTO')
    expect(viewIntroParagraphs(m, view, 'en')).toEqual(['Hi.'])
  })

  it('a view with nothing to lift is left as it was', () => {
    const v = { id: 'v', sections: [] } as Rec
    expect(liftLegacyViewFields(v, { key_qualifications: [] })).toBe(v)
  })

  it('escapes markup in a plain introduction as it lifts it', () => {
    const { view } = migrated(legacy({ introduction: { en: '<script>x</script>' } }))
    expect(view.profile?.summary_short?.en).toBe('<p>&lt;script&gt;x&lt;/script&gt;</p>')
  })

  it('a server read of an unmigrated resume sees the lifted package', () => {
    const s = legacy({ header: { ...makeView().header, title_override: { en: 'Board member' } } })
    // Stored in the old shape, as a resume no browser has opened since v15 is;
    // the MCP tools read through getResume, which migrates.
    const db = createResumeDb(':memory:')
    const meta = db.createResume(SYSTEM_VIEWER, { name: 'Old', data: s })
    const read = db.getResume(SYSTEM_VIEWER, meta.id)!
    expect(read.data.shape_version).toBe(CURRENT_SHAPE_VERSION)
    const scoped = scopeToView(read.data, 'v1')!
    const view = (scoped.views as Rec[])[0]
    expect((view.profile as Rec).tag_line).toEqual({ en: 'Board member' })
  })
})
