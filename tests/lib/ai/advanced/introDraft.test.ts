/**
 * @vitest-environment jsdom
 *
 * jsdom: the prompt flattens the profile's rich text via richToPlain (DOMParser).
 */
import { describe, it, expect } from 'vitest'
import { buildIntroPrompt, tidyIntro, DEFAULT_INTRO_FOCUS } from '../../../../src/lib/ai/advanced/introDraft'
import { buildViewSections } from '../../../../src/lib/views/viewSectionPlan'
import { emptyStore, makeKQ, makeProject, makeRole, makeView, makeResume, makeWork } from '../../../fixtures'
import type { Project, ResumeStore } from '../../../../shared/types'

describe('buildIntroPrompt — what it puts in front of the model', () => {
  const viewOf = () => makeView({ sections: buildViewSections() })

  const storeWithProfile = (over: Record<string, unknown> = {}): ResumeStore => {
    const s = emptyStore()
    s.key_qualifications = [makeKQ({
      id: 'kq1',
      tag_line: { en: 'Platform architect' },
      summary: { en: '<p>Builds   delivery   platforms.</p>' },
      ...over,
    })]
    return s
  }

  const blockAfter = (prompt: string, header: string): string => {
    const lines = prompt.split(String.fromCharCode(10)).map((l) => l.trimEnd())
    return lines[lines.findIndex((l) => l.includes(header)) + 1]
  }

  it('carries the tag line under its own header', () => {
    const prompt = buildIntroPrompt(storeWithProfile(), viewOf(), 'en', DEFAULT_INTRO_FOCUS)
    expect(prompt).toContain('PROFILE TAG LINE')
    expect(blockAfter(prompt, 'PROFILE TAG LINE')).toBe('Platform architect')
  })

  it('flattens the profile text and collapses every run of whitespace', () => {
    // The summary is rich text with layout whitespace in it; a prompt full of
    // ragged spacing spends context and reads as noise.
    const prompt = buildIntroPrompt(storeWithProfile(), viewOf(), 'en', DEFAULT_INTRO_FOCUS)
    expect(blockAfter(prompt, 'do not restate')).toBe('Builds delivery platforms.')
  })

  it('leaves the one-line summaries out of the digest', () => {
    const s = storeWithProfile()
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'Client' },
      long_description: { en: 'The long story.' },
      short_description: { en: 'The short line.' },
    })]
    const prompt = buildIntroPrompt(s, viewOf(), 'en', DEFAULT_INTRO_FOCUS)
    expect(prompt).toContain('The long story.')
    expect(prompt).not.toContain('The short line.')
  })

  it('omits each block entirely when the profile has no such text', () => {
    const prompt = buildIntroPrompt(
      storeWithProfile({ tag_line: {}, summary: {} }), viewOf(), 'en', DEFAULT_INTRO_FOCUS,
    )
    expect(prompt).not.toContain('PROFILE TAG LINE')
    expect(prompt).not.toContain('do not restate')
    expect(prompt).not.toContain('Platform architect')
    // Nothing stands in for the omitted blocks: the digest header follows the
    // instructions directly.
    const lines = prompt.split(String.fromCharCode(10)).map((l) => l.trimEnd())
    const digestAt = lines.findIndex((l) => l.includes('WHAT THIS VERSION CONTAINS'))
    expect(lines[digestAt - 1]).toBe('')
    expect(lines[digestAt - 2]).toMatch(/^Reply with the introduction text ONLY/)
  })

  it('states the reader when given one, and says so plainly when not', () => {
    const withAudience = buildIntroPrompt(
      storeWithProfile(), viewOf(), 'en', { audience: '  A public-sector buyer  ', length: 'paragraph' },
    )
    expect(withAudience).toContain('Reader / purpose: A public-sector buyer')

    const blank = buildIntroPrompt(
      storeWithProfile(), viewOf(), 'en', { audience: '   ', length: 'paragraph' },
    )
    expect(blank).toContain('(not stated')
  })

  it('asks for one sentence or a short paragraph, per the chosen length', () => {
    const line = buildIntroPrompt(storeWithProfile(), viewOf(), 'en', { audience: '', length: 'line' })
    expect(line).toMatch(/ONE sentence/)
    const para = buildIntroPrompt(storeWithProfile(), viewOf(), 'en', { audience: '', length: 'paragraph' })
    expect(para).toMatch(/2\u20134 sentences/)
  })

  it('sends the FILTERED document, since anything promised must be findable in it', () => {
    const s = storeWithProfile()
    s.projects = [
      makeProject({ id: 'kept', customer: { en: 'Kept Client' }, long_description: { en: 'Included work.' } }),
      makeProject({ id: 'cut', customer: { en: 'Cut Client' }, long_description: { en: 'Excluded work.' } }),
    ]
    const view = makeView({ sections: buildViewSections(), excluded_item_ids: ['cut'] })
    const prompt = buildIntroPrompt(s, view, 'en', DEFAULT_INTRO_FOCUS)
    expect(prompt).toContain('Kept Client')
    expect(prompt).not.toContain('Cut Client')
  })
})

