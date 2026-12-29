import { describe, it, expect, vi, afterEach } from 'vitest'
import { LlmError } from '../../../server/ai/llm'
import { summarize, tidyLine, MAX_CONTEXT_LINES, MAX_CONTEXT_LINE_CHARS } from '../../../server/ai/summarize'

/**
 * The Summarize FEATURE. The provider matrix, wire protocols and error mapping
 * live in llm.test.ts — what's tested here is the one thing this module adds:
 * a prompt in the right language, and a tidy single line out.
 */

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function mockFetch(resp: Partial<Response> & { json?: () => Promise<unknown> }) {
  const fn = vi.fn().mockResolvedValue(resp)
  vi.stubGlobal('fetch', fn)
  return fn
}

function chat(content: string) {
  return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) }
}

describe('tidyLine()', () => {
  it('strips fences, quotes, list markers and takes the first line', () => {
    expect(tidyLine('"Led the platform team."')).toBe('Led the platform team.')
    expect(tidyLine('- Built the payments service\nExtra rambling')).toBe('Built the payments service')
    expect(tidyLine('```\nHello\n```')).toBe('Hello')
  })

  it('skips a line that only announces the answer', () => {
    // Regression: taking the FIRST line put "Here is the summary:" in the CV
    // field and threw the summary away — which reads as a bad model, not a
    // parsing bug. Matched structurally (short line ending in a colon) because
    // the reply is in the user's language, not English.
    expect(tidyLine('Here is the summary:\n\nLed a cloud migration for a bank.'))
      .toBe('Led a cloud migration for a bank.')
    expect(tidyLine('Kort beskrivelse:\nLedet skymigrering for en bank.'))
      .toBe('Ledet skymigrering for en bank.')
  })

  it('caps the line at 240 characters', () => {
    // The field is a one-liner; a model that ignores that must not be able to
    // push a paragraph into it.
    expect(tidyLine('x'.repeat(500))).toHaveLength(240)
  })

  it('strips a NUMBERED list marker, both punctuation shapes', () => {
    expect(tidyLine('1. Led the team')).toBe('Led the team')
    expect(tidyLine('2) Led the team')).toBe('Led the team')
  })

  it('answers an empty or whitespace reply with an empty string, not a crash', () => {
    expect(tidyLine('')).toBe('')
    expect(tidyLine('   \n  \n')).toBe('')
  })

  it('treats a LONG line ending in a colon as content, not a preamble', () => {
    // The preamble heuristic is structural: short AND colon-terminated. A long
    // colon-terminated line is somebody's actual sentence.
    const long = 'A detailed account of the multi-year migration effort involving four teams:'
    expect(long.length).toBeGreaterThan(60)
    expect(tidyLine(long + '\nsecond line')).toBe(long)
  })

  it('keeps a line that merely CONTAINS a colon', () => {
    expect(tidyLine('Kubernetes: migrated 40 services onto it')).toBe('Kubernetes: migrated 40 services onto it')
  })

  it('falls back to the label when the reply is nothing else', () => {
    // Better to show the user something odd than to raise "no usable summary".
    expect(tidyLine('Summary:')).toBe('Summary:')
  })
})

/** Point the assist at a local model so summarize() has somewhere to call. */
function configure() {
  vi.stubEnv('LLM_PROVIDER', 'ollama')
  vi.stubEnv('LLM_OLLAMA_URL', 'http://localhost:11434')
  vi.stubEnv('LLM_MODEL', 'llama3.2')
}

describe('summarize()', () => {
  it('throws 503 when not configured', async () => {
    vi.stubEnv('LLM_PROVIDER', 'off')
    const err = await summarize('long text', 'en').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect((err as LlmError).status).toBe(503)
  })

  it('names the output language in the prompt and tidies the reply', async () => {
    configure()
    const fn = mockFetch(chat('  "Led a cloud migration for a bank."  '))
    const out = await summarize('A long description of the work…', 'no')
    expect(out).toBe('Led a cloud migration for a bank.')

    const body = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string)
    // Norwegian output requested in the system prompt — and spelled out as
    // Bokmål, which is what stops a small model answering in Swedish.
    expect(body.messages[0].content).toContain('Norwegian')
    // Plus the same instruction written IN Norwegian, which is the anchor an
    // all-English prompt lacks.
    expect(body.messages[0].content).toContain('Skriv hele svaret på norsk bokmål.')
    // Enough headroom that ~18 words of a non-English language can't be cut
    // mid-line, which is indistinguishable from a bad summary.
    expect(body.max_tokens).toBe(120)
  })

  it('tells the model what the heading already says, and not to restate it', async () => {
    // The reported failure: the drafted line just repeated the customer and the
    // job title, because nothing told the model those are already on screen.
    configure()
    const fn = mockFetch(chat('Rebuilt the order pipeline, cutting batch time to 40 minutes.'))
    await summarize('A long description…', 'en', ['Customer: Statoil', 'Project name: Order pipeline'])

    const body = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string)
    const system: string = body.messages[0].content
    const user: string = body.messages[1].content
    expect(system).toMatch(/ALREADY sees/)
    expect(system).toMatch(/never hedge|Never hedge/)
    expect(user).toContain('Customer: Statoil')
    expect(user).toContain('Project name: Order pipeline')
    expect(user).toMatch(/do NOT restate/i)
    // The source text is still what it summarizes.
    expect(user).toContain('A long description…')
  })

  it('works without context — an older client sends none', async () => {
    configure()
    const fn = mockFetch(chat('Led a cloud migration.'))
    expect(await summarize('Long text', 'en')).toBe('Led a cloud migration.')
    const user: string = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string).messages[1].content
    expect(user).not.toMatch(/do NOT restate/i)
  })

  it('bans hedging by name, since a hedge in a CV is worse than a short line', async () => {
    configure()
    const fn = mockFetch(chat('x'))
    await summarize('Long text', 'en')
    const system: string = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string).messages[0].content
    for (const hedge of ['might', 'possibly', 'appears to', 'various']) {
      expect(system, hedge).toContain(`"${hedge}"`)
    }
  })
})

