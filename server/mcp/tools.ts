/**
 * The MCP tool surface. What an agent can call, and nothing else.
 *
 * WHAT IS ABSENT IS THE POINT. There is no tool to delete a resume, delete an
 * item outright, change ownership or visibility, restore a snapshot, or change
 * settings. Every field the editor shows IS reachable, but removing anything,
 * and replacing anything that is there, exists only as a PROPOSAL a person
 * accepts in the inbox. A capability that is not exposed cannot be
 * reached by a prompt injection, however persuasive. `tests/server/mcp.test.ts`
 * pins the exact tool list so adding one is a deliberate test change.
 *
 * Every tool runs as the agent's `Viewer` (issuer ∩ grant, `access.ts`), so a
 * resume outside the grant answers exactly as one that does not exist.
 */

import type { Viewer } from '../auth/accounts.js'
import type { ResumeDb, ResumeMeta } from '../persistence/db.js'
import { canWrite } from '../auth/access.js'
import { AGENT_SECTIONS, agentFieldsOf, isAgentSection } from './fields.js'
import { itemView, itemMatches, itemLabel, rev } from './digest.js'
import { scopeToView } from './viewScope.js'
import { submitChanges, localesOf, MAX_OPS_PER_CALL } from './submit.js'
import { OP_NAMES, VIEW_SECTION_KEYS, LINK_SITES, orderRev } from './ops.js'
import { describeOps, OPS_SUMMARY } from './opDocs.js'
import { readableHeader } from './viewFormat.js'
import { resolveViewPackage } from '../../shared/viewProfile.js'
import { isRec, str, items, type Rec } from './rec.js'

export interface ToolContext {
  db: ResumeDb
  viewer: Viewer
}

export class ToolError extends Error {}

export interface ToolDef {
  name: string
  title: string
  description: string
  inputSchema: Rec
  annotations: Rec
  /** Shown only to tokens this returns true for. */
  available: (viewer: Viewer) => boolean
  run: (ctx: ToolContext, args: Rec) => unknown
}

const RESUME_ID = { type: 'string', description: 'Resume id from list_resumes.' }

/** A resume as this agent may see it: through its view when the grant has one. */
function load(ctx: ToolContext, resumeId: unknown): { meta: ResumeMeta; data: Rec; primary: string; locales: string[] } {
  const id = str(resumeId)
  const full = id ? ctx.db.getResume(ctx.viewer, id) : null
  if (!full) throw new ToolError('resume not found')
  let data = full.data
  const viewId = ctx.viewer.grant?.viewId
  if (viewId) {
    const scoped = scopeToView(data, viewId)
    if (!scoped) throw new ToolError('resume not found')
    data = scoped
  }
  const { primary, locales } = localesOf(data, full.meta.primary_locale)
  return { meta: full.meta, data, primary, locales }
}

function audit(ctx: ToolContext, tool: string, resumeId: string | null, detail = ''): void {
  const g = ctx.viewer.grant
  if (g) ctx.db.agents.audit({ token_id: g.tokenId, resume_id: resumeId, tool, outcome: 'ok', ops: 0, detail })
}

const canPropose = (v: Viewer) => !!v.grant && v.grant.tier !== 'read' && !v.grant.viewId
const canApply = (v: Viewer) => !!v.grant && v.grant.tier === 'apply' && !v.grant.viewId
const always = () => true
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }

const OPS_SCHEMA = {
  type: 'array',
  minItems: 1,
  maxItems: MAX_OPS_PER_CALL,
  items: {
    type: 'object',
    properties: {
      op: { type: 'string', enum: OP_NAMES },
      section: { type: 'string', enum: [...AGENT_SECTIONS] },
      item_id: { type: 'string' },
      item_ids: { type: 'array', items: { type: 'string' } },
      field: { type: 'string' },
      locale: { type: 'string' },
      index: { type: 'integer' },
      expect_rev: { type: 'string' },
      kind: { type: 'string', enum: ['skill', 'role', 'industry'], description: 'link, unlink and the registry ops.' },
      entry_id: { type: 'string', description: 'A registry entry, from get_registry.' },
      view_id: { type: 'string' },
      why: { type: 'string', description: 'Required for anything that removes: a reason the user can judge.' },
    },
    required: ['op'],
    additionalProperties: true,
  },
}

