<!-- Moved out of CLAUDE.md §17 so it loads only when the work needs it. CLAUDE.md §17 keeps the summary. -->

# External agents over MCP

An external AI (Claude Code, Claude Desktop, a hosted connector, an SDK script)
connects to `/mcp` and reads and writes resumes directly. Read this before
touching `server/mcp/`, `server/agents/agentTokens.ts`, `server/agents/agentStore.ts`,
`server/agents/oauthStore.ts`, `routes/agents.ts`, or the inbox
(`src/lib/agents/agentInbox.ts`, `shared/agentPatches.ts`, `ui/AgentInbox.tsx`).

### The rule everything else serves

**An agent may ADD. Only a person may REPLACE or REMOVE.** `mcp/ops.ts`
resolves every op against the resume as it stands and classes it:

- **add** — fills an EMPTY prose slot, appends a highlight, creates an item, a
  link or a view, or edits something the same token added that nobody has
  reviewed yet;
- **replace** — overwrites non-empty text, touches an identity field (even an
  empty one), a plain field (even an empty one) or a date, stars/unstars,
  reorders, removes, edits an existing view.

**Every field the editor shows is offered** (the owner's request, December
2026: see the decision log), under the same safeguards as before, through one of six doors: localized text through
`set_text` (`fields.ts`: the advisors' `cvFields` plus identity-only extras —
the anonymized customer, spoken languages, the header, references, cover
letters, registry names), dates through `set_dates`, stars through
`set_starred`, order through `reorder`, and every plain field (links, types,
categories, numbers, country, id lists, a project's skills/roles/industries,
co-authors, CEFR, contacts, notes, `disabled`, the header's contact details and
pictures, a skill's proficiency and category) through `set_field`
(`scalars.ts`), and how a view looks through `set_view_style`
(`viewFormat.ts`). `set_field`'s values are what `get_items` returns under `values` with a rev each. A
plain field is a FACT in an export, so filling even an empty one waits for a
person. The header is section `resume`, ONE object: `rec.items` reads it as a
one-item list and the patch applier (`listOf`/`putList`) writes it back as the
object, so nothing can insert or remove it. The registries (`skills`, `roles`,
`industries`, `skill_categories`) are sections too; removing an entry through
`remove_item` takes its references with it, as the editor's delete does. The
fields left out are retired ones nothing reads, stamps and `canonical_id`;
`tests/mcpMirrors.test.ts` fails when a template field is offered nowhere, and
pins the server's copies of the editor's vocabularies. A view-scoped read still
exposes no one's contact details, and the header only as name, title and
languages.

**A list of links is set whole.** `set_field` on a project's `skills`, `roles`
or `industries`, or a job's `role_ids`, takes the entire new list in order, by
name (reusing an entry in any language, or creating one) or by id, so one op
adds, removes, replaces and reorders; like every plain field it is reviewed, and
replacing a list that is set needs its rev. A link the project already has keeps its
id and snapshot name; a UUID that matches nothing is refused rather than
becoming an entry named after it. `link` and `unlink` remain for one link at a time.

**Ids are for the agent, names are for the person.** A plain field that links
by id (`role_ids`, `skill_ids`, `competency_ids`, `work_experience_id`) is
read with the linked names beside the ids, and the inbox previews such a
change by name, resolved against the open resume — it stores the patch
exactly as the agent sent it, so names come at render, which also fixes
proposals already waiting. A stored code (employment or position type,
category, country) previews by its label. An item with no identity text is
labelled by its plain name field or the start of its prose; its id is the
label only when it has no text at all.

The inbox words a change by what it DOES to what is there
(`agentInbox.ts → entryAction`: adds / sets / rewrites / changes / reorders /
removes / merges), never by the server's `cls`. `cls` only says whether a
person must decide, and every plain field waits for one — so reading it as
"rewrites your text" told a person approving new roles that their writing was
at stake. A linked list (roles, skills, competencies) previews as what it
gains and loses; the Accept-all warning (`acceptWarning`) counts only what
rewrites text, removes, or changes a set value, and says which.

The token's tier decides what each class may do (`mcp/submit.ts`): `read`
nothing; `propose` (the DEFAULT) queues everything in the person's inbox;
`apply` applies additions at once and still queues every replacement. A
replacement never lands without a person, whatever tool it came through.

### An op an agent cannot read about does not exist

Claude Code passes on 2,048 characters of a tool description (and of the server
instructions) and drops the rest without a word. So the write tools' descriptions
carry only `opDocs.OPS_SUMMARY`, one signature per op with `unlink` first, and the
full reference, plain fields and view settings included, is what the read tool
`describe_ops` returns. `tests/server/mcp.test.ts` holds every description and the
instructions under `MAX_DESCRIPTION` and every op in the summary: a new op needs an
entry in `OP_DOCS` and nothing in `tools.ts`.

### Views, highlights and languages

- `set_view_style` changes a view's style, header, footer, or one section's style,
  sort and item order, key by key; null clears one. The tables in `viewFormat.ts` are
  `Record<keyof ViewStyle, …>`, so a new setting fails the typecheck until it is
  offered or listed as superseded. An arranged part list stores the parts it leaves
  out as hidden: dropped, the render boundary adds them back with their defaults.
- `update_view` keeps each listed section's styling, sort and order (it used to drop
  them), and takes `description`, `competency_ids`, `follow_profile`,
  `force_anonymized` and `export_locale`. Turning anonymization OFF, and a view's own
  email, phone or pictures, wait for a person even on the agent's own view.