describe('summarize() — the extract mode for a testimonial', () => {
  it('asks to keep the recommender’s own words, not to rewrite them', async () => {
    configure()
    const fn = mockFetch(chat('Svein delivered on time and his team trusted him.'))
    const out = await summarize('Long meandering testimonial…', 'en', [], undefined, 'extract')
    expect(out).toBe('Svein delivered on time and his team trusted him.')

    const body = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string)
    const system: string = body.messages[0].content
    const user: string = body.messages[1].content
    expect(system).toMatch(/OWN words/)
    expect(system).toMatch(/Never paraphrase/)
    expect(system).not.toMatch(/ALREADY sees/)
    expect(user).toContain('Testimonial:')
    expect(user).toContain('Long meandering testimonial…')
    expect(body.max_tokens).toBe(200)
  })

  it('leaves the ordinary summary as the default', async () => {
    configure()
    const fn = mockFetch(chat('x'))
    await summarize('text', 'en')
    const system: string = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string).messages[0].content
    expect(system).toMatch(/ALREADY sees/)
  })
})

describe('tidyLine() — what counts as wrapping, and what belongs to the line', () => {
  it.each([
    ['a language tag after the fence', '```text\nLed the team.\n```', 'Led the team.'],
    ['a language tag before a Windows line break', '```text\r\nLed the team.\r\n```', 'Led the team.'],
    ['a fence behind leading space', '  ```\nLed the team.\n```', 'Led the team.'],
    ['a fence on the answer line itself, whose first word is not a tag', '```Led the team```', 'Led the team'],
    ['repeated and typographic quotes', '““Led the team.””', 'Led the team.'],
    ['a stray opening quote from a cut-off reply', '"Led the team and', 'Led the team and'],
    ['a numbered marker past nine', '12. Led the team', 'Led the team'],
    ['a blank line of spaces between the label and the answer', 'Summary:\n   \nLed the team.', 'Led the team.'],
  ])('strips %s', (_what, raw, want) => {
    expect(tidyLine(raw)).toBe(want)
  })

  it.each([
    ['inline code marks', 'Wrote ```sh``` wrappers for the build'],
    ['a dash in the middle', 'Moved CI to the cloud - then the databases'],
    ['a star that is part of the first word', 'C* cluster operations for a bank'],
    ['an apostrophe inside', "Rebuilt the bank's order flow"],
    ['a quoted name at the end', 'Led the migration of "Order Hub"'],
    ['a quoted name at the start', '"Order Hub" migration to Azure'],
    ['a quoted name at each end', '"Order Hub" migration for "Statoil"'],
    ['a name in single quotes at the end', "Led the migration of 'Order Hub'"],
  ])('keeps %s', (_what, line) => {
    expect(tidyLine(line)).toBe(line)
  })

  it('unwraps a quoted line that quotes a name inside', () => {
    expect(tidyLine('"Led the "Order Hub" rollout."')).toBe('Led the "Order Hub" rollout.')
  })

  it('keeps a first line that has a colon but does not END in one', () => {
    expect(tidyLine('Kubernetes: migrated 40 services\nMore rambling')).toBe('Kubernetes: migrated 40 services')
    expect(tidyLine('Kept the read/write ratio at 3:1\nMore rambling')).toBe('Kept the read/write ratio at 3:1')
  })

  it('reads a label of exactly 60 characters as a label', () => {
    const label = `${'x'.repeat(59)}:`
    expect(tidyLine(`${label}\nLed the team.`)).toBe('Led the team.')
    expect(tidyLine(`x${label}\nLed the team.`)).toBe(`x${label}`)
  })
})

