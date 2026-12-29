/**
 * @vitest-environment jsdom
 *
 * jsdom: stored rich text is flattened via richToPlain (DOMParser).
 *
 * A rewrite REPLACES a field, so what matters here is what it may replace: text
 * the model was shown whole, in the language it was writing, in the person's own
 * words, and unchanged since.
 */
import { describe, it, expect } from 'vitest'
import {
  applyProposals, proposalsResponseSpec, proposedLimit, rewriteBaseline, validateProposals,
} from '../../../../src/lib/ai/advanced/assistProposals'
import { buildVoicePassPrompt } from '../../../../src/lib/ai/advanced/voicePass'
import { emptyStore, makeProject, makeRecommendation } from '../../../fixtures'
import type { LocalizedString, ResumeStore } from '../../../../shared/types'

const NL = String.fromCharCode(10)

function store(long: LocalizedString, short: LocalizedString = {}): ResumeStore {
  return { ...emptyStore(), projects: [makeProject({ id: 'p1', long_description: long, short_description: short })] }
}
const edit = (proposed: string, field = 'long_description', section = 'projects', id = 'p1') =>
  ({ edits: [{ section, item_id: id, field, proposed, why: '' }] })

describe('the text a rewrite is written from', () => {
  it('is shown to the model whole, paragraph by paragraph', () => {
    const prompt = buildVoicePassPrompt(store({ en: `<p>${'word '.repeat(600)}</p><p>THE TAIL.</p>` }), 'en')
    expect(prompt).toContain(`word${NL}    THE TAIL.`)
    expect(prompt).not.toContain(String.fromCharCode(0x2026))
  })

  it('is only what is stored in the language of the run', () => {
    const s = store({ en: 'English only.' }, { no: 'Kort norsk.' })
    const prompt = buildVoicePassPrompt(s, 'no')
    expect(prompt).toContain('Kort norsk.')
    expect(prompt).not.toContain('English only.')

    const { proposals, dropped } = validateProposals(edit('Skrevet om.'), s, rewriteBaseline(s, 'no'))
    expect(proposals).toHaveLength(0)
    expect(dropped).toEqual(['Edit 1 rewrote a "Description" that had no text in this run\'s language.'])
  })

  it('may fill a gap only in an entry it was shown text from', () => {
    const shown = store({ en: 'Ran it.' })
    expect(validateProposals(edit('Line.', 'short_description'), shown, rewriteBaseline(shown, 'en')).proposals)
      .toMatchObject([{ base: '', current: '' }])
    const blank = store({})
    expect(validateProposals(edit('Line.', 'short_description'), blank, rewriteBaseline(blank, 'en')).proposals)
      .toEqual([])
  })

  it('is the text as it was when the run started, whatever the store says now', () => {
    const before = store({ en: 'As sent.' })
    const baseline = rewriteBaseline(before, 'en')
    const now = store({ en: 'Edited since.' })
    const { proposals } = validateProposals(edit('Rewritten.'), now, baseline)
    expect(proposals[0].current).toBe('As sent.')
    expect(applyProposals(now, proposals)).toMatchObject({ applied: 0, skipped: [{ itemId: 'p1' }] })
  })

  it('counts a change of formatting alone as an edit', () => {
    const before = store({ en: '<p>Ran it.</p>' })
    const { proposals } = validateProposals(edit('Led it.'), before, rewriteBaseline(before, 'en'))
    const now = store({ en: '<p><strong>Ran it.</strong></p>' })
    expect(applyProposals(now, proposals).applied).toBe(0)
  })
})

describe('what is written back', () => {
  it('keeps paragraphs in a rich field, escapes markup, and leaves a plain field plain', () => {
    const s = store({ en: '<p>One.</p><p>Two.</p>' }, { en: 'Short.' })
    const { proposals } = validateProposals({ edits: [
      ...edit(`First & <b>.${NL}${NL}Second.`).edits, ...edit('R&D line.', 'short_description').edits,
    ] }, s, rewriteBaseline(s, 'en'))
    const { data } = applyProposals(s, proposals)
    expect(data.projects[0].long_description.en).toBe('<p>First &amp; &lt;b&gt;.</p><p>Second.</p>')
    expect(data.projects[0].short_description!.en).toBe('R&D line.')
  })

  it('is no edit when only the paragraph spacing differs', () => {
    const s = store({ en: '<p>One.</p><p>Two.</p>' })
    expect(validateProposals(edit(`One.${NL}${NL}Two.`), s, rewriteBaseline(s, 'en')).proposals).toEqual([])
  })
})

