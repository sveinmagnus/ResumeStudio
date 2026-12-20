import { describe, it, expect, vi, beforeEach } from 'vitest'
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
