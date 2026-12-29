# Decision log

Why the rules in `CLAUDE.md` and the skills are what they are: the incident or
measurement behind each. **Load this only when you are about to change or remove
one of those rules**, or when a symptom looks like one already recorded here. The
always-loaded docs keep the rule, one sentence on what it prevents, and the guard.

## How to add an entry

- One entry per rule, under the area heading. Lead with the rule, then what
  happened, then the guard (test, lint rule, gate) if there is one.
- **A stated cause must say how it was measured** (a profile, a reproduction, a
  bisect, a count). If it was not measured, write "cause not measured" and say
  what was observed. An unmeasured diagnosis gains authority by being written
  down: the test-timeout entry below is a diagnosis that was written three times,
  wrongly, before anyone profiled.
- Long commentary that would otherwise grow `CLAUDE.md` or a code comment
  belongs here or in the commit message.

---

## Tests and tooling

### Profile a load-dependent timeout before touching any budget
A test that passes alone and times out in the full run was answered three times
by raising budgets: `testTimeout` to 15 s, then a 40 s budget per block, then per
file, plus `maxWorkers: 4`, each with a confident written cause ("contention, not
a bad test"), none measured. It kept coming back. Profiling (2026-12-19,
`63fddf00`; a `node:inspector` session in `tests/setup-rtl.ts`, self time summed
by package) found two harness causes: jsdom resolving the full CSS cascade on
every role query (74 % of the slowest file's CPU), and fake timers with
`shouldAdvanceTime` running on real time so a call-count mock ran ahead on a slow
runner. Guard: `enableComponentCss()` is opt-in (CLAUDE.md §10). The `maxWorkers`
comment in `vite.config.ts` still states the contention diagnosis as fact; read it
with this entry in mind.

### Smoke scripts take their port from the OS and say what they saw
The Windows desktop smoke failed once in CI (2026-12-20, `de7844a2`, passed on
re-run): the launcher logged that it was listening on 127.0.0.1, yet every
health poll failed for 30 s. The failure printed at exactly 120 × 250 ms, so each
poll failed fast rather than hanging. **Cause not measured**: 25 local runs and a
re-run passed, and the script discarded each poll's status and error. The likely
cause, from the code: the port was picked at random from 4100–4499, and Windows
lets a process bind 127.0.0.1 on a port another service holds on 0.0.0.0, so the
polls could reach that service. Guard: `scripts/smokeServer.mjs` asks the OS for a
port free on every interface, accepts only the app's own health answer, waits by
time with a timeout per request, and a failure prints the last answer and what
holds the port. If it fails again, that report is the measurement.

### The browser install drops the runner's unused apt sources
A release run's Firefox job failed installing browser dependencies (2026-12-20,
v1.3.4): `apt-get update` got 403 from packages.microsoft.com, a source the runner
image ships and the job never uses, and `--with-deps` fails on any failing
source. Measured from the job log; passed on re-run. Guard: `ci.yml` removes that
source before the install and retries the install three times.

### Tests are type-checked (`tsconfig.tests.json`)
Tests went unchecked for a long time. Fixtures named fields the types do not have
(`proficiency` on `ProjectSkill`), calls passed arguments the function had stopped
taking (`importFromEuropassXml(xml, 'en')`, an extra options object to
`buildViewHtml`), and two section arrays were misspelled (`work_experience`,
`honors_awards`), so two suites believed they exercised employment and awards
while both were empty. Guard: `npm run typecheck` covers tests.

### Build project-link fixtures with the makers
Inline `ProjectSkill`/`ProjectRole`/`ProjectIndustry` literals were where fixture
drift lived: each missed the `id` and `sort_order` the real link carries, and
several named a `proficiency` field that never existed. Guard: the makers in
`tests/fixtures.ts`.

### No raw control character in tracked text
A raw NUL makes git and grep treat the whole file as binary: `git diff` shows only
"Binary files differ" and grep prints no line, so an edit escapes review. Three
instances existed in source when the ESLint rule was added; the next stray NUL
landed in `CLAUDE.md`, outside ESLint's reach. Guards: the ESLint `Literal[raw=…]`
rule, `npm run check:text`, `.gitattributes`.

