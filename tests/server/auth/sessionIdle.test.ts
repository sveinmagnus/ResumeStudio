import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { openDatabase, type SqliteDatabase } from '../../../server/persistence/sqlite'
import { createAccountsStore, type AccountsStore } from '../../../server/auth/accounts'

/**
 * Sessions end after going unused for `RESUME_SESSION_IDLE_DAYS` (30 by
 * default). Without a limit, a session id lifted from a profile backup worked
 * for as long as the account existed.
 */
const DAY = 24 * 60 * 60 * 1000
let db: SqliteDatabase
let acc: AccountsStore
let userId = ''

const sessionRows = (): number => (db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-01-01T09:00:00Z'))
  db = openDatabase(':memory:')
  db.pragma('foreign_keys = ON')
  acc = createAccountsStore(db)
  userId = acc.createUser({ username: 'kari', displayName: 'Kari', pwHash: 'x', role: 'member' }).id
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('the session idle limit', () => {
  it('keeps a session that is used, however old it is', () => {
    const sid = acc.createSession(userId)
    for (let i = 0; i < 6; i++) {
      vi.setSystemTime(Date.now() + 20 * DAY)
      expect(acc.resolveSession(sid)?.id).toBe(userId)
    }
  })

  it('ends a session unused for longer than the default thirty days, and deletes its row', () => {
    const sid = acc.createSession(userId)
    vi.setSystemTime(Date.now() + 29 * DAY)
    expect(acc.resolveSession(sid)?.id).toBe(userId)
    vi.setSystemTime(Date.now() + 31 * DAY)
    expect(acc.resolveSession(sid)).toBeNull()
    expect(sessionRows()).toBe(0)
  })

  it('honours a configured limit', () => {
    vi.stubEnv('RESUME_SESSION_IDLE_DAYS', '2')
    const sid = acc.createSession(userId)
    vi.setSystemTime(Date.now() + 3 * DAY)
    expect(acc.resolveSession(sid)).toBeNull()
  })

  it('0 turns the limit off', () => {
    vi.stubEnv('RESUME_SESSION_IDLE_DAYS', '0')
    const sid = acc.createSession(userId)
    vi.setSystemTime(Date.now() + 400 * DAY)
    expect(acc.resolveSession(sid)?.id).toBe(userId)
    expect(acc.pruneIdleSessions()).toBe(0)
  })

  it('a sign-in sweeps the rows of sessions nobody presents again', () => {
    acc.createSession(userId)
    acc.createSession(userId)
    vi.setSystemTime(Date.now() + 45 * DAY)
    acc.createSession(userId)
    expect(sessionRows()).toBe(1)
  })
})
