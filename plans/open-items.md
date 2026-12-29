# Open items

> **In flight:** nothing.

> **Closed: do not re-propose** (reasons in section 3 below):
> - a native SQLite driver (`better-sqlite3` or any native addon);
> - a `t()` layer or any localization of the editor UI (export chrome is already localized);
> - an application / tender log or other pipeline/CRM features.
>
> Two decisions that were reversed and have SHIPPED, so their old "don't build
> this" notes must not resurface: cover letters, and automatic field-level merge.

**This file holds only what is NOT built.** Everything else that used to live in
`plans/` described work that has since shipped, and was removed once it was done.
What those features ARE is in `.claude/feature-map.md`; the invariants that govern
them are in `CLAUDE.md`. The deliberation is in git history, where a finished plan
belongs.

Three kinds of thing are recorded here, and the third matters most:

1. **Unbuilt features** someone might want next — with enough design notes to
   start, and an honest cost.
2. **Deferred infrastructure**, each with the condition that should trigger it.
   None of them has fired.
3. **Decisions that are closed.** Re-proposing these is the recurring cost this
   file exists to stop.

---

## 1. Unbuilt features

Effort: **S** ≈ a session, **M** ≈ a day, **L** ≈ multi-day / touches the data model.

These come from the advanced-assist menu; twelve of its eighteen candidates
shipped (CLAUDE.md §15). Each builds on the shared vocabulary in `shared/cvFields.ts`,
`lib/ai/advanced/cvDigest.ts`, `lib/ai/advanced/assistFindings.ts` and `lib/ai/advanced/assistProposals.ts` — build on
those rather than forking them, and read §15 before starting any of them.

### Small things the December 2026 assist work left
- **OpenAI reasoning models (GPT-5, o-series) on the `openai` / `compat` path.**
  `server/ai/llm.ts` sends `max_tokens` and `temperature: 0`; those models are
  understood to want `max_completion_tokens` and the default temperature, so a
  call would be refused. Not tested against the live API, which is why it was
  not changed blind. **Effort: S**, with an account to test on.
- **Achievement mining reads the first 1,200 characters of each description**,
  so an achievement further down is never found. The `exact` digest mode exists.
- **Real Word lists.** List markers in a `.docx` are text; Word numbering would
  let "List Bullet" change the glyph too (see views-and-exports.md).
- **A read-only "check this view" tool for agents (§17)**, serving the pre-send
  findings. A view-scoped token must not see the owner's side of them.

### Found while reading the mutation survivors (December 2026), not changed
Each was seen in code or by a probe, and left because the fix is a design
decision or touches stored data. None is covered by a test that pins the
present behaviour as wanted, except where it says so.
- **The registry's match key treats C, C# and C++ as one skill**, and gives a
  name in another alphabet no key at all (`shared/skillKey.ts`;
  `tests/skillKey.test.ts` pins it). Inside one resume `distinctSkillKey` now
  tells them apart (JSON Resume import and export, suggested skills), but the
  instance registry, "who knows what" and registry sync still merge them. The
  key is STORED (`registry_entries.key`, unique per kind) and travels in sync
  files, so changing it needs a migration that re-keys rows, settles the
  collisions, and copes with a mixed-version sync folder. **Effort: M.**
- **Keyword check (ATS audit).** A section switched off in the view is
  reported as "not in your CV" and the panel advises writing the term in
  (`runLiteralAudit` lifts item exclusions and starred-only, not a section
  that is off; `AtsAuditPanel` needs wording for it). Matching ignores case,
  so "REST" is found in "the rest of the team" ("Go", "IT" likewise). And
  "CI/CD-pipeliner" is split into "CI" and "CD-pipeliner".
- **A hidden client whose name is one or two characters is not masked** in the
  text sent to a model (`hiddenCustomerMask`, and the same floor in
  `buildSkillExtractPrompt`): EY, HP, 3M. Masking them would also mask
  ordinary words; it wants a rule for capitals or word shape.
- **Sync: a sort record's timestamp is taken as written**
  (`reconcileSources` in `server/sync/backupFiles.ts`, `cleanSortRecord` in
  `db.ts`), where `saved_at` is clamped. A file whose `section_sort.at` is
  not a date would compare above every real stamp and hold that resume's file
  back after each sort change. Both sides have to change together.
