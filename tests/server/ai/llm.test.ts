import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  resolveConfig, isLlmConfigured, isHighEndConfigured, llmInfo, isLocalEndpoint, chatComplete, chatReply, LlmError,
  languageNameOf, languageName, languageDirective, retryAfterMs,
  type LlmConfig,
} from '../../../server/ai/llm'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

/** A fetch mock resolving to a Response-ish object. */
function mockFetch(resp: Partial<Response> & { json?: () => Promise<unknown> }) {
  const fn = vi.fn().mockResolvedValue(resp)
  vi.stubGlobal('fetch', fn)
  return fn
}

/** An OpenAI Chat Completions success body. */
function chat(content: string) {
  return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) }
}

/** An Anthropic Messages success body. */
function claude(text: string) {
  return { ok: true, json: async () => ({ content: [{ type: 'text', text }] }) }
}

/** A full LlmConfig with overrides — every provider slot present. */
function cfg(over: Partial<LlmConfig> = {}): LlmConfig {
  return {
    provider: 'off',
    ollama: { url: '' }, openai: { apiKey: '' }, compat: { url: '', apiKey: '' },
    anthropic: { apiKey: '' }, gemini: { apiKey: '' }, mistral: { apiKey: '' },
    model: '', highEnd: false, ...over,
  }
}

/** One user message — the shape /api/llm/complete sends. */
const ASK = [{ role: 'user' as const, content: 'text' }]

describe('isLlmConfigured()', () => {
  it('needs a model, and provider-specific config', () => {
    expect(isLlmConfigured(cfg({ provider: 'off', model: 'x' }))).toBe(false)
    // ollama always has a URL (default), so a model is enough.
    expect(isLlmConfigured(cfg({ provider: 'ollama', ollama: { url: 'http://localhost:11434' }, model: '' }))).toBe(false)
    expect(isLlmConfigured(cfg({ provider: 'ollama', ollama: { url: 'http://localhost:11434' }, model: 'llama3.2' }))).toBe(true)
    expect(isLlmConfigured(cfg({ provider: 'openai', openai: { apiKey: 'sk-x' }, model: 'gpt-4o-mini' }))).toBe(true)
    expect(isLlmConfigured(cfg({ provider: 'openai', model: 'gpt-4o-mini' }))).toBe(false)
  })

  it('hosted providers are configured on an API key alone (default model)', () => {
    expect(isLlmConfigured(cfg({ provider: 'anthropic', anthropic: { apiKey: 'k' } }))).toBe(true)
    expect(isLlmConfigured(cfg({ provider: 'gemini', gemini: { apiKey: 'k' } }))).toBe(true)
    expect(isLlmConfigured(cfg({ provider: 'mistral', mistral: { apiKey: 'k' } }))).toBe(true)
    // …but not without the key.
    expect(isLlmConfigured(cfg({ provider: 'anthropic' }))).toBe(false)
  })
})

describe('isHighEndConfigured()', () => {
  it('needs BOTH a working config and the declaration', () => {
    const base = { provider: 'anthropic' as const, anthropic: { apiKey: 'k' } }
    expect(isHighEndConfigured(cfg({ ...base, highEnd: true }))).toBe(true)
    expect(isHighEndConfigured(cfg({ ...base, highEnd: false }))).toBe(false)
    // Declared high-end but nothing configured is still not high-end: the
    // advanced gate must never open on a backend that can't run anything.
    expect(isHighEndConfigured(cfg({ provider: 'anthropic', highEnd: true }))).toBe(false)
    expect(isHighEndConfigured(cfg({ provider: 'off', highEnd: true }))).toBe(false)
  })
})

