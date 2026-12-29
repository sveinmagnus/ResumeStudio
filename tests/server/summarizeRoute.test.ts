import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import express from 'express'
import request from 'supertest'

const calls: unknown[][] = []
let nextError: Error | null = null
vi.mock('../../server/ai/summarize', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../server/ai/summarize')>()
  return {
    ...actual,
    summarize: (...args: unknown[]) => {
      calls.push(args)
      if (nextError) { const e = nextError; nextError = null; return Promise.reject(e) }
      return Promise.resolve('A line.')
    },
  }
})

const { createSummarizeRouter } = await import('../../server/routes/summarize')
const router = createSummarizeRouter()
const { LlmError } = await import('../../server/ai/llm')
const { MAX_SUMMARIZE_CHARS, MAX_CONTEXT_LINES, MAX_CONTEXT_LINE_CHARS } = await import('../../server/ai/summarize')
const { createApp } = await import('../../server/app')
const { createResumeDb } = await import('../../server/persistence/db')

function app() {
  const a = express()
  a.use(express.json())
  a.use('/api/summarize', router)
  return a
}

describe('POST /api/summarize — the mode', () => {
  beforeEach(() => { calls.length = 0 })

  it('forwards the extract mode for a testimonial', async () => {
    const res = await request(app()).post('/api/summarize').send({ text: 'Long testimonial', locale: 'en', mode: 'extract' })
    expect(res.status).toBe(200)
    expect(calls[0][4]).toBe('extract')
  })

  it('treats an absent or unknown mode as the ordinary summary', async () => {
    await request(app()).post('/api/summarize').send({ text: 'x', locale: 'en' })
    await request(app()).post('/api/summarize').send({ text: 'x', locale: 'en', mode: 'jailbreak' })
    expect(calls.map((c) => c[4])).toEqual(['summary', 'summary'])
  })
})

describe('POST /api/summarize — a provider quota', () => {
  it("answers 429 and passes the provider's wait on as Retry-After, in seconds", async () => {
    nextError = new LlmError(429, 'The AI provider is rate-limiting requests — try again shortly.', 36_200)
    const res = await request(app()).post('/api/summarize').send({ text: 'x', locale: 'en' })
    expect(res.status).toBe(429)
    expect(res.headers['retry-after']).toBe('37')
  })

  it('sends no Retry-After when the provider named no wait', async () => {
    nextError = new LlmError(429, 'Rate-limited.')
    const res = await request(app()).post('/api/summarize').send({ text: 'x', locale: 'en' })
    expect(res.status).toBe(429)
    expect(res.headers['retry-after']).toBeUndefined()
  })
})

describe('POST /api/summarize — what is refused before any model is called', () => {
  beforeEach(() => { calls.length = 0 })
  afterEach(() => { vi.unstubAllEnvs() })
  const post = (body: object) => request(app()).post('/api/summarize').send(body)

  it.each([
    ['no text', { locale: 'en' }, 400, /text and locale are required/],
    ['a text that is not a string', { text: ['x'], locale: 'en' }, 400, /text and locale are required/],
    ['no locale', { text: 'x' }, 400, /text and locale are required/],
    ['a text of only white space', { text: ' \n ', locale: 'en' }, 400, /text is empty/],
    ['a text over the cap', { text: 'x'.repeat(MAX_SUMMARIZE_CHARS + 1), locale: 'en' }, 413, new RegExp(`exceeds ${MAX_SUMMARIZE_CHARS} `)],
    ['a locale too long to be a code', { text: 'x', locale: 'x'.repeat(11) }, 400, /invalid locale/],
  ])('refuses %s', async (_what, body, status, message) => {
    const res = await post(body)
    expect(res.status).toBe(status)
    expect((res.body as { error: string }).error).toMatch(message)
    expect(calls).toEqual([])
  })

  it('accepts a text and a locale of exactly the longest length, and answers the summary', async () => {
    const res = await post({ text: 'x'.repeat(MAX_SUMMARIZE_CHARS), locale: 'x'.repeat(10) })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ summary: 'A line.' })
  })

  it('needs the access token on a server that has one', async () => {
    vi.stubEnv('RESUME_API_TOKEN', 'topsecret')
    const db = createResumeDb(':memory:')
    const res = await request(createApp({ db: () => db })).post('/api/summarize').send({ text: 'x', locale: 'en' })
    expect(res.status).toBe(401)
    expect(calls).toEqual([])
  })
})

describe('POST /api/summarize — the heading context', () => {
  beforeEach(() => { calls.length = 0 })
  const contextFor = async (context: unknown) => {
    const res = await request(app()).post('/api/summarize').send({ text: '  Built it.  ', locale: 'en', context })
    expect(res.status).toBe(200)
    return calls[0]
  }

  it('flattens each line, so no line can open a second block in the prompt', async () => {
    const args = await contextFor(['  Customer:\n\n Statoil ', 'Title:\tArchitect'])
    expect(args.slice(0, 3)).toEqual(['Built it.', 'en', ['Customer: Statoil', 'Title: Architect']])
  })

  it('drops what is not text, and blanks, and still answers', async () => {
    expect((await contextFor([null, 7, { a: 1 }, '   ', 'Title: Dev']))[2]).toEqual(['Title: Dev'])
  })

  it.each([['a string', 'Customer: Statoil'], ['an object', { length: 1 }], ['nothing', undefined]])('reads %s as no context', async (_what, context) => {
    expect((await contextFor(context))[2]).toEqual([])
  })

  it('caps the number of lines and the length of each', async () => {
    const got = (await contextFor(Array.from({ length: 50 }, () => 'y'.repeat(900))))[2]
    expect(got).toEqual(Array.from({ length: MAX_CONTEXT_LINES }, () => 'y'.repeat(MAX_CONTEXT_LINE_CHARS)))
  })
})

describe('POST /api/summarize — a failure', () => {
  it('passes on the status and message written for the person', async () => {
    nextError = new LlmError(503, 'No AI model is configured')
    const res = await request(app()).post('/api/summarize').send({ text: 'x', locale: 'en' })
    expect(res.status).toBe(503)
    expect(res.body).toEqual({ error: 'No AI model is configured' })
  })

  it('never shows the details of an unexpected error', async () => {
    nextError = new Error('connect failed with key sk-secret')
    const res = await request(app()).post('/api/summarize').send({ text: 'x', locale: 'en' })
    expect(res.status).toBe(500)
    expect(res.body).toEqual({ error: 'Summarize failed' })
  })
})
