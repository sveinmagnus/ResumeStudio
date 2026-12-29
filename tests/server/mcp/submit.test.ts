/**
 * One agent write call, called directly: who may send it, how much, what lands
 * now and what waits for a person.
 *
 * tests/server/mcp.test.ts sends changes through the endpoint, where the tool
 * list already hides a tool the tier may not use. The checks here are the
 * second lock behind that list, so they are asked directly. The other half is
 * the record of what the agent left its own additions at: it is what decides
 * whether the agent's next edit of an item is still its own, or replaces a
 * person's words.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createResumeDb, type ResumeDb } from '../../../server/persistence/db'
import {
  localesOf, submitChanges, MAX_OPS_PER_CALL, MAX_OPS_PER_DAY, type SubmitMode, type SubmitResult,
} from '../../../server/mcp/submit'
import { rev } from '../../../server/mcp/digest'
import { applyEntries } from '../../../shared/agentPatches'
import type { AgentGrant, Viewer } from '../../../server/auth/accounts'
import { emptyStore, makeCourse, makeProject, makeResume, makeSkill } from '../../fixtures'

type Rec = Record<string, unknown>

let db: ResumeDb
let kari: Viewer
let resumeId: string

function agent(over: Partial<AgentGrant> = {}): Viewer {
  const tokenId = db.agentTokens.mint({ userId: kari.userId, name: 'Agent', tier: 'apply', resumeIds: 'own' }).token.id
  return { ...kari, grant: { tokenId, tokenName: 'Agent', tier: 'apply', resumeIds: 'own', viewId: null, locales: null, ...over } }
}
const highlight = (text: string): Rec => ({ op: 'add_highlight', item_id: 'p1', text })
const send = (v: Viewer, ops: unknown, mode: SubmitMode = 'apply', summary: unknown = 'A batch'): SubmitResult =>
  submitChanges(db, v, resumeId, summary, ops, mode)
const stored = () => db.getResume(kari, resumeId)!
const courses = () => stored().data.courses as Rec[]
const course = (id: string) => courses().find((c) => c.id === id)!

beforeEach(() => {
  db = createResumeDb(':memory:')
  const u = db.accounts.createUser({ username: 'kari', displayName: 'Kari', pwHash: 'x', role: 'member' })
  kari = { userId: u.id, role: u.role, name: u.display_name }
  const data = {
    ...emptyStore(), resume: makeResume(),
    projects: [makeProject({ id: 'p1' })],
    courses: [makeCourse({ id: 'c1', name: { en: 'Scrum' } })],
  }
  resumeId = db.createResume(kari, { name: 'Kari CV', data }).id
})
afterEach(() => db.close())

describe('localesOf', () => {
  it('gives the resume\'s languages, keeping only real codes', () => {
    expect(localesOf({ resume: { supported_locales: ['en', 5, null, 'no'] } }, 'no')).toEqual({ primary: 'no', locales: ['en', 'no'] })
  })

  it('falls back to the primary language alone when none are stored', () => {
    for (const resume of [{}, { supported_locales: [] }, { supported_locales: 'en' }, null]) {
      expect(localesOf({ resume }, 'no')).toEqual({ primary: 'no', locales: ['no'] })
    }
  })

  it('takes the first language when the primary is not one of them', () => {
    expect(localesOf({ resume: { supported_locales: ['no', 'se'] } }, 'en').primary).toBe('no')
  })
})

describe('who may send changes', () => {
  /** The answer to one addition, and whether anything was written for it. */
  const attempt = (v: Viewer, mode: SubmitMode) => {
    const before = JSON.stringify(stored())
    const { ok, error } = send(v, [highlight('A')], mode)
    return { ok, error, wrote: JSON.stringify(stored()) !== before || db.agents.listChangesets(resumeId).length > 0 }
  }
  const refusal = (error: string) => ({ ok: false, error, wrote: false })

  it('refuses a caller that is not an agent', () => {
    expect(attempt(kari, 'propose')).toEqual(refusal('not an agent request'))
    expect(attempt(kari, 'apply')).toEqual(refusal('not an agent request'))
  })

  it('refuses a read token either way of sending', () => {
    expect(attempt(agent({ tier: 'read' }), 'propose')).toEqual(refusal('this token is read-only'))
    expect(attempt(agent({ tier: 'read' }), 'apply')).toEqual(refusal('this token is read-only'))
  })

  it('refuses a propose token that asks to apply', () => {
    expect(attempt(agent({ tier: 'propose' }), 'apply')).toEqual(refusal('this token may only propose changes'))
  })

  it('refuses a token bound to a view, whatever its tier', () => {
    expect(attempt(agent({ viewId: 'v1' }), 'apply')).toEqual(refusal('a view-scoped token is read-only'))
    expect(attempt(agent({ viewId: 'v1', tier: 'propose' }), 'propose')).toEqual(refusal('a view-scoped token is read-only'))
  })

  it('answers a resume outside the grant as missing', () => {
    expect(attempt(agent({ resumeIds: ['another'] }), 'apply')).toEqual(refusal('resume not found'))
  })

  it('queues even an apply token\'s additions when it chose to propose', () => {
    const r = send(agent(), [highlight('A')], 'propose')
    expect(r.applied).toBeUndefined()
    expect(r.queued!.ops).toHaveLength(1)
    expect(stored().meta.version).toBe(1)
  })
})