describe('llmInfo()', () => {
  it('reports local/high_end, and leaks no model name when off', () => {
    const off = llmInfo(cfg({ provider: 'off', model: 'secret-model', highEnd: true }))
    expect(off).toEqual({ configured: false, provider: '', model: '', local: false, high_end: false })

    const local = llmInfo(cfg({
      provider: 'ollama', ollama: { url: 'http://localhost:11434' }, model: 'llama3.2', highEnd: true,
    }))
    expect(local).toMatchObject({ configured: true, local: true, high_end: true, model: 'llama3.2' })

    const hosted = llmInfo(cfg({ provider: 'openai', openai: { apiKey: 'k' }, model: 'gpt-4o-mini' }))
    expect(hosted).toMatchObject({ configured: true, local: false, high_end: false })
  })
})

describe('isLocalEndpoint()', () => {
  const at = (url: string) => isLocalEndpoint(cfg({ provider: 'compat', compat: { url, apiKey: '' }, model: 'm' }))

  it('knows every spelling of this machine, IPv6 loopback included', () => {
    for (const url of ['http://localhost:1234/v1', 'http://127.0.0.1:1234', 'http://[::1]:11434', 'http://[0:0:0:0:0:0:0:1]:11434']) {
      expect(at(url), url).toBe(true)
    }
  })

  it('does not call a local Ollama local when the model it serves is a cloud one', () => {
    // Ollama forwards a "-cloud" model to its hosted service: the endpoint is on
    // this machine and the text still leaves it, so the privacy line must not claim otherwise.
    const ollama = (model: string) => isLocalEndpoint(cfg({ provider: 'ollama', ollama: { url: 'http://localhost:11434' }, model }))
    expect(ollama('llama3.2:3b')).toBe(true)
    expect(ollama('gpt-oss:120b-cloud')).toBe(false)
    expect(ollama('qwen3-coder:480B-CLOUD')).toBe(false)
    expect(ollama('some-model:cloud')).toBe(false)
    // "cloud" inside a name is just a name.
    expect(ollama('cloudy:7b')).toBe(true)
    expect(ollama('my-cloud-tuned:7b')).toBe(true)
  })

  it('fails closed on another host, a lookalike and an address it cannot read', () => {
    for (const url of ['http://[2001:db8::1]:11434', 'http://localhost.example.com', 'http://192.168.1.4:11434', 'http://::1:11434', 'not a url']) {
      expect(at(url), url).toBe(false)
    }
  })
})

describe('chatReply()', () => {
  const local = cfg({ provider: 'ollama', ollama: { url: 'http://localhost:11434' }, model: 'm' })
  const claudeCfg = cfg({ provider: 'anthropic', anthropic: { apiKey: 'k' } })
  const sent = (fn: ReturnType<typeof mockFetch>) =>
    fn.mock.calls.map((c) => (JSON.parse((c[1] as RequestInit).body as string) as { max_tokens: number }).max_tokens)

  it('says whether the model stopped at its token limit, on both protocols', async () => {
    for (const [finish_reason, truncated] of [['stop', false], ['length', true]] as const) {
      mockFetch({ ok: true, json: async () => ({ choices: [{ message: { content: 'Text' }, finish_reason }] }) })
      expect(await chatReply(ASK, { maxTokens: 50 }, local)).toEqual({ text: 'Text', truncated })
    }
    for (const [stop_reason, truncated] of [['end_turn', false], ['max_tokens', true]] as const) {
      mockFetch({ ok: true, json: async () => ({ content: [{ type: 'text', text: 'Text' }], stop_reason }) })
      expect(await chatReply(ASK, { maxTokens: 50 }, claudeCfg)).toEqual({ text: 'Text', truncated })
    }
  })

  it('asks for the headroom on top of the answer, and settles for the answer when refused', async () => {
    const ok = mockFetch(chat('ok'))
    await chatReply(ASK, { maxTokens: 50, headroom: 100 }, local)
    expect(sent(ok)).toEqual([150])

    // A model with a small output limit, or a small context window, answers 400.
    const refused = vi.fn().mockResolvedValueOnce({ ok: false, status: 400 }).mockResolvedValue(chat('ok'))
    vi.stubGlobal('fetch', refused)
    expect((await chatReply(ASK, { maxTokens: 50, headroom: 100 }, local)).text).toBe('ok')
    expect(sent(refused)).toEqual([150, 50])
  })

  it('asks once only when the failure has nothing to do with the number', async () => {
    for (const status of [401, 429, 503]) {
      const fn = mockFetch({ ok: false, status })
      await expect(chatReply(ASK, { maxTokens: 50, headroom: 100 }, local)).rejects.toBeInstanceOf(LlmError)
      expect(fn, String(status)).toHaveBeenCalledTimes(1)
    }
  })

  it('stops the upstream call when the caller aborts', async () => {
    for (const config of [local, claudeCfg]) {
      const fn = mockFetch(chat('ok'))
      fn.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: 'x' } }], content: [{ type: 'text', text: 'x' }] }) })
      const gone = new AbortController()
      await chatReply(ASK, { maxTokens: 50, signal: gone.signal }, config)
      const { signal } = fn.mock.calls[0][1] as { signal: AbortSignal }
      expect(signal.aborted).toBe(false)
      gone.abort()
      expect(signal.aborted).toBe(true)
    }
  })
})

