---
name: cvpartner-import
description: The reality of the CVpartner JSON export format and the invariants Resume Studio's importer must preserve. Use before changing src/lib/import/importer.ts, shared/migrate.ts, the localized()/scanLocales logic, or the data model in shared/types/ that the importer populates. Encodes the format quirks and importer invariants that have produced real bugs (e.g. project↔work links that were silently always null).
---

# CVpartner import & data model

The importer (`src/lib/import/importer.ts`) maps a messy, real-world external format
into our `ResumeStore`. It is the app's largest untrusted-input surface and the
place where "looks fine, silently wrong" bugs breed. Read this before touching
the importer, `migrate.ts`, or the model shapes they populate. Pairs with
CLAUDE.md §9.

## 1. The CVpartner format reality (don't assume clean data)

- **Localized values come in two shapes.** Either an object
  `{ no: "...", int: "..." }` **or** an interleaved array
  `['no', '...', 'int', '...']`. The `localized()` helper handles both — route
  every localized field through it; never index a raw field.
- **`int` is English.** Normalise `int → en` everywhere (the helper does;
  `scanLocales`/`detectLocalesInData` do too). The codes a CVpartner export
  carries are `no`, `int`, `se` and `dk`; the app's own set is the 15 in
  `LOCALE_LABELS`, so a detected locale outside CVpartner's four is legitimate
  and must survive the import.
- **Empty/whitespace values are dropped** and text is trimmed. A locale key with
  only whitespace must not appear in the result.
- **`language_codes` lies.** It often lists only `no` even when content is in
  `no/int/se/dk`. **Never trust it** — detect locales by scanning actual content
  (`scanLocales` in the importer; the generic version is
  `lib/core/locales.ts → detectLocalesInData`). Order with `sortLocales`
  (`no` first, then `en`, then the rest).
- **Dates are stringly-typed.** `year_from`/`month_from` etc. are strings;
  `yearMonth()` parses them. `year_to === ''` (empty string) means **ongoing**
  → `end: null`. Month may be absent → `month: null` (year-only precision).
- **Proficiency is often 0 across the board** — the source doesn't populate it.
  Don't write logic that assumes non-zero proficiency exists.

## 2. Importer invariants (preserve these)

- **No orphan skills.** The skill registry is built from
  `technologies[].technology_skills` **and** any skill referenced only inside a
  project (`project_experience_skills`). Dedup is **case-insensitive** on the
  skill name; a project skill matching an existing registry entry reuses its id.
- **Roles come from `cv_roles`;** project roles link via `cv_role_id`. A project
  role with no matching `cv_role_id` gets a fresh `role_id` (unlinked).
- **Build the work-experience id map BEFORE iterating projects.** Projects
  reference work experiences via `related_work_experience_id`; if the map isn't
  pre-built, every link resolves to `null`. *This was a real bug — the map was
  populated after the project loop, so `work_experience_id` was always null.
  There is a regression test; keep it.*
- **`customer_selected: 'customer_anonymized'` → `use_anonymized: true`.**
- **Fresh UUIDs for every entity** — never reuse CVpartner `_id` as our id.
- **Role free-text is folded into the project description at import.** CVpartner
  project roles carry `long_description`/`summary`; our `ProjectRole` is a pure
  registry link with **no** free-text fields. The importer folds that text into
  the project's `long_description` via `buildRoleParagraph` + `appendLocalized`
  (from `migrate.ts`) — the *same* helpers `foldRoleDescriptions` uses on load.
  Keep import-time and load-time folding consistent.

## 3. Data-model invariants anything populating the store must hold

- **Resolve localized strings through `resolve()`** (`lib/core/locales.ts`) — request
  → fallback (`en`) → first non-empty. **Never** read `value[locale]` directly;
  empty-string handling lives in `resolve()`.
- **Snapshot names are denormalized.** `ProjectSkill.name`, `CategorySkill.name`,
  `ProjectRole.name` are copies of the registry name at link time so a later
  rename doesn't rewrite history. `merge.ts` updates them when rewriting refs.
