/**
 * @vitest-environment jsdom
 *
 * jsdom: the digest flattens each field's rich text via richToPlain (DOMParser).
 *
 * The rules the writing pass must carry. The wording around them is free to
 * change; what a reply may do to the person's text is not.
 */
import { describe, it, expect } from 'vitest'
import { buildVoicePassPrompt } from '../../../../src/lib/ai/advanced/voicePass'
import { emptyStore, makeProject } from '../../../fixtures'
import type { ResumeStore } from '../../../../shared/types'

const store = (): ResumeStore => ({
  ...emptyStore(), projects: [makeProject({ id: 'p1', long_description: { en: 'Ran the rebuild.' } })],
})
const oneLine = (prompt: string) => prompt.replace(/\s+/g, ' ')

describe('buildVoicePassPrompt: the limits on a rewrite', () => {
  const prompt = oneLine(buildVoicePassPrompt(store(), 'en'))

  it('takes the style from the CV, and never imposes one', () => {
    expect(prompt).toMatch(/dominant style already in the text/i)
    expect(prompt).toMatch(/do not impose a style of your own/i)
  })

  it('changes how a thing is said, never what', () => {
    expect(prompt).toMatch(/same facts\. no new numbers, metrics, team sizes, technologies, dates, clients or outcomes/i)
    expect(prompt).toMatch(/never upgrade "helped" to "led", or "improved" to a percentage/i)
    expect(prompt).toMatch(/do not remove a fact/i)
  })

  it('stays in the language it was given, and within the length', () => {
    expect(prompt).toMatch(/same language as the text[^-]*never translate/i)
    expect(prompt).toMatch(/same length or shorter/i)
  })

  it('leaves alone what needs no edit, and edits only the listed fields', () => {
    expect(prompt).toMatch(/leave a field alone if it is already fine/i)
    expect(prompt).toMatch(/you may ONLY edit these fields: key_qualifications: summary_short, summary/i)
  })
})

describe('buildVoicePassPrompt: the tense question needs a date', () => {
  it('dates the CV with the day it is given', () => {
    expect(buildVoicePassPrompt(store(), 'en', { today: new Date(2026, 0, 5) })).toContain('Today: 2026-01-05')
  })

  it('dates it by itself when no day is given', () => {
    expect(buildVoicePassPrompt(store(), 'en')).toMatch(/^Today: \d{4}-\d{2}-\d{2}$/m)
  })
})

describe('buildVoicePassPrompt: how to read the CV', () => {
  const prompt = buildVoicePassPrompt(store(), 'en')

  it('accepts a consistent CV as it is, and unfinished work in the present', () => {
    expect(oneLine(prompt)).toMatch(/if the CV is consistently written one way, that way is correct/i)
    expect(oneLine(prompt)).toMatch(/"ongoing" in the dates means the work is not finished/i)
  })

  it('sets the CV apart from the instructions', () => {
    expect(prompt).toContain('\n\n--- CV ---\nToday: ')
  })
})