- **Bulk add from a messy source**: the prompt tells the model that an empty
  `items` list is a correct answer, and the validator then refuses it with
  "the file contains no items". One of the two should give.
- **Markdown export of a recommendation**: the "— Name" line follows the `>`
  lines directly, so a Markdown renderer draws it inside the quote.
- **Word: an item bullet is a raw tab character inside the text run**; summary
  bullets use a real tab element. Not checked in Word.
- **`browseFolders` in `lib/sync/api/adminApi.ts` checks for a 401 that
  `request()` has already thrown on.** Dead, harmless.

### F1. Staffing fit across resumes
Given a posting, rank everyone in the instance and say why. Bid support, built on
`lib/skills/whoKnowsWhat.ts` and the instance registry. Nothing else in the app reasons
across resumes, and it is the feature that makes the multi-resume model earn its
keep for a consultancy.
**Effort: M–L** — needs a whole-instance prompt bundle and a new panel beside
`WhoKnowsWhatPanel`.

### C2. Native multi-language authoring
Today: write one language, translate, review. Instead, one call writes the field
in every `supported_locale` natively, with the CV's existing translated pairs
supplied as a glossary (C3, `lib/ai/glossary.ts`, already built) so terminology stays
stable across the document. Turns the dual-view pattern from "write then
translate" into "write once, get both" — which is the app's stated core promise.
**Effort: M.**

### F2. Registry harmonisation across resumes
Team-wide consistent skill naming over the instance-level registry. Mostly the
same machinery as C4 (registry hygiene) at a wider scope — and inherits C4's
safety model, which is not optional: proposal-only, nothing pre-ticked, every row
states what it deletes and how many references it rewrites.
**Effort: M.**

### B2. Posting-aligned rewrites, scoped to a view — ⚠️ needs a data-model decision
Propose rewritten short descriptions for the items a tailored view includes,
aligned to the posting's vocabulary, **without touching the master CV**.
Per-item text overrides do not exist: `ResumeView` selects and excludes, it never
rewrites an item (the one per-view text is the profile package, `ResumeView.profile`,
whose part-by-part override with a kept `base` is the pattern to follow). That is a
shape bump plus new render-boundary handling in `applyView`.
Real value, real cost.
**Effort: L.**

### E1. Fit-to-N-pages by tightening rather than cutting — ⚠️ reverses a decision
`lib/views/pageFit.ts` proposes whole items to drop and explicitly "never rewrites prose
to fit". A high-end model could propose tightened wording instead. Worth doing
only if you actively want it, and it should be a separate opt-in mode beside the
cut-items one, not a replacement.
**Effort: M.**

### An alternative worth naming once
Instead of the single `llm_high_end` checkbox, a **second configured endpoint**:
a small local model for summarize/translate, a big hosted one for the reasoning
passes. More config surface, but it lets a local Ollama keep the routine work
private while a frontier model does the heavy passes. The checkbox is the cheap
version of this and can be upgraded to it without breaking the setting.

---

## 2. Deferred infrastructure

Each of these has a trigger. Until it fires, building it is speculative.

### Image asset table
`profile_photo`, `company_logo` and the per-view overrides live as data URLs
inside the resume JSON, so every auto-save PUT re-sends them and the localStorage
pending record carries them against a ~5 MB cap.

The measurement half shipped: `server/persistence/storage.ts` → `payloadStats`,
`db.storageStats()`, `GET /api/resumes/storage`, per-card weight warnings at
1 MB / 2.5 MB, and a DB-size footer on the picker. Snapshots are already stored
image-free (`stripSnapshotImages`).

**Trigger:** the picker actually warns on real data. **Then** build the
content-addressed `assets` table (`hash → bytes` + `asset_id`), which touches
persistence, both render paths, backup, the offline cache and every importer —
the most invasive change available in this codebase, which is exactly why it
waits for evidence.

