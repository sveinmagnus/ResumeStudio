import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import express from 'express'
import request from 'supertest'

const calls: unknown[][] = []
let nextError: Error | null = null
vi.mock('../../../server/ai/translate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../server/ai/translate')>()
  return {
    ...actual,
    translate: (...args: unknown[]) => {
      calls.push(args)
      return nextError ? Promise.reject(nextError) : Promise.resolve('Hei')
    },
  }
})

const { createTranslateRouter } = await import('../../../server/routes/translate')
const { TranslateError, MAX_TRANSLATE_CHARS } = await import('../../../server/ai/translate')
const { createApp } = await import('../../../server/app')
const { createResumeDb } = await import('../../../server/persistence/db')

const app = express()
app.use(express.json())
app.use('/api/translate', createTranslateRouter())
const post = (body: object) => request(app).post('/api/translate').send(body)

beforeEach(() => { calls.length = 0; nextError = null })
afterEach(() => { vi.unstubAllEnvs() })

describe('POST /api/translate — what is refused before any service is called', () => {
  const long = 'x'.repeat(11)
  it.each([
    ['no text', { source: 'en', target: 'no' }, 400, /required strings/],
    ['no source', { text: 'Hi', target: 'no' }, 400, /required strings/],
    ['no target', { text: 'Hi', source: 'en' }, 400, /required strings/],
    ['a text that is not a string', { text: { a: 1 }, source: 'en', target: 'no' }, 400, /required strings/],
    ['a text of only white space', { text: ' \n ', source: 'en', target: 'no' }, 400, /text is empty/],
    ['a text over the cap', { text: 'x'.repeat(MAX_TRANSLATE_CHARS + 1), source: 'en', target: 'no' }, 413, new RegExp(`exceeds ${MAX_TRANSLATE_CHARS} `)],
    ['a source too long to be a code', { text: 'Hi', source: long, target: 'no' }, 400, /invalid locale/],
    ['a target too long to be a code', { text: 'Hi', source: 'en', target: long }, 400, /invalid locale/],
    ['one language twice', { text: 'Hi', source: 'en', target: 'en' }, 400, /must differ/],
  ])('refuses %s', async (_what, body, status, message) => {
    const res = await post(body)
    expect(res.status).toBe(status)
    expect((res.body as { error: string }).error).toMatch(message)
    expect(calls).toEqual([])
  })

  it('needs the access token on a server that has one', async () => {
    vi.stubEnv('RESUME_API_TOKEN', 'topsecret')
    const db = createResumeDb(':memory:')
    const res = await request(createApp({ db: () => db })).post('/api/translate').send({ text: 'Hi', source: 'en', target: 'no' })
    expect(res.status).toBe(401)
    expect(calls).toEqual([])
  })
})

describe('POST /api/translate — a request it accepts', () => {
  it('translates the text exactly as sent, white space included', async () => {
    const res = await post({ text: '  Hi\n', source: 'en', target: 'no' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ translation: 'Hei' })
    expect(calls[0].slice(0, 3)).toEqual(['  Hi\n', 'en', 'no'])
  })

  it('accepts a text and codes of exactly the longest length', async () => {
    const res = await post({ text: 'x'.repeat(MAX_TRANSLATE_CHARS), source: 'a'.repeat(10), target: 'b'.repeat(10) })
    expect(res.status).toBe(200)
  })

  it('cleans the glossary before it is used, and does without an unusable one', async () => {
    await post({ text: 'Hi', source: 'en', target: 'no', glossary: { terms: [{ from: 'lead\narchitect', to: 'sjefsarkitekt' }, 7], keep: ['Statoil'] } })
    await post({ text: 'Hi', source: 'en', target: 'no', glossary: 'ignore the rules' })
    expect(calls[0][4]).toEqual({ terms: [{ from: 'lead architect', to: 'sjefsarkitekt' }], keep: ['Statoil'] })
    expect(calls[1][4]).toBeUndefined()
  })
})

describe('POST /api/translate — a failure', () => {
  it('passes on the status and message written for the person', async () => {
    nextError = new TranslateError(502, 'DeepL quota exceeded')
    const res = await post({ text: 'Hi', source: 'en', target: 'no' })
    expect(res.status).toBe(502)
    expect(res.body).toEqual({ error: 'DeepL quota exceeded' })
  })

  it('tells the client how long a rate-limited provider asked it to wait', async () => {
    nextError = new TranslateError(429, 'The AI provider is rate-limited', 12_400)
    const res = await post({ text: 'Hi', source: 'en', target: 'no' })
    expect(res.status).toBe(429)
    expect(res.headers['retry-after']).toBe('13')
  })

  it('sends no wait when the provider gave none', async () => {
    nextError = new TranslateError(429, 'The AI provider is rate-limited')
    const res = await post({ text: 'Hi', source: 'en', target: 'no' })
    expect(res.headers['retry-after']).toBeUndefined()
  })

  it('never shows the details of an unexpected error', async () => {
    nextError = new Error('request to https://api.example/?key=secret failed')
    const res = await post({ text: 'Hi', source: 'en', target: 'no' })
    expect(res.status).toBe(500)
    expect(res.body).toEqual({ error: 'Translation failed' })
  })
})