- `remove_view` is always a proposal, with a rev and a reason. `reorder` takes
  `views` (`views_order_rev` in `get_outline`).
- `remove_highlight` / `reorder_highlights` need `highlights_rev`: an index means
  nothing without the list it was read from. The removal stores where the entry stood,
  so undoing it puts it back there.
- `add_language` appends to `supported_locales`. Removing a language deletes text in
  every item, so it stays in the app.
- `get_registry` with `entry_id` lists the items using an entry (`used_in`): what an
  agent needs before it can unlink it.
- `get_view` reads back every profile part an agent can set (title,
  introduction, description, competencies) as the view prints them, and each
  section's arranged item `order` beside its sort.
- `get_view` returns these settings, but never through a view-scoped grant (a view's
  own email and phone are contact details); pictures read as "(image)". The view's
  `purpose` (a note to self) and `excluded_item_ids` are withheld from such a grant
  too, in `get_view` and `get_outline`: they are the owner's notes on the audience.
- Header rows on a view that stores none start from the defaults
  (`viewFormat.DEFAULT_HEADER_ROWS`, pinned to `viewHeader.defaultHeaderFields`), so
  naming one row leaves phone, email, location and languages showing. A section the
  view does not list is styled at the detail it prints with (`viewScope.detailOf`).

The inbox spells a view change out setting by setting (`agentInbox.viewChanges`): a
person approving "style" cannot tell a wider margin from a hidden client name.

### What is absent is the point

There is **no** tool to delete a resume, delete an item outright, remove a
language, change
ownership, visibility or the agent opt-out, restore a snapshot, or change
settings. `remove_item` exists only as a PROPOSAL op that needs a written
reason and is drawn in red. Registry hygiene goes the same way
(`mcp/registryOps.ts`): `remove_registry_entry` (the entry AND every reference
to it) and `merge_registry_entries` (references move to the target, the source
goes) are always replacements, need a reason, and resolve into the ordinary
patches — a `remove_item` of the entry first (the inbox previews and groups by
it), then one whole-field `set_value` per referencing item — so the entry
applies, reverts and goes stale as one unit with no new patch kind. The
reference sites mirror `lib/core/merge.ts` plus course/certification
`skill_ids`; `tests/server/mcpRegistryOps.test.ts` pins that none is left
pointing at a deleted id.

Between adding and that hygiene sit three narrower registry ops (`ops.ts`,
`tests/server/mcpRegistryLinks.test.ts`). `link` attaches a skill, role or
industry BY NAME to every item that can hold one — `LINK_SITES`, derived
from the same `REGISTRY_KINDS` table a merge rewrites, so a place an agent can
attach a role is always a place a merge repoints. It reuses an entry in any
language or creates one, and is an ADDITION everywhere: a role on a position
used to need the whole id list through `set_field` (always reviewed, ids
only), while the same role on a project applied at once. `unlink` takes one
link off one item and leaves the entry — a removal with a reason, the narrow
alternative to deleting the entry everywhere. `set_registry_name` fills a
missing translation (an addition) or renames (a replacement, by rev); like a
rename in the editor it leaves the name snapshots on project links alone, and
a name another entry already has is refused in favour of a merge.
`get_registry` counts uses across every link site, not projects alone: a role
used only on positions read as unused, an invitation to propose removing it.

A capability that is not
exposed cannot be reached by a prompt injection. `tests/server/mcp.test.ts`
pins the exact tool list: adding a tool is a deliberate test change.

### Invariants that break silently

- **No whole-document writes.** Agents send typed ops; there is no
  `save_resume(data)`. A model that read 12 of 50 projects must not be able to
  save a CV holding 12.