describe('resolveConfig()', () => {
  it('reads the LLM_* env vars', () => {
    vi.stubEnv('LLM_PROVIDER', 'ollama')
    vi.stubEnv('LLM_OLLAMA_URL', 'http://localhost:11434/')
    vi.stubEnv('LLM_MODEL', 'llama3.2:3b')
    const c = resolveConfig()
    expect(c.provider).toBe('ollama')
    // Trailing slash stripped
    expect(c.ollama.url).toBe('http://localhost:11434')
    expect(c.model).toBe('llama3.2:3b')
  })

  it('reads the hosted-provider API keys', () => {
    vi.stubEnv('LLM_ANTHROPIC_API_KEY', 'a')
    vi.stubEnv('LLM_GEMINI_API_KEY', 'g')
    vi.stubEnv('LLM_MISTRAL_API_KEY', 'm')
    const c = resolveConfig()
    expect(c.anthropic.apiKey).toBe('a')
    expect(c.gemini.apiKey).toBe('g')
    expect(c.mistral.apiKey).toBe('m')
  })

  it('falls back to the pre-rename SUMMARIZE_* names', () => {
    // A deployment configured before the rename must keep working — losing an
    // API key silently on upgrade is a bad way to find out about a refactor.
    vi.stubEnv('SUMMARIZE_PROVIDER', 'openai')
    vi.stubEnv('SUMMARIZE_OPENAI_API_KEY', 'sk-old')
    vi.stubEnv('SUMMARIZE_MODEL', 'gpt-4o-mini')
    const c = resolveConfig()
    expect(c.provider).toBe('openai')
    expect(c.openai.apiKey).toBe('sk-old')
    expect(c.model).toBe('gpt-4o-mini')
  })

  it('prefers the new name when both are set', () => {
    vi.stubEnv('SUMMARIZE_MODEL', 'old')
    vi.stubEnv('LLM_MODEL', 'new')
    expect(resolveConfig().model).toBe('new')
  })

  it('reads the high-end flag as a truthy word, defaulting to false', () => {
    expect(resolveConfig().highEnd).toBe(false)
    vi.stubEnv('LLM_HIGH_END', '1')
    expect(resolveConfig().highEnd).toBe(true)
    vi.stubEnv('LLM_HIGH_END', 'true')
    expect(resolveConfig().highEnd).toBe(true)
    // Anything else is off — notably the string "false", which is truthy in JS
    // and would otherwise open the advanced gate by accident.
    vi.stubEnv('LLM_HIGH_END', 'false')
    expect(resolveConfig().highEnd).toBe(false)
    vi.stubEnv('LLM_HIGH_END', '0')
    expect(resolveConfig().highEnd).toBe(false)
  })
})