### PWA offline-load (the remainder)
Offline *editing* shipped (durable queue, reconnect drain, conflict safety,
three-way merge), and so did the cheap part of offline *loading*: `listCached()`
keeps the picker populated offline, and a shell-only service worker (`src/sw.js`)
precaches index.html, the entry chunk and the fonts, and never caches `/api/*`.
What stays deferred: precaching the lazy export chunks (pdfmake, docx), so an
export works on a cold offline start.
**Trigger:** "export with zero connectivity" becomes a real need. The desktop
build already covers the practical case.

### Electron repackaging
The portable desktop build (bundled Node, tray, auto-updater, browser opener)
covers the practical case. The per-user data dir was deliberately chosen to match
Electron's `app.getPath('userData')`, so this is repackaging, not a rewrite.
**Trigger:** tray / updater / browser-opening friction on some OS outweighs the
packaging cost.

### Cross-tab coordination (BroadcastChannel)
Two tabs editing one resume share a localStorage pending slot. This is *safe* —
the server `version` check refuses the second flush, and since the three-way
merge landed, non-overlapping edits reconcile silently instead of prompting. A
`BroadcastChannel` lock would stop the local thrash, not a correctness bug.
**Trigger:** the thrash becomes visible in practice. Low priority.

### TypeScript 7 — waiting on an API that does not exist yet
We are on **TypeScript 6.0.3**, the newest release the toolchain supports. This
is not staleness, so don't "upgrade" it without reading this.

TypeScript 7.0 is the native (Go) port and **ships no programmatic API at
all** — Microsoft's own announcement says 7.1 is expected to bring a new and
different one. Everything that reads types through the compiler API is
therefore stuck on 6.0, `typescript-eslint` included: it hard-*errors* on TS 7
rather than degrading, so `npm run lint` — a CI gate, and the thing that
enforces this file's invariants mechanically — stops running entirely.
typescript-eslint's tracking issue (#10940) is locked with "there is nothing we
can do" pending that API.

The repo does typecheck cleanly under 7.0.2 (that was tested), and Microsoft
documents a side-by-side arrangement — `typescript` aliased to
`@typescript/typescript6` for the tools, TS 7 installed as `@typescript/native`
for the `tsc` binary — which was also tried and works. It was not kept: it buys
compile speed only, at the cost of two compilers in the toolchain and an alias
that makes the name `typescript` mean "version 6", to be unwound at 7.1.

**Trigger:** TypeScript 7.1 ships a stable API *and* typescript-eslint releases
support for it. Not the 7.1 nightlies (`7.1.0-dev.<date>`, republished daily) —
a CI type-check gate must not float on a compiler that changes under it.

---

## 3. Closed — do not re-propose

### A native SQLite driver — **removed on purpose, do not bring one back**
Storage is `node:sqlite`, reached only through `server/persistence/sqlite.ts`. Do not
reintroduce `better-sqlite3` (or any native addon) for performance or for an
API convenience — the facade already supplies the two things that were actually
used, `pragma()` and `transaction()`, and extending it is cheaper than the cost
being re-taken on.