### Never regenerate the lockfile with `--legacy-peer-deps` or `--force`
`eslint-plugin-jsx-a11y` declares a peer of `eslint@<=9`; the `overrides` entry pins
it to `$eslint`. A lockfile written with `--legacy-peer-deps` carried peer
conflicts that `npm ci` rejected, and CI failed at Install before any gate ran
(`216f9e1`).

### The architecture map is a gate
When the completeness check was written, the map was missing 48 of the ~100
modules in `src/lib` (the whole advanced-assist family among them) and named an
editor component that had not existed for several releases. The first version of
the check matched basenames anywhere in a region, so the map kept listing server
files flat (`auth.ts`, `db.ts`) after they moved into subfolders, with CI green
(principal review, 2026-12-20). Guard: `scripts/check-arch-map.mjs` checks per
folder, both directions.

### Agent docs are path-checked
A December 2026 reorganisation moved tests and modules into subfolders and left at
least 17 dead test paths in the skills (the importer suite, for one, had moved
to `tests/lib/import/importer.test.ts`); 25 code comments cited roadmap codes (F#/A#)
from deleted plans, two of which were reused with new meanings in
`plans/open-items.md`. Guard: `scripts/check-doc-paths.mjs`.

### `knowledge.yaml` keeps no hand-maintained dates or versions
Nothing read the file, and its hand-kept fields drifted: it said version 1.0.2,
updated 2026-08-26 and shape version 14 when the app was 1.3.3 at shape 15, and 15
of about 40 `validated` dates were older than the file they vouched for. The KCP
spec allows omitting `validated` ("agents MUST NOT treat the unit as stale").
Guard: `check-doc-paths` verifies every unit path and that every agent doc is a unit.

### One way to draw a full item
Each of the four export targets and the read-through view kept the drawing that
predates part groups (title, details line, blocks in `blockOrder`) beside the
`rows` one, about 60 lines apiece that had to be kept in step. Shown dead on
2026-12-28 two ways: every catalog section resolves groups for the default
shape, and with the old branch made to throw in all four targets the whole
suite (10,879 tests) passed. Removed, with the helpers and the six `ItemView`
fields only it read. Do not reintroduce a fallback: an item without rows is a
caller that skipped `layoutFor`.

The `date` and `meta` slots went the same day: for the default shape nothing
but tests read them. `meta` is now the inline item's line only. Tests read
what an item DRAWS on its details lines through `tests/helpers/itemDetails.ts`,
and the Word output of 13 views was byte-compared in effective formatting
before and after.

### A Word export's look lives in named styles
Every run carried its own font, size, weight and colour, so changing "Heading
1" in Word did nothing (owner request, 2026-12-28). The look now lives in
styles built from the VIEW's tokens (`lib/export/docxStyles.ts`), and a
paragraph or run states only what differs from its style, so a section that
overrides the view comes out as direct formatting on that section alone.
Confirmed equivalent, not assumed: 13 views and a letter were exported before
and after, and their EFFECTIVE formatting (style chain resolved,
`tests/helpers/docxEffective.ts`) compared; the only differences were the
colour of blank runs and the intended additions (keep-with-next on headings,
capitals moved into the style). The suites that assert a look read the
effective document for the same reason. List markers are still text, not Word
numbering: real lists would drop the markers from the text every parity suite
compares, and are a separate change. Opened in Word 16 the same day, through
automation (invisible, read-only): a full view, a tabulated summary view and a
letter open with no repair prompt; Word reports Title, Subtitle, Heading 1/2,
Body Text, List Bullet, List Number, Quote, Date, Salutation, Closing and
Signature as its own built-in styles; and setting Heading 1 to 30 pt without
capitals changed all nine section headings of the document at once.

### A mutation score is only as good as the suites it was taken with
`server/mcp/ops` read 48% with 753 mutants uncovered on 2026-12-28 while its
three main suites (mcpOps, mcpViewOps, mcpRegistryOps) passed. The runner had
cut them: its import check used `matchAll` on a pattern whose `lastIndex` the
previous `test()` had moved, so a suite that imports a module ONCE was filed as
type-only and ranked last, and suites that only mention the `/mcp` URL filled
the slots. Found by reading "measured against" on the survivor listing, then
`--tests` before and after: 8 modules changed suites. Before believing a low
score, run `--tests <module>` and check its own suite is in the list; a module
reached only through others is paired by hand in `EXERCISED_BY`
(`scripts/mutation-run.mjs`).

## Data model

### `resolve()` skips empty strings
An empty string in the requested locale used to win over a real value in the
fallback, so a field showed blank (fixed in `3da1b99`).

### Profiles own an ordered competency bundle (shape v12)
v11 shipped an editor-only `KeyCompetency.profile_id` grouping plus a "By profile"
facet. It was inert: nothing rendered it, and a competency could belong to only one
profile. v12 moved membership onto the profile (`competency_ids`), which views
render in order and which allows reuse. See `migrate.ts → migrateBundleMembership`.

### One kind of line break in rich text
A value could encode "new line" three ways, invisible in the editor, each rendered
differently: `<p>` got spacing, `<br>` a tight break, and a raw newline was a break
in the editor and the PDF but a plain SPACE in the HTML preview and in Word. Chrome
ignores `defaultParagraphSeparator` at focus time and inserts a `<div>`, which the
allowlist unwraps, silently merging two lines; hence `exec('insertParagraph')` with
the caret live. Guard: `tests/paragraphSpacing.test.ts`.

### Map lookups on data keys go through `shared/lookup.ts`
Both failure shapes were live: `presentLabel('toString')` wrote a function body
into an exported date, and `slotsFor('toString').map(…)` threw, so a crafted view
crashed the exporter. Guard: `tests/lookup.test.ts` pins the helper and its callers.

### Deleting a registry entry removes every reference
A link left behind kept printing in exports from its snapshot name with nothing
left to edit it from.

### The shared registry's key is derived from the name, and a clash keeps both entries
The key kept only a–z and digits, so C, C# and C++ were one entry and a name in
another alphabet had the empty key, which every such name then shared (read
from `normalizeKey` and pinned by the old `tests/skillKey.test.ts` table,
December 2026; no report from a user). Publishing a resume with C and C++
linked both to one entry, and the next load renamed them to its name. The key
now keeps letters of any alphabet and an attached "+" or "#"
(`shared/skillKey.ts`). Three things follow from the key being STORED and
synced. Stored keys are re-derived at every start rather than once behind a
version marker, so a database that has been through an older build again is
brought back in step. A key in a sync file or a backup is never trusted, since
an older build writes its own. And two entries that end up with one key both
stay, one as a spare (`dup:<id>`): the unique index is kept so the web-host
package can still go back a version, and deleting the second entry would leave
every resume linked to it with a link nothing repairs. A link the old key made
between two different names is cut when the resume loads
(`linkedByLegacyKeyOnly`); names already overwritten and saved cannot be told
from a deliberate rename and are left. Guard: `tests/skillKey.test.ts`,
`tests/server/persistence/registryDb.test.ts`, `tests/lib/skills/registrySync.test.ts`.

## UI and styling

### `.pf-*` lives in `index.css`
A component-scoped `<style>` exists only while that component is mounted. The
registry `CategoryField` used a bare `.pf-input` without mounting `TextField` and
rendered a browser-default textbox.

### Contrast on all three paper surfaces
`--ink-faint` cleared AA on white (4.83:1) but failed on `--paper-sunken` (4.37:1),
where field labels sit inside an expanded card. jsdom's axe contrast rule is inert
(no layout), so only `e2e/a11y.spec.ts` catches this.

## Store, sort and reorder

### The sort mode persists, per resume, server-authoritative
It lived only in Zustand memory, so every reload, remote-update reload and snapshot
restore dropped the user back to Custom. localStorage alone failed too: the desktop
app opens at different addresses (port 80 vs 1923, the configured name vs
127.0.0.1), and each is a separate localStorage. Then a tab that wrote its whole
in-memory map erased every sort chosen in other tabs since it opened. Details:
`.claude/architecture/editor-sort-and-reorder.md`.

### A reorder index means a position in the visible list
Dragging the second of two visible (filtered) rows above the first sent it to the
top of the whole section, past every filtered-out item. Hence `visibleIds`.

## Persistence

### A 409 tries a three-way merge before it asks
One drag in another window presented as "48 projects differ": `moveItem` renumbers
`sort_order` across a section, and a whole-document diff counted every renumbered
item. The whole-document conflict modal had become the most-complained-about
surface. The three-way merge only auto-applies when it finds zero contested values.

### Undo ends where another side's changes were merged in
The review of 2026-12-20 found the reload case (D2: undo after Reload wrote the
pre-reload document over the other machine's work) and fixed it by clearing the
stack when `mutationCount` goes backwards. The same write survived through the
in-app path: a clean 409 merge applied with `replaceData` kept the pre-merge
snapshot on the stack, and one Ctrl+Z saved it at the server's new version.
Reproduced in `tests/useResumePersistence.test.tsx` (both tests fail with the
`rebase` flag removed). Guard: `replaceData(…, { rebase: true })` and the tests
named in the store skill §8.

### The merge base lives in memory only
Persisting it beside the queued edit would double a pending record that already
carries base64 images, against a ~5 MB localStorage cap.

## Translation

### Pin the target language in the user turn, in the target language
en→no coming back Swedish was reported twice. Naming "Norwegian Bokmål" more often
in the system prompt did not fix it (observed, two reports). What did: restating the
target in the USER turn above and below the source, a closing `languageDirective()`
written in the target language, temperature 0, and one retry when
`looksWrongLanguage()` sees two neighbouring-language markers. Naming the wrong
language ("not Swedish") puts it in the context, the opposite of the goal. Details:
`.claude/architecture/translation.md`.

## AI assists

### A rewrite is checked against the run, not against the store
The advisors re-parse the raw reply on every render, and validation took a
field's "original" from the live store. Edit field B after a run, apply the
rewrite of field A, and the re-parse had already adopted the edited B as its
original, so the stale check passed and the old rewrite of B could land on the
edit; switching the primary language before applying wrote into the other
column (traced by reading in the December 2026 assist review, then reproduced
in `tests/components/AdvisorsPane.test.tsx`). A run now records its language
and the text of every field it may replace when it starts, or when the prompt
is copied for another AI.

### A rewrite needs the whole text, and the document's own names
Two findings of the same review. The writing passes were shown each field cut
at 1,200 characters and flattened, and the reply replaced the whole field: a
long description lost its tail and its paragraphs. And the introduction and
cover-letter assists digested a view's store, where an anonymised project
still holds the real customer, so the prompt named a client the attached CV
hides. Guards: `tests/lib/ai/advanced/assistProposals.test.ts`,
`tests/lib/ai/advanced/introDraft.test.ts`, `tests/letterPrompts.test.ts`.

### A quote is checked against what the run was sent
A4 and B4 asked the model to quote the CV as proof and tested only that the
quote was non-empty (read from the validators, 2026-12-28). One matcher
(`quoteCheck`) now checks every quote against the text recorded when the run
started. B1 gained an optional quote for the same check.

### The digest carries what the prompts ask about
Prompts asked for judgements the digest could not support: spoken languages,
linked skills, certificate dates and today were absent, page fit had no dates,
A4 invited highlights where the validator always drops them, A3 asked about
job titles it never showed (found by comparing each prompt with the digest).
Fixed in the digest and those prompts, at about +19% size on a large fixture
(86,171 to 102,812 characters; the limit is 240,000).

### Page fit and "Tailor a view" named hidden clients
Both built their catalogue from the editor's titles, which carry the real
client name. Read from the code, not seen in the field. Titles now go through
the export alias; with no view yet, a project's own `use_anonymized` decides.

### Reply budgets leave room to think
Callers passed 500 to 12,000 tokens, sized for the answer; a production model
had been measured spending about 900 to 4,900 tokens on thinking first. The
route adds up to 6,000 inside the unchanged caps and falls back to the caller's
number when a provider refuses the larger one. Not measured against a live
model. Summarize and translate are left out deliberately (see the assists doc).

### Local is a fact about where the text goes
`LOCAL_HOSTS` held `::1`, but a URL's hostname keeps the brackets, so an IPv6
loopback model was called remote (failing closed; confirmed by a unit test).
The other direction mattered more: an Ollama `-cloud` model is served from a
local endpoint and forwarded, so the app said the text stayed. Both fixed; the
second from knowledge of Ollama's naming, not a live test.

### Two starts in one millisecond
Superseded advisor runs were told apart by `startedAt`, so two starts in the
same millisecond could accept the older reply. The abort controller's identity
decides now; a test with a frozen clock pins it.

### What the first mutation pass found in a day-old feature set
The six features added on 2026-12-28 were measured the same day (53% to 91%)
and their survivors read. Fourteen real defects came out of the reading, none
of them visible in the suites that shipped with the features:
- **The interview brief did not match the document.** Only prose and the
  customer line followed the view's part list, so hidden names, links, dates
  and an anonymised client's alias reached the model, and the short description
  an export prints for an empty long one did not (15 of 43 new tests failed on
  the original).
- **The pre-send check shared one marker between any two fields of an item
  with the same text**, so it could name the wrong field, miss an unreviewed
  registry entry, or report an English fallback that was not one.
- **The unlinked-skill scan dropped acronyms at a sentence start** ("REST
  services…") and matched a lower-case registry name against the ordinary word.
Lesson kept: a new module gets a same-name suite and one measurement before it
is called done; the feature's own tests proved the happy path and little else.

## External agents (MCP)

### Every editor field is offered, under the same safeguards
An agent could not change a project's industries the way it changed a job's
roles: `set_field` had no `industries`, and `link`/`unlink` moved one link at
a time (reported by the owner, December 2026, reproduced from the op table:
`set_field projects industries` answered "no plain field"). The same audit
found `disabled`, ordering, the header, references, cover letters and the
registries' own fields offered nowhere; 1.3.5 offered them all.

1.3.5 also dropped the written reason on removals, the required `expect_rev`
on replacements and the inbox caps. That was read into "it is not needed to
limit what can be submitted to the inbox"; the owner had asked for field
access only, and 1.3.6 restored all three. The reason is what a person reads
beside a removal, and the rev proves the agent read what it replaces: the
before-value check at accept time catches a STALE proposal, not a blind one.
New ops carry the same rules: `reorder` needs the section's `order_rev`, a
link list is a reviewed plain field. Guard: the restored assertions in
`tests/server/mcp*.test.ts`, and `tests/server/mcpEveryField.test.ts` for the
new ops. Ask before relaxing a safeguard that a request does not name.

### A tool description must fit in 2,048 characters
The owner reported, more than once, that agents had no way to unlink a role or
an industry. `unlink` had existed since 1.3.2. Measured from `tools/list`,
December 2026: `propose_changes` had a description of 9,440 characters with
`unlink` first named at 7,189, `remove_item` at 7,986 and `create_view` at 8,651,
and Claude Code cuts a description at 2,048 without telling the agent or the
server. Every op past `set_field` was invisible, and each new op added more text
behind the cut. The descriptions now list every op in one line each and
`describe_ops` returns the rest. Guard: the length and op-list test in
`tests/server/mcp.test.ts`. When an agent "cannot" do something, read what
`tools/list` sends before adding an op.

The same request asked for every kind of operation, so views (delete, reorder,
style), highlights (remove, reorder) and adding a language joined the table
under the existing safeguards. Removing a language stays out: it deletes text
in every item at once, more than one inbox entry can show.

### A view-scoped token never reads the owner's notes on the view
A token bound to one view is the kind handed to somebody else's agent. Found
in the December 2026 review of 1.3.8–1.3.10 and reproduced by calling the tools
with a scoped grant: `get_outline` and `get_view` returned the view's `purpose`
("a note to self, never exported") and its `excluded_item_ids`. Style, header
and footer were already withheld; these two had been missed. Guard:
`tests/server/mcp/tools.test.ts`.

### A decision lands only after the server's list is re-read
Accept applied the patches to the open resume first and told the server after.
The list on screen is up to 30 seconds old (`useAgentInbox`), so accepting a
changeset the agent had just withdrawn put its text in the CV, autosaved, with
the changeset recorded as withdrawn and nothing in the inbox to revert (traced
in the same review, not seen in the field). The inbox now re-reads the list
before deciding and takes an acceptance out again when the server refuses it.
Guard: `tests/components/AgentInbox.test.tsx`.

### An applied addition never builds on a queued change
Ops of one call resolve against each other, then split: additions land,
replacements wait. A `link` to a skill that an earlier, queued `set_field`
created was applied alone and saved an id with no registry entry (reproduced
with an apply token on 2026-12-28 while writing `tests/server/mcp/submit.test.ts`
for mutation survivors); rejecting the queued change left it dangling for good.
`submit.ts` now queues an addition that names an id a queued op creates, or
that does not apply without it. Guard: `tests/server/mcp/submit.test.ts`.

### What a revert skips stays flagged
"Revert all" leaves alone an addition that was edited since, and the route
marked that entry `reviewed`. An apply-tier agent may edit its own unreviewed
addition without asking, so the edit that blocked the revert could be the
agent's: the addition then stayed in the resume with no marker and no revert on
offer (read from the handler in the December 2026 review, not seen in the
field; the owner chose the stricter rule). The route now takes the reverted
indexes only. Guard: `tests/server/agentsRoutes.test.ts`.

### A batch of ops reads the document, not the call's first snapshot
Two `add_language` ops in one call each built the language list from the
languages at the start of the call, so accepting both left only the second
(found reading `server/mcp/ops` survivors, 2026-12-28; the new test failed
before the fix). The op now reads the document it is applied to. The same pass
found `create_view` checking `include_item_ids` against an empty section list
when no sections were sent, a date check that let JavaScript roll 31 February
into March, and `withHeaderDefaults` accepting only the four fonts of an old
enum, which dropped any other name or title font in every renderer.

### A held-back new view says why
A `create_view` that drops its base's anonymisation is classed `replace` and
waits for a person, but the inbox showed only the view's name (review note,
December 2026). The op's label now carries the reason, because the label is
all the inbox shows of a new view.

## Releases

### A release ships the platforms that built
The rule had been "complete or not at all", set after 1.3.2 and 1.3.3 left a
public release without a whole Intel Mac build. Under it 1.3.9 was never
published: GitHub had no Apple Silicon runner, twice, while every other build
was finished ("The job was not acquired by Runner"; recorded in `RELEASING.md`
and the commit that changed the rule, the run itself not re-read here). Its
changes went out in 1.3.10. The unit is now the platform: each is attached
whole or not at all, a missing one is named in the release notes, and
re-running its job adds it to the published release. Tests and signing still
gate everything. Guard: `scripts/check-release-assets.mjs` refuses a partial
platform, pinned by `tests/server/releaseScripts.test.ts`.

### The update archive is uploaded last
Each platform's files went up archive first and every signature at the end. An
installed copy takes the archive's NAME as "there is a build for me", so on a
published release a platform added late read as an unsigned update for as long
as the remaining uploads took, and until a re-run if the job died in between
(read from `installBlocker` and `offerInstall`, December 2026; the same state
1.3.3 shipped in). Checksum and signature now go first, per platform: until the
archive lands the app says "no build for this computer yet". Guard:
`tests/server/releaseScripts.test.ts`.
