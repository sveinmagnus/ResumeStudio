/**
 * @vitest-environment jsdom
 */
// What a VIEW gives out about the person — contact details, referees, client
// names — must be the same in every format it exports, including the two
// interchange formats and the cover-letter prompt, which nobody sees rendered.
import { describe, it, expect } from 'vitest'
import { buildJsonResume } from '../../../src/lib/export/exporterJsonResume'
import { exportEuropassXml } from '../../../src/lib/export/exporterEuropass'
import { buildCoverLetterPrompt, resolveLetterParts } from '../../../src/lib/export/coverLetter'
import { buildViewText } from '../../../src/lib/export/viewText'
import { buildViewHtml } from '../../../src/lib/export/viewHtml'
import { applyView } from '../../../src/lib/views/viewFilter'
import { buildViewSections } from '../../../src/lib/views/viewSectionPlan'
import { defaultHeaderFields, DEFAULT_VIEW_HEADER, viewContactValue } from '../../../src/lib/views/viewHeader'
import {
  emptyStore, makeResume, makeView, makeProject, makeReference, makeSpokenLanguage, makeCoverLetter,
} from '../../fixtures'
import type { ResumeStore, ResumeView, HeaderFieldKey } from '../../../shared/types'

const PRIVATE = 'private@home.example'
const AGENCY = 'cv@agency.example'

function store(): ResumeStore {
  return {
    ...emptyStore(),
    resume: makeResume({ full_name: 'Kari Nordmann', email: PRIVATE, phone: '+47 900 00 000', nationality: { en: 'Norwegian' } }),
  }
}

function header(patch: { hide?: HeaderFieldKey[]; email_override?: string }) {
  return {
    ...DEFAULT_VIEW_HEADER,
    fields: defaultHeaderFields().map((f) => ({ ...f, show: !(patch.hide ?? []).includes(f.key) })),
    email_override: patch.email_override ?? null,
  }
}

describe('viewContactValue', () => {
  it('is the override when the view sets one, nothing when the header hides the field', () => {
    const s = store()
    expect(viewContactValue(s, makeView({ header: header({}) }), 'email', 'en')).toBe(PRIVATE)
    expect(viewContactValue(s, makeView({ header: header({ email_override: AGENCY }) }), 'email', 'en')).toBe(AGENCY)
    expect(viewContactValue(s, makeView({ header: header({ hide: ['email'] }) }), 'email', 'en')).toBe('')
  })
})

describe('interchange exports follow the view header (E2)', () => {
  const agency = (): ResumeView => makeView({ sections: buildViewSections(), header: header({ email_override: AGENCY, hide: ['phone', 'nationality'] }) })

  it('JSON Resume carries the view\'s email, never the private one, and no hidden phone', () => {
    const basics = buildJsonResume(store(), agency(), 'en').basics as Record<string, unknown>
    expect(basics.email).toBe(AGENCY)
    expect(JSON.stringify(basics)).not.toContain(PRIVATE)
    expect(basics.phone).toBeUndefined()
  })

  it('Europass carries the view\'s email, never the private one, and no hidden phone or nationality', () => {
    const xml = exportEuropassXml(store(), agency(), 'en')
    expect(xml).toContain(AGENCY)
    expect(xml).not.toContain(PRIVATE)
    expect(xml).not.toContain('+47 900 00 000')
    expect(xml).not.toContain('Norwegian')
  })

  it('a letter linked to the view uses its contact details in the letterhead', () => {
    const s = store()
    const view = agency()
    s.views = [view]
    const parts = resolveLetterParts(s, makeCoverLetter({ view_id: view.id }), 'en')
    expect(parts.senderContact).toContain(AGENCY)
    expect(parts.senderContact.join(' ')).not.toContain(PRIVATE)
    expect(parts.senderContact.join(' ')).not.toContain('+47')
  })
})

describe('the header Languages line follows the view (E2)', () => {
  it('leaves out a language the view excludes, in every render path', () => {
    const s = store()
    s.spoken_languages = [
      makeSpokenLanguage({ id: 'l1', name: { en: 'English' }, level: { en: 'Fluent' }, sort_order: 0 }),
      makeSpokenLanguage({ id: 'l2', name: { en: 'Klingon' }, level: { en: 'Basic' }, sort_order: 1 }),
    ]
    const view = makeView({ excluded_item_ids: ['l2'] })
    expect(buildViewText(s, view, 'en')).toContain('English')
    expect(buildViewText(s, view, 'en')).not.toContain('Klingon')
    expect(buildViewHtml(s, view, 'en')).not.toContain('Klingon')
  })
})

describe('anonymised views (E2)', () => {
  it('redact a referee\'s employer and contact details along with the name', () => {
    const s = store()
    s.references = [makeReference({
      name: 'Ola Hansen', company: 'Equinor', email: 'ola@equinor.example', phone: '+47 111', linkedin_url: 'https://linkedin.com/in/ola',
    })]
    const view = makeView({ sections: buildViewSections(), force_anonymized: true })
    const [ref] = applyView(s, view).references
    expect(ref).toMatchObject({ name: 'O. H.', company: null, email: null, phone: null, linkedin_url: null })
    const text = buildViewText(s, view, 'en')
    for (const leak of ['Ola Hansen', 'Equinor', 'ola@equinor.example', '+47 111']) expect(text).not.toContain(leak)
  })

  it('draft the cover letter from the aliases, not the real client names', () => {
    const s = store()
    s.projects = [
      makeProject({ id: 'p1', customer: { en: 'SecretBank' }, customer_anonymized: { en: 'A Nordic bank' } }),
      makeProject({ id: 'p2', customer: { en: 'HiddenCorp' }, description: { en: 'Platform rebuild' } }),
    ]
    const view = makeView({ id: 'v1', sections: buildViewSections(), force_anonymized: true })
    s.views = [view]
    const prompt = buildCoverLetterPrompt(s, makeCoverLetter({ view_id: 'v1', posting: 'x' }), 'en')
    expect(prompt).toContain('A Nordic bank')
    expect(prompt).not.toContain('SecretBank')
    expect(prompt).not.toContain('HiddenCorp')
  })
})
