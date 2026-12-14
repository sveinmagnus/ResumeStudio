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
import type { Patch } from '../../shared/agentPatches.js'

export type EntryState = 'pending' | 'applied' | 'rejected' | 'stale' | 'reverted'
export type ChangesetStatus = 'pending' | 'applied' | 'partial' | 'rejected' | 'reverted' | 'withdrawn'

export interface ChangesetEntry {
  op: string
  label: string
  why: string
  cls: 'add' | 'replace'
  patches: Patch[]
  state: EntryState
}

export interface Changeset {
  id: string
  resume_id: string
  token_id: string
  token_name: string
  summary: string
  status: ChangesetStatus
  entries: ChangesetEntry[]
  created_at: string
  resolved_at: string | null
  resolved_by: string | null
  /** Applied additions only: null until a person has looked at them. */
  reviewed_at: string | null
}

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

export interface AgentStore {
  createChangeset(input: Omit<Changeset, 'id' | 'created_at' | 'resolved_at' | 'resolved_by' | 'reviewed_at'> & { reviewed_at?: string | null }): Changeset
  getChangeset(id: string): Changeset | null
  /** Newest first; capped. */
  listChangesets(resumeId: string, opts?: { tokenId?: string; limit?: number }): Changeset[]
  updateChangeset(id: string, patch: Partial<Pick<Changeset, 'status' | 'entries' | 'resolved_at' | 'resolved_by' | 'reviewed_at'>>): void
  countPending(tokenId: string): number
  /** Item/view ids this token created in applied, not-yet-reviewed changesets on a resume. */
  ownUnreviewedIds(resumeId: string, tokenId: string): Set<string>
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

  const COLS = 'id, resume_id, token_id, token_name, summary, status, entries, created_at, resolved_at, resolved_by, reviewed_at'
  const stmt = {
    insert: db.prepare(`
      INSERT INTO agent_changesets (id, resume_id, token_id, token_name, summary, status, entries, created_at, reviewed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    get: db.prepare(`SELECT ${COLS} FROM agent_changesets WHERE id = ?`),
    list: db.prepare(`SELECT ${COLS} FROM agent_changesets WHERE resume_id = ? ORDER BY created_at DESC LIMIT ?`),
    listToken: db.prepare(`SELECT ${COLS} FROM agent_changesets WHERE resume_id = ? AND token_id = ? ORDER BY created_at DESC LIMIT ?`),
    countPending: db.prepare("SELECT COUNT(*) AS n FROM agent_changesets WHERE token_id = ? AND status = 'pending'"),
    unreviewed: db.prepare(
      "SELECT entries FROM agent_changesets WHERE resume_id = ? AND token_id = ? AND status IN ('applied', 'partial') AND reviewed_at IS NULL",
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
      const ids = new Set<string>()
      for (const r of stmt.unreviewed.all(resumeId, tokenId) as unknown as Array<{ entries: string }>) {
        let entries: ChangesetEntry[]
        try { entries = JSON.parse(r.entries) as ChangesetEntry[] } catch { continue }
        for (const e of entries) {
          if (e.state !== 'applied') continue
          for (const p of e.patches) {
            if (p.kind === 'insert_item') ids.add(String(p.item.id))
            if (p.kind === 'insert_view') ids.add(String(p.view.id))
          }
        }
      }
      return ids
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