describe('tidyIntro — unwrapping what the model actually returns', () => {
  it('strips a fence and the blank line it leaves behind', () => {
    const nl = String.fromCharCode(10)
    expect(tidyIntro(`\`\`\`${nl}The introduction.${nl}\`\`\``)).toBe('The introduction.')
    expect(tidyIntro(`\`\`\`markdown${nl}The introduction.${nl}\`\`\``)).toBe('The introduction.')
  })

  it('strips a leading label line, however it is worded', () => {
    for (const prefix of ['Introduction:', "Here's the introduction:", 'Here is your introduction:']) {
      expect(tidyIntro(`${prefix} The introduction.`), prefix).toBe('The introduction.')
    }
  })

  it('leaves the padding off the result in every case', () => {
    // The value is written straight into the view's intro field, where a
    // leading space shows up as an indent in the export.
    expect(tidyIntro('   The introduction.   ')).toBe('The introduction.')
    const nl = String.fromCharCode(10)
    expect(tidyIntro(`\`\`\`${nl}   The introduction.   ${nl}\`\`\``)).toBe('The introduction.')
    expect(tidyIntro('Introduction:    The introduction.  ')).toBe('The introduction.')
  })

  it('keeps a colon that belongs to the sentence', () => {
    expect(tidyIntro('My focus: public sector platforms.')).toBe('My focus: public sector platforms.')
  })

  it('unwraps quotes only when they wrap the whole thing', () => {
    expect(tidyIntro('"The introduction."')).toBe('The introduction.')
    expect(tidyIntro('He said "hello" to the room.')).toBe('He said "hello" to the room.')
  })
})

describe('buildIntroPrompt — flattening the profile it quotes', () => {
  it('flattens the profile to one line, collapsing runs of space', () => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'X' })
    s.key_qualifications = [makeKQ({
      id: 'kq1', tag_line: { en: 'Architect' },
      summary: { en: 'First  line.   Second line.  ' },
    })]
    const prompt = buildIntroPrompt(s, makeView({ sections: buildViewSections() }), 'en', DEFAULT_INTRO_FOCUS)
    expect(prompt).toContain('First line. Second line.')
    expect(prompt).not.toContain('First  line.')
  })
})

/**
 * `tidyIntro` cleans up what a model actually returns. Every rule here exists
 * because a model did the thing: fenced the answer, prefixed it with a label,
 * or wrapped it in quotes. Whatever survives lands straight in the view's
 * introduction field, so a leftover fence marker ships in the export.
 */
