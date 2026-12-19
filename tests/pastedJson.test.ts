import { describe, it, expect } from 'vitest'
import { readPastedJson } from '../src/lib/ai/pastedJson'

class SchemaError extends Error {
  constructor(readonly issues: string[]) { super('schema') }
}
const issuesOf = (e: unknown) => (e instanceof SchemaError ? e.issues : null)

describe('readPastedJson', () => {
  it('returns the empty message for blank input', () => {
    expect(readPastedJson('   ', 'Paste it.', (j) => j, issuesOf)).toEqual({ kind: 'error', message: 'Paste it.' })
  })

  it('tolerates a fenced reply and returns what build made', () => {
    const r = readPastedJson('Here:\n```json\n{"a":1}\n```', 'x', (j) => (j as { a: number }).a + 1, issuesOf)
    expect(r).toEqual({ kind: 'ok', value: 2 })
  })

  it('reports invalid JSON with the parser message', () => {
    const r = readPastedJson('{"a":', 'x', (j) => j, issuesOf)
    expect(r.kind).toBe('error')
    expect(r.kind === 'error' && r.message.startsWith("That isn't valid JSON: ")).toBe(true)
  })

  it('separates schema issues from any other failure', () => {
    expect(readPastedJson('{}', 'x', () => { throw new SchemaError(['a.b missing']) }, issuesOf))
      .toEqual({ kind: 'issues', issues: ['a.b missing'] })
    expect(readPastedJson('{}', 'x', () => { throw new Error('boom') }, issuesOf))
      .toEqual({ kind: 'error', message: 'boom' })
  })
})