- **Every patch is compare-and-swap.** Reads return a `rev` per slot; replacing
  non-empty text or a set value requires the `rev` the agent read, and
  `reorder` requires the section's `order_rev` from `get_outline`. Stored
  patches carry their before-value, and applying (server, apply tier) or
  accepting (browser) skips — never forces — a patch whose before-value is
  gone. Revert works the same way, with one exception: undoing the insert of a
  skill, role or industry leaves the entry in place while any item still links
  to it (`agentPatches`, the loose `remove_item`), as `remove_link` does.
- **A blank slot is an empty slot** (`agentPatches.textOrEmpty`). Whitespace or
  markup with no words (`<p></p>`, `&nbsp;`) is read as `''` by the op
  resolver (so filling it is an *add*, needing no `rev`) AND by the set_text
  compare-and-swap (so a suggestion survives the editor tidying that slot).
  `RichField` also compares canonical against canonical before writing, so a
  click into such a field changes nothing. Read literally, filling an "empty"
  field waited for review as a replacement, and a click into it made the
  suggestion stale.
- **Plain text in, never markup.** `digest.storedText` escapes agent text and
  builds the canonical `<p>`/`<ul>` shape for rich fields; plain fields stay one
  line. The server never parses agent HTML, so it needs no DOM sanitiser.
- **Validation is all-or-nothing per call**, classification is per op. One bad
  op rejects the call with every problem listed; a mixed apply-tier call says
  which ops applied and which queued. **An addition that builds on a queued op
  waits with it** (`submit.ts`): one that names an id a queued op creates, or
  that will not apply without it. Applied alone, a `link` saved the id of a
  skill that only the waiting change would create.
- **Agent saves never evict a person's history.** They snapshot as
  `source = 'agent'` under `MAX_AGENT_SNAPSHOTS`, pruned separately from the 50
  human ones (`db.saveResume(…, { source })`).
- **Accepting goes through `replaceData`** in the browser — one undo step, saved
  by the ordinary path with its 409/three-way merge. The server only RECORDS the
  person's decision (`/api/agents/changesets/:id/resolve|review|revert`).
- **Applied-but-unreviewed additions are flagged until a person looks**: the
  header badge, a marker on the item card, and a warning in the view editor for
  any view that would export one (`agentInbox.unreviewedInView`). Exporting an
  invented project without anyone being told is the failure this prevents.
- **An item is the agent's own only while it is as the agent left it.** An
  apply-tier agent may change its own unreviewed addition without asking (that
  is still an *add*). "Own" means the item still equals the value recorded when
  the agent's last applied call landed (`agent_changesets.agent_values`, read by
  `agentStore.ownUnreviewedIds`, judged by `ops.agentOwns`), ignoring only
  `sort_order`, which a drag rewrites across the section. Once a person edits
  it — reviewed or not — the agent's next change to it is a replacement and
  waits in the inbox. Keyed by id alone, an agent could overwrite a person's
  hand correction to a project it had added.

- **Every change can be decided by itself.** `resolve` always took single entries;
  `review` and `revert` do too, and an applied entry checked alone carries
  `reviewed`, so the changeset closes (`reviewed_at`) only when none is left
  unchecked. A later op of a call can need an earlier one (the skill it links to,
  the text it rewrites again): accepted alone it is `waiting` in
  `agentInbox.acceptEntries`, left pending rather than marked stale, and never
  applied as a link to an entry that does not exist.
- **One of several identical highlights can be removed and put back.** The
  removal patch records how many say the same besides it (`others`), so its
  undo tells "the one I took is missing" from "already back"; without the count
  the other copy made the undo look applied.
- **Skipped is not reviewed.** A whole revert leaves alone whatever was edited
  since, and that entry stays applied and unreviewed: the edit may be the
  agent's own, so the flag goes only on "Looks right". The `revert` route takes
  the reverted indexes and nothing else.
- **A decision lands only on what the server still holds.** The inbox on screen is a
  poll old, so accept and reject first re-read the list and drop what is no longer
  waiting (`agentInbox.stillWaiting`: withdrawn, or decided in another tab). If a
  `resolve` is then refused, what it accepted is taken out of the resume again
  (`agentInbox.undoAccepted`), so no agent text stays without a changeset behind it.

### Authentication: agent tokens and nothing else

`/mcp` authenticates a Bearer **agent token** (`rsa_…`, `agentTokens.ts`) and
nothing else. A session cookie is ignored — a browser carries it everywhere — and
`RESUME_API_TOKEN` does not resolve. Tokens are hashed, expire (default 30 days,
max 365), are revocable, and are revoked with the issuer's password change or
disable (in `accounts.setPassword` / `setDisabled`, same transaction as
sessions). A token with no user (minted on the desktop build) works only while
the instance has no accounts. A browser `Origin` that is not this host is
refused. The endpoint is **off** unless `mcp_enabled` / `RESUME_MCP_ENABLED` is
set (owner-editable on a server), and off answers 404.

