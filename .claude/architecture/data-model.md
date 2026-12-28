# The data model

The full detail behind CLAUDE.md §4. Read it before changing a shape in
`shared/types/`, a migration, the registries, profiles or rich text. The types in
`shared/types/` are the source of truth; this explains the parts the types cannot.
Why a rule exists, where it came from an incident: `.claude/decision-log.md`.

## Localization

Every translatable field is a `LocalizedString = Record<string, string>` keyed by
locale. `lib/core/locales.ts → resolve()` resolves:

1. the requested locale;
2. the fallback locale (default `"en"`);
3. the first non-empty value (empty strings are skipped).

Never read `value[locale]` directly in a component: the fallback chain lives in
`resolve()`. The advanced assists are the exception by design: they read raw
locale slots through `lib/ai/advanced/cvDigest.ts`.

## Dates

- `YearMonth = { year: number, month: number | null }`; `month: null` means only the
  year is known.
- `end: null` on a range means ongoing.
- Courses (shape v11) and Presentations (shape v13) use a `start`/`end` range like the
  other ranged sections. The pre-v11 single `completed` date and the pre-v13 `date`
  migrated to `end`; a new course defaults `end` to today.

## Editor-only organizing fields (never exported)

Stripped from every export, like the anonymization and internal-notes fields:

- **`category`** on Course / Certification / Presentation / Publication: ONE shared,
  English-only vocabulary (`lib/editor/courseCategories.ts`). It drives the
  per-section type Filter and the view editor's "By type" quick-select
  (`lib/views/viewItemSelect.ts`), never a heading. One vocabulary across all four
  because the question it answers (which subject area) does not change with the
  section, so a view can select the security material whether it was a course, a
  certificate, a talk or a paper. Additive, no shape bump.
- It is **orthogonal to `Publication.publication_type`**, which says what KIND of
  artefact it is and IS exported. Publications carry both.
- Every section with a type/facet (item category, position/publication/employment
  type, project/employment role) offers a display-only **Filter** beside Sort. It
  hides rows in the editor only, never in views or exports, and is not persisted.

## Rich text: one kind of line break

Description-shaped fields store sanitised HTML (`lib/core/richText.ts`). The shape
is **canonical**: after `sanitizeRich` the root holds only `<p>`, `<ul>` and `<ol>`;
a `<p>` holds only inline content. Every break (a `<br>`, a raw newline in a text
node, a blank line) becomes a **paragraph boundary** in `blockify`, with the inline
formatting rebuilt around each half. Inside an `<li>` a break stays a `<br>`
(splitting would invent a bullet) and every renderer draws it as a real break.
Plain text (imports, cover-letter bodies) goes through `plainParagraphs`, same rule.

- The editor emits one thing: Enter and Shift+Enter both route through
  `exec('insertParagraph')`, which pins `defaultParagraphSeparator` to `p` with the
  caret live. Chrome ignores that command at focus time, and its default `<div>` is
  unwrapped by the allowlist, merging the two lines.
- `parseRichBlocks` canonicalises before walking, so legacy values render the same.
- The paragraph gap is ONE number, `PARA_GAP_LINES` (0.5 of a line box, so 1.5-line
  spacing), surfaced as `paraGapEm`/`paraGapPt`/`paraGapTwips` on `StyleTokens` and
  used by the editor, HTML, DOCX and PDF alike. `tests/paragraphSpacing.test.ts` pins
  all four against every encoding.

## Shared registries

- **`Skill`**: `data.skills`, referenced by `ProjectSkill.skill_id`. `countSkillReferences()`.
- **`Role`**: `data.roles`, referenced by `ProjectRole.role_id`, `WorkExperience.role_ids` and `Position.role_ids`.
  `countRoleReferences()`. Role categories are renamable (plain-string rename in
  `RegistryCategoryView`), like SkillCategory.
- **`Industry`**: `data.industries`; a project references one or more via
  `Project.industries[]` (`ProjectIndustry` links, shape v4; a single `industry_id`
  before). `countIndustryReferences()`.
- All three merge through the generic `mergeRegistry` / `countRegistryReferences`.
- **`SkillCategory`** (shape v6): `data.skill_categories`; a skill links to at most one
  via `Skill.category_id`. No `mergeRegistry` (delete + reassign covers it), but
  `renameSkillCategory` and a curated `moveSkillCategory` order, which drives both the
  By-category editor header order and the Skills Showcase group order. It is the same
  concept as the showcase grouping: never split them.
- **Deleting** a skill, role or industry removes every reference in one undo step:
  `removeItem` on a registry section routes through `merge.ts → removeRegistryEntry`
  (project links, employment/position `role_ids`, course/certification `skill_ids`).
- **Snapshot names**: `ProjectSkill.name`, `ProjectRole.name`, `ProjectIndustry.name`
  are copies of the registry name at link time, so a rename does not rewrite history.
  `merge.ts` updates them when it rewrites references. `SkillCategory` has no per-link
  snapshot; `category_id` resolves live via `categoryNameIndex()`.

## Profiles and competencies: the bundle model