- **`ProjectRole` is a registry link only** (`role_id` + snapshot `name` +
  `sort_order` + `disabled`). Do not re-add `long_description`/`summary` to it —
  `migrate.foldRoleDescriptions` exists precisely to strip them from legacy data.
- **Embedded vs. table.** A project's roles/skills/highlights and a tech
  category's skills are embedded arrays on the parent — don't promote them to
  top-level `ResumeStore` arrays.
- **`YearMonth` is month precision**, `end: null` = ongoing.

## 4. Security note (see security-review skill)

Imported text becomes resume fields that later flow into the export pipeline.
**Escaping happens in `lib/export/viewHtml.ts`, not the importer** — do not escape on
import (it would corrupt the edit view). Prototype-pollution surface is
currently nil because `result[key] = string` on a plain `{}` is safe; never
switch to `Object.assign(target, untrustedJson)` or spread an untrusted object
as a key source.

## 5. Test discipline

`tests/lib/import/importer.test.ts` is **table-driven** — one case per documented behavior
above. When you change the importer:

1. Add/adjust a row for the behavior you touched (both localized shapes,
   `int→en`, whitespace dropping, malformed-doesn't-throw, locale detection vs
   sparse `language_codes`, no-orphan skills, case-insensitive reuse, role
   linking, **project→work link resolution**, anonymized mapping, ID
   freshness/stability, role-folding).
2. Assert the *contract*, not the implementation — e.g. that a project's
   `work_experience_id` equals the imported work experience's new id, not a
   particular UUID.
3. Run `npm test` + `npm run typecheck`.

## 6. When you touch this — checklist

1. New CVpartner field? Route localized values through `localized()`; dates
   through `yearMonth()`.
2. New cross-entity link? Build the id map of the *target* collection before the
   loop that references it (the work-experience lesson in section 2 above).
3. Changed a model shape the importer fills? Update `freshStore.ts`, the
   importer, and consider a `migrate.ts` step for already-persisted data.
4. Add the table-test row before you call it done.

## 7. Per-section bulk add (`src/lib/import/bulkImport.ts`)

The narrow sibling of `aiImport.ts`: it ADDS ITEMS TO ONE SECTION of the open
resume instead of building a new one. The user pastes source material into their
own LLM with the generated instructions and pastes the JSON back
(`resumestudio-bulk/v1`). Invariants (CLAUDE.md §9 keeps the short form):

- **One `BulkSectionSpec` per section drives everything**: generated instructions,
  validation, mapping, preview label, duplicate keys. Adding a section = adding a
  spec, nothing else. Content sections only: **not** Languages, **not** the
  registries (`isBulkSection`).
- **`section` is carried in the file** and checked against the section the user is
  standing in, so a Projects file cannot land in Courses.
- **Text fields take `string | { locale: text }`**: a plain string lands in the
  primary locale; an object fills several language columns at once.
  `bulkInstructions` names the resume's actual locales so the model knows which.
- **`dupKeys` returns one key per locale** and a match on ANY of them flags a
  duplicate: an incoming NO+EN item must match an existing NO-only one, which a
  single representative name missed (regression-tested).
- Registries intern against what the resume **already** has (all locales of each
  name), so a bulk add reuses skills/roles instead of duplicating them.
- Apply through **`replaceData`** (never `loadStore`), so the batch is one undo step
  and auto-saves.

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §9, Imports

> Read `.claude/skills/cvpartner-import.md` before touching `importer.ts` or `migrate.ts`.

- CVpartner localized values come in two shapes (object AND interleaved array;
  `localized()` handles both; `int` → `en`), and `language_codes` is unreliable, so
  locales are detected by content scan. **Never change that detection casually.**
- Changing the importer means adding a row to `tests/lib/import/importer.test.ts`.
- **Bulk add** (`lib/import/bulkImport.ts`) adds items to ONE section: one spec per
  section drives everything; the file names its section and is checked against the
  current one; content sections only; apply through `replaceData`.
