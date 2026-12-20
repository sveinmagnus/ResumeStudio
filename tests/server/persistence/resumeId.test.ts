import { describe, it, expect } from 'vitest'
import { isValidResumeId } from '../../../server/persistence/resumeId'

describe('isValidResumeId — the id that becomes a sync-folder file name', () => {
  it('accepts every id the app mints, up to 64 characters', () => {
    expect(isValidResumeId('7f3c2b8e-1d4a-4c6b-9e2f-0a1b2c3d4e5f')).toBe(true)
    expect(isValidResumeId('legacy_id-01')).toBe(true)
    expect(isValidResumeId('a'.repeat(64))).toBe(true)
  })

  it('refuses a path, an empty or over-long id, and a non-string', () => {
    for (const bad of ['x/../../tmp/pwn', '..', 'a\\b', 'a b', 'a.json', '', 'a'.repeat(65), 'ø']) {
      expect(isValidResumeId(bad)).toBe(false)
    }
    for (const bad of [null, undefined, 42, {}, ['id']]) expect(isValidResumeId(bad)).toBe(false)
  })
})