describe('tidyIntro — the packaging a model wraps its answer in', () => {
  const NL = String.fromCharCode(10)

  it('strips a fence and the whitespace it leaves behind', () => {
    expect(tidyIntro('```' + NL + 'The introduction.' + NL + '```')).toBe('The introduction.')
    expect(tidyIntro('```markdown' + NL + 'The introduction.' + NL + '```')).toBe('The introduction.')
  })

  it('strips a leading label with or without a space after the colon', () => {
    // Both spacings occur; requiring the space leaves "Introduction:" in the
    // field, which then prints in the export.
    expect(tidyIntro('Introduction: The text.')).toBe('The text.')
    expect(tidyIntro('Introduction:The text.')).toBe('The text.')
    expect(tidyIntro("Here's the introduction: The text.")).toBe('The text.')
    expect(tidyIntro('Here is what I wrote: The text.')).toBe('The text.')
  })

  it('strips a label with a space BEFORE the colon too', () => {
    // "Introduction : text" comes back from models that pad punctuation; the
    // label is still a label.
    expect(tidyIntro('Introduction : The text.')).toBe('The text.')
  })

  it('leaves a colon that is part of the sentence alone', () => {
    // "Specialist in one thing: delivery" is the introduction, not a label.
    expect(tidyIntro('Specialist in one thing: delivery.')).toBe('Specialist in one thing: delivery.')
  })

  it('trims what is left after each strip', () => {
    expect(tidyIntro('   Introduction:   The text.   ')).toBe('The text.')
  })

  it('unwraps quotes only when they wrap the WHOLE thing', () => {
    expect(tidyIntro('"The introduction."')).toBe('The introduction.')
    expect(tidyIntro('He said "hello" to them.')).toBe('He said "hello" to them.')
  })

  it('keeps the paragraph breaks inside the introduction', () => {
    // Unlike a one-line summary, an introduction may be several paragraphs.
    expect(tidyIntro(`First.${NL}${NL}Second.`)).toBe(`First.${NL}${NL}Second.`)
  })
})

describe('buildIntroPrompt — the profile text it quotes', () => {
  it('flattens the profile summary to one trimmed line', () => {
    // It is quoted into a labelled block; leading whitespace or an embedded
    // newline turns one field into what reads as two.
    const NL = String.fromCharCode(10)
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'X' })
    s.key_qualifications = [makeKQ({
      id: 'kq1', tag_line: { en: 'Architect' },
      summary: { en: `  <p>First   line.</p><p>Second line.</p>  ` },
    } as never)]
    const prompt = buildIntroPrompt(s, makeView({ sections: buildViewSections() }), 'en', DEFAULT_INTRO_FOCUS)
    expect(prompt).toContain('First line. Second line.')
    expect(prompt).not.toContain('  First')
    expect(prompt).not.toContain(`${NL}Second line.`)
  })
})

/**
 * The two places D2 has to leave a string with no edges on it.
 *
 * Each tidying rule after the first is `^`-anchored, so whitespace left behind
 * by the rule before it silently disables the rest of the chain; and the profile
 * text is quoted into a labelled block where a stray space reads as part of the
 * profile.
 */
describe('introDraft — what is left at the edges', () => {
  const NL = String.fromCharCode(10)

  it('strips a preamble label that sat inside a fenced block', () => {
    // Unwrapping the fence has to leave the label at the start of the string,
    // or "Introduction:" ships as the first words of the view's introduction.
    expect(tidyIntro(`\`\`\`${NL}${NL}Introduction: The real intro.${NL}\`\`\``))
      .toBe('The real intro.')
  })

  it('quotes the profile as one line with nothing hanging off either end', () => {
    // A plain-text profile is passed through as written; the prompt puts it in a
    // labelled block, and an indented first character reads as content.
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Kari' })
    s.key_qualifications = [makeKQ({
      id: 'kq1', tag_line: { en: 'Architect' },
      summary: { en: '   Builds delivery platforms for regulated customers.   ' },
    } as never)]
    const prompt = buildIntroPrompt(s, makeView({ sections: buildViewSections() }), 'en', DEFAULT_INTRO_FOCUS)
    expect(prompt).toMatch(/^Builds delivery platforms for regulated customers\.$/m)
  })
})

describe('an anonymised client never reaches the prompt', () => {
  const anonStore = (over: Partial<Project> = {}): ResumeStore => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'Kari' })
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'Statnett', no: 'Statnett SF' }, customer_anonymized: { en: 'A grid operator' },
      description: { en: 'Statnett control room' },
      long_description: { en: '<p>Moved Statnetts systems.</p>' }, ...over,
    })]
    s.key_qualifications = [makeKQ({ id: 'kq1', tag_line: { en: 'Statnett specialist' }, summary: { en: '<p>Known from Statnett SF.</p>' } })]
    return s
  }

  it('for a view that anonymises every client', () => {
    const view = makeView({ sections: buildViewSections(), force_anonymized: true })
    const prompt = buildIntroPrompt(anonStore(), view, 'en', DEFAULT_INTRO_FOCUS)
    expect(prompt).not.toMatch(/statnett/i)
    expect(prompt).toContain('A grid operator')
  })

  it('for a single project that anonymises its own, with no alias written', () => {
    const view = makeView({ sections: buildViewSections() })
    const s = anonStore({ use_anonymized: true, customer_anonymized: {} })
    const prompt = buildIntroPrompt(s, view, 'en', DEFAULT_INTRO_FOCUS)
    expect(prompt).not.toMatch(/statnett/i)
    expect(prompt).toContain('the client')
  })

  it('leaves the name in a view that prints it', () => {
    const prompt = buildIntroPrompt(anonStore(), makeView({ sections: buildViewSections() }), 'en', DEFAULT_INTRO_FOCUS)
    expect(prompt).toContain('Statnett')
  })
})

