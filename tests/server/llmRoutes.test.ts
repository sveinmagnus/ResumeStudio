import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import type { Express } from 'express'
import { ASSIST_MAX_TOKENS } from '../../src/lib/ai/llmAssist'

let app: Express

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  delete process.env.RESUME_API_TOKEN
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  const { createApp } = await import('../../server/app')
  app = createApp()
})

afterAll(() => { delete process.env.RESUME_RATE_LIMIT_MAX })
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

/** Point the server at a fake OpenAI-compatible endpoint. */
function configureLocal() {
  vi.stubEnv('LLM_PROVIDER', 'ollama')
  vi.stubEnv('LLM_OLLAMA_URL', 'http://localhost:11434')
  vi.stubEnv('LLM_MODEL', 'llama3.2:3b')
}
const chat = (content: string) => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) })

describe('GET /api/llm/status', () => {
  it('reports the model and that a localhost endpoint is local', async () => {
    configureLocal()
    const res = await request(app).get('/api/llm/status')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      configured: true, provider: 'ollama', model: 'llama3.2:3b', local: true, high_end: false,
    })
  })

  it('reports a hosted endpoint as NOT local', async () => {
    vi.stubEnv('LLM_PROVIDER', 'openai')
    vi.stubEnv('LLM_OPENAI_API_KEY', 'sk-test')
    vi.stubEnv('LLM_MODEL', 'gpt-4o-mini')
    const res = await request(app).get('/api/llm/status')
    expect(res.body).toMatchObject({ configured: true, provider: 'openai', local: false })
  })

  it('treats an OpenAI-compatible endpoint on localhost as local (LM Studio)', async () => {
    // `local` follows the HOST, not the provider name — LM Studio on this
    // machine is as private as Ollama.
    vi.stubEnv('LLM_PROVIDER', 'compat')
    vi.stubEnv('LLM_COMPAT_URL', 'http://localhost:1234/v1')
    vi.stubEnv('LLM_MODEL', 'local-model')
    const res = await request(app).get('/api/llm/status')
    expect(res.body).toMatchObject({ configured: true, local: true })
  })

  it('treats a REMOTE ollama as not local', async () => {
    vi.stubEnv('LLM_PROVIDER', 'ollama')
    vi.stubEnv('LLM_OLLAMA_URL', 'http://gpu-box.example.com:11434')
    vi.stubEnv('LLM_MODEL', 'llama3.1:8b')
    const res = await request(app).get('/api/llm/status')
    expect(res.body).toMatchObject({ local: false })
  })

  it('says nothing is configured, and leaks no model name, when off', async () => {
    vi.stubEnv('LLM_PROVIDER', 'off')
    const res = await request(app).get('/api/llm/status')
    expect(res.body).toEqual({ configured: false, provider: '', model: '', local: false, high_end: false })
  })
})