- **`KeyQualification`** (a "Profile", `data.key_qualifications`) is ONE package of
  what a document opens with: `tag_line` = the **Title** under the name,
  `summary_short` = the **Introduction** above every section, `summary` = the
  **Profile description** (the profile section), and its competency bundle.
- Several profiles are allowed; **a view presents exactly ONE**: the first
  non-disabled, non-excluded one, decided once in `shared/viewProfile.ts →
  selectedMasterOf` (the editor reads it through `viewFilter.ts → selectedViewProfile`,
  enforced in `applyView`; the MCP view scope through the same shared function). Title and introduction reach every export through
  `viewFilter.viewTitle` / `viewIntroParagraphs` (title falls back to the legacy
  master title).
- The profile SECTION never prints the introduction (it would print twice). Summary
  prints the description and, only when the view turns the part on, the key points by
  name; Full adds them with their text. The Title part (off by default, since it is
  also the document's title) controls whether the tag line shows in the profile body.
- **`KeyCompetency`** (`data.key_competencies`) is a **shared library** of headline
  strengths (title, description, optional `short_description`).
- **A profile OWNS an ordered bundle**: `KeyQualification.competency_ids: string[]`
  (shape v12). A view renders **exactly the selected profile's bundle, in bundle
  order**, minus excluded / disabled / (starred-only) members. One competency may sit
  in several bundles. Membership lives only on the profile; it is edited from the
  Profile card and viewed in the Key Competencies library.

## A view's profile package

`ResumeView.profile` (a `ViewProfile`) overrides its profile **part by part**:

- a part present there is the view's own (an empty value included: "no introduction
  here"); a part absent follows the profile;
- there is NO other per-view title or introduction: `header.title_override` and
  `introduction` were folded in by shape v15 (`shared/viewProfile.ts →
  liftLegacyViewFields`, which the server's view scope also applies to resumes not
  yet opened);
- every export and the MCP view scope read the package through `shared/viewProfile.ts`
  (`withViewProfile` / `resolveViewPackage`); overrides apply only while the view
  presents the master they were written against (otherwise inert);
- `source_id: null` is a **view-only package** for a CV with no profile: title and
  introduction only;
- each overridden part keeps its `base` (what the profile said when it was
  overridden), so a later profile change is shown and taken part by part, never
  silently;
- switching the presented profile carries the view's own parts along (`rebaseVariant`);
- editing lives in `lib/views/viewProfile.ts`; the view editor shows the parts in
  document order (heading + images → title + contact → introduction → description →
  competencies).

## Resume Views

`ResumeView` (`data.views`) is the targeted-resume config: name, its profile package
overrides, enabled sections in display order, the excluded-items list, the
starred-only toggle, an optional page limit. `lib/views/viewFilter.ts → applyView()`
produces a filtered `ResumeStore`; every exporter and the HTML renderer consume it.
A section's look lives in its `SectionStyle` (and the view-wide defaults in
`ViewStyle`): the part lists per mode (`full_parts` / `summary_parts`), the groups
per mode (`full_groups` / `summary_groups`) and, from before a summary had
groups, its lines' size steps (`summary_sizes`, which seed them).
All of it is additive and optional, never migrated: a section without it derives
it from the older fields at render time, and every stored value is untrusted and
normalised there (`lib/views/itemParts.ts`, `lib/views/viewStyle.ts`).
How the exports stay in step: `.claude/architecture/views-and-exports.md`.

## Entities vs embedded arrays

