/**
 * What agents did and asked for: changesets and the audit log.
 *
 * A CHANGESET is one agent call's worth of resolved ops (`mcp/ops.ts`), each
 * carrying its patches with their before-values. It is the inbox item a person
 * reviews (`pending`), the record of what an apply-tier agent changed directly
 * (`applied`, unreviewed until someone says "looks right"), and the history a
 * revert works from. Changesets never live in the resume document: they are not
 * resume content, must not sync to other machines or ride the undo stack, and a
 * resume must stay readable by an older build.
 *
 * The AUDIT log records every agent call, reads included — reads are the way
 * CV content leaves the instance. It stores ids, tool names and counts, never
 * CV text, so the log is not a second copy of the personal data. Kept for
 * AUDIT_RETENTION_DAYS.
 */

import { randomUUID } from 'node:crypto'
import type { SqliteDatabase } from '../persistence/sqlite.js'
import type { Changeset, ChangesetEntry, ChangesetStatus, EntryState } from '../../shared/contracts.js'
import { touchedId as touched } from '../../shared/agentPatches.js'

export type { Changeset, ChangesetEntry, ChangesetStatus, EntryState }

export interface AuditEntry {
  at: string
  token_id: string
  resume_id: string | null
  tool: string
  outcome: 'ok' | 'error' | 'denied'
  ops: number
  detail: string
}

export const AUDIT_RETENTION_DAYS = 90

type Rec = Record<string, unknown>

/**
 * An item or view as the agent last left it, by id: what "the agent's own"
 * is compared against. Recorded when an apply-tier call lands, from the
 * document as saved.
 */
export type AgentValues = Record<string, Rec>

export interface AgentStore {
  createChangeset(input: Omit<Changeset, 'id' | 'created_at' | 'resolved_at' | 'resolved_by' | 'reviewed_at'> & { reviewed_at?: string | null; agent_values?: AgentValues }): Changeset
  getChangeset(id: string): Changeset | null
  /** Newest first; capped. */
  listChangesets(resumeId: string, opts?: { tokenId?: string; limit?: number }): Changeset[]
  updateChangeset(id: string, patch: Partial<Pick<Changeset, 'status' | 'entries' | 'resolved_at' | 'resolved_by' | 'reviewed_at'>>): void
  countPending(tokenId: string): number
  /**
   * Items and views this token created in applied, not-yet-reviewed changesets
   * on a resume, each with the value the agent last left it at. An entry is a
   * claim, not a verdict: the item is the agent's only while it still equals
   * that value (`mcp/ops.ts → agentOwns`).
   */
  ownUnreviewedIds(resumeId: string, tokenId: string): Map<string, Rec>
  audit(entry: Omit<AuditEntry, 'at'>): void
  listAudit(tokenId: string, limit?: number): AuditEntry[]
  /** Ops this token submitted (applied or queued) within the last `ms`. */
  opsSince(tokenId: string, ms: number): number
}

interface Raw {
  id: string; resume_id: string; token_id: string; token_name: string; summary: string
  status: string; entries: string; created_at: string; resolved_at: string | null
  resolved_by: string | null; reviewed_at: string | null
}

function rowOf(r: Raw): Changeset {
  let entries: ChangesetEntry[] = []
  try {
    const parsed = JSON.parse(r.entries) as unknown
    if (Array.isArray(parsed)) entries = parsed as ChangesetEntry[]
  } catch { /* a damaged row reads as empty rather than crashing the inbox */ }
  return { ...r, status: r.status as ChangesetStatus, entries }
}

