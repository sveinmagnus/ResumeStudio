/**
 * What each op does and takes. Agents read it in two places: the one-line
 * signatures sit in the write tools' descriptions, the full text comes from
 * `describe_ops`.
 *
 * Split because a client may cut a tool description: Claude Code stops at 2048
 * characters. The whole reference used to be one description of 9400, so an
 * agent never read past `set_field` and reported that unlinking, removing and
 * merging did not exist. `tests/server/mcp.test.ts` holds every description
 * under the limit and every op in the short list.
 */

import { AGENT_SECTIONS } from './fields.js'
import { scalarFieldsOf, type ScalarField, type ScalarKind } from './scalars.js'
import { FONT_IDS, FOOTER_FIELDS, formatDoc, HEADER_FIELDS, HEADER_ROWS, PART_KEYS, SECTION_STYLE_FIELDS, VIEW_STYLE_FIELDS } from './viewFormat.js'

/** Longest tool description or server instructions a client is known to pass on whole. */
export const MAX_DESCRIPTION = 2048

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

export function plainFieldsDoc(section?: string): string {
  return AGENT_SECTIONS
    .filter((s) => (section === undefined || s === section) && scalarFieldsOf(s).length)
    .map((s) => `  ${s}: ${scalarFieldsOf(s).map((f) => `${f.key} (${KIND_DOC[f.kind](f)})`).join('; ')}`)
    .join('\n')
}

interface OpDoc {
  /** Its arguments, for the short list. */
  sig: string
  doc: string
  /** The long tables, built only when asked for. */
  more?: (section?: string) => string
}

const PROPOSAL = 'Always waits for the user; "why" is required.'

