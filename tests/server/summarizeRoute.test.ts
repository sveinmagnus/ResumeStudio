import { describe, it, expect, vi, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'

const calls: unknown[][] = []
vi.mock('../../server/summarize', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../server/summarize')>()
  return {
    ...actual,
    summarize: (...args: unknown[]) => { calls.push(args); return Promise.resolve('A line.') },
  }
})

const { default: router } = await import('../../server/routes/summarize')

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
