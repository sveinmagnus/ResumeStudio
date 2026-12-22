/**
 * Per-view wording of a project's team size and of an ongoing end date: the
 * presets, the user's own text, and that the choice reaches every export.
 */
import { describe, it, expect } from 'vitest'
import { linkLeadText, LINK_LEAD_PRESETS, highlightsLeadText, HIGHLIGHTS_LEAD_PRESETS, teamText, ongoingText, TEAM_FORMAT_PRESETS, ONGOING_PRESETS } from '../src/lib/export/exportStrings'
import { normalizeTeamFormat, normalizeOngoingLabel, resolveSectionStyle, DEFAULT_VIEW_STYLE } from '../src/lib/views/viewStyle'
import { fmtRange, LOCALE_LABELS } from '../src/lib/core/locales'
import { buildViewHtml } from '../src/lib/export/viewHtml'
import { buildViewText } from '../src/lib/export/viewText'
import { emptyStore, makeResume, makeProject, makeView } from './fixtures'
import type { ResumeView } from '../shared/types'

describe('teamText', () => {
  it('words the presets in the export language', () => {
    expect(teamText(undefined, 5, 'en')).toBe('Team of 5')
    expect(teamText('{team_size}', 5, 'no')).toBe('Teamstørrelse: 5')
    expect(teamText('{people}', 5, 'no')).toBe('5 personer')
  })

  it('puts the number where the user’s own text says, or after it', () => {
    expect(teamText('{n} konsulenter', 6, 'no')).toBe('6 konsulenter')
    expect(teamText('Teamet: {n} pers.', 6, 'no')).toBe('Teamet: 6 pers.')
    expect(teamText('Team', 6, 'no')).toBe('Team 6')
  })

  it('has every preset in every offered locale', () => {
    for (const locale of Object.keys(LOCALE_LABELS)) {
      for (const p of TEAM_FORMAT_PRESETS) expect(teamText(p, 3, locale)).toContain('3')
    }
  })
})

describe('ongoingText + fmtRange', () => {
  const start = { year: 2021, month: 3 }

  it('words an ongoing end the way the view asked', () => {
    expect(fmtRange(start, null, 'year-only', 'no', ongoingText(undefined, 'no'))).toBe('2021 – Nå')
    expect(fmtRange(start, null, 'year-only', 'no', ongoingText('{today}', 'no'))).toBe('2021 – d.d.')
    expect(fmtRange(start, null, 'year-only', 'no', ongoingText('{ongoing}', 'no'))).toBe('2021 – Pågående')
    expect(fmtRange(start, null, 'year-only', 'no', ongoingText('{open}', 'no'))).toBe('2021 –')
    expect(fmtRange(start, null, 'year-only', 'no', ongoingText('til nå', 'no'))).toBe('2021 – til nå')
  })

  it('still formats closed and start-less ranges as before', () => {
    expect(fmtRange(start, { year: 2023, month: 1 }, 'year-only', 'en')).toBe('2021 – 2023')
    expect(fmtRange(null, { year: 2023, month: 1 }, 'year-only', 'en')).toBe('2023')
    expect(fmtRange(null, null, 'year-only', 'en')).toBe('')
  })

  it('has every preset in every offered locale', () => {
    for (const locale of Object.keys(LOCALE_LABELS)) {
      for (const p of ONGOING_PRESETS) {
        if (p !== '{open}') expect(ongoingText(p, locale).trim()).not.toBe('')
      }
    }
  })
})

describe('normalising the stored wording (untrusted view JSON)', () => {
  it('keeps presets, cleans and caps the user’s text, drops what is not text', () => {
    expect(normalizeTeamFormat('{people}')).toBe('{people}')
    expect(normalizeTeamFormat(`  {n}${String.fromCharCode(0)} folk  `)).toBe('{n} folk')
    expect(normalizeTeamFormat('x'.repeat(80))).toHaveLength(40)
    expect(normalizeTeamFormat(42)).toBeUndefined()
    expect(normalizeTeamFormat('   ')).toBeUndefined()
    expect(normalizeOngoingLabel('{open}')).toBe('{open}')
    expect(normalizeOngoingLabel('y'.repeat(80))).toHaveLength(24)
    expect(normalizeOngoingLabel({})).toBeUndefined()
  })

  it('resolves the ongoing wording section → view, the team wording per section', () => {
    const view = { ...DEFAULT_VIEW_STYLE, ongoing_label: '{today}' }
    expect(resolveSectionStyle(view, undefined, 'projects').ongoing_label).toBe('{today}')
    expect(resolveSectionStyle(view, { ongoing_label: '{open}' }, 'projects').ongoing_label).toBe('{open}')
    expect(resolveSectionStyle(view, { team_format: '{people}' }, 'projects').team_format).toBe('{people}')
  })
})

describe('the wording reaches the exports', () => {
  const store = () => ({
    ...emptyStore(),
    resume: makeResume({ full_name: 'Ada' }),
    projects: [makeProject({
      id: 'p1', customer: { no: 'Kunde' }, team_size: 7,
      start: { year: 2021, month: 3 }, end: null,
    })],
  })
  const view = (style: Record<string, unknown>, viewStyle: Record<string, unknown> = {}): ResumeView => makeView({
    style: { ...DEFAULT_VIEW_STYLE, ...viewStyle },
    sections: [{ key: 'projects', detail: 'full', sort_order: 0, style: { extras: ['metrics'], ...style } }],
  }) as ResumeView

  it('words the team size in the preview and the ATS text alike', () => {
    const v = view({ team_format: '{n} konsulenter' })
    expect(buildViewHtml(store(), v, 'no')).toContain('7 konsulenter')
    expect(buildViewText(store(), v, 'no')).toContain('7 konsulenter')
  })

  it('words the ongoing end from the view default, and escapes the user’s own text', () => {
    const v = view({}, { ongoing_label: '<b>nå</b>' })
    expect(buildViewText(store(), v, 'no')).toContain('– <b>nå</b>')
    expect(buildViewHtml(store(), v, 'no')).toContain('&lt;b&gt;nå&lt;/b&gt;')
    expect(buildViewHtml(store(), view({ ongoing_label: '{today}' }), 'no')).toContain('d.d.')
  })
})

describe('the words before a link', () => {
  it('has wording in the export language for every preset', () => {
    expect(linkLeadText('{website}', 'no')).toBe('Nettsted:')
    expect(linkLeadText('{linkedin}', 'fr')).toBe('LinkedIn :')
    expect(linkLeadText('Se også:', 'en')).toBe('Se også:')
    for (const p of LINK_LEAD_PRESETS) {
      expect(linkLeadText(p, 'en'), p).not.toBe(p)
      if (p !== '{linkedin}') expect(linkLeadText(p, 'fi'), p).not.toBe(linkLeadText(p, 'en'))
    }
  })
})

describe('the line above the highlights', () => {
  it('follows the export language for a preset, and prints the user\u2019s own words as typed', () => {
    expect(highlightsLeadText('{results}', 'no')).toBe('Resultater:')
    expect(highlightsLeadText('{highlights}', 'de')).toBe('Highlights:')
    expect(highlightsLeadText('Leveranser:', 'en')).toBe('Leveranser:')
    expect(highlightsLeadText(undefined, 'en')).toBe('')
    for (const p of HIGHLIGHTS_LEAD_PRESETS) expect(highlightsLeadText(p, 'fi')).not.toBe(highlightsLeadText(p, 'en'))
  })
})