function changesetSummary(c: { id: string; summary: string; status: string; created_at: string; resolved_at: string | null; reviewed_at: string | null; entries: Array<{ label: string; cls: string; state: string }> }): Rec {
  return {
    id: c.id,
    summary: c.summary,
    status: c.status,
    created_at: c.created_at,
    resolved_at: c.resolved_at,
    reviewed: c.reviewed_at !== null,
    ops: c.entries.map((e) => ({ label: e.label, class: e.cls, state: e.state })),
  }
}

export const TOOLS: readonly ToolDef[] = [
  {
    name: 'list_resumes',
    title: 'List resumes',
    description: 'The resumes this connection may read, with their languages and whether you may propose changes to them.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ,
    available: always,
    run(ctx) {
      const rows = ctx.db.listResumes(ctx.viewer)
      audit(ctx, 'list_resumes', null, `${rows.length} resumes`)
      return {
        resumes: rows.map((m) => ({
          id: m.id,
          name: m.name,
          primary_locale: m.primary_locale,
          secondary_locale: m.secondary_locale,
          saved_at: m.saved_at,
          access: canPropose(ctx.viewer) && canWrite(ctx.viewer, m) ? 'propose' : 'read',
        })),
      }
    },
  },
  {
    name: 'get_outline',
    title: 'Resume outline',
    description: 'Every section with its items (id + label) and its order_rev (for reorder), the profiles and their competency bundles, the views, the languages, and how many text slots are still empty per language. Start here.',
    inputSchema: { type: 'object', properties: { resume_id: RESUME_ID }, required: ['resume_id'], additionalProperties: false },
    annotations: READ,
    available: always,
    run(ctx, args) {
      const r = load(ctx, args.resume_id)
      const sections: Rec = {}
      const empty: Record<string, number> = Object.fromEntries(r.locales.map((l) => [l, 0]))
      for (const s of AGENT_SECTIONS) {
        const list = items(r.data, s)
        const order = orderRev(r.data, s)
        sections[s] = {
          count: list.length,
          ...(order ? { order_rev: order } : {}),
          items: list.slice(0, 300).map((it) => ({
            id: it.id,
            label: itemLabel(s, it, r.primary),
            ...(it.starred === true ? { starred: true } : {}),
            ...(it.disabled === true ? { disabled: true } : {}),
          })),
        }
        for (const it of list) {
          if (it.disabled === true) continue
          for (const f of agentFieldsOf(s)) {
            if (!f.prose || f.list) continue
            for (const l of r.locales) {
              const ls = it[f.key]
              const v = isRec(ls) ? ls[l] : undefined
              if (typeof v !== 'string' || !v.trim()) empty[l]++
            }
          }
        }
      }
      const resume = isRec(r.data.resume) ? r.data.resume : {}
      audit(ctx, 'get_outline', r.meta.id)
      return {
        resume_id: r.meta.id,
        name: r.meta.name,
        person: str(resume.full_name),
        primary_locale: r.primary,
        locales: r.locales,
        writable_locales: ctx.viewer.grant?.locales ?? r.locales,
        version: r.meta.version,
        empty_prose_slots: empty,
        sections,
        profiles: items(r.data, 'key_qualifications').map((p) => ({
          id: p.id,
          tag_line: isRec(p.tag_line) ? p.tag_line : {},
          competency_ids: Array.isArray(p.competency_ids) ? p.competency_ids : [],
        })),
        // A view's purpose is a note to self, never exported: not through a grant bound to that view.
        views: items(r.data, 'views').map((v) => ({
          id: v.id, name: v.name, ...(ctx.viewer.grant?.viewId ? {} : { purpose: v.purpose ?? '' }), rev: rev(v),
        })),
        views_order_rev: orderRev(r.data, 'views'),
      }
    },
  },
  {
    name: 'get_items',
    title: 'Read items',
    description: 'Items of one section with every language slot raw (an empty slot is really empty — no fallback) and a rev per slot, plus "values": every plain field (links, types, categories, numbers, country, id lists, contacts, notes) with its rev; a field that links by id also carries the names of what it links to ("names" for a list, "name" for one). Echo a slot\'s or value\'s rev as expect_rev to propose replacing it.',
    inputSchema: {
      type: 'object',
      properties: {
        resume_id: RESUME_ID,
        section: { type: 'string', enum: [...AGENT_SECTIONS] },
        ids: { type: 'array', items: { type: 'string' }, description: 'Only these items (default: all, 100 at a time).' },
        offset: { type: 'integer', minimum: 0, description: 'Skip this many items (paging; the result gives next_offset while more remain).' },
        fields: { type: 'array', items: { type: 'string' }, description: 'Only these fields (text or plain).' },
        locales: { type: 'array', items: { type: 'string' }, description: 'Only these languages.' },
      },
      required: ['resume_id', 'section'],
      additionalProperties: false,
    },
    annotations: READ,
    available: always,
    run(ctx, args) {
      const section = str(args.section)
      if (!isAgentSection(section)) throw new ToolError(`unknown section; one of ${AGENT_SECTIONS.join(', ')}`)
      const r = load(ctx, args.resume_id)
      const ids = Array.isArray(args.ids) ? new Set(args.ids.map(String)) : null
      const locales = Array.isArray(args.locales)
        ? r.locales.filter((l) => (args.locales as unknown[]).includes(l))
        : r.locales
      const fields = Array.isArray(args.fields) ? args.fields.map(String) : undefined
      const list = items(r.data, section).filter((it) => !ids || ids.has(String(it.id)))
      const from = typeof args.offset === 'number' && Number.isInteger(args.offset) && args.offset > 0 ? args.offset : 0
      const page = list.slice(from, from + (ids ? 200 : 100))
      audit(ctx, 'get_items', r.meta.id, `${section} x${page.length}`)
      return {
        section,
        total: list.length,
        items: page.map((it) => itemView(section, it, locales, { fields, primary: r.primary, data: r.data })),
        ...(from + page.length < list.length ? { next_offset: from + page.length } : {}),
      }
    },
  },
  {
    name: 'search',
    title: 'Search a resume',
    description: 'Case-insensitive text search across every text field and project skill/role/industry. Returns where each hit is.',
    inputSchema: {
      type: 'object',
      properties: { resume_id: RESUME_ID, query: { type: 'string', minLength: 2 } },
      required: ['resume_id', 'query'],
      additionalProperties: false,
    },
    annotations: READ,
    available: always,
    run(ctx, args) {
      const q = str(args.query).trim()
      if (q.length < 2) throw new ToolError('query must be at least 2 characters')
      const r = load(ctx, args.resume_id)
      const hits: Rec[] = []
      search: for (const s of AGENT_SECTIONS) {
        for (const it of items(r.data, s)) {
          const fields = itemMatches(s, it, q)
          if (fields.length) hits.push({ section: s, item_id: it.id, label: itemLabel(s, it, r.primary), fields })
          if (hits.length >= 100) break search
        }
      }
      audit(ctx, 'search', r.meta.id, `${hits.length} hits`)
      return { query: q, hits }
    },
  },
  {
    name: 'get_registry',
    title: 'Skills, roles or industries',
    description: 'The resume\'s skill, role or industry registry: every name in every language with a rev per language (set_registry_name expect_rev), and how many items use it — "uses" in all, "used_by" per section (projects, jobs, positions, courses, certifications). An entry with uses 0 is unused everywhere. Give entry_id to get that one entry with "used_in": the items to unlink it from. add_item and link reuse these names; unlink, set_registry_name, remove_registry_entry and merge_registry_entries take these ids.',
    inputSchema: {
      type: 'object',
      properties: { resume_id: RESUME_ID, kind: { type: 'string', enum: ['skill', 'role', 'industry'] }, entry_id: { type: 'string', description: 'Only this entry, with the items that use it.' } },
      required: ['resume_id', 'kind'],
      additionalProperties: false,
    },
    annotations: READ,
    available: always,
    run(ctx, args) {
      const kind = str(args.kind)
      const map = { skill: ['skills', 'skill_id'], role: ['roles', 'role_id'], industry: ['industries', 'industry_id'] } as const
      if (!Object.hasOwn(map, kind)) throw new ToolError('kind must be skill, role or industry')
      const [section, idKey] = map[kind as keyof typeof map]
      const r = load(ctx, args.resume_id)
      // Every place the kind can be attached: counting projects alone made a
      // role used only on positions look unused, an open invitation to propose
      // removing it.
      const usage = new Map<string, Record<string, number>>()
      const only = str(args.entry_id)
      const usedIn: Rec[] = []
      const count = (id: unknown, where: string, it: Rec) => {
        if (only && id === only) usedIn.push({ section: where, item_id: it.id, label: itemLabel(where, it, r.primary) })
        const u = usage.get(String(id)) ?? {}
        u[where] = (u[where] ?? 0) + 1
        usage.set(String(id), u)
      }
      for (const [where, field] of Object.entries(LINK_SITES[kind as keyof typeof LINK_SITES])) {
        for (const it of items(r.data, where)) {
          const v = it[field]
          if (!Array.isArray(v)) continue
          const ids = new Set(where === 'projects' ? v.filter(isRec).map((l) => l[idKey]) : v)
          for (const id of ids) count(id, where, it)
        }
      }
      const entries = items(r.data, section).filter((e) => !only || e.id === only)
      if (only && !entries.length) throw new ToolError(`no ${kind} with that entry_id`)
      audit(ctx, 'get_registry', r.meta.id, kind)
      return {
        kind,
        entries: entries.map((e) => {
          const name = isRec(e.name) ? e.name : {}
          const usedBy = usage.get(String(e.id)) ?? {}
          return {
            id: e.id,
            name,
            revs: Object.fromEntries(Object.entries(name).map(([l, v]) => [l, rev(v)])),
            uses: Object.values(usedBy).reduce((a, b) => a + b, 0),
            used_by: usedBy,
            ...(only ? { used_in: usedIn } : {}),
          }
        }),
      }
    },
  },
  {
    name: 'get_view',
    title: 'Read a view',
    description: 'One Resume View (a targeted CV the user exports): its title, introduction, description and competencies (as the view prints them — its own, or its profile\'s), its sections with their detail and arranged item order, which items it shows, its settings (style, header, footer, per-section style) for set_view_style, and its rev.',
    inputSchema: {
      type: 'object',
      properties: { resume_id: RESUME_ID, view_id: { type: 'string' } },
      required: ['resume_id', 'view_id'],
      additionalProperties: false,
    },
    annotations: READ,
    available: always,
    run(ctx, args) {
      const r = load(ctx, args.resume_id)
      const view = items(r.data, 'views').find((v) => v.id === args.view_id)
      if (!view) throw new ToolError('view not found')
      const settings = !ctx.viewer.grant?.viewId
      // A view-scoped grant was handed the view's own data by `load`. Scoping it
      // again read the customer alias from a field the first pass had removed,
      // and labelled an anonymized project by its project name.
      const scoped = settings ? scopeToView(r.data, String(view.id))! : r.data
      const shown: Rec = {}
      for (const s of AGENT_SECTIONS) {
        const list = items(scoped, s)
        if (list.length) shown[s] = list.map((it) => ({ id: it.id, label: itemLabel(s, it, r.primary) }))
      }
      audit(ctx, 'get_view', r.meta.id)
      return {
        id: view.id,
        name: view.name,
        // The note to self and what the view leaves out are the owner's working
        // notes on this audience, not part of what the view shows.
        ...(settings ? { purpose: view.purpose ?? '', excluded_item_ids: view.excluded_item_ids ?? [] } : {}),
        ...(() => {
          // Every part an agent can set on the view's profile reads back here,
          // or it could not tell what its own change left behind.
          const pkg = resolveViewPackage(r.data, view)
          return { title: pkg.tag_line, introduction: pkg.summary_short, description: pkg.summary, competency_ids: pkg.competency_ids }
        })(),
        sections: Array.isArray(view.sections)
          ? (view.sections as Rec[]).map((s) => ({
              key: s.key, detail: s.detail,
              ...(settings && s.style ? { section_style: s.style } : {}), ...(settings && s.sort ? { sort: s.sort } : {}),
              ...(settings && Array.isArray(s.order) ? { order: s.order } : {}),
            }))
          : [],
        // A view's own email and phone are contact details: never through a view-scoped grant.
        ...(settings ? { style: view.style ?? null, header: readableHeader(view.header), footer: view.footer ?? null } : {}),
        force_anonymized: view.force_anonymized === true,
        export_locale: view.export_locale ?? null,
        starred_only: view.starred_only === true,
        page_limit: view.page_limit ?? null,
        shown_items: shown,
        section_keys: VIEW_SECTION_KEYS,
        rev: rev(view),
      }
    },
  },
  {
    name: 'list_changesets',
    title: 'My changesets',
    description: 'The changes you sent for one resume and what became of them: pending review, applied, partly applied, rejected, reverted or withdrawn. Check this before re-proposing something — a rejected proposal was the user\'s decision.',
    inputSchema: { type: 'object', properties: { resume_id: RESUME_ID }, required: ['resume_id'], additionalProperties: false },
    annotations: READ,
    available: canPropose,
    run(ctx, args) {
      const r = load(ctx, args.resume_id)
      const list = ctx.db.agents.listChangesets(r.meta.id, { tokenId: ctx.viewer.grant!.tokenId, limit: 50 })
      audit(ctx, 'list_changesets', r.meta.id)
      return { changesets: list.map(changesetSummary) }
    },
  },
  {
    name: 'describe_ops',
    title: 'How to write each op',
    description: 'The full reference for the ops of propose_changes: what each does, its arguments, the plain fields of every section and every view setting. Ask for the ops you are about to use.',
    inputSchema: {
      type: 'object',
      properties: {
        ops: { type: 'array', items: { type: 'string', enum: OP_NAMES }, description: 'Only these ops (default: all).' },
        section: { type: 'string', enum: [...AGENT_SECTIONS], description: 'Only this section\'s plain fields.' },
      },
      additionalProperties: false,
    },
    annotations: READ,
    available: canPropose,
    run(_ctx, args) {
      const asked = Array.isArray(args.ops) ? args.ops.map(str) : []
      const unknown = asked.filter((o) => !OP_NAMES.includes(o))
      if (unknown.length) throw new ToolError(`unknown op ${unknown.join(', ')}; one of ${OP_NAMES.join(', ')}`)
      return { reference: describeOps(asked.length ? asked : OP_NAMES, str(args.section) || undefined) }
    },
  },
  {
    name: 'propose_changes',
    title: 'Propose changes',
    description: `Send changes to the user's review inbox. Nothing changes until they accept, so every op below is allowed, removals included.\n${OPS_SUMMARY}`,
    inputSchema: {
      type: 'object',
      properties: {
        resume_id: RESUME_ID,
        summary: { type: 'string', description: 'One line describing the whole batch, e.g. "Add the Statnett project from your notes".' },
        ops: OPS_SCHEMA,
      },
      required: ['resume_id', 'summary', 'ops'],
      additionalProperties: false,
    },
    annotations: WRITE,
    available: canPropose,
    run(ctx, args) {
      const r = submitChanges(ctx.db, ctx.viewer, str(args.resume_id), args.summary, args.ops, 'propose')
      if (!r.ok) throw new ToolError(JSON.stringify(r))
      return r
    },
  },
  {
    name: 'apply_changes',
    title: 'Apply changes',
    description: `Apply ADDITIONS directly and queue everything else (replacements, removals, plain fields) for the user's review; the result says which.\n${OPS_SUMMARY}`,
    inputSchema: {
      type: 'object',
      properties: { resume_id: RESUME_ID, summary: { type: 'string' }, ops: OPS_SCHEMA },
      required: ['resume_id', 'summary', 'ops'],
      additionalProperties: false,
    },
    annotations: WRITE,
    available: canApply,
    run(ctx, args) {
      const r = submitChanges(ctx.db, ctx.viewer, str(args.resume_id), args.summary, args.ops, 'apply')
      if (!r.ok) throw new ToolError(JSON.stringify(r))
      return r
    },
  },
  {
    name: 'withdraw_changeset',
    title: 'Withdraw a proposal',
    description: 'Take back one of your pending changesets before the user reviews it.',
    inputSchema: {
      type: 'object',
      properties: { changeset_id: { type: 'string' } },
      required: ['changeset_id'],
      additionalProperties: false,
    },
    annotations: { ...WRITE, idempotentHint: true },
    available: canPropose,
    run(ctx, args) {
      const g = ctx.viewer.grant!
      const cs = ctx.db.agents.getChangeset(str(args.changeset_id))
      // Another token's changeset, or one on a resume out of reach, answers as absent.
      if (!cs || cs.token_id !== g.tokenId || !ctx.db.getResume(ctx.viewer, cs.resume_id)) throw new ToolError('changeset not found')
      if (cs.status !== 'pending') throw new ToolError(`changeset is ${cs.status}, not pending`)
      // Only what the person has not decided yet is taken back: an entry they
      // already accepted is in the resume, and the record must keep saying so.
      const entries = cs.entries.map((e) => (e.state === 'pending' ? { ...e, state: 'rejected' as const } : e))
      const kept = entries.some((e) => e.state === 'applied')
      ctx.db.agents.updateChangeset(cs.id, {
        status: kept ? 'partial' : 'withdrawn',
        resolved_at: new Date().toISOString(),
        resolved_by: `${g.tokenName} (agent)`,
        entries,
        ...(kept ? { reviewed_at: new Date().toISOString() } : {}),
      })
      ctx.db.agents.audit({ token_id: g.tokenId, resume_id: cs.resume_id, tool: 'withdraw_changeset', outcome: 'ok', ops: 0, detail: cs.id })
      return { withdrawn: cs.id }
    },
  },
]

export function toolsFor(viewer: Viewer): ToolDef[] {
  return TOOLS.filter((t) => t.available(viewer))
}