export function createAgentStore(db: SqliteDatabase): AgentStore {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_changesets (
      id          TEXT PRIMARY KEY,
      resume_id   TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
      token_id    TEXT NOT NULL,
      token_name  TEXT NOT NULL,
      summary     TEXT NOT NULL,
      status      TEXT NOT NULL,
      entries     TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      resolved_at TEXT,
      resolved_by TEXT,
      reviewed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_changesets_resume ON agent_changesets(resume_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_changesets_token ON agent_changesets(token_id, status);
    CREATE TABLE IF NOT EXISTS agent_audit (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      at        TEXT NOT NULL,
      token_id  TEXT NOT NULL,
      resume_id TEXT,
      tool      TEXT NOT NULL,
      outcome   TEXT NOT NULL,
      ops       INTEGER NOT NULL DEFAULT 0,
      detail    TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_audit_token ON agent_audit(token_id, at DESC);
  `)
  // Added after the table shipped, so an existing database gains it here.
  const changesetCols = db.prepare('PRAGMA table_info(agent_changesets)').all() as unknown as Array<{ name: string }>
  if (!changesetCols.some((c) => c.name === 'agent_values')) {
    db.exec('ALTER TABLE agent_changesets ADD COLUMN agent_values TEXT')
  }

  const COLS = 'id, resume_id, token_id, token_name, summary, status, entries, created_at, resolved_at, resolved_by, reviewed_at'
  const stmt = {
    insert: db.prepare(`
      INSERT INTO agent_changesets (id, resume_id, token_id, token_name, summary, status, entries, created_at, reviewed_at, agent_values)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    get: db.prepare(`SELECT ${COLS} FROM agent_changesets WHERE id = ?`),
    list: db.prepare(`SELECT ${COLS} FROM agent_changesets WHERE resume_id = ? ORDER BY created_at DESC LIMIT ?`),
    listToken: db.prepare(`SELECT ${COLS} FROM agent_changesets WHERE resume_id = ? AND token_id = ? ORDER BY created_at DESC LIMIT ?`),
    countPending: db.prepare("SELECT COUNT(*) AS n FROM agent_changesets WHERE token_id = ? AND status = 'pending'"),
    unreviewed: db.prepare(
      "SELECT entries, agent_values FROM agent_changesets WHERE resume_id = ? AND token_id = ? AND status IN ('applied', 'partial') AND reviewed_at IS NULL ORDER BY created_at ASC, rowid ASC",
    ),
    audit: db.prepare(
      'INSERT INTO agent_audit (at, token_id, resume_id, tool, outcome, ops, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ),
    pruneAudit: db.prepare('DELETE FROM agent_audit WHERE at < ?'),
    listAudit: db.prepare(
      'SELECT at, token_id, resume_id, tool, outcome, ops, detail FROM agent_audit WHERE token_id = ? ORDER BY id DESC LIMIT ?',
    ),
    opsSince: db.prepare('SELECT COALESCE(SUM(ops), 0) AS n FROM agent_audit WHERE token_id = ? AND at >= ?'),
  }
  let auditWrites = 0

  return {
    createChangeset(input) {
      const id = randomUUID()
      const now = new Date().toISOString()
      stmt.insert.run(
        id, input.resume_id, input.token_id, input.token_name, input.summary, input.status,
        JSON.stringify(input.entries), now, input.reviewed_at ?? null,
        input.agent_values ? JSON.stringify(input.agent_values) : null,
      )
      return rowOf(stmt.get.get(id) as unknown as Raw)
    },

    getChangeset(id: string) {
      const r = stmt.get.get(id) as unknown as Raw | undefined
      return r ? rowOf(r) : null
    },

    listChangesets(resumeId, opts) {
      const limit = Math.min(Math.max(opts?.limit ?? 100, 1), 500)
      const rows = (opts?.tokenId
        ? stmt.listToken.all(resumeId, opts.tokenId, limit)
        : stmt.list.all(resumeId, limit)) as unknown as Raw[]
      return rows.map(rowOf)
    },

    updateChangeset(id, patch) {
      const sets: string[] = []
      const params: unknown[] = []
      for (const [k, v] of Object.entries(patch)) {
        if (!['status', 'entries', 'resolved_at', 'resolved_by', 'reviewed_at'].includes(k)) continue
        sets.push(`${k} = ?`)
        params.push(k === 'entries' ? JSON.stringify(v) : v)
      }
      if (!sets.length) return
      db.prepare(`UPDATE agent_changesets SET ${sets.join(', ')} WHERE id = ?`).run(...params, id)
    },

    countPending: (tokenId) => (stmt.countPending.get(tokenId) as { n: number }).n,

    ownUnreviewedIds(resumeId, tokenId) {
      const own = new Map<string, Rec>()
      // Oldest first, so a later call's record of an item replaces an earlier one.
      for (const r of stmt.unreviewed.all(resumeId, tokenId) as unknown as Array<{ entries: string; agent_values: string | null }>) {
        let entries: ChangesetEntry[]
        try { entries = JSON.parse(r.entries) as ChangesetEntry[] } catch { continue }
        let values: AgentValues = {}
        try { values = r.agent_values ? JSON.parse(r.agent_values) as AgentValues : {} } catch { /* unreadable: inserts fall back to their item */ }
        for (const e of entries) {
          if (e.state !== 'applied') continue
          for (const p of e.patches) {
            const created = p.kind === 'insert_item' ? p.item : p.kind === 'insert_view' ? p.view : null
            const id = created ? String(created.id) : touched(p)
            if (created) own.set(id, values[id] ?? created)
            else if (id && own.has(id) && values[id]) own.set(id, values[id])
          }
        }
      }
      return own
    },

    audit(entry) {
      stmt.audit.run(
        new Date().toISOString(), entry.token_id, entry.resume_id, entry.tool, entry.outcome,
        entry.ops, entry.detail.slice(0, 300),
      )
      // Prune occasionally rather than per call: one indexed delete every few
      // hundred writes keeps the table bounded at no measurable cost.
      if (++auditWrites % 200 === 1) {
        stmt.pruneAudit.run(new Date(Date.now() - AUDIT_RETENTION_DAYS * 86_400_000).toISOString())
      }
    },

    listAudit(tokenId, limit = 100) {
      return stmt.listAudit.all(tokenId, Math.min(Math.max(limit, 1), 500)) as unknown as AuditEntry[]
    },

    opsSince(tokenId, ms) {
      return (stmt.opsSince.get(tokenId, new Date(Date.now() - ms).toISOString()) as { n: number }).n
    },
  }
}
