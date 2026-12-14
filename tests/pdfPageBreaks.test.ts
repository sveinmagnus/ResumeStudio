/**
 * The spill fit against REAL pdfmake pagination — the hook it relies on
 * (`pageBreakBefore`, called with each node's page) is pdfmake behaviour a
 * stub cannot vouch for. The scenario is sized so the projects run a few
 * lines onto page three before Education's forced break.
 */
import { describe, it, expect } from 'vitest'
import { fitPdfLayout, buildPdfDocDefinition } from '../src/lib/export/pdfExporter'
import { emptyStore, makeResume, makeProject, makeEducation, makeView } from './fixtures'
import type { ResumeStore, ResumeView } from '../shared/types'

function store(projects: number): ResumeStore {
  const s = { ...emptyStore(), resume: makeResume({ full_name: 'Ada Lovelace' }) }
  s.projects = Array.from({ length: projects }, (_, i) => makeProject({
    id: `p${i}`, sort_order: i, customer: { en: `Client ${i}` },
    description: { en: `<p>${'Lorem ipsum dolor sit amet. '.repeat(12)}</p>` },
  }))
  s.educations = [makeEducation({ id: 'e1' })]
  return s
}

const view = (eduStyle: Record<string, unknown>): ResumeView => makeView({
  sections: [
    { key: 'projects', detail: 'full', sort_order: 0 },
    { key: 'educations', detail: 'full', sort_order: 1, style: eduStyle },
  ],
}) as ResumeView

describe('page breaks and the spill fit (real pdfmake)', () => {
  it('pulls a short spill back so the break does not cost a page', async () => {
    const off = await fitPdfLayout(store(8), view({ page_break_before: true, spill_fit: false }), 'en')
    const on = await fitPdfLayout(store(8), view({ page_break_before: true }), 'en')
    expect(off.fit).toEqual({})
    expect(on.fit.projects).toBeGreaterThan(0)
    expect(on.pages).toBe(off.pages - 1)
  }, 60000)

  it('starts the section on a new page', async () => {
    const plain = await fitPdfLayout(store(4), view({}), 'en')
    const broken = await fitPdfLayout(store(4), view({ page_break_before: true, spill_fit: false }), 'en')
    expect(broken.pages).toBe(plain.pages + 1)
  }, 60000)

  it('leaves a document without breaks exactly as it was built before', async () => {
    const def = await buildPdfDocDefinition(store(4), view({}), 'en')
    expect(def.pageBreakBefore).toBeUndefined()
    expect(JSON.stringify(def.content)).not.toContain('rs-page-break')
  })
})