describe('a recommendation is someone else\'s words', () => {
  it('is neither sent to the writing pass nor rewritten by it', () => {
    const s = {
      ...store({ en: 'Ran it.' }),
      recommendations: [makeRecommendation({ id: 'r1', text: { en: 'She is great.' }, short_description: { en: 'Great.' } })],
    }
    const prompt = buildVoicePassPrompt(s, 'en')
    expect(prompt).not.toContain('recommendations')
    expect(prompt).not.toContain('She is great.')
    for (const field of ['text', 'short_description']) {
      const { proposals, dropped } = validateProposals(
        edit('Better words.', field, 'recommendations', 'r1'), s, rewriteBaseline(s, 'en'))
      expect(proposals, field).toEqual([])
      expect(dropped[0], field).toMatch(/someone else's words/)
    }
  })
})

describe('how long a rewrite may be', () => {
  const judge = (current: number, proposed: number) => {
    const s = store({ en: 'a'.repeat(current) })
    return validateProposals(edit('b'.repeat(proposed)), s, rewriteBaseline(s, 'en'))
  }

  it('lets a long field be rewritten, up to half as long again', () => {
    expect(judge(10_000, 9_000).proposals).toHaveLength(1)
    expect(judge(10_000, 15_000).proposals).toHaveLength(1)
    const over = judge(10_000, 15_001)
    expect(over.proposals).toHaveLength(0)
    expect(over.dropped).toEqual(['Edit 1 was longer than 15000 characters, so it was left out.'])
  })

  it('measures the words, not the markup they are stored in', () => {
    expect(proposedLimit('a'.repeat(4000))).toBe(6000)
    const s = store({ en: `<p>${'<strong>a</strong>'.repeat(3000)}</p>` })
    expect(validateProposals(edit('b'.repeat(4600)), s, rewriteBaseline(s, 'en')).dropped[0]).toContain('4500 characters')
  })

  it('leaves a short field the room it had', () => {
    expect(judge(20, 4000).proposals).toHaveLength(1)
    expect(judge(20, 4001).proposals).toHaveLength(0)
  })

  it('still drops a runaway reply, whatever it replaces', () => {
    expect(judge(39_000, 40_000).proposals).toHaveLength(1)
    expect(judge(39_000, 40_001).proposals).toHaveLength(0)
  })

  it('tells the model the same limits', () => {
    expect(proposalsResponseSpec()).toMatch(/At most 4000 characters[\s\S]*half as long again[\s\S]*40000/)
  })

  it('is only offered on text the prompt carries whole, however long', () => {
    const text = Array.from({ length: 4000 }, (_, i) => `word${i}`).join(' ')
    const s = store({ en: text })
    expect(rewriteBaseline(s, 'en').fields['projects:p1:long_description']).toBe(text)
    expect(buildVoicePassPrompt(s, 'en')).toContain(text)
  })
})

describe('what counts as a gap a rewrite may fill', () => {
  const offered = (long: LocalizedString, short: unknown) =>
    Object.keys(rewriteBaseline(store(long, short as LocalizedString), 'en').fields)

  it('is a field with no words in any language, whatever is left in its slots', () => {
    const both = ['projects:p1:long_description', 'projects:p1:short_description']
    expect(offered({ en: 'Ran it.' }, { en: '', no: '<p></p>', se: null })).toEqual(both)
    expect(offered({ en: 'Ran it.' }, { no: 'Kort.' })).toEqual(['projects:p1:long_description'])
  })

  it('is not a malformed field that holds bare text, which a fill would destroy', () => {
    expect(offered({ en: 'Ran it.' }, 'bare text')).toEqual(['projects:p1:long_description'])
  })

  it('needs an entry with words in it: spaces are not text the model was shown', () => {
    expect(offered({ en: '   ' }, {})).toEqual([])
  })
})

describe('what the person is told', () => {
  it('shows the original without the padding it is stored with', () => {
    const s = store({ en: '  Ran it.  ' })
    const [p] = validateProposals(edit('Led it.'), s, rewriteBaseline(s, 'en')).proposals
    expect(p).toMatchObject({ current: 'Ran it.', base: '  Ran it.  ' })
  })

  it('numbers a refused testimonial, and says when an edit named no field', () => {
    const s = { ...store({ en: 'Ran it.' }), recommendations: [makeRecommendation({ id: 'r1', text: { en: 'She is great.' } })] }
    const { dropped } = validateProposals(
      { edits: [...edit('x', 'text', 'recommendations', 'r1').edits, ...edit('x', '').edits] }, s, rewriteBaseline(s, 'en'))
    expect(dropped).toEqual([
      'Edit 1 tried to rewrite "Testimonial", which is someone else\'s words.',
      'Edit 2 named an unknown field ("—").',
    ])
  })
})

describe('proposalsResponseSpec: what a reply is told to be', () => {
  const spec = proposalsResponseSpec()

  it('shows the very shape the validator reads', () => {
    const example = JSON.parse(spec.slice(spec.indexOf('{'), spec.indexOf(']}') + 2)) as { edits: Array<Record<string, string>> }
    const filled = Object.fromEntries(Object.keys(example.edits[0]).map((key) => [key, `the ${key}`]))
    const s = store({ en: 'Ran it.' })
    const reply = { edits: [{ ...filled, section: 'projects', item_id: 'p1', field: 'long_description' }] }
    expect(Object.keys(reply.edits[0])).toHaveLength(5)
    expect(validateProposals(reply, s, rewriteBaseline(s, 'en')).proposals)
      .toMatchObject([{ proposed: 'the proposed', why: 'the why' }])
  })

  it('states what the validator and the write-back rely on', () => {
    const oneLine = spec.replace(/\s+/g, ' ')
    expect(oneLine).toMatch(/ONLY section keys, item ids and field keys that appear above/)
    expect(oneLine).toMatch(/ONLY for text you actually changed/)
    expect(oneLine).toMatch(/plain text only: no markdown, no HTML/i)
    expect(oneLine).toMatch(/keep the paragraphs: put \\n between them/i)
    expect(oneLine).toMatch(/replaces the WHOLE field/)
    expect(oneLine).toMatch(/empty edits list is a valid answer/i)
  })
})

describe('proposalsResponseSpec: the contract every writing pass pastes in', () => {
  it('shows an edit in the very shape the validator reads', () => {
    const spec = proposalsResponseSpec()
    const from = spec.indexOf('{"$schema"')
    const example = JSON.parse(spec.slice(from, spec.indexOf(']}', from) + 2)) as { edits: Array<Record<string, string>> }
    expect(Object.keys(example.edits[0])).toEqual(['section', 'item_id', 'field', 'proposed', 'why'])
  })
})
