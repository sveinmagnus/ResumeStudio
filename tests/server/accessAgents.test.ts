/**
 * Agent grants in `access.ts` — a grant NARROWS what its issuer may do and
 * never widens it, and the SQL predicate agrees with the row predicate.
 *
 * The second half matters as much as the first: `listResumes` filters in SQL
 * (`readableWhere`) while `getResume` asks `canRead`, so if the two disagree an
 * agent sees a resume in the list that it cannot open, or — the bad direction —
 * opens one the list would never have shown it.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { canRead, canWrite, canReshare, canSetAgentAccess, isUnrestricted, readableWhere, writableWhere } from '../../server/auth/access'
import type { AgentGrant, Viewer } from '../../server/auth/accounts'
import { createResumeDb, type ResumeDb } from '../../server/persistence/db'

const grant = (g: Partial<AgentGrant> = {}): AgentGrant => ({
  tokenId: 't1', tokenName: 'Agent', tier: 'propose', resumeIds: 'own', viewId: null, locales: null, ...g,
})

const owner: Viewer = { userId: 'u-owner', role: 'owner', name: 'Owner' }
const kari: Viewer = { userId: 'u-kari', role: 'member', name: 'Kari' }
const desktop: Viewer = { userId: null, role: 'owner', name: null }
const as = (v: Viewer, g: Partial<AgentGrant> = {}): Viewer => ({ ...v, grant: grant(g) })

const karis = { id: 'r-kari', owner_id: 'u-kari', visibility: 'private', agents: 'allowed' }
const olasShared = { id: 'r-ola-shared', owner_id: 'u-ola', visibility: 'instance', agents: 'allowed' }
const olas = { id: 'r-ola', owner_id: 'u-ola', visibility: 'private', agents: 'allowed' }
const blocked = { id: 'r-blocked', owner_id: 'u-kari', visibility: 'private', agents: 'blocked' }

describe('a grant narrows, never widens', () => {
  const cases: Array<[string, Viewer, typeof karis, boolean, boolean]> = [
    // [name, viewer, row, canRead, canWrite]
    ["member 'own' token reads + writes the member's own", as(kari), karis, true, true],
    ["member 'own' token does NOT reach a shared colleague's", as(kari), olasShared, false, false],
    ['member token listing a shared resume reads it, cannot write it', as(kari, { resumeIds: ['r-ola-shared'] }), olasShared, true, false],
    ["member token listing a colleague's PRIVATE resume reaches nothing", as(kari, { resumeIds: ['r-ola'] }), olas, false, false],
    ["owner 'own' token does not reach other people's resumes", as(owner), olas, false, false],
    ['owner token reaches a colleague only when listed', as(owner, { resumeIds: ['r-ola'] }), olas, true, true],
    ['a read tier never writes', as(kari, { tier: 'read' }), karis, true, false],
    ['a blocked resume is invisible to every agent', as(owner, { resumeIds: ['r-blocked'] }), blocked, false, false],
    ['a blocked resume stays visible to the person', kari, blocked, true, true],
    ["desktop 'own' covers every resume (no accounts)", as(desktop), olas, true, true],
    ['a row with no id fails an allowlist closed', as(owner, { resumeIds: ['r-ola'] }), { ...olas, id: undefined as unknown as string }, false, false],
  ]
  for (const [name, viewer, row, read, write] of cases) {
    it(`${name}`, () => {
      expect(canRead(viewer, row)).toBe(read)
      expect(canWrite(viewer, row)).toBe(write)
    })
  }

  it('an agent is never unrestricted, reshares nothing, and cannot flip the opt-out', () => {
    const agent = as(owner, { tier: 'apply', resumeIds: ['r-kari'] })
    expect(isUnrestricted(agent)).toBe(false)
    expect(canReshare(agent, karis)).toBe(false)
    expect(canSetAgentAccess(agent, karis)).toBe(false)
    expect(canSetAgentAccess(kari, karis)).toBe(true)
    expect(canSetAgentAccess({ userId: 'u-ola', role: 'member', name: null }, karis)).toBe(false)
  })

  it('binds the allowlist as one parameter, never into the SQL text', () => {
    const w = readableWhere(as(owner, { resumeIds: ["x'); DROP TABLE resumes;--"] }))!
    expect(w.sql).not.toContain('DROP')
    expect(w.params).toContain(JSON.stringify(["x'); DROP TABLE resumes;--"]))
    expect(writableWhere(as(kari, { tier: 'read' }))!.sql).toContain('0')
  })
})

describe('the SQL predicate agrees with the row predicate', () => {
  let db: ResumeDb
  const ids: Record<string, string> = {}
  const person = (id: string, role: 'owner' | 'member'): Viewer => ({ userId: id, role, name: id })

  beforeEach(() => {
    db = createResumeDb(':memory:')
    const o = db.accounts.createUser({ username: 'own', displayName: 'O', pwHash: 'x', role: 'owner' })
    const k = db.accounts.createUser({ username: 'kar', displayName: 'K', pwHash: 'x', role: 'member' })
    const l = db.accounts.createUser({ username: 'ola', displayName: 'L', pwHash: 'x', role: 'member' })
    ids.o = o.id; ids.k = k.id; ids.l = l.id
    ids.kp = db.createResume(person(k.id, 'member'), { name: 'kp', data: {} }).id
    ids.lp = db.createResume(person(l.id, 'member'), { name: 'lp', data: {} }).id
    ids.ls = db.createResume(person(l.id, 'member'), { name: 'ls', data: {} }).id
    ids.op = db.createResume(person(o.id, 'owner'), { name: 'op', data: {} }).id
    ids.kb = db.createResume(person(k.id, 'member'), { name: 'kb', data: {} }).id
    db.setVisibility(person(l.id, 'member'), ids.ls, 'instance')
    db.setAgentAccess(person(k.id, 'member'), ids.kb, 'blocked')
  })

  it('list and open agree for every viewer and grant shape', () => {
    const viewers: Viewer[] = [
      { ...person(ids.k, 'member'), grant: grant() },
      { ...person(ids.k, 'member'), grant: grant({ resumeIds: [ids.ls, ids.lp, ids.kb] }) },
      { ...person(ids.o, 'owner'), grant: grant() },
      { ...person(ids.o, 'owner'), grant: grant({ resumeIds: [ids.lp, ids.kb] }) },
      { ...person(ids.o, 'owner'), grant: grant({ resumeIds: [] }) },
      { ...person(ids.l, 'member'), grant: grant({ tier: 'read' }) },
    ]
    const all = [ids.kp, ids.lp, ids.ls, ids.op, ids.kb]
    for (const v of viewers) {
      const listed = db.listResumes(v).map((m) => m.id).sort()
      const openable = all.filter((id) => db.getResume(v, id) !== null).sort()
      expect(listed, JSON.stringify(v.grant)).toEqual(openable)
    }
    expect(db.listResumes({ ...person(ids.k, 'member'), grant: grant() }).map((m) => m.id).sort()).toEqual([ids.kp].sort())
  })

  it('an agent save is refused (as not-found) for a read tier or a resume outside the grant', () => {
    const read = { ...person(ids.k, 'member'), grant: grant({ tier: 'read' }) }
    expect(db.saveResume(read, ids.kp, { x: 1 }).status).toBe('not-found')
    const narrow = { ...person(ids.o, 'owner'), grant: grant({ resumeIds: [ids.lp] }) }
    expect(db.saveResume(narrow, ids.kp, { x: 1 }).status).toBe('not-found')
    expect(db.saveResume(narrow, ids.lp, { x: 1 }).status).toBe('saved')
  })

  it('agents cannot delete, rename, reshare or reassign even what they may write', () => {
    const agent = { ...person(ids.k, 'member'), grant: grant({ tier: 'apply' }) }
    expect(db.setVisibility(agent, ids.kp, 'instance')).toBe(false)
    expect(db.setOwner({ ...person(ids.o, 'owner'), grant: grant({ tier: 'apply', resumeIds: [ids.kp] }) }, ids.kp, ids.o)).toBe(false)
    expect(db.setAgentAccess(agent, ids.kp, 'blocked')).toBe(false)
  })
})
