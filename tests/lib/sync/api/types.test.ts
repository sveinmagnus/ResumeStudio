import { describe, it, expect } from 'vitest'
import { canWriteResume, type MeInfo } from '../../../../src/lib/sync/api/types'

// The rest of the truth table is in tests/lib/sync/api.test.ts.
describe('canWriteResume', () => {
  it('refuses a member with no account id a resume with no owner: two missing ids are not a match', () => {
    const nobody: MeInfo = { user_id: null, name: null, role: 'member', service: true, mode: 'accounts' }
    expect(canWriteResume({ owner_id: null }, nobody)).toBe(false)
  })
})
