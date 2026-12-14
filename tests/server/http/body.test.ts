import { describe, it, expect } from 'vitest'
import type { Request, Response } from 'express'
import { bodyOf, objectBody, trimmedString } from '../../../server/http/body'

const req = (body: unknown) => ({ body }) as Request
function res() {
  const r = { code: 0, payload: null as unknown }
  const out = {
    status(c: number) { r.code = c; return out },
    json(p: unknown) { r.payload = p; return out },
  }
  return { r, res: out as unknown as Response }
}

describe('request bodies', () => {
  it('reads an absent or non-object body as no fields', () => {
    expect(bodyOf(req(undefined))).toEqual({})
    expect(bodyOf(req(null))).toEqual({})
    expect(bodyOf(req('text'))).toEqual({})
    expect(bodyOf(req({ a: 1 }))).toEqual({ a: 1 })
  })

  it('refuses a missing object body with 400 and the given message', () => {
    const { r, res: out } = res()
    expect(objectBody(req(undefined), out, 'Body must be an object')).toBeNull()
    expect(r).toEqual({ code: 400, payload: { error: 'Body must be an object' } })
    const ok = res()
    expect(objectBody(req({ name: 'x' }), ok.res)).toEqual({ name: 'x' })
    expect(ok.r.code).toBe(0)
  })

  it('trims strings and reads anything else as empty', () => {
    expect(trimmedString('  kari  ')).toBe('kari')
    expect(trimmedString(42)).toBe('')
    expect(trimmedString(undefined)).toBe('')
  })
})
