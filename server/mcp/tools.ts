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
import { scalarFieldsOf, type ScalarField, type ScalarKind } from './scalars.js'
import { itemView, itemMatches, itemLabel, rev } from './digest.js'
import { scopeToView } from './viewScope.js'
import { submitChanges, localesOf, MAX_OPS_PER_CALL } from './submit.js'
import { OP_NAMES, VIEW_SECTION_KEYS, LINK_SITES, orderRev } from './ops.js'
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

/** How to write each kind of plain field, for the op docs. */
const KIND_DOC: Record<ScalarKind, (f: ScalarField) => string> = {
  line: () => 'text',
  notes: () => 'text, may span lines',
  url: () => 'http(s) URL',
  enum: (f) => (f.values ?? []).join('|'),
  bool: () => 'true|false',
  int: (f) => `whole number ${f.min ?? 0}-${f.max}`,
  country: () => 'ISO code "NO", or "MULTI"',
  ref: (f) => `${f.target} id`,
  ids: (f) => f.target === 'key_competencies' ? '[key_competencies ids] (from get_outline)' : `[${f.target} names or ids] (the whole list)`,
  strings: () => '[names]',
  cefr: () => '{listening|reading|spoken_interaction|spoken_production|writing: A1-C2}',
  contacts: () => '[{name, role?, phone?, email?, primary?}] (the whole list)',
  email: () => 'email address',
  number: (f) => `number ${f.min ?? 0} to ${f.max}, decimals allowed`,
  date: () => '"YYYY-MM-DD"',
  image: () => 'data:image/png|jpeg|webp|gif;base64,... URL',
  links: (f) => `[${f.target} names or ids]${f.target === 'roles' ? ' or [{name|id, disabled?}]' : ''} (the whole list, in order)`,
}

const PLAIN_FIELDS_DOC = AGENT_SECTIONS
  .filter((s) => scalarFieldsOf(s).length)
  .map((s) => `      ${s}: ${scalarFieldsOf(s).map((f) => `${f.key} (${KIND_DOC[f.kind](f)})`).join('; ')}`)
  .join('\n')