describe('chatComplete()', () => {
  it('throws 503 when not configured', async () => {
    vi.stubEnv('LLM_PROVIDER', 'off')
    const err = await chatComplete(ASK, { maxTokens: 50 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect((err as LlmError).status).toBe(503)
  })

  it('posts to the ollama OpenAI-compatible endpoint with no auth header', async () => {
    vi.stubEnv('LLM_PROVIDER', 'ollama')
    vi.stubEnv('LLM_OLLAMA_URL', 'http://localhost:11434')
    vi.stubEnv('LLM_MODEL', 'llama3.2')
    const fn = mockFetch(chat('  Led a cloud migration for a bank.  '))
    const out = await chatComplete(ASK, { maxTokens: 50 })
    expect(out.trim()).toBe('Led a cloud migration for a bank.')

    const [url, opts] = fn.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://localhost:11434/v1/chat/completions')
    expect(JSON.parse(opts.body as string).model).toBe('llama3.2')
    expect((opts.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('sends a Bearer key for OpenAI', async () => {
    vi.stubEnv('LLM_PROVIDER', 'openai')
    vi.stubEnv('LLM_OPENAI_API_KEY', 'sk-secret')
    vi.stubEnv('LLM_MODEL', 'gpt-4o-mini')
    const fn = mockFetch(chat('Short.'))
    await chatComplete(ASK, { maxTokens: 50 })
    const [url, opts] = fn.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.openai.com/v1/chat/completions')
    expect((opts.headers as Record<string, string>).Authorization).toBe('Bearer sk-secret')
    // The Chat Completions shape, asserted rather than assumed: system stays a
    // message role here, which is the whole difference from the Anthropic path.
    const body = JSON.parse(opts.body as string)
    expect(body.model).toBe('gpt-4o-mini')
    expect(body.max_tokens).toBe(50)
    expect(body.messages).toEqual([{ role: 'user', content: 'text' }])
  })

  it('keeps a system prompt as a message role on the Chat Completions path', async () => {
    vi.stubEnv('LLM_PROVIDER', 'openai')
    vi.stubEnv('LLM_OPENAI_API_KEY', 'sk-secret')
    vi.stubEnv('LLM_MODEL', 'gpt-4o-mini')
    const fn = mockFetch(chat('Short.'))
    await chatComplete([{ role: 'system', content: 'You are a helper.' }, ...ASK], { maxTokens: 50 })
    const body = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.messages).toEqual([
      { role: 'system', content: 'You are a helper.' },
      { role: 'user', content: 'text' },
    ])
    // And NOT hoisted to a top-level field, which is the Anthropic convention.
    expect(body.system).toBeUndefined()
  })

  it('posts to Google\'s OpenAI-compat endpoint (Bearer) for gemini', async () => {
    vi.stubEnv('LLM_PROVIDER', 'gemini')
    vi.stubEnv('LLM_GEMINI_API_KEY', 'g-key')
    const fn = mockFetch(chat('Short.'))
    await chatComplete(ASK, { maxTokens: 50 })
    const [url, opts] = fn.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions')
    expect((opts.headers as Record<string, string>).Authorization).toBe('Bearer g-key')
  })

  it('posts to the Mistral API (Bearer) for mistral', async () => {
    vi.stubEnv('LLM_PROVIDER', 'mistral')
    vi.stubEnv('LLM_MISTRAL_API_KEY', 'm-key')
    const fn = mockFetch(chat('Short.'))
    await chatComplete(ASK, { maxTokens: 50 })
    const [url, opts] = fn.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.mistral.ai/v1/chat/completions')
    expect((opts.headers as Record<string, string>).Authorization).toBe('Bearer m-key')
  })

  it('uses the native Anthropic Messages API: x-api-key, version header, top-level system, no temperature', async () => {
    vi.stubEnv('LLM_PROVIDER', 'anthropic')
    vi.stubEnv('LLM_ANTHROPIC_API_KEY', 'sk-ant-xxx')
    vi.stubEnv('LLM_MODEL', 'claude-haiku-4-5')
    const fn = mockFetch(claude('  Led a cloud migration.  '))
    const out = await chatComplete(
      [{ role: 'system', content: 'You are a helper.' }, ...ASK],
      { maxTokens: 80 },
    )
    expect(out.trim()).toBe('Led a cloud migration.')

    const [url, opts] = fn.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    const headers = opts.headers as Record<string, string>
    expect(headers['x-api-key']).toBe('sk-ant-xxx')
    expect(headers['anthropic-version']).toBeTruthy()
    // NOT Bearer
    expect(headers.Authorization).toBeUndefined()

    const body = JSON.parse(opts.body as string)
    expect(body.model).toBe('claude-haiku-4-5')
    expect(body.max_tokens).toBe(80)
    // Current Claude models reject temperature — it must be omitted.
    expect(body.temperature).toBeUndefined()
    // The system prompt is a top-level field, not a message role.
    expect(body.system).toBe('You are a helper.')
    /*
     * The conversation itself, asserted whole rather than by absence.
     * `[].some(...)` is also false, so "no system role in messages" passed for a
     * mutant that dropped every message — the request would have carried a
     * system prompt and nothing to answer.
     */
    expect(body.messages).toEqual([{ role: 'user', content: 'text' }])
  })

  it('falls back to the anthropic default model when none is set', async () => {
    vi.stubEnv('LLM_PROVIDER', 'anthropic')
    vi.stubEnv('LLM_ANTHROPIC_API_KEY', 'k')
    const fn = mockFetch(claude('Ok.'))
    await chatComplete(ASK, { maxTokens: 50 })
    const body = JSON.parse((fn.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.model).toBe('claude-haiku-4-5')
  })

  it('maps a 401 to a 502 key-rejected error', async () => {
    vi.stubEnv('LLM_PROVIDER', 'openai')
    vi.stubEnv('LLM_OPENAI_API_KEY', 'bad')
    vi.stubEnv('LLM_MODEL', 'gpt-4o-mini')
    mockFetch({ ok: false, status: 401 })
    const err = await chatComplete(ASK, { maxTokens: 50 }).catch((e: unknown) => e)
    expect((err as LlmError).status).toBe(502)
    expect((err as LlmError).message).toMatch(/rejected the API key/i)
  })

  it('maps an Anthropic 401 the same way', async () => {
    vi.stubEnv('LLM_PROVIDER', 'anthropic')
    vi.stubEnv('LLM_ANTHROPIC_API_KEY', 'bad')
    mockFetch({ ok: false, status: 401 })
    const err = await chatComplete(ASK, { maxTokens: 50 }).catch((e: unknown) => e)
    expect((err as LlmError).message).toMatch(/rejected the API key/i)
  })

  /**
   * Separating RETRYABLE from not is the distinction worth drawing. Measured
   * against a live Gemini key, `gemini-flash-latest` answers 503 "experiencing
   * high demand" and then 429 within a handful of calls — so on a busy hosted
   * provider the transient failure is the COMMON one, and "The AI model
   * returned an error" left the user with no idea that clicking Run again was
   * the answer.
   */
  it('says a 5xx is transient and worth retrying', async () => {
    vi.stubEnv('LLM_PROVIDER', 'openai')
    vi.stubEnv('LLM_OPENAI_API_KEY', 'k')
    vi.stubEnv('LLM_MODEL', 'gpt-4o-mini')
    for (const status of [500, 502, 503, 504]) {
      mockFetch({ ok: false, status })
      const err = await chatComplete(ASK, { maxTokens: 50 }).catch((e: unknown) => e)
      expect((err as LlmError).status, String(status)).toBe(502)
      expect((err as LlmError).message, String(status)).toMatch(/try again in a moment/i)
    }
  })

  it('keeps quota exhaustion distinct from a busy provider', async () => {
    vi.stubEnv('LLM_PROVIDER', 'openai')
    vi.stubEnv('LLM_OPENAI_API_KEY', 'k')
    vi.stubEnv('LLM_MODEL', 'gpt-4o-mini')
    mockFetch({ ok: false, status: 429 })
    const err = await chatComplete(ASK, { maxTokens: 50 }).catch((e: unknown) => e)
    expect((err as LlmError).message).toMatch(/rate-limited or out of quota/i)
    // Passed on AS a 429, so a batch can tell "slow down" from "broken".
    expect((err as LlmError).status).toBe(429)
  })

  it('carries the provider’s wait hint on a quota refusal, as a number only', async () => {
    vi.stubEnv('LLM_PROVIDER', 'gemini')
    vi.stubEnv('LLM_GEMINI_API_KEY', 'k')
    vi.stubEnv('LLM_MODEL', 'gemini-x')
    const body = JSON.stringify([{ error: { code: 429, message: 'secret upstream detail', details: [
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '37s' }] } }])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 429, headers: new Headers(), text: () => Promise.resolve(body),
    }))
    const err = await chatComplete(ASK, { maxTokens: 50 }).catch((e: unknown) => e) as LlmError
    expect(err.status).toBe(429)
    expect(err.retryAfterMs).toBe(37_000)
    expect(err.message).not.toContain('secret')
  })

  it('still reports an unclassified 4xx plainly', async () => {
    vi.stubEnv('LLM_PROVIDER', 'openai')
    vi.stubEnv('LLM_OPENAI_API_KEY', 'k')
    vi.stubEnv('LLM_MODEL', 'gpt-4o-mini')
    mockFetch({ ok: false, status: 400 })
    const err = await chatComplete(ASK, { maxTokens: 50 }).catch((e: unknown) => e)
    expect((err as LlmError).message).toBe('The AI model returned an error')
  })
})

describe('the language table — inherited keys', () => {
  // The locale reaches these off the request body (POST /api/translate), and
  // `LANGUAGES[locale]?.name` reads a FUNCTION for an inherited key: its
  // `.name` is a string, so the optional chain never fires and the fallback
  // never runs. languageNameOf answering non-null is the one that matters —
  // it is the guard translateLlm uses to REFUSE a locale it can't name.
  const INHERITED = ['toString', 'constructor', 'valueOf', 'hasOwnProperty']

  it('languageNameOf returns null so an unnamed locale is refused', () => {
    for (const key of INHERITED) expect(languageNameOf(key), key).toBeNull()
    expect(languageNameOf('no')).toContain('Norwegian')
  })

  it('languageName falls back instead of naming a function', () => {
    for (const key of INHERITED) {
      expect(languageName(key), key).toBe('the same language as the input')
    }
  })

  it('languageDirective is empty for an unknown locale', () => {
    for (const key of INHERITED) expect(languageDirective(key), key).toBe('')
    expect(languageDirective('no')).toContain('bokm')
  })
})

describe('retryAfterMs() — how long a provider asked us to wait', () => {
  const now = Date.parse('2026-12-03T12:00:00Z')

  it('reads a Retry-After header in seconds', () => {
    expect(retryAfterMs('30', '', now)).toBe(30_000)
    expect(retryAfterMs('1.5', '', now)).toBe(1_500)
  })

  it('reads a Retry-After header given as an HTTP date', () => {
    expect(retryAfterMs('Thu, 03 Dec 2026 12:00:20 GMT', '', now)).toBe(20_000)
  })

  it("falls back to Gemini's retryDelay in the body", () => {
    expect(retryAfterMs(null, '{"error":{"details":[{"retryDelay":"12s"}]}}', now)).toBe(12_000)
  })

  it('prefers the header over the body', () => {
    expect(retryAfterMs('5', '"retryDelay":"50s"', now)).toBe(5_000)
  })

  it('caps an absurd wait and ignores garbage or a date in the past', () => {
    expect(retryAfterMs('86400', '', now)).toBe(5 * 60_000)
    expect(retryAfterMs('soon', '', now)).toBeUndefined()
    expect(retryAfterMs('Thu, 03 Dec 2026 11:00:00 GMT', '', now)).toBeUndefined()
    expect(retryAfterMs(null, '', now)).toBeUndefined()
  })
})