describe('the shape of a call', () => {
  it('needs a summary of three characters or more besides the spaces', () => {
    for (const summary of [null, 42, '', '  ab  ']) {
      expect(send(agent(), [highlight('A')], 'propose', summary), String(summary)).toMatchObject({ ok: false, error: expect.stringMatching(/^summary is required/) })
    }
    expect(send(agent(), [highlight('A')], 'propose', 'abc').ok).toBe(true)
  })

  it('stores the summary as one line of at most 300 characters', () => {
    send(agent(), [highlight('A')], 'propose', '  Two \n\n lines ')
    expect(db.agents.listChangesets(resumeId)[0].summary).toBe('Two lines')
    const v = agent()
    send(v, [highlight('B')], 'propose', 'x'.repeat(400))
    expect(db.agents.listChangesets(resumeId, { tokenId: v.grant!.tokenId })[0].summary).toBe('x'.repeat(300))
  })

  it('needs a list with at least one op', () => {
    for (const ops of [undefined, [], 'add_highlight', { op: 'add_highlight', length: 1 }]) {
      expect(send(agent(), ops)).toEqual({ ok: false, error: 'ops must be a non-empty list' })
    }
  })

  it('takes a full call and refuses one op more', () => {
    const ops = Array.from({ length: MAX_OPS_PER_CALL + 1 }, (_, i) => ({ op: 'add_item', section: 'courses', fields: { name: `Course ${i}` } }))
    expect(send(agent(), ops)).toEqual({ ok: false, error: `at most ${MAX_OPS_PER_CALL} ops per call` })
    expect(courses()).toHaveLength(1)
    expect(send(agent(), ops.slice(1)).applied!.ops).toHaveLength(MAX_OPS_PER_CALL)
  })
})

describe('the daily budget', () => {
  it('lets a token use its last op of the day, and nothing past it', () => {
    const v = agent()
    db.agents.audit({ token_id: v.grant!.tokenId, resume_id: resumeId, tool: 'apply_changes', outcome: 'ok', ops: MAX_OPS_PER_DAY - 1, detail: '' })
    const refusal = { ok: false, error: `daily limit of ${MAX_OPS_PER_DAY} ops reached for this token` }
    expect(send(v, [highlight('A'), highlight('B')])).toEqual(refusal)
    expect(send(v, [highlight('A')]).ok).toBe(true)
    expect(send(v, [highlight('B')])).toEqual(refusal)
    // Another token of the same person has its own.
    expect(send(agent(), [highlight('B')]).ok).toBe(true)
  })
})