/** The two messages of one summarize call against a model that answers `reply`. */
async function sentMessages(...args: Parameters<typeof summarize>) {
  configure()
  const fn = mockFetch(chat('A line.'))
  await summarize(...args)
  const body = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string) as {
    temperature: number
    messages: { role: string; content: string }[]
  }
  return { body, system: body.messages[0].content, user: body.messages[1].content }
}

describe('summarize() — the request', () => {
  it('sends the rules as the system turn and the delimited source as the user turn', async () => {
    const { body, user } = await sentMessages('Built it.', 'en')
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user'])
    expect(body.temperature).toBe(0.2)
    expect(user.startsWith('Entry description:\n"""\nBuilt it.\n"""\n\n')).toBe(true)
  })

  it.each(['summary', 'extract'] as const)('puts each %s rule on its own line, with no placeholder left', async (mode) => {
    const { system } = await sentMessages('Text', 'de', [], undefined, mode)
    expect(system.split('\n').filter((l) => l.startsWith('- ')).length).toBeGreaterThanOrEqual(5)
    expect(system).toMatch(/^- Write it in German \(Deutsch\)/m)
    expect(system).not.toMatch(/\{[A-Z]+\}/)
    expect(system.endsWith('Schreibe die gesamte Antwort auf Deutsch.')).toBe(true)
  })

  it('forbids invented facts and states the length limit, in both modes', async () => {
    const summary = (await sentMessages('Text', 'en')).system
    expect(summary).toMatch(/^- Use ONLY facts stated in the source\. Never guess/m)
    expect(summary).toMatch(/at most ~18 words/)
    expect(summary).toMatch(/^- Answer with the line itself: no preamble/m)
    const extract = (await sentMessages('Text', 'en', [], undefined, 'extract')).system
    expect(extract).toMatch(/never add a claim, a number or a quality the testimonial does not state/)
    expect(extract).toMatch(/at most ~30 words/)
    expect(extract).toMatch(/^- Answer with the extract itself: no preamble/m)
  })

  it.each(['summary', 'extract'] as const)('ends the %s user turn with the language, in words and in that language', async (mode) => {
    const { user } = await sentMessages('Tekst', 'no', [], undefined, mode)
    expect(user).toMatch(/in Norwegian Bokmål \(norsk bokmål\),/)
    expect(user).toMatch(/Output only the (line|sentence)\. Skriv hele svaret på norsk bokmål\.$/)
  })

  it.each(['summary', 'extract'] as const)('ends cleanly in %s mode for a language it cannot name', async (mode) => {
    const { system, user } = await sentMessages('Text', 'toString', [], undefined, mode)
    expect(system).toContain('Write it in the same language as the input')
    expect(system).toBe(system.trimEnd())
    expect(system).not.toMatch(/\{[A-Z]+\}/)
    expect(user).toMatch(/Output only the (line|sentence)\.$/)
    expect(user).not.toContain('toString')
  })

  it('lists the heading lines as bullets, trimmed and without blanks, before the source', async () => {
    const { user } = await sentMessages('Built it.', 'en', ['  Customer: Statoil  ', '   ', 'Title: Architect'])
    expect(user).toContain('restate it:\n- Customer: Statoil\n- Title: Architect\n\nEntry description:\n')
  })

  it('caps how many heading lines, and how much of each, can reach the prompt', async () => {
    const { user } = await sentMessages('Built it.', 'en', Array.from({ length: 20 }, () => 'y'.repeat(500)))
    const bullets = user.split('\n').filter((l) => l.startsWith('- '))
    expect(bullets).toEqual(Array.from({ length: MAX_CONTEXT_LINES }, () => `- ${'y'.repeat(MAX_CONTEXT_LINE_CHARS)}`))
  })

  it('adds no heading block when every heading line is blank', async () => {
    const { user } = await sentMessages('Built it.', 'en', ['', '   '])
    expect(user.startsWith('Entry description:')).toBe(true)
  })

  it('hands Anthropic the rules as its top-level system field, not as a message', async () => {
    vi.stubEnv('LLM_PROVIDER', 'anthropic')
    vi.stubEnv('LLM_ANTHROPIC_API_KEY', 'test-key')
    const fn = mockFetch({ ok: true, json: async () => ({ content: [{ type: 'text', text: '"Led the team."' }] }) })
    expect(await summarize('Built it.', 'en')).toBe('Led the team.')
    const body = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string) as {
      system: string; messages: { role: string; content: string }[]
    }
    expect(body.system).toMatch(/Use ONLY facts stated in the source/)
    expect(body.messages.map((m) => m.role)).toEqual(['user'])
    expect(body.messages[0].content).toContain('Built it.')
  })
})

describe('summarize() — a reply with nothing in it', () => {
  it.each(['```\n```', '""'])('answers 502 for %j rather than an empty draft', async (reply) => {
    configure()
    mockFetch(chat(reply))
    await expect(summarize('Text', 'en')).rejects.toMatchObject({
      name: 'LlmError', status: 502, message: 'The AI model returned no usable summary',
    })
  })
})