export const OP_DOCS: Readonly<Record<string, OpDoc>> = {
  unlink: {
    sig: 'section?, item_id, kind: skill|role|industry, entry_id|name, why',
    doc: `Takes ONE skill, role or industry off ONE item; the registry entry and its other links stay. section defaults to projects; roles are also on work_experiences and positions, skills on courses and certifications. get_registry with entry_id lists the items that use an entry. ${PROPOSAL}`,
  },
  link: {
    sig: 'section?, item_id, kind, name',
    doc: 'Adds ONE skill, role or industry by name (or registry id), reusing an entry in any language or creating one. Same sections as unlink. An addition: nothing is overwritten.',
  },
  set_text: {
    sig: 'section, item_id, field, locale, text, expect_rev?, index?',
    doc: 'text: a string (newlines split paragraphs), {"paragraphs": [...]} or {"bullets": [...]} (bullets only for description-type fields). PLAIN TEXT ONLY, never HTML or Markdown. Filling an EMPTY slot needs no expect_rev; replacing text needs the slot\'s rev from get_items. For a project highlight pass "index".',
  },
  set_field: {
    sig: 'section, item_id, field, value, expect_rev?',
    doc: 'Plain (non-text) fields: links, types, categories, numbers, country, id lists, CEFR levels, contacts, a project\'s skills/roles/industries, disabled. value null clears it. A list takes the WHOLE new list in order, so one op adds, removes, replaces and reorders; names reuse registry entries or create them. Always waits for the user. Replacing a value needs its rev under "values" in get_items.',
    more: (section) => `Fields per section:\n${plainFieldsDoc(section)}`,
  },
  set_dates: { sig: 'section, item_id, dates: {start?, end?, ...}', doc: 'Each date is "YYYY-MM", "YYYY" or null (ongoing).' },
  set_starred: { sig: 'section, item_id, starred', doc: 'starred is true or false.' },
  add_item: {
    sig: 'section, fields',
    doc: 'fields: {<text field>: text or {"<locale>": text}, <date>: "YYYY-MM"/"YYYY"/null, <plain field>: value as for set_field}. Projects also take skills/roles/industries: [names]; work_experiences and positions roles: [names]; courses and certifications skills: [names].',
  },
  remove_item: {
    sig: 'section, item_id, why',
    doc: `Removing a skill, role, industry, skill category or competency also removes every reference to it; to take one off a single item use unlink. ${PROPOSAL}`,
  },
  reorder: {
    sig: 'section, item_ids, expect_rev',
    doc: 'The listed items take the places they hold now, in this order; items left out stay where they are. section "views" reorders the views. expect_rev is the order_rev from get_outline (views_order_rev for views). Always waits for the user.',
  },
  add_highlight: { sig: 'item_id, text', doc: 'text: a string (primary locale) or {"<locale>": text}. Projects only.' },
  remove_highlight: { sig: 'item_id, index, expect_rev, why', doc: `expect_rev is the project's highlights_rev from get_items. ${PROPOSAL}` },
  reorder_highlights: { sig: 'item_id, order: [indexes], expect_rev', doc: 'order lists every current index once, in the new order. expect_rev is highlights_rev from get_items.' },
  set_registry_name: {
    sig: 'kind, entry_id, locale, name, expect_rev?',
    doc: 'Filling a missing translation is an addition; renaming needs expect_rev from get_registry "revs". A name another entry has is refused: merge them instead.',
  },
  remove_registry_entry: { sig: 'kind, entry_id, why', doc: `Removes a skill, role or industry from the whole resume, every reference included. For one item use unlink; for a duplicate use merge_registry_entries. ${PROPOSAL}` },
  merge_registry_entries: { sig: 'kind, from_id, into_id, why', doc: `Points every reference to from_id at into_id, then removes from_id. ${PROPOSAL}` },
  create_view: {
    sig: 'name, base_view_id?, sections?, ...',
    doc: `{name, purpose?, title?, introduction?, description?, competency_ids?, sections?: [{key, detail: off|summary|full}], include_item_ids?, profile_id?, base_view_id?, starred_only?, page_limit?, force_anonymized?, export_locale?}
title, introduction, description and competency_ids are this view's own versions of its profile's; left out, the view uses the profile's.
Look and letterhead are copied from base_view_id (or the first view). Sections not listed are off. include_item_ids lists the items to show in the listed sections; everything else there is excluded.`,
  },
  update_view: {
    sig: 'view_id, expect_rev, ...',
    doc: 'Same fields as create_view, except base_view_id. sections is the whole list; a listed section keeps its styling. follow_profile: [title|introduction|description|competency_ids] drops the view\'s own version and uses the profile\'s again. expect_rev is the rev from get_view.',
  },
  set_view_style: {
    sig: 'view_id, expect_rev, style?, header?, footer?, section?, section_style?, sort?, item_order?',
    doc: 'How a view looks. style, header, footer and section_style are objects of the settings to change; the rest stay, and null clears one. section names the view section that section_style, sort and item_order (item ids, for this view only) are for. Read the current settings with get_view.',
    more: () => `style:
${formatDoc(VIEW_STYLE_FIELDS)}
section_style:
${formatDoc(SECTION_STYLE_FIELDS)}
header:
${formatDoc(HEADER_FIELDS)}
  fields: [{key: ${HEADER_ROWS.join('|')}, show?, same_line?, label?}] listed rows change, in this order; the rest stay
footer:
${formatDoc(FOOTER_FIELDS)}
Font ids: ${FONT_IDS.join(', ')}.
Groups: heading, details, details2 (full detail only), content. Part keys:
${Object.entries(PART_KEYS).map(([k, v]) => `  ${k}: ${v.join(', ')}`).join('\n')}
Wording presets that follow the export language: ongoing_label {present} {today} {ongoing} {open}; team_format {team_of} {team_size} {people}; role_separator {and}; link_lead {read_more} {more_info} {case_study} {website} {verify} {slides} {recording} {read_online} {linkedin}; highlights_lead {highlights} {results} {achievements} {deliverables} {responsibilities}.`,
  },
  remove_view: { sig: 'view_id, expect_rev, why', doc: `expect_rev is the rev from get_view. The items it shows stay in the resume. ${PROPOSAL}` },
  add_language: { sig: 'locale', doc: 'Offers the resume in one more language; every text slot starts empty there. Waits for the user, and the language can be written once it is accepted.' },
}

/** Every op on one line: what the write tools' descriptions carry. */
export const OPS_SUMMARY = `Ops ("op" plus):
${Object.entries(OP_DOCS).map(([op, d]) => `- ${op} {${d.sig}}`).join('\n')}
Details: describe_ops. All ops are checked together: if one is invalid NOTHING changes. Later ops see earlier ones.`

const GENERAL = `Each op is an object with "op" and its fields. Every op may carry "why": one line a person reads in the inbox.
Anything that replaces or removes what is there waits for the user in the review inbox. Replacing needs the rev you read as expect_rev; removing needs "why".
The header (name, contact details, title, photo) is section "resume": one item, its id from get_outline. Registries are sections too: skills, roles, industries, skill_categories.`

/** The full text for some ops, or all of them. */
export function describeOps(ops: readonly string[], section?: string): string {
  const one = (op: string): string => {
    const d = OP_DOCS[op]
    return [`${op} {${d.sig}}`, d.doc, ...(d.more ? [d.more(section)] : [])].join('\n')
  }
  return [GENERAL, ...ops.map(one)].join('\n\n')
}