describe('what lands and what waits', () => {
  const rename = { op: 'set_text', section: 'courses', item_id: 'c1', field: 'name', locale: 'en', text: 'Agile', expect_rev: rev('Scrum') }

  it('says which op is which, by its place in the call', () => {
    const r = send(agent(), [rename, highlight('A')])
    expect(r).toMatchObject({ ok: true, version: 2 })
    expect(r.applied).toEqual({ changeset_id: expect.any(String), ops: [{ index: 1, label: expect.stringMatching(/^Add highlight .* Acme$/), state: 'applied' }] })
    expect(r.queued).toEqual({ changeset_id: expect.any(String), ops: [{ index: 0, label: expect.stringContaining('Scrum') }] })
    expect(db.agents.getChangeset(r.applied!.changeset_id)).toMatchObject({ status: 'applied', entries: [{ op: 'add_highlight', state: 'applied' }] })
    expect(db.agents.getChangeset(r.queued!.changeset_id)).toMatchObject({ status: 'pending', entries: [{ op: 'set_text', state: 'pending' }] })
    expect(course('c1').name).toEqual({ en: 'Scrum' })
  })

  it('holds an addition that will not apply without a queued op back with it, and saves nothing', () => {
    const r = send(agent(), [
      { op: 'set_field', section: 'courses', item_id: 'c1', field: 'skill_ids', value: ['Go'] },
      { op: 'link', section: 'courses', item_id: 'c1', kind: 'skill', name: 'Rust' },
    ])
    expect(r.applied).toBeUndefined()
    expect(r.queued!.ops.map((o) => o.index)).toEqual([0, 1])
    expect(db.agents.getChangeset(r.queued!.changeset_id)!.entries.map((e) => e.state)).toEqual(['pending', 'pending'])
    expect(r.version).toBe(1)
    expect(stored().meta).toMatchObject({ version: 1, saved_by: null })
    expect(course('c1').skill_ids).toEqual([])
  })

  it('never applies a link to a skill that only a queued change creates', () => {
    // Applied alone, the link saved an id no registry entry had: dangling until
    // the person accepted the queued change, and for good if they rejected it.
    const r = send(agent(), [
      { op: 'set_field', section: 'courses', item_id: 'c1', field: 'skill_ids', value: ['Go'] },
      { op: 'link', section: 'projects', item_id: 'p1', kind: 'skill', name: 'Go' },
      highlight('Unrelated'),
    ])
    expect(r.applied!.ops).toEqual([{ index: 2, label: expect.any(String), state: 'applied' }])
    expect(r.queued!.ops.map((o) => o.index)).toEqual([0, 1])
    const { data } = stored()
    expect(data.skills).toEqual([])
    expect((data.projects as Rec[])[0].skills).toEqual([])
  })

  it('holds back an addition only a queued removal makes room for, and queues the ops in the order they were sent', () => {
    const v = agent()
    send(v, [highlight('A')])
    const read = rev((stored().data.projects as Rec[])[0].highlights)
    const r = send(agent(), [
      { op: 'remove_highlight', item_id: 'p1', index: 0, expect_rev: read, why: 'To be said again last' },
      highlight('A'),
      rename,
      highlight('B'),
    ])
    expect(r.applied!.ops.map((o) => o.index)).toEqual([3])
    expect(r.queued!.ops.map((o) => o.index)).toEqual([0, 1, 2])
    expect(db.agents.getChangeset(r.queued!.changeset_id)!.entries.map((e) => e.op)).toEqual(['remove_highlight', 'add_highlight', 'set_text'])
    expect((stored().data.projects as Rec[])[0].highlights).toEqual([{ en: 'A' }, { en: 'B' }])
  })

  it('holds back a link to a skill that a held-back project creates', () => {
    // Op 1 waits for the role op 0 creates, so the skill op 1 creates waits too, and op 2 with it.
    const r = send(agent(), [
      { op: 'set_field', section: 'projects', item_id: 'p1', field: 'roles', value: ['Lead'] },
      { op: 'add_item', section: 'projects', fields: { customer: 'Globex', roles: ['Lead'], skills: ['Zig'] } },
      { op: 'link', item_id: 'p1', kind: 'skill', name: 'Zig' },
      highlight('Unrelated'),
    ])
    expect(r.applied!.ops.map((o) => o.index)).toEqual([3])
    expect(r.queued!.ops.map((o) => o.index)).toEqual([0, 1, 2])
    expect(stored().data.skills).toEqual([])
    expect((stored().data.projects as Rec[])[0].skills).toEqual([])
  })

  it('proposes two languages in one call as two, so accepting both adds both', () => {
    const r = send(agent(), [{ op: 'add_language', locale: 'de' }, { op: 'add_language', locale: 'fr' }])
    const { entries } = db.agents.getChangeset(r.queued!.changeset_id)!
    const out = applyEntries(stored().data, entries.map((e) => e.patches))
    expect(out.stale).toEqual([])
    expect((out.data.resume as Rec).supported_locales).toEqual(['en', 'no', 'de', 'fr'])
    expect(send(agent(), [{ op: 'add_language', locale: 'de' }, { op: 'add_language', locale: 'de' }]).op_errors)
      .toEqual([{ index: 1, error: 'the resume already has de' }])
  })

  it('refuses an op whose own changes do not all fit, rather than queueing half of it', () => {
    // Two courses with one id: the second reference can never be taken off, so
    // the change would sit in the inbox and go stale the moment it was accepted.
    const full = stored()
    db.saveResume(kari, resumeId, {
      ...full.data,
      skills: [makeSkill({ id: 's1', name: { en: 'Go' } })],
      courses: [makeCourse({ id: 'twin', skill_ids: ['s1'] }), makeCourse({ id: 'twin', skill_ids: ['s1'] })],
    }, undefined, full.meta.version)
    const r = send(agent(), [highlight('A'), { op: 'remove_registry_entry', kind: 'skill', entry_id: 's1', why: 'Nobody uses it any more' }])
    expect(r).toMatchObject({ ok: false, op_errors: [{ index: 1, error: expect.stringMatching(/^conflicts/) }] })
    expect(db.agents.listChangesets(resumeId)).toEqual([])
    expect((stored().data.projects as Rec[])[0].highlights).toEqual([])
  })

  it('writes nothing over a save that landed while it was applying', () => {
    // The person's save arrives between the agent's read of the resume and its write.
    const racing: ResumeDb = {
      ...db,
      getResume(v, id) {
        const read = db.getResume(v, id)
        if (v.grant) db.saveResume(kari, id, { ...read!.data, courses: [makeCourse({ id: 'c1', name: { en: 'By hand' } })] })
        return read
      },
    }
    const r = submitChanges(racing, agent(), resumeId, 'A batch', [highlight('A')], 'apply')
    expect(r).toEqual({ ok: false, error: 'the resume changed while applying; read it again and resend' })
    expect(course('c1').name).toEqual({ en: 'By hand' })
    expect((stored().data.projects as Rec[])[0].highlights).toEqual([])
    expect(db.agents.listChangesets(resumeId)).toEqual([])
  })
})

