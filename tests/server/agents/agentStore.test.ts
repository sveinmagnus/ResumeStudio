/**
 * The changeset and audit store on its own database, so a test can write the
 * rows a real store never would — a damaged entries column, a table from before
 * a column existed, audit rows from months ago — and see the store hold up.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { openDatabase, type SqliteDatabase } from '../../../server/persistence/sqlite'
import { AUDIT_RETENTION_DAYS, createAgentStore, type AgentStore } from '../../../server/agents/agentStore'

let raw: SqliteDatabase
let store: AgentStore

function freshDb(): SqliteDatabase {
  const d = openDatabase(':memory:')
  d.exec('CREATE TABLE resumes (id TEXT PRIMARY KEY)')
  d.exec("INSERT INTO resumes (id) VALUES ('r1')")
  return d
}

beforeEach(() => {
  raw = freshDb()
  store = createAgentStore(raw)
})

const base = { resume_id: 'r1', token_id: 't', token_name: 'T', summary: 's' }

describe('reading a damaged row', () => {
  it('entries that do not parse, or are not a list, read as none rather than crashing the inbox', () => {
    const a = store.createChangeset({ ...base, status: 'pending', entries: [] })
    const b = store.createChangeset({ ...base, status: 'pending', entries: [] })
    raw.prepare('UPDATE agent_changesets SET entries = ? WHERE id = ?').run('{not json', a.id)
    raw.prepare('UPDATE agent_changesets SET entries = ? WHERE id = ?').run('{"op":"add_item"}', b.id)
    expect(store.getChangeset(a.id)?.entries).toEqual([])
    expect(store.getChangeset(b.id)?.entries).toEqual([])
    expect(store.listChangesets('r1').map((c) => c.entries)).toEqual([[], []])
  })

  it('an unreadable applied changeset is skipped when finding what the agent owns', () => {
    const bad = store.createChangeset({ ...base, status: 'applied', entries: [] })
    raw.prepare('UPDATE agent_changesets SET entries = ? WHERE id = ?').run('{not json', bad.id)
    store.createChangeset({
      ...base, status: 'applied',
      entries: [{ op: 'add_item', label: 'l', why: '', cls: 'add', state: 'applied', patches: [{ kind: 'insert_item', section: 'courses', item: { id: 'c1' } }] }],
    })
    expect(store.ownUnreviewedIds('r1', 't')).toEqual(new Map([['c1', { id: 'c1' }]]))
  })

  it('agent values that do not parse fall back to the inserted item', () => {
    const cs = store.createChangeset({
      ...base, status: 'applied',
      entries: [{ op: 'add_item', label: 'l', why: '', cls: 'add', state: 'applied', patches: [{ kind: 'insert_item', section: 'courses', item: { id: 'c1', n: 1 } }] }],
      agent_values: { c1: { id: 'c1', n: 2 } },
    })
    raw.prepare('UPDATE agent_changesets SET agent_values = ? WHERE id = ?').run('{nope', cs.id)
    expect(store.ownUnreviewedIds('r1', 't')).toEqual(new Map([['c1', { id: 'c1', n: 1 }]]))
  })
})

describe('what the agent owns', () => {
  it('counts a view it created, and never an entry that was not applied', () => {
    store.createChangeset({
      ...base, status: 'partial',
      entries: [
        { op: 'add_view', label: 'l', why: '', cls: 'add', state: 'applied', patches: [{ kind: 'insert_view', view: { id: 'v1' } }] },
        { op: 'add_item', label: 'l', why: '', cls: 'add', state: 'stale', patches: [{ kind: 'insert_item', section: 'courses', item: { id: 'c-stale' } }] },
        { op: 'add_item', label: 'l', why: '', cls: 'add', state: 'pending', patches: [{ kind: 'insert_item', section: 'courses', item: { id: 'c-pending' } }] },
      ],
    })
    expect(store.ownUnreviewedIds('r1', 't')).toEqual(new Map([['v1', { id: 'v1' }]]))
  })

  it('a pending changeset owns nothing, even with applied-looking entries', () => {
    store.createChangeset({
      ...base, status: 'pending',
      entries: [{ op: 'add_item', label: 'l', why: '', cls: 'add', state: 'applied', patches: [{ kind: 'insert_item', section: 'courses', item: { id: 'c1' } }] }],
    })
    expect(store.ownUnreviewedIds('r1', 't')).toEqual(new Map())
  })
})

describe('the schema', () => {
  it('an inbox from before agent_values gains the column, and opening twice is harmless', () => {
    const old = freshDb()
    old.exec(`CREATE TABLE agent_changesets (
      id TEXT PRIMARY KEY, resume_id TEXT NOT NULL, token_id TEXT NOT NULL, token_name TEXT NOT NULL,
      summary TEXT NOT NULL, status TEXT NOT NULL, entries TEXT NOT NULL, created_at TEXT NOT NULL,
      resolved_at TEXT, resolved_by TEXT, reviewed_at TEXT)`)
    const s = createAgentStore(old)
    const cols = (old.prepare('PRAGMA table_info(agent_changesets)').all() as unknown as Array<{ name: string }>).map((c) => c.name)
    expect(cols).toContain('agent_values')
    expect(() => createAgentStore(old)).not.toThrow()
    const cs = s.createChangeset({ ...base, status: 'applied', entries: [], agent_values: { x: { id: 'x' } } })
    expect(old.prepare('SELECT agent_values FROM agent_changesets WHERE id = ?').get(cs.id)).toEqual({ agent_values: '{"x":{"id":"x"}}' })
  })
})

describe('listing and updating', () => {
  it('lists 100 by default, never fewer than one, never more than 500', () => {
    for (let i = 0; i < 501; i++) store.createChangeset({ ...base, status: 'pending', entries: [] })
    expect(store.listChangesets('r1')).toHaveLength(100)
    expect(store.listChangesets('r1', { limit: 0 })).toHaveLength(1)
    expect(store.listChangesets('r1', { limit: -5 })).toHaveLength(1)
    expect(store.listChangesets('r1', { limit: 7 })).toHaveLength(7)
    expect(store.listChangesets('r1', { limit: 10_000 })).toHaveLength(500)
    expect(store.listChangesets('r1', { tokenId: 'other' })).toHaveLength(0)
  })

  it('an update with nothing it owns changes nothing and does not throw', () => {
    const cs = store.createChangeset({ ...base, status: 'pending', entries: [] })
    expect(() => store.updateChangeset(cs.id, {})).not.toThrow()
    expect(store.getChangeset(cs.id)).toEqual(cs)
  })

  it('stores updated entries as JSON', () => {
    const cs = store.createChangeset({ ...base, status: 'pending', entries: [] })
    const entries = [{ op: 'add_item', label: 'l', why: '', cls: 'add' as const, state: 'rejected' as const, patches: [] }]
    store.updateChangeset(cs.id, { entries, status: 'rejected' })
    expect(store.getChangeset(cs.id)).toMatchObject({ status: 'rejected', entries })
  })
})

describe('audit retention', () => {
  const DAY = 86_400_000
  const oldRow = (daysAgo: number, tool: string) => raw.prepare(
    "INSERT INTO agent_audit (at, token_id, resume_id, tool, outcome, ops, detail) VALUES (?, 't', 'r1', ?, 'ok', 0, '')",
  ).run(new Date(Date.now() - daysAgo * DAY).toISOString(), tool)
  const tools = () => store.listAudit('t', 500).map((e) => e.tool)
  const write = () => store.audit({ token_id: 't', resume_id: 'r1', tool: 'get_items', outcome: 'ok', ops: 0, detail: '' })

  it(`drops rows older than ${AUDIT_RETENTION_DAYS} days on the first write, and keeps younger ones`, () => {
    oldRow(AUDIT_RETENTION_DAYS + 1, 'expired')
    oldRow(AUDIT_RETENTION_DAYS - 1, 'kept')
    write()
    expect(tools()).toEqual(['get_items', 'kept'])
  })

  it('prunes once every 200 writes, not on each', () => {
    write()
    oldRow(AUDIT_RETENTION_DAYS + 1, 'expired')
    for (let i = 0; i < 199; i++) write()
    expect(tools()).toContain('expired')
    write()
    expect(tools()).not.toContain('expired')
  })

  it('clamps a listing to 1-500 rows', () => {
    for (let i = 0; i < 3; i++) write()
    expect(store.listAudit('t', 0)).toHaveLength(1)
    expect(store.listAudit('t')).toHaveLength(3)
  })
})