describe('tidyIntro: a pasted reply that thinks first', () => {
  it('drops the reasoning, closed or cut off', () => {
    expect(tidyIntro('<think>Who reads this?</think>\n"The introduction."')).toBe('The introduction.')
    expect(tidyIntro('<thinking>Ran out of room')).toBe('')
  })
})

describe('buildIntroPrompt: the rules it carries', () => {
  const promptIn = (locale: string, s = emptyStore()) =>
    buildIntroPrompt(s, makeView({ sections: buildViewSections() }), locale, DEFAULT_INTRO_FOCUS)
  const oneLine = promptIn('no').replace(/\s+/g, ' ')

  it('promises only what the document shows, and invents nothing', () => {
    expect(oneLine).toMatch(/strongest evidence BELOW, and only what is below/)
    expect(oneLine).toMatch(/invent facts, numbers, years of experience, seniority or outcomes/i)
    expect(oneLine).toMatch(/repeat the profile paragraph below/i)
  })

  it('names its language in words', () => {
    expect(oneLine).toContain('Write in Norwegian Bokmål')
  })

  it('leaves out an employment\'s role types, which no export prints', () => {
    const s = emptyStore()
    s.roles = [makeRole({ id: 'r1', name: { en: 'Unprinted role type' } })]
    s.work_experiences = [makeWork({ id: 'w1', employer: { en: 'BigCo' }, role_ids: ['r1'] })]
    const prompt = promptIn('en', s)
    expect(prompt).toContain('BigCo')
    expect(prompt).not.toContain('Unprinted role type')
  })

  it('starts from no stated reader and a paragraph', () => {
    expect(DEFAULT_INTRO_FOCUS).toEqual({ audience: '', length: 'paragraph' })
  })
})

describe('tidyIntro: quotes at both ends that are not a pair', () => {
  it('keeps them, and still unwraps an answer that quotes something inside', () => {
    expect(tidyIntro('"Cloud first" is how clients sum up "the fixer"')).toBe('"Cloud first" is how clients sum up "the fixer"')
    expect(tidyIntro('“Cloud first” is how clients sum up “the fixer”')).toBe('“Cloud first” is how clients sum up “the fixer”')
    expect(tidyIntro('"Known as "the fixer" in two ministries."')).toBe('Known as "the fixer" in two ministries.')
    expect(tidyIntro('“Known as “the fixer” in two ministries.”')).toBe('Known as “the fixer” in two ministries.')
  })
})

describe('tidyIntro: an opening quote that is never closed', () => {
  it('loses nothing off the end', () => {
    const text = '"Known as "the fixer" in two ministries.'
    expect(tidyIntro(text)).toBe(text)
  })
})

describe('buildIntroPrompt: what an introduction is not', () => {
  const s = emptyStore()
  s.key_qualifications = [makeKQ({ id: 'kq1', tag_line: { en: 'Architect' }, summary: { en: 'Builds platforms.' } })]
  const prompt = buildIntroPrompt(s, makeView({ sections: buildViewSections() }), 'en', DEFAULT_INTRO_FOCUS)
  const oneLine = prompt.replace(/\s+/g, ' ')

  it('promises nothing the reader cannot then find, and never opens like a letter', () => {
    expect(oneLine).toMatch(/anything you promise that the reader then cannot find reads as padding/i)
    expect(oneLine).toMatch(/address anyone by name or open like a letter/i)
  })

  it('sets the tag line, the profile and the contents apart', () => {
    expect(prompt).toContain(
      '\n\n--- PROFILE TAG LINE ---\nArchitect\n\n--- PROFILE (do not restate) ---\nBuilds platforms.\n\n--- WHAT THIS VERSION CONTAINS ---\n')
  })
})