describe('the audit trail of a write', () => {
  const trail = (v: Viewer) => db.agents.listAudit(v.grant!.tokenId)

  it('counts what was applied and queued, by the tool that was called, and never quotes the text', () => {
    const v = agent()
    send(v, [highlight('Secret client'), { op: 'set_dates', section: 'courses', item_id: 'c1', dates: { start: '2020' } }])
    expect(trail(v)).toMatchObject([{ tool: 'apply_changes', resume_id: resumeId, outcome: 'ok', ops: 2, detail: '1 applied, 1 queued' }])
    expect(JSON.stringify(trail(v))).not.toContain('Secret')
    const p = agent()
    send(p, [highlight('B')], 'propose')
    expect(trail(p)).toMatchObject([{ tool: 'propose_changes', outcome: 'ok', ops: 1, detail: '0 applied, 1 queued' }])
  })

  it('records a refused call as an error that spent none of the day\'s ops', () => {
    const v = agent()
    expect(send(v, [highlight('A'), { op: 'nope' }])).toMatchObject({ ok: false, error: expect.stringMatching(/^no changes were made/), op_errors: [{ index: 1 }] })
    expect(trail(v)).toMatchObject([{ tool: 'apply_changes', outcome: 'error', ops: 0, detail: '1 invalid of 2' }])
    expect((stored().data.projects as Rec[])[0].highlights).toEqual([])
  })
})