That cost is not hypothetical. v12 pulled the deprecated `prebuild-install`.
v13 dropped it but, because npm only honours its `"gypfile": false` opt-out
when resolving **from the registry**, every install from the committed
lockfile — `npm ci` *and* a plain `npm install` on a fresh clone — compiled
from source instead. That fails on any machine without a C++ toolchain,
including Windows dev boxes without Visual Studio and the `windows-latest`
release runner, which cannot drive node-gyp at all
(WiseLibs/better-sqlite3#1503). A builtin has no prebuild to fetch, no ABI to
match per Node release, and nothing to vendor into the desktop bundle.

The price paid for that, knowingly: **Node 24+ is now a hard floor** (22 and
below gate `node:sqlite` behind `--experimental-sqlite`), enforced in
`engines`, in every CI job, and by a probe in `build-desktop.mjs` — which
matters because the desktop build ships whatever Node it was built on.

### UI-chrome localization — **decided, English-only**
The editor UI is English-only, permanently, until the owner says otherwise. Do
not propose a `t()` layer, do not add one incrementally, and do not treat an
English literal in a component as a defect. This was deferred three times before
being settled in July 2026; the deliberation itself was the recurring cost.

**Export chrome is a different thing and is already done**: everything a client
reads — section headings, months and "Present", header field labels, skill-matrix
columns, CEFR words, publication/position/relationship picks — is localized for
all 15 offered locales. The boundary is load-bearing: a string is localized if it
lands in an exported `.pdf`/`.docx`/`.txt`, and stays a hardcoded English literal
if it only ever shows in the editor. ESLint enforces it — `lib/export/exportStrings.ts`
cannot be imported from `src/components/**`.

### Application / tender log per view — **dropped, out of scope**
An application log (recipient, status, pipeline rollup) pulls the product toward
bid-management software. Resume Studio is a *resume* tool: one master CV
extracted into targeted views. Don't re-propose pipeline/CRM features.

### Cover letters — **dropped, then un-dropped and shipped**
Recorded because the reasoning flipped: letters were cut as "a different document
class with its own lifecycle", then built anyway as their own view-referencing
entity (`CoverLettersEditor`, `lib/export/coverLetter.ts`, shape v10). Nothing to do —
listed so the old "don't build this" note doesn't resurface.

### Decisions on the review of 2026-12-20 — **accepted by the owner**
The fixes below shipped with the review and the owner accepted each as built
(December 2026). Do not reopen them as findings.
- **Sessions end after `RESUME_SESSION_IDLE_DAYS` idle days** (default 30;
  `0` = never), instead of never expiring (review S9).
- **English dates are day-first** (en-GB order), and the date the editor parsed
  is echoed back beside the field (U5).
- **"Add a language" opens the new language as the second column**, so adding
  one always shows it (U2).
- **JSON Resume and Europass leave out LinkedIn, website and nationality**
  unless the view's header shows them, as every other export already did (E2).

### Sidebar group names — **provisional, the owner will review them**
The groups were renamed (U11): About you, Experience, Education & credentials,
More sections, Shared lists, Tailored CVs (`GROUP_LABELS` in
`src/lib/core/sections.ts`). Accepted for now, NOT closed: the owner means to
revisit the wording. Do not re-propose the old names; do not treat these as final.

### Automatic field-level merge — **was out of scope, now built**
The offline-editing plan explicitly excluded it: "a three-way merge over the
registries / embedded arrays / sort_order is its own project and risks silent
corruption." That call was right at the time and wrong by the end: the whole-
document conflict modal became the most-complained-about surface in the app.
`lib/sync/threeWayMerge.ts` does it, and the corruption risk is answered by only
auto-applying when the merge finds *zero* contested values.

---

## 4. Guidance that outlived its plan

Salvaged from the code-quality review so it isn't rediscovered the hard way.

**Things that are deliberately NOT defects** — don't "clean these up":

- **Inline `<style>` blocks per component** (every component). A documented
  architecture choice (CLAUDE.md §6), not duplication. Only *duplicated class
  definitions across components* violate it.
- **The per-section editors in `editor/sections/` looking alike.** Each is a
  declarative field list with genuinely different fields — repetitive by nature,
  readable as-is. The identical shell around them (intro, sort bar, sortable
  list, Add) is `ListSection`; the fields stay written out per section.
- **`translateClient.LOCALE_TO_SERVICE` duplicating `server/ai/translate.ts`.**
  Deliberate, commented, and guarded by `tests/localeCoverage.test.ts`; the two
  build trees are kept uncoupled on purpose.
- **The hand-rolled router, no-Tailwind styling, and the lazy export chunks.**
  All documented invariants.

**Two lessons worth keeping:**

- *A static-analysis "unused" list is a question, not an answer.* The review's
  dead-code finding was wrong in both directions at once: the scripts it called
  unused are load-bearing codegen (`gen:icons`, `gen:taxonomy` — now npm
  scripts), and the exports it called unused are all live, several named in
  CLAUDE.md as public API. Verify before deleting.
- *Line count was the wrong yardstick.* That cleanup predicted −1100 lines and
  landed roughly net-neutral, because the shared modules carry the doc comments
  explaining what drifted before them. The measures that mattered were
  drift surfaces collapsed: the settings key list enumerated 7 times → 1, eleven
  copies of an error-handling block → 0, six hand-rolled blob downloads → 0.
