// @vitest-environment jsdom
/**
 * E6: `hide_dates` only seeds the derived part list. On an older view with
 * "Hide dates", ticking Dates back on stores `show: true` — and that must
 * print, which it did not while every descriptor still blanked dates itself.
 */
import { describe, it, expect } from 'vitest'
import { buildViewHtml } from '../../../src/lib/views/viewFilter'
import { buildViewText } from '../../../src/lib/export/viewText'
import { buildPdfDocDefinition } from '../../../src/lib/export/pdfExporter'
import { defaultFullParts, defaultSummaryParts } from '../../../src/lib/views/itemParts'
import { emptyStore, makeResume, makeCourse, makeView } from '../../fixtures'
import type { ResumeStore, ResumeView, SectionStyle } from '../../../shared/types'

function store(): ResumeStore {
  const s = { ...emptyStore(), resume: makeResume() }
  s.courses = [makeCourse({ id: 'c1', name: { en: 'Kubernetes deep dive' }, start: { year: 2019, month: 4 }, end: { year: 2019, month: 5 } })]
  return s
}

const view = (detail: 'full' | 'summary', style: SectionStyle): ResumeView =>
  makeView({ sections: [{ key: 'courses', detail, sort_order: 0, style }] }) as ResumeView

const outputs = async (v: ResumeView) => [
  buildViewText(store(), v, 'en'),
  buildViewHtml(store(), v, 'en'),
  JSON.stringify((await buildPdfDocDefinition(store(), v, 'en')).content),
]

describe('"Hide dates" on an older view (E6)', () => {
  for (const detail of ['full', 'summary'] as const) {
    it(`${detail}: hides the dates while the view has no list of its own`, async () => {
      for (const out of await outputs(view(detail, { hide_dates: true }))) {
        expect(out).toContain('Kubernetes deep dive')
        expect(out).not.toContain('2019')
      }
    })

    it(`${detail}: prints them once the Dates part is ticked back on`, async () => {
      const derive = detail === 'full' ? defaultFullParts : defaultSummaryParts
      const parts = derive('courses', { hideDates: true })!.parts
      expect(parts.some((p) => p.key === 'dates' && !p.show)).toBe(true)
      const reEnabled = parts.map((p) => (p.key === 'dates' ? { ...p, show: true } : p))
      const field = detail === 'full' ? 'full_parts' : 'summary_parts'
      for (const out of await outputs(view(detail, { hide_dates: true, [field]: reEnabled }))) {
        expect(out).toContain('2019')
      }
    })
  }
})
