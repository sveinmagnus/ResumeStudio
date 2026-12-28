/**
 * @vitest-environment jsdom
 *
 * The request helpers every API call goes through: which requests echo the
 * CSRF cookie (a wrong answer is every save refused with 403, or a token sent
 * where none belongs), what a request with no body sends, and the wait a 429
 * carries to the retry logic.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ServerError, fail, headersFor, send } from '../../../../src/lib/sync/api/http'

const clearCookie = () => { document.cookie = 'rs_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/' }

beforeEach(clearCookie)
afterEach(() => { clearCookie(); vi.unstubAllGlobals() })

describe('headersFor — the CSRF echo', () => {
  it('echoes the cookie on every state-changing method, and never on a read', () => {
    document.cookie = 'rs_csrf=tok%2F123; path=/'
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(headersFor(method, false), method).toEqual({ 'x-csrf-token': 'tok/123' })
    }
    expect(headersFor('GET', false)).toEqual({})
    expect(headersFor('HEAD', false)).toEqual({})
  })

  it('sends no header when there is no cookie: an instance without accounts sets none', () => {
    expect(headersFor('POST', false)).toEqual({})
  })

  it('sends no header where there is no page to read a cookie from', () => {
    vi.stubGlobal('document', undefined)
    try {
      expect(headersFor('POST', false)).toEqual({})
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reads its own cookie among others, and not one whose name merely ends the same', () => {
    document.cookie = 'other_rs_csrf=wrong; path=/'
    expect(headersFor('POST', false)).toEqual({})
    document.cookie = 'rs_csrf=right; path=/'
    expect(headersFor('POST', false)).toEqual({ 'x-csrf-token': 'right' })
  })

  it('a cookie that will not decode sends no header rather than throwing into every save', () => {
    document.cookie = 'rs_csrf=%E0%A4%A; path=/'
    expect(() => headersFor('POST', false)).not.toThrow()
    expect(headersFor('POST', false)).toEqual({})
  })

  it('names JSON for a body unless told otherwise, and nothing without one', () => {
    expect(headersFor('GET', true)).toEqual({ 'Content-Type': 'application/json' })
    expect(headersFor('GET', true, 'application/zip')).toEqual({ 'Content-Type': 'application/zip' })
    expect(headersFor('GET', false, 'application/zip')).toEqual({})
  })
})

describe('send', () => {
  it('sends no body and no content type when none is given, and null is a body', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 })
    vi.stubGlobal('fetch', fetchMock)
    await send('POST', '/api/x')
    await send('POST', '/api/x', null)
    const [, bare] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(bare.body).toBeUndefined()
    expect(bare.headers).toEqual({})
    expect(bare.credentials).toBe('same-origin')
    const [, withNull] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(withNull.body).toBe('null')
    expect(withNull.headers).toEqual({ 'Content-Type': 'application/json' })
  })
})

describe('fail — the wait a 429 carries', () => {
  const res = (status: number, retryAfter?: string, headers = true): Response => ({
    ok: false, status, json: async () => ({}),
    ...(headers ? { headers: new Headers(retryAfter === undefined ? {} : { 'retry-after': retryAfter }) } : {}),
  } as unknown as Response)
  const caught = async (r: Response) => fail(r, 'Nope').catch((e: unknown) => e as ServerError)

  it('reads seconds as milliseconds, zero included', async () => {
    expect(await caught(res(429, '12'))).toMatchObject({ status: 429, retryAfterMs: 12_000, message: 'Nope (429)' })
    expect((await caught(res(429, '0'))).retryAfterMs).toBe(0)
  })

  it('carries none for a header that is not a number, is negative, or is on another status', async () => {
    expect((await caught(res(429, 'soon'))).retryAfterMs).toBeUndefined()
    expect((await caught(res(429, '-5'))).retryAfterMs).toBeUndefined()
    expect((await caught(res(503, '12'))).retryAfterMs).toBeUndefined()
  })

  it('does not trip on a response with no headers at all', async () => {
    const err = await caught(res(500, undefined, false))
    expect(err).toBeInstanceOf(ServerError)
    expect(err.retryAfterMs).toBeUndefined()
  })
})