- Tables (`projects`, `educations`, `courses`, …) are top-level arrays in `ResumeStore`.
- Sub-collections bound to a parent (a project's roles/skills/industries) are
  **embedded arrays**. Do not promote them to top-level tables.
- Profile competencies are the deliberate exception: a shared top-level library
  referenced by id, so one competency can be reused across profiles.

## Disabled vs starred

- `disabled: true` excludes from all exports and overview lists (soft delete).
- `starred: true` is featured ordering, used by `ResumeView.starred_only`.

## Shape versioning

`shape_version` (absent = 1) and `CURRENT_SHAPE_VERSION` live in the migration module;
its header comment is the full version history. Rules:

- `migrateStore()` is the single choke point for data from outside (`loadStore` and
  snapshot restore; `replaceData` never migrates).
- Migrations are **idempotent shape-sniffers**.
- Newer-build data loads best-effort: the stamp is never downgraded, and
  `NewerDataNotice` tells the user.
- **Bump only for structural migrations.** Additive optional fields are covered by
  the `with*Defaults` render tolerance.
- Do not write the current shape number into docs; read it from the code.

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §4, The data model

`shared/types/` is the source of truth. Do not change a shape without reading the
detail doc.

- **Every translatable field is a `LocalizedString`** (`Record<locale, string>`).
  **Never read `value[locale]` in a component; go through `resolve()`**
  (`lib/core/locales.ts`): requested → fallback (`en`) → first non-empty.
- **Dates:** `YearMonth = { year, month | null }`; `end: null` = ongoing. Courses and
  Presentations use `start`/`end` ranges like the other ranged sections.
- **Editor-only fields are never exported:** `category` on Course / Certification /
  Presentation / Publication is ONE shared vocabulary (`lib/editor/courseCategories.ts`),
  orthogonal to the exported `Publication.publication_type`. Every section's type
  **Filter** hides rows in the editor only, never in views or exports.
- **Rich text has ONE kind of line break:** after `sanitizeRich` the root holds only
  `<p>`, `<ul>`, `<ol>`; every break becomes a paragraph boundary, except inside an
  `<li>`, where it stays a `<br>`. Enter and Shift+Enter both go through
  `exec('insertParagraph')`, because Chrome ignores the paragraph-separator command at
  focus time and its `<div>` gets unwrapped, merging lines. The paragraph gap is one
  number, `PARA_GAP_LINES`, used by editor, HTML, DOCX and PDF.
- **Registries** (`skills`, `roles`, `industries`, `skill_categories`) are shared per
  resume and referenced by id. **Deleting an entry removes every reference in one undo
  step** (`merge.ts → removeRegistryEntry`). Link names (`ProjectSkill.name` etc.) are
  snapshots taken at link time, so a rename does not rewrite history. Skill category =
  showcase group: one concept, never split.
- **A profile (`KeyQualification`) is one package:** title (`tag_line`), introduction
  (`summary_short`), description (`summary`) and an ordered competency bundle
  (`competency_ids`; a competency may be in several bundles). **A view presents exactly
  ONE profile** — the first in the profiles' sort order that is neither disabled nor
  excluded (`shared/viewProfile.ts → selectedMasterOf`, never subject to the star filter) —
  and renders its bundle in bundle order. The profile section never prints
  the introduction.
- **A view overrides its profile part by part** (`ResumeView.profile`): a present part
  is the view's own (empty included), an absent part follows the profile; each override
  keeps its `base` so profile changes are shown, never applied silently. There is no
  other per-view title or introduction. Read it through `shared/viewProfile.ts`.
- **Resume Views** select, order and exclude; they never rewrite text.
  `lib/views/viewFilter.ts → applyView()` produces the filtered store every renderer uses.
- **Sub-collections bound to a parent are embedded arrays**; do not promote them to
  tables. Competencies are the exception: a shared library referenced by id.
- **`disabled: true`** excludes from all exports (soft delete); **`starred: true`** is
  featured ordering (`starred_only`).

**Detail:** `.claude/architecture/data-model.md`.

### CLAUDE.md §8, Persistence

> The store skill carries the route grammar, the boot and save sequences and the
> offline/conflict machinery.

- **Source of truth is SQLite** (`server/persistence/db.ts`): `resumes` (one row per CV,
  with a `version` concurrency token) + `resume_snapshots`. **localStorage** holds one
  pending record per resume (`lib/sync/localCache.ts`): offline fallback and outbound
  queue. The Zustand store holds one resume at a time.
- **A 409 is not a conflict by itself.** It first tries a three-way merge
  (`lib/sync/threeWayMerge.ts`); non-overlapping edits apply via `replaceData` and
  re-save silently. Only a value both sides changed differently reaches `ConflictModal`, whose
  choices apply per contested value on top of the merged document.
- **One save is in flight at a time**: an edit during a save is sent after it, never by
  aborting it (an aborted PUT can still land and the next save then conflicts with
  itself). A 409 merges against the store as it is NOW; a successful save clears the
  pending record only if nothing changed since it was sent; failed saves retry with
  backoff, a 413 never. The resume routes take a larger body (`shared/payloadLimits.ts`).
- **The merge base is held in memory only**: persisting it would double a pending
  record that already carries images, against a ~5 MB cap. No base → whole-document diff.
- **Array order is not merged**: sections display by `sort_order`, so merging position
  would invent conflicts nobody can see.
- Sync decisions are pure functions in `lib/sync/syncEngine.ts`; reconnection is
  health-poll-confirmed (`lib/sync/connectivity.ts`).
- **Snapshots** are stored image-free: one per author per 10-minute window (50 kept per
  resume), plus up to 20 states that something REPLACED (a sync merge, the other side of a
  409, a History restore) under their own cap. A restore re-attaches current images and goes through `replaceData`, so it is undoable.
- **A backup download carries no identity**: loading it creates a new resume. The sync
  folder's files carry identity and merge by id (§14).
- **Shape versioning:** `migrateStore()` (`shared/migrate.ts`) is the single choke point
  for data from outside: the editor runs it in `loadStore`, the server in `getResume`. It
  is total: structure is repaired first and a throwing step is skipped; the server
  answers a malformed write with 422 (`shared/documentShape.ts`); migrations are idempotent shape-sniffers; newer-build data loads best-effort
  and the stamp is never downgraded; **bump the shape only for structural migrations**.
  The version history is the migration module's header; never copy the number into docs.
- **Translation:** the client never calls a backend directly (`POST /api/translate`
  proxies; keys stay server-side; drafts are review-required). Per-provider locale maps
  must track all 15 locales. In the `llm` provider, pin the target in the user turn and
  in the target language, and **never name the wrong language in the prompt**.

**Detail:** `.claude/architecture/data-model.md` (shapes), `.claude/architecture/translation.md`.