OAuth 2.1 (`mcp/oauth.ts`) is a way to HAND OVER an agent token, not a second
credential: discovery, dynamic registration (public clients, PKCE S256 only), a
consent page the signed-in person fills in (`OAuthConsent`, which never
pre-selects above `propose`), single-use codes, and a token listed and revocable
in Settings like a pasted one.

### Authorization: a grant narrows, never widens

`Viewer.grant` (`accounts.ts`) is intersected with the issuer's own rights in
`access.ts` — still the ONE place the rule lives. `resumeIds: 'own'` is the
issuer's own resumes (all of them on desktop); an explicit list reaches a
colleague's CV only if the issuer could open it, and a shared one stays
read-only. A resume whose owner refused agents (`resumes.agents = 'blocked'`,
`db.setAgentAccess`, never callable by an agent) answers an agent exactly as a
missing one. `isUnrestricted` is false for any agent, so every owner-only
shortcut is closed to one. `readableWhere` binds the allowlist as one
`json_each` parameter. `tests/server/accessAgents.test.ts` holds the list/open
agreement for every grant shape.

`create_view` / `update_view` take `title` and `introduction`: they become the view's
own parts of its profile package (`shared/viewProfile.ts → overridePart`), never a
separate view field. A view saved before shape v15 still holds the old fields until
the app opens it; `update_view` refuses such a view rather than write a change the
migration would then overwrite, and `get_view` / the view scope read it lifted.

A **view-scoped** grant (`viewId`) reads THROUGH one view — what it exports,
anonymized, without notes or references (`mcp/viewScope.ts`), and without the
view's own purpose, exclusions, style, header or footer — and can write nothing.
The registries are narrowed to what the view's items use, skill categories to
the ones a kept skill is filed under. `load` hands a scoped grant the scoped
data, so no tool scopes it a second time (the alias is gone after the first).

### Budgets and audit

A runaway loop SUCCEEDS, so failure-counted limiters never see it: 120 calls per
token per minute, 50 ops per call, 500 ops per day, and no new proposals while
50 wait for review. Every call that reads or changes a resume, reads included,
goes in `agent_audit` (ids, tool names, counts — never CV text), kept 90 days,
shown per token in Settings. `describe_ops` touches no resume and writes no row.

### The mirrors

The server does not import `src/lib` (§3). What both sides need lives in
`shared/` — the field map (`shared/cvFields`), the patch applier
(`shared/agentPatches`), the item templates (`shared/itemTemplates`). Two narrow
copies remain because their originals render rich text through the DOM:
`mcp/viewScope` ↔ `applyView` and `mcp/digest` ↔ the bilingual digest.
`tests/mcpMirrors.test.ts` cross-checks them, and checks bulk add's typed item
literals against the shared templates.

The MCP endpoint is hand-rolled (stateless JSON-RPC, no SSE), not the SDK: six
methods (`initialize`, `ping`, `tools/list`, `tools/call`, `prompts/list`,
`prompts/get`) did not justify an HTTP framework, a JWT library and a schema validator
in the desktop bundle. `scripts/mcp-bridge.mjs` (shipped in the desktop build)
bridges stdio-only clients; it holds no logic.

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §17, External agents over MCP

Read **`.claude/architecture/mcp-agents.md`** before touching `server/mcp/`,
`server/agents/`, `server/routes/agents.ts` or the inbox.

- **An agent may ADD; only a person may REPLACE or REMOVE.** `server/mcp/ops.ts` classes
  every op; the token tier decides (`read` / `propose` default / `apply`); a replacement
  always waits in the person's inbox. An item counts as the agent's own only while it
  is as the agent left it (`agent_values`); once a person edits it, it is theirs.
- **What is absent is the point**: no tool deletes a resume or an item outright, changes
  ownership/visibility/opt-out, removes a language, restores a snapshot or changes
  settings. Removing an item, a view or a highlight and removing or merging a registry
  entry are proposal-only. `tests/server/mcp.test.ts` pins the tool list.
- **Every tool description stays within 2,048 characters** (`opDocs.MAX_DESCRIPTION`):
  Claude Code cuts the rest silently, and an op past the cut does not exist for the
  agent. The write tools carry one signature per op; `describe_ops` returns the full
  reference. A new op is one entry in `server/mcp/opDocs.ts`.
- No whole-document writes; every patch is compare-and-swap (`shared/agentPatches.ts`,
  one applier for server and browser); plain text in, never markup.
- `/mcp` takes agent tokens only (hashed, expiring, revoked with the issuer's password);
  off unless `mcp_enabled`. A grant narrows, never widens (intersected in `access.ts`).
- Applied-but-unreviewed additions stay flagged until a person looks, including a
  warning on any view that would export one.