const OPS_DOC = `Each op is an object with "op" and its fields. Every op may carry "why": one line a person reads in the inbox.

Every field the editor shows is reachable. Anything that replaces or removes what is there waits for the user in the review inbox. Read before you replace: replacing needs the rev you read, and removing needs a reason.
The header (name, contact details, title, photo) is section "resume": one item, its id from get_outline. Registries are sections too: skills, roles, industries, skill_categories.

- set_text {section, item_id, field, locale, text, expect_rev?, index?}
    text: a string (newlines split paragraphs), {"paragraphs": [...]} or {"bullets": [...]} (bullets only for description-type fields). PLAIN TEXT ONLY — never HTML or Markdown.
    Filling an EMPTY slot needs no expect_rev. Replacing existing text REQUIRES expect_rev: the slot's rev from get_items.
    For project highlights pass "index" to change entry #index.
- set_field {section, item_id, field, value, expect_rev?}
    Plain (non-text) fields: links, types, categories, numbers, country, id lists, co-authors, CEFR levels, contacts, a project's skills/roles/industries, disabled. value null clears it.
    A list field (role_ids, skill_ids, a project's skills/roles/industries) takes the WHOLE new list in order: add, remove, replace and reorder in one op. Names reuse registry entries in any language or create them.
    ALWAYS reviewed by the user, even when the field is empty. Replacing a value that is set REQUIRES expect_rev: the field's rev under "values" in get_items.
    Fields per section:
${PLAIN_FIELDS_DOC}
- add_highlight {item_id, text}            text: string (primary locale) or {"<locale>": text}. Projects only.
- add_item {section, fields}               fields: {<text field>: text or {"<locale>": text}, <date>: "YYYY-MM"/"YYYY"/null, <plain field>: value as for set_field}. Projects also take skills/roles/industries: [names]; work_experiences and positions roles: [names]; courses and certifications skills: [names]. Names reuse existing registry entries.
- link {section?, item_id, kind: skill|role|industry, name}
    Adds ONE skill, role or industry by name (or registry id), reusing an existing entry in any language or creating one. section defaults to projects; roles also go on work_experiences and positions, skills on courses and certifications. An addition: nothing is overwritten.
- unlink {section?, item_id, kind, entry_id or name, why}
    Takes one skill/role/industry off ONE item; the registry entry and its other links stay. Always a proposal; "why" is required.
- set_registry_name {kind, entry_id, locale, name, expect_rev?}
    Names a registry entry in one language. Filling a missing translation is an addition; renaming needs expect_rev from get_registry "revs" and is reviewed. A name another entry already has is refused: merge them instead.
- set_starred {section, item_id, starred}
- set_dates {section, item_id, dates: {start?, end?, ...}}
- reorder {section, item_ids, expect_rev}
    The listed items take the places they hold now, in this order; items left out stay where they are. expect_rev is the section's order_rev from get_outline. Always a proposal.
- remove_item {section, item_id, why}      Always a proposal; "why" is required. Removing a skill, role, industry, skill category or competency also removes every reference to it.
- remove_registry_entry {kind: skill|role|industry, entry_id, why}
    Removes a registry entry AND every reference to it (project links, role/skill id lists). Always a proposal; "why" is required. To fold a duplicate into the right entry, use merge_registry_entries instead.
- merge_registry_entries {kind: skill|role|industry, from_id, into_id, why}
    Points every reference to from_id at into_id, then removes from_id. Always a proposal; "why" is required. Ids from get_registry.
- create_view {name, purpose?, title?, introduction?, sections?: [{key, detail: off|summary|full}], include_item_ids?, profile_id?, base_view_id?, starred_only?, page_limit?}
    title (under the name) and introduction (opens the document) are this view's own versions of its profile's title and introduction; left out, the view uses the profile's.
    Look and letterhead are copied from base_view_id (or the first view). Sections not listed are off. include_item_ids lists the items to show in the listed sections; everything else there is excluded.
- update_view {view_id, expect_rev, ...same fields as create_view}

Ops are checked together: if any op is invalid NOTHING is changed and every problem is listed. Later ops in one call see earlier ones (add a project, then set_text on it).`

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
      why: { type: 'string' },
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
        views: items(r.data, 'views').map((v) => ({ id: v.id, name: v.name, purpose: v.purpose ?? '', rev: rev(v) })),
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
      for (const s of AGENT_SECTIONS) {
        for (const it of items(r.data, s)) {
          const fields = itemMatches(s, it, q)
          if (fields.length) hits.push({ section: s, item_id: it.id, label: itemLabel(s, it, r.primary), fields })
          if (hits.length >= 100) break
        }
      }
      audit(ctx, 'search', r.meta.id, `${hits.length} hits`)
      return { query: q, hits }
    },
  },
  {
    name: 'get_registry',
    title: 'Skills, roles or industries',
    description: 'The resume\'s skill, role or industry registry: every name in every language with a rev per language (set_registry_name expect_rev), and how many items use it — "uses" in all, "used_by" per section (projects, jobs, positions, courses, certifications). An entry with uses 0 is unused everywhere. add_item and link reuse these names; unlink, set_registry_name, remove_registry_entry and merge_registry_entries take these ids.',
    inputSchema: {
      type: 'object',
      properties: { resume_id: RESUME_ID, kind: { type: 'string', enum: ['skill', 'role', 'industry'] } },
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
      const count = (id: unknown, where: string) => {
        const u = usage.get(String(id)) ?? {}
        u[where] = (u[where] ?? 0) + 1
        usage.set(String(id), u)
      }
      for (const [where, field] of Object.entries(LINK_SITES[kind as keyof typeof LINK_SITES])) {
        for (const it of items(r.data, where)) {
          const v = it[field]
          if (!Array.isArray(v)) continue
          const ids = new Set(where === 'projects' ? v.filter(isRec).map((l) => l[idKey]) : v)
          for (const id of ids) count(id, where)
        }
      }
      audit(ctx, 'get_registry', r.meta.id, kind)
      return {
        kind,
        entries: items(r.data, section).map((e) => {
          const name = isRec(e.name) ? e.name : {}
          const usedBy = usage.get(String(e.id)) ?? {}
          return {
            id: e.id,
            name,
            revs: Object.fromEntries(Object.entries(name).map(([l, v]) => [l, rev(v)])),
            uses: Object.values(usedBy).reduce((a, b) => a + b, 0),
            used_by: usedBy,
          }
        }),
      }
    },
  },
  {
    name: 'get_view',
    title: 'Read a view',
    description: 'One Resume View (a targeted CV the user exports): its title and introduction (as the view prints them — its own, or its profile\'s), its sections and detail, which items it shows, and its rev for update_view.',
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
      const scoped = scopeToView(r.data, String(view.id))!
      const shown: Rec = {}
      for (const s of AGENT_SECTIONS) {
        const list = items(scoped, s)
        if (list.length) shown[s] = list.map((it) => ({ id: it.id, label: itemLabel(s, it, r.primary) }))
      }
      audit(ctx, 'get_view', r.meta.id)
      return {
        id: view.id,
        name: view.name,
        purpose: view.purpose ?? '',
        ...(() => {
          const pkg = resolveViewPackage(r.data, view)
          return { title: pkg.tag_line, introduction: pkg.summary_short }
        })(),
        sections: Array.isArray(view.sections) ? (view.sections as Rec[]).map((s) => ({ key: s.key, detail: s.detail })) : [],
        starred_only: view.starred_only === true,
        page_limit: view.page_limit ?? null,
        excluded_item_ids: view.excluded_item_ids ?? [],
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
    name: 'propose_changes',
    title: 'Propose changes',
    description: `Send changes to the user's review inbox. Nothing changes in the resume until the user accepts them in the app.\n\n${OPS_DOC}`,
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
    description: `Apply ADDITIONS directly (filling empty text slots, new items, highlights, links, new views, edits to your own unreviewed additions) and queue everything else (replacing existing text, identity fields, plain fields, dates, stars, order, removals, edits to existing views) for the user's review. The result says which ops were applied and which were queued. The user sees your applied additions flagged as unreviewed until they check them.\n\n${OPS_DOC}`,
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