describe('POST /api/llm/complete', () => {
  it('runs the prompt and returns the reply verbatim', async () => {
    configureLocal()
    const fn = vi.fn().mockResolvedValue(chat('{"schema":"x"}'))
    vi.stubGlobal('fetch', fn)

    const res = await request(app).post('/api/llm/complete').send({ prompt: 'do the thing' })
    expect(res.status).toBe(200)
    // Verbatim: each caller has its own validator; parsing here would be a
    // second, weaker copy of it.
    expect(res.body).toEqual({ text: '{"schema":"x"}', truncated: false })

    const body = JSON.parse((fn.mock.calls[0][1] as RequestInit).body as string)
    expect(body.messages).toEqual([{ role: 'user', content: 'do the thing' }])
    // Structured answers, not creative ones.
    expect(body.temperature).toBe(0)
  })

  it('rejects an empty or missing prompt', async () => {
    configureLocal()
    expect((await request(app).post('/api/llm/complete').send({})).status).toBe(400)
    expect((await request(app).post('/api/llm/complete').send({ prompt: '   ' })).status).toBe(400)
  })

  it('rejects an oversized prompt rather than forwarding it', async () => {
    configureLocal()
    const fn = vi.fn()
    vi.stubGlobal('fetch', fn)
    const res = await request(app).post('/api/llm/complete').send({ prompt: 'x'.repeat(60_001) })
    expect(res.status).toBe(413)
    expect(fn).not.toHaveBeenCalled()
  })

  it('caps max_tokens so one request cannot generate forever', async () => {
    configureLocal()
    const fn = vi.fn().mockResolvedValue(chat('ok'))
    vi.stubGlobal('fetch', fn)
    await request(app).post('/api/llm/complete').send({ prompt: 'p', max_tokens: 999_999 })
    const body = JSON.parse((fn.mock.calls[0][1] as RequestInit).body as string)
    expect(body.max_tokens).toBeLessThanOrEqual(8192)
  })

  it('says when the model stopped at its token limit', async () => {
    configureLocal()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ choices: [{ message: { content: '{"half":' }, finish_reason: 'length' }] }),
    }))
    const res = await request(app).post('/api/llm/complete').send({ prompt: 'p' })
    expect(res.body).toEqual({ text: '{"half":', truncated: true })
  })

  it('adds room to think to what the caller asked for the answer, inside the cap', async () => {
    configureLocal()
    vi.stubEnv('LLM_HIGH_END', '1')
    const asked = async (body: Record<string, unknown>) => {
      const fn = vi.fn().mockResolvedValue(chat('ok'))
      vi.stubGlobal('fetch', fn)
      await request(app).post('/api/llm/complete').send({ prompt: 'p', ...body })
      return (JSON.parse((fn.mock.calls[0][1] as RequestInit).body as string) as { max_tokens: number }).max_tokens
    }
    expect(await asked({ max_tokens: 500 })).toBe(6500)
    expect(await asked({ max_tokens: 4096 })).toBe(8192)
    expect(await asked({ max_tokens: 8000, advanced: true })).toBe(14_000)
    expect(await asked({ max_tokens: 12_000, advanced: true })).toBe(16_384)
  })

  it('stops the model call when the client goes away, and leaves a finished one alone', async () => {
    configureLocal()
    let upstream: AbortSignal | undefined
    let answer = (_: unknown) => {}
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((resolve, reject) => {
      upstream = init.signal ?? undefined
      answer = resolve
      upstream?.addEventListener('abort', () => reject(new DOMException('gone', 'AbortError')))
    })))
    const server = app.listen(0)
    const post = () => {
      const req = http.request({
        port: (server.address() as AddressInfo).port, method: 'POST', path: '/api/llm/complete',
        headers: { 'Content-Type': 'application/json' },
      })
      req.on('error', () => {})
      req.end(JSON.stringify({ prompt: 'p' }))
      return req
    }
    try {
      const left = post()
      await vi.waitFor(() => expect(upstream).toBeDefined())
      expect(upstream!.aborted).toBe(false)
      left.destroy()
      await vi.waitFor(() => expect(upstream!.aborted).toBe(true))

      upstream = undefined
      const stayed = post()
      const ended = new Promise<void>((done) => stayed.on('response', (res) => { res.resume(); res.on('end', done) }))
      await vi.waitFor(() => expect(upstream).toBeDefined())
      answer(chat('ok'))
      await ended
      expect(upstream!.aborted).toBe(false)
    } finally {
      await new Promise((done) => server.close(done))
    }
  })

  it('leaves a reasoning model room to think before it answers', async () => {
    // The cap has to clear ASSIST_MAX_TOKENS: a model that deliberates first
    // spends its budget before writing anything, so a cap sized for the ANSWER
    // stops it before there is one. Clamping the in-item assists back down was
    // the production failure.
    configureLocal()
    const fn = vi.fn().mockResolvedValue(chat('ok'))
    vi.stubGlobal('fetch', fn)
    await request(app).post('/api/llm/complete').send({ prompt: 'p', max_tokens: ASSIST_MAX_TOKENS })
    const body = JSON.parse((fn.mock.calls[0][1] as RequestInit).body as string)
    expect(body.max_tokens).toBeGreaterThanOrEqual(ASSIST_MAX_TOKENS)
  })

  it('503s when no model is configured', async () => {
    vi.stubEnv('LLM_PROVIDER', 'off')
    const res = await request(app).post('/api/llm/complete').send({ prompt: 'p' })
    expect(res.status).toBe(503)
  })

  /**
   * The advanced gate, server side. The client already hides these features,
   * but a stale tab or a changed setting must not be able to route a whole-CV
   * review to a small model: it wouldn't fail, it would answer fluently and
   * wrongly, and the user would act on the result.
   */
  describe('the advanced gate', () => {
    it('refuses an advanced run when the model is not declared high-end', async () => {
      configureLocal()
      const fn = vi.fn()
      vi.stubGlobal('fetch', fn)
      const res = await request(app).post('/api/llm/complete').send({ prompt: 'p', advanced: true })
      expect(res.status).toBe(403)
      expect(fn).not.toHaveBeenCalled()
    })

    it('allows it, with the bigger budget, when the flag is set', async () => {
      configureLocal()
      vi.stubEnv('LLM_HIGH_END', '1')
      const fn = vi.fn().mockResolvedValue(chat('ok'))
      vi.stubGlobal('fetch', fn)

      const res = await request(app).post('/api/llm/complete')
        .send({ prompt: 'p', advanced: true, max_tokens: 999_999 })
      expect(res.status).toBe(200)
      const body = JSON.parse((fn.mock.calls[0][1] as RequestInit).body as string)
      // The advanced cap, not the ordinary 4096 one.
      expect(body.max_tokens).toBe(16_384)
    })

    it('still caps the advanced prompt, well above the ordinary limit', async () => {
      configureLocal()
      vi.stubEnv('LLM_HIGH_END', '1')
      const fn = vi.fn().mockResolvedValue(chat('ok'))
      vi.stubGlobal('fetch', fn)

      // Over the ordinary 60k cap, under the advanced one: a whole-CV bundle.
      const ok = await request(app).post('/api/llm/complete')
        .send({ prompt: 'x'.repeat(100_000), advanced: true })
      expect(ok.status).toBe(200)

      const tooBig = await request(app).post('/api/llm/complete')
        .send({ prompt: 'x'.repeat(240_001), advanced: true })
      expect(tooBig.status).toBe(413)
    })

    it('does not let the high-end flag raise the ORDINARY budget', async () => {
      configureLocal()
      vi.stubEnv('LLM_HIGH_END', '1')
      const fn = vi.fn()
      vi.stubGlobal('fetch', fn)
      const res = await request(app).post('/api/llm/complete').send({ prompt: 'x'.repeat(60_001) })
      expect(res.status).toBe(413)
      expect(fn).not.toHaveBeenCalled()
    })
  })

  it('maps an upstream failure to a safe error without leaking internals', async () => {
    configureLocal()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    const res = await request(app).post('/api/llm/complete').send({ prompt: 'p' })
    expect(res.status).toBe(502)
    expect(JSON.stringify(res.body)).not.toContain('11434')
  })

  it('never lets the request choose the endpoint (no SSRF surface)', async () => {
    configureLocal()
    const fn = vi.fn().mockResolvedValue(chat('ok'))
    vi.stubGlobal('fetch', fn)
    await request(app).post('/api/llm/complete').send({
      prompt: 'p', baseUrl: 'http://evil.example.com', model: 'pwn',
    })
    // Endpoint + model come from server config; the body's attempts are ignored.
    expect(fn.mock.calls[0][0]).toBe('http://localhost:11434/v1/chat/completions')
    const body = JSON.parse((fn.mock.calls[0][1] as RequestInit).body as string)
    expect(body.model).toBe('llama3.2:3b')
  })
})