describe('whether an addition is still the agent\'s own', () => {
  const NAME = { op: 'set_text', section: 'courses', field: 'name', locale: 'en' }
  const fill = (item_id: string, text: string) => ({ op: 'set_text', section: 'courses', item_id, field: 'description', locale: 'en', text })
  const nameOp = (id: string, text: string) => ({ ...NAME, item_id: id, text, expect_rev: rev((course(id).name as Rec).en) })
  function addCourse(v: Viewer, name: string): string {
    expect(send(v, [{ op: 'add_item', section: 'courses', fields: { name } }]).applied!.ops).toHaveLength(1)
    return String(courses().find((c) => (c.name as Rec).en === name)!.id)
  }
  function editByHand(id: string, over: Rec): void {
    const full = stored()
    db.saveResume(kari, resumeId, { ...full.data, courses: courses().map((c) => (c.id === id ? { ...c, ...over } : c)) }, undefined, full.meta.version)
  }

  it('stays its own through one edit after another', () => {
    const v = agent()
    const id = addCourse(v, 'Go 1')
    for (const name of ['Go 2', 'Go 3', 'Go 4']) {
      const r = send(v, [nameOp(id, name)])
      expect(r.queued, name).toBeUndefined()
      expect((course(id).name as Rec).en).toBe(name)
    }
  })

  it('holds for a view it created, through one edit after another, until a person edits it', () => {
    const v = agent()
    const view = () => (stored().data.views as Rec[]).find((x) => x.name !== 'Theirs')!
    const rename = (name: string) => send(v, [{ op: 'update_view', view_id: view().id, expect_rev: rev(view()), name }])
    expect(send(v, [{ op: 'create_view', name: 'Bid' }]).applied!.ops).toHaveLength(1)
    for (const name of ['Bid 2', 'Bid 3', 'Bid 4']) {
      expect(rename(name).queued, name).toBeUndefined()
      expect(view().name).toBe(name)
    }
    const full = stored()
    db.saveResume(kari, resumeId, { ...full.data, views: [{ ...view(), purpose: 'For the board' }] }, undefined, full.meta.version)
    expect(rename('Bid 5').applied).toBeUndefined()
    expect(view().name).toBe('Bid 4')
  })

  it('stays its own when one call edits it twice', () => {
    const v = agent()
    const id = addCourse(v, 'Go 1')
    const r = send(v, [nameOp(id, 'Go 2'), { ...NAME, item_id: id, text: 'Go 3', expect_rev: rev('Go 2') }])
    expect(r.queued).toBeUndefined()
    expect(send(v, [nameOp(id, 'Go 4')]).queued).toBeUndefined()
  })

  it('is not another token\'s', () => {
    const id = addCourse(agent(), 'Go 1')
    const r = send(agent(), [nameOp(id, 'Go 2')])
    expect(r.applied).toBeUndefined()
    expect(r.queued!.ops).toHaveLength(1)
  })

  it('is not claimed back by filling an empty field after a person edited it', () => {
    const v = agent()
    const id = addCourse(v, 'Go 1')
    editByHand(id, { name: { en: 'Go for engineers' } })
    expect(send(v, [fill(id, 'Three days.')]).applied!.ops).toHaveLength(1)
    const r = send(v, [nameOp(id, 'Go 2')])
    expect(r.applied).toBeUndefined()
    expect(r.queued!.ops).toHaveLength(1)
    expect((course(id).name as Rec).en).toBe('Go for engineers')
  })

  it('never covers a person\'s item the agent filled a field of', () => {
    const v = agent()
    send(v, [fill('c1', 'Two days.')])
    expect(send(v, [nameOp('c1', 'Agile')]).applied).toBeUndefined()
    expect((course('c1').name as Rec).en).toBe('Scrum')
  })
})
