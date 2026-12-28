# Resume Studio: feature map

What exists and how it hangs together, by area. Descriptive, not prescriptive:
the rules live in CLAUDE.md and the docs it points to. To answer "does X exist?",
go to its area below. Release history is `CHANGELOG.md` and git log, not this file.

- [Resumes, saving and history](#resumes-saving-and-history)
- [Editing and languages](#editing-and-languages)
- [Registries and skills](#registries-and-skills)
- [Profiles and competencies](#profiles-and-competencies)
- [Overview insights](#overview-insights)
- [Resume Views and exports](#resume-views-and-exports)
- [Imports and backup](#imports-and-backup)
- [AI assists](#ai-assists)
- [External agents (MCP)](#external-agents-mcp)
- [Desktop, sync, updates and hosting](#desktop-sync-updates-and-hosting)
- [Accounts and access](#accounts-and-access)
- [Quality nets](#quality-nets)
- [What's intentionally simple](#whats-intentionally-simple)

## Resumes, saving and history

- **Multi-resume** — one instance can hold N distinct master CVs. Picker
  route at `/`; each resume lives at a **readable address** derived from its
  header email (`/r/sveins-gmail` — name-domain with a dash between the
  parts, symbols stripped within each, TLD dropped; the TLD as a third
  dash-joined part on collision (`/r/sveins-gmail-com`); the plain
  `/r/:uuid`, which stays a valid alias forever, when there's no email —
  `lib/core/resumeSlug.ts`); header dropdown switches between them; hard-delete
  with confirm (snapshots cascade). Each resume carries its own per-resume
  primary/secondary locales server-side. See §8.
- **The record name follows the person** (`shared/resumeName.ts`, applied by
  the server's `saveResume`) — a resume started empty is called "My
  resume" until its header gets a name, then takes that name (and follows
  corrections to it) for as long as the record name is still the automatic one;
  a name typed in the picker is never touched. The rename lands in the same
  write as the save that changed the name, so the picker never lags it. Each editor tab is titled
  view-or-section · person — Resume Studio (`editorPageTitle`), and an address
  naming no resume returns to the picker with a notice saying so
  (`lib/core/pageNotice.ts`). An empty resume's Overview is a "Start here"
  list (`GettingStarted`) until its first item exists.
- **Auto-save** to an Express + SQLite backend (debounced ~1s) — sends the
  resume payload + locales in a single PUT per mutation. **Per-id
  localStorage fallback** so a server outage never costs work.
- **Storage readout** — `GET /api/resumes/storage` measures each resume's
  payload (and embedded-image share); the picker warns at 1 MB / 2.5 MB
  (localStorage-quota risk) and shows the DB size in the footer.
- **Server-side snapshot history**, **per resume** — saves are snapshotted,
  one snapshot per author per 10-minute window (deduped, last 50 kept *per
  resume*), plus up to 20 states a sync merge, the losing side of a conflict or
  a History restore REPLACED, kept under their own cap; the header's **History**
  button restores any of them. Each row **expands to show what changed** vs the
  previous snapshot — items added/removed by title, plus per-field character
  deltas that name the field and language box ("Description (Norsk): +42
  chars") — computed lazily by `lib/sync/snapshotDiff.ts`. See §8.
- **Undo / redo** (Ctrl/Cmd+Z; redo on Ctrl/Cmd+Shift+Z **or** Ctrl/Cmd+Y)
  with debounced history.
- **React error boundary** around the editor so a crashed view never traps the
  user.

## Editing and languages

- **Richer content** — limited **rich-text** descriptions (bold/italic/underline/
  lists via an allowlist sanitiser, `lib/core/richText.ts`), uploaded profile photo +
  company logo (canvas-downscaled to data URLs, `lib/core/image.ts`), and additional
  sections: **Key Competencies**, **Recommendations**, and a synthetic
  **Promoted Projects** view section (the starred projects).
- **Courses, Certifications, Presentations & Publications** share ONE
  **editor-only Category** vocabulary (`lib/editor/courseCategories.ts`, English-only,
  never exported) that drives the per-section type Filter **and** the view
  editor's "By type" quick-select — so a view can be built around a subject
  area regardless of which of the four sections the evidence sits in. A
  publication carries it *alongside* its exported `publication_type`: what kind
  of artefact and what subject area are different questions. Courses use a
  **from/to date range** (shape v11, `start`/`end`; a new course defaults `end`
  to today) and sort like the other ranged sections. **Presentations** gained
  the same from/to range (shape v13, `migratePresentationDates`) for talks given
  regularly over a period.
- **Languages is a deliberate one-line special case.** Every other section's
  modes trade a summary line for a prose block; a language and its level is a
  fact, so all three modes are densities of the same line: `summary` = the
  compact scan flow (name — level, every language side by side, no passport),
  `full` = one line per language with the Europass levels (appended when
  they're a single value, dropped onto their own lines via `cefrLines` when
  understanding / spoken / written disagree — a group whose own categories
  disagree spells them out), `tabulated` = name | level | passport columns.
  The descriptor emits the passport only when `CatalogCtx.detail ===
  'tabulated'` so it earns a column without bloating the plain line; a `'\n'`
  in a `SummaryPart` is the cell's line break (escaped per line, then joined
  with our own `<br>`).
- **Bulk item selection** in a section's expanded item list
  (`ItemSelectTools` over pure `lib/views/viewItemSelect.ts`): **All / None** for
  long sections, plus a **"By type"** popover of **tri-state facet chips** for
  sections whose items carry a classification — enum fields (Other roles →
  `position_type`, Publications → `publication_type`, Employment → type,
  Courses/Certifications → `category`) AND **registry role links** (a project's
  roles, an employment's `role_ids`): "include every board seat / every project
  where I was PM, drop the rest" in one click. A multi-valued item simply lands
  in every group its values name (the confirmed "toggle affects all items with
  that role" behaviour). Facets are data-driven (one `sectionFacets` entry).
  Operations are set-math over the view's flat `excluded_item_ids`, so they never
  touch another section's exclusions. **Key Competencies have no facet** — a view
  shows the selected profile's bundle (below), not a per-item pick.
- **Drag-and-drop reordering** (`@dnd-kit`) on every section that owns a
  `sort_order`; up/down arrow buttons kept for keyboard / accessibility.
- **Global content search** (`lib/editor/contentSearch.ts`) — a Ctrl/Cmd+K command
  palette (`GlobalSearch`) substring-searches every section, registry and the
  header, ranks title matches first, and jumps to the item.
- **Translation assist** on every `DualField` secondary input: "Copy from
  primary" (no network) plus an optional "Draft translation" that proxies
  through the server to the configured provider (LibreTranslate, DeepL, Google,
  Azure or the configured LLM; drafts are review-required). The Draft button
  only appears when the server reports a backend is configured. See §8 and
  `.claude/architecture/translation.md`.
- **Short descriptions fit one printed line** — the field is a text area that
  starts at one line and grows to show the whole text, still refusing line
  breaks. Under each language column a counter (`LineFitCounter`) shows the
  characters used against a budget for one printed line at the master font and
  margins on A4, at the size a full item's Content group prints in, the largest
  a short description gets (`lib/editor/lineFit.ts`, measured with a canvas),
  and warns with the estimated line count once it would wrap. A hint, never a
  limit: a view may print another font or size.

## Registries and skills

- **"Who knows what" skill matrix** (`lib/skills/whoKnowsWhat.ts` +
  `WhoKnowsWhatPanel`, picker) — the small-team affordance: with ≥2 resumes,
  the picker aggregates skills across everyone into a skill × person grid
  (proficiency per holder; a present-but-unrated ✓ for CVpartner's 0s; a
  shared-only filter for team overlap vs single-holder bus-factor risks; click a
  name to open that CV). **Data source**: groups by normalized `skillKey` across
  each resume's own registry, fetched client-side — deliberately simple, and
  sized for a small team rather than an org. The panel also hosts **"Share registries across resumes"**
  (below).
- **Cross-resume shared registries** (the additive-link design) — skills/roles/industries/categories can be
  linked to an instance-level canonical registry so a **rename in one resume
  propagates to all**. Reached WITHOUT a destructive migration: an additive
  `canonical_id?` on each registry entry (the split: shared identity is the
  name; per-person facts proficiency/highlight/ordering stay on the resume).
  Pieces: server `registry_entries` table + CRUD + `promoteFromResumes`
  (`server/persistence/registryDb.ts`, `/api/registry`, `shared/skillKey.ts` is the
  key both sides intern on); pure `lib/skills/registrySync.ts` (`overlayCanonicalNames` — canonical
  name wins at load; `planPublish`/`applyCanonicalLinks`); `lib/skills/registryPublish.ts`
  (the picker "Share…" orchestrator — create canonical + link + save, cross-
  resume dedup via a growing registry); `reconcileRegistry` store action (boot
  overlay, raw set — no auto-save); `useCanonicalRegistrySync` (EditorRoute —
  debounced rename→canonical push, NAME only, never per-resume `category_id`).
  The overlay is authoritative, so a locally-diverged name self-heals to
  canonical on load. Backups are portable: a resume file embeds the canonical
  entries it references and `lib/skills/registryReintern.ts` re-interns them on import,
  so one file can rebuild the registry it depends on in a fresh instance. A
  divergence surfaces as `RegistryConflictNotice`, and the desktop sync merges
  registries by key (`db.mergeRegistry`, driven by `backupWatcher`).
- **Skill-taxonomy integration (Quadim library)** — the skill autocompletes
  offer canonical names (committed slim JSON, lazy chunk; `lib/skills/skillTaxonomy.ts`)
  so new skills don't mint near-duplicates; free-text imports are
  **normalized** to canonical spellings (`lib/import/skillNormalize.ts`); the Skill
  Registry suggests **related skills** from the relatesTo graph; and imported
  skills carry an authoritative **classification** surfaced as the skill-matrix
  Category column. The Skill Registry's "By category" view also offers
  **offline auto-categorization** (`lib/skills/skillCategorize.ts` +
  `lib/skills/skillMatch.ts`): a one-click action fills each blank-category skill's
  `category_id` from the library's fine-grained `domain` via a **layered
  matcher** — `exact`
  (normalized: case/punctuation/version-insensitive, "React.js"/"Java 8" land) →
  `token` (a multi-word library name contained in the query) → `fuzzy` (bounded
  edit distance for typos) → `semantic` (a compact token→domain model,
  `generated/skillDomainModel.json`, places a skill by its words) → `graph`
  (relations-graph vote for domainless library nodes). Only `exact` is
  high-confidence; the rest are surfaced as "**inferred — worth a review**"
  (`INFERRED_TIERS`). Never overwrites a manually-set category; applied via
  `replaceData` (undoable + auto-saved).
- **Skill categories are first-class entities** (`SkillCategory` —
  `{ id, name: LocalizedString, sort_order }`, shape v6,
  `ResumeStore.skill_categories`) linked from `Skill.category_id`, replacing
  both the old free-text `Skill.category` string AND the separate "Skills
  Showcase" feature's own curated `technology_categories[]` groups (see the
  2026-07 showcase unification below). **`category_id` is a skill's SINGLE grouping
  concept** — the old `skill_type` enum was removed earlier and stays gone;
  only importers/backups may carry legacy `category`/`technology_categories`
  leftovers, converted on load by `migrate.ts → unifyShowcaseCategories` (shape
  v6: a pre-v6 skill's showcase membership WINS over a differing registry
  string, and every skill that was in a legacy showcase group is marked
  `is_highlighted: true`). `effectiveSkillCategory(skill, namesById)` (explicit
  category name, else **"Uncategorized"**; takes a `categoryNameIndex()` built
  once per render) is what the list card subtitle, the By-category grouping,
  and the registry's **category filter** (a dropdown of used categories with
  per-category skill counts) all group on, so the three never disagree. A
  skill with no category groups under "Uncategorized" (sorted last).
  Categories can be **cleared** to make skills auto-categorizable again: a
  per-chip "x" in the By-category view removes one skill's category, and the
  filtered list offers a bulk **"Clear all skills from category (N)"** for the
  shown group (`clearSkillCategories`). By-category headers render in the
  categories' curated **`sort_order`** (not alphabetically) with **↑/↓
  reorder** and a **rename** affordance (a `TranslationPopover` editing the
  category's `LocalizedString` name — `moveSkillCategory` /
  `renameSkillCategory` in `lib/skills/skillCategorize.ts`); the quick-drop panel and
  the category filter dropdown stay alphabetical. A category persists after
  its last skill leaves and is removed only by an explicit delete
  (`deleteSkillCategory`).
- **Skills Showcase** is now a **virtual view section** (`technology_categories`,
  unchanged key for saved-view/template compatibility) that derives its
  groups at render time from `lib/views/showcase.ts → showcaseGroups()`: every
  non-excluded category (curated order), paired with its **highlighted**
  skills (alphabetical within a group). "Showcase a skill" = highlight it;
  its linked category picks the group. A category with zero qualifying
  skills is omitted from every export but still shows (so it can be filled)
  in the By-category editor. `full`/`summary` view detail is a pure FORMAT
  toggle (tags vs. one-line) — it does not change which skills appear.
- **Registry merge** — "Merge this skill/role/industry into…" rewrites every
  reference and deletes the source, via the generic descriptor-table
  `mergeRegistry(store, kind, source, target)` in `lib/core/merge.ts` (skills,
  roles, industries; the named wrappers stay for readability). Role merges also
  rewrite the role links on employments and other roles (`role_ids`) alongside
  `project.roles[].role_id`. **Industries** are the third registry kind: a
  project links to one or MORE via `Project.industries[]` (ProjectIndustry
  snapshots; shape v4 — a single `industry_id` pre-v4), edited as chips like
  skills/roles. `migrate.ts → internProjectIndustries` interns existing/imported
  free-text industries into `data.industries` (deduped) and produces the
  `industries[]` array; `mergeIndustries` rewrites the links (deduping when a
  project already lists the target).
- **Registry management** — Skill, Role and Industry lists carry an "Unused /
  Missing translation" filter bar; each card shows its usage breakdown as
  "N projects | M categor(y|ies)" (skills) or "N projects | M employments"
  (roles), and a per-card expansion lists the actual referencing items with
  click-to-jump. The **"Missing translation" filter is a batch surface**
  (`MissingTranslationList` + the `useFrozenMissing` freeze hook): instead of
  collapsed cards it renders a compact list of directly-editable `DualField`s
  (name only — the one translatable registry field) with the Copy button, so a
  consultant can type/Copy many translations without opening each entry;
  completed rows stay (✓) until the filter changes so they don't vanish
  mid-keystroke. A **"Show all" toggle** swaps the frozen-missing list for every
  entry (review/correct any translation), and each row can **expand to the full
  editor** in place (`renderEditor`). The **category field** in the Skill/Role
  editor is a bound styled autocomplete (`CategoryField`) — NOT a native
  `<datalist>`: it stores raw text so spaces type freely (commits/trims on
  blur), and shows a distinct "New category" row so creating vs. picking an
  existing category is obvious. The Skills list's **category selector lives in
  the filter bar** (`FilterBar`'s `extra` slot), not on its own line. Project / tech-category skill chips are added through an
  **autocomplete** (existing skill OR auto-create from typed text); clicking
  an already-attached chip opens a `DualField` popover (the shared
  `TranslationPopover`) that edits the **registry** entry's translation (so the
  change propagates to every reference). The **same chip + autocomplete +
  dual-language popover** pattern is used for **project roles** and the
  **employment role link** (picking an existing role fills both languages; the
  popover edits the registry Role), plus linking a reference to a project /
  employment. The **Skill and Role registries** also have a **"By category"
  view** (`Skill.category_id` → a `SkillCategory` entity; `Role.category`,
  still optional free-text): a compact grouping of item titles under category
  headers, where dragging an item onto another header recategorizes it
  (dnd-kit `useDraggable`/`useDroppable`). While
  dragging, a **`DragOverlay`** floats a copy of the chip under the cursor (the
  original dims), and a **fixed quick-select panel** lists every category as a
  drop target on the right, so a long list needs no scrolling (panel droppables
  mount mid-drag, hence `MeasuringStrategy.Always` + `pointerWithin`;
  `dropTargetCategory` resolves a header/panel drop id to the category).
  Clicking a chip opens the full editor in a **lightbox** (with a trash
  **delete** button); the "Add" button here creates the item AND opens that
  lightbox. Each header has a **trash button** that DELETES the category
  ("Delete category and all skill assignments") — the per-chip "×" only removes
  one item's assignment. **Skill categories are first-class entities**
  (`ResumeStore.skill_categories: SkillCategory[]`, shape v6): a category
  persists in the list/filter/By-category view after its last skill leaves,
  and is removed ONLY by an explicit delete — see `skillCategoryList` /
  `assignSkillCategory` / `deleteSkillCategory` / `renameSkillCategory` /
  `moveSkillCategory` in `lib/skills/skillCategorize.ts`. Skill category headers also
  render in their curated **`sort_order`** with **↑/↓ reorder** and a
  **rename** popover. (Role categories are still purely derived string groups —
  no entity, no empty-persistence, no reorder.) Both
  editors share the generic `RegistryCategoryView` / `CatGroup` / `CatChip` /
  `RegistryLightbox` (a skill's category is the consultant's own organisation;
  distinct from the Quadim `classification`); the shared `TranslationPopover`
  used for the rename affordance (and every registry-chip translation edit)
  lives in `components/ui/TranslationPopover.tsx` — not `editor/registries/`,
  to avoid a circular import with `RegistryCategoryView.tsx`.

## Profiles and competencies

- **Profiles & competency bundles** — the resume can hold several **Profiles**
  (`key_qualifications`: tag line + long/short summary). A view presents exactly
  ONE (`viewFilter.selectedViewProfile`); the presented profile's **tag line is
  the resume title** in that view (header/DOCX/PDF/Europass/text + Overview all
  resolve it, falling back to the legacy master title); the profile BODY repeats
  it only when the view shows the profile section's Title part (off by default).
  Each profile **owns an ordered bundle** of
  competencies — `KeyQualification.competency_ids` (shape v12) — and a view
  renders **exactly that bundle, in bundle order** (strict scoping in
  `applyView`). Key Competencies themselves are a **shared library** (title +
  description + short); one competency can sit in several bundles (reuse).
  Membership is edited on the Profile card — add / **add-existing (checkbox
  multi-select** with All/None, for pulling a range in after a bulk add) /
  reorder (**drag handle** + up/down) / remove, sharing a `CompetencyFields`
  component. The Key Competencies library mirrors membership read-only and offers
  a **List / By profile** toggle: the by-profile view groups each profile's
  bundle under its tag line (a competency in several profiles shows once per
  profile) with a lightbox to edit — like the registries' "By category". This
  replaced the inert `KeyCompetency.profile_id` grouping + "By profile" facet
  that shipped in v11 (`migrateBundleMembership`).
- **The profile package in a view** (shape v15) — a profile is the package a
  document opens with: **Title** (tag line, under the name), **Introduction**
  (`summary_short`, opens the document above every section), **Profile
  description** (`summary`) and its **Competencies**. A view overrides any part
  on its own (`ResumeView.profile`, per part; the rest follows the profile),
  with "Use the profile’s" to go back and a notice when the profile changed a
  part since. The view's old title override and introduction were folded into
  it by the v15 migration; a CV with no profile gets a view-only title and
  introduction. The view editor lists everything in document order: heading,
  purpose and photo/logo → title, email, phone → introduction (with the intro
  drafter) → description (with the profile generator) → competencies.

## Overview insights

- **Terminology check** (no AI) — one term spelled or translated in more than one
  way, with every place it is used; dismissible like its neighbours
  (`lib/insights/terminology.ts`, `TerminologyPanel.tsx`).
- **Fill a language** — batch translation drafts for every slot a language is
  missing, reviewed and applied as one undo step, from the Translation
  completeness card (`lib/ai/advanced/fillLanguage.ts`, `store/useFillLanguage.ts`,
  `FillLanguageModal.tsx`).
- **Freshness & expiry warnings** — the Overview's "Needs attention" panel
  flags expired/expiring certifications and long-running "ongoing" items, and
  the picker badges resumes not updated in 6+ months (`lib/insights/freshness.ts`). The
  current engagement is auto-exempt (a single ongoing employment = the main
  job; a single open full-time project — 100% **or** unspecified allocation =
  the main project), and any remaining warning can be dismissed ("looks fine")
  to snooze it for a year (`Resume.attention_dismissals`, surfaced as a
  recoverable "snoozed" list).
- **Reference consent tracking** — a reference is another person's contact
  data, so each carries a consent status (`not_asked / asked / confirmed /
  declined`, `Reference.consent_status` + `consent_confirmed_at`, stamped when
  confirmed; editor-only, never exported). The References editor shows the
  state inline; `freshnessReport` adds consent rows to Needs attention for
  **export-included** references only (private entries never leave the machine):
  declined-but-exported (loudest), never-confirmed, and confirmations older
  than 24 months ("confirm again?"). Same snooze/dismiss machinery as the rest.
- **Claim–evidence check** (`lib/insights/claimEvidence.ts` + `EvidencePanels`) — the
  inverse of `lib/core/experience.ts`: offline, structural findings for claims the
  CV's own structure doesn't back. Four kinds: a proficiency ≥ 4 skill with no
  dated project usage (high) or thin usage (low), a showcased skill no project
  links, a role whose legacy years claim has no dated assignments, and a
  bundled competency whose title words appear in no project/employment prose.
  Hints, not verdicts — each row navigates to the item; dismissals snooze a
  year via `attention_dismissals` (`claim:<kind>:<id>`).
- **Repetition check** (`lib/insights/redundancy.ts` + `EvidencePanels`) — near-duplicate
  prose across DIFFERENT items (the same achievement pasted into both the
  employment and its project): exact + Jaccard sentence matching (≥ 8 tokens)
  and whole-field trigram similarity, across every locale, one finding per item
  pair with both sides clickable. Same-item overlap is by design (a summary
  restates its long description) and never flagged.
- **Career timeline** — an Overview card (`lib/insights/careerTimeline.ts`) showing
  employments, education + projects as an overlap-packed timeline with
  work-history-gap detection (education counts as coverage, so study periods
  aren't gaps) and a full-viewport-width zoom modal for readability.
- **Cross-language drift check** (`lib/insights/drift.ts`) — the Overview panel below
  translation completeness. Where completeness asks "is this field translated
  at all?", drift asks the follow-up the app's whole promise rests on: for a
  field filled in BOTH the editing-pair locales, have the two versions
  diverged? Two structural, offline heuristics (no LLM): **numbers** (high
  severity — the multiset of digits differs; `numberDiff` reports only the
  delta, e.g. "2027 only in EN", so a 20-year timeline doesn't dump a wall) and
  **length** (low — one side ≥2× the other and the longer side is ≥6 words, so
  title-like fields are spared). Walks the SAME curated field set as
  completeness via the shared `collectTrackedFields` (add a field once, both
  reports see it), and each finding carries the completeness `MissingField`
  locator so a click navigates to the item. Only shown with a second language
  selected. The semantic third signal is the advanced assist's cross-language
  meaning check (`lib/ai/advanced/semanticDrift.ts`, CLAUDE.md §15).

## Resume Views and exports

- **Targeted exports via Resume Views** — pick sections, exclude items,
  starred-only filter, custom intro, then export PDF (one-click vector
  download via lazy-loaded pdfmake), DOCX (lazy-loaded docx lib; the look lives in
  named Word styles, `lib/export/docxStyles.ts`),
  ATS-friendly **plain text / Markdown** (`lib/export/viewText.ts`), **Europass
  XML** (`lib/export/exporterEuropass.ts` — the `SkillsPassport` format public
  tenders ask for, round-trip partner of the Europass importer; covers
  identity/work/education/languages only, by the schema's design, and builds
  a DOM serialized by XMLSerializer so escaping is structural), **JSON
  Resume** (`lib/export/exporterJsonResume.ts` — the open jsonresume.org v1
  interchange object over the same `applyView` filter, anonymization rule
  regression-tested), or a **single-file HTML** (`lib/export/htmlExport.ts` — the
  `buildViewHtml` document made genuinely standalone: the six brand woff2
  fonts fetched and inlined as data: URIs, CSP rewritten for `file://`, images
  already data: URLs by construction; failed font fetches degrade to the
  fallback stacks rather than failing the export). A **live
  preview pane** in the view editor re-renders the document as you tune it
  (iframe + page-count estimate + optional pop-out window). Its width is
  dragged (or set from the keyboard) on a handle and kept per browser; it hides
  itself ("Preview: no room") when the editor is too narrow for the form and a
  preview, measured on the editor's own width (`lib/editor/paneLayout.ts`). A change to a
  section's config scrolls the preview to that section once rebuilt, unless it
  is on screen already (typing jumps once, on blur); turning an item on or off
  shows that item in that section (a promoted project prints in two), or its
  nearest neighbour once it has gone; and each section
  row has a **Show in preview** button (`lib/views/previewJump.ts`,
  `data-section` / `data-item` anchors). All catalog-driven
  render paths share the
  **section-descriptor catalog** (`lib/views/sectionCatalog.ts`).
- **Part groups for an item** — a full item
  of the default shape is laid out in four groups, Heading, Details, More
  details and Content, in an order the view chooses (drag a group's header to
  move it with its parts). Each group has an eye (More details starts hidden),
  a **Size** of two steps either side of the view's body size, and, for the
  three line groups, a separator. A part can move into any group (a block,
  such as the description, into any but the Heading) and can **start a new line** of its group, so a heading
  splits over two lines and stays one heading. A **summary** has
  the same groups without More details, in every section but the quotes: its
  Heading is the summary line (tab stops on its first line), Details and
  Content the lines around it. A tabulated grid has columns, so no groups. Every part but the long description takes **B and I** (summary
  lines, headings, details, and the blocks: short description, highlights,
  skills, detail lines, links); facts off the heading start italic. The link's
  lead-in and the highlights' (`highlights_lead`, a line above the list) have
  their own B and I; the link's presets depend on the section
  (`viewStyle.linkLeadChoices`). Defaults are the preview's long-standing sizes, so the PDF and
  Word now print content one step under the heading in both modes. One
  `ItemView.rows` list from `buildFull` is what the preview, PDF, Word and
  text draw; `SummaryView.rows` from `buildSummary` is the same for a summary.
  Quotes and a language's full line keep the single fold.
- **Read-through mode** (`editor/views/ReadThroughMode.tsx` + `lib/views/readThrough.ts`) —
  a full-screen reading overlay ("Read through" in the view editor header):
  the view's content as ONE flowing document, rendered from the same section
  catalog the exports use (so it can't drift from what ships), with a **flag**
  gutter on every item and a rail of flagged items with notes. Flags persist
  in localStorage per (resume, view) — deliberately NOT store data, so they
  never sync/snapshot/undo — and survive leaving to fix one ("Open in editor"
  navigates and closes; the other flags wait). The view editor button shows
  the outstanding count.
- **Item bullets** (opt-in, `viewStyle.item_bullets` + `bullet_style`): a glyph
  (• – › ■) before each item heading with the item's content **hang-indented**
  to line up under the heading, not the bullet. View-wide default + per-section
  override (inherit / off / glyph), resolved like `item_divider`. Off by default
  so existing exports are byte-identical. Implemented in all four adapters —
  HTML (2-column flex), PDF (columns node), DOCX (hanging indent + glyph/tab),
  ATS text (glyph prefix + 2-space indent; Markdown keeps its own `###`
  structure). Full-item layouts only — summary lines, the skill-matrix table and
  the quote/inline layouts are excluded. Helps heading-only sections (Key
  Competencies) read as a list rather than a flat wall.
- **View power features** — named **export templates** seeding
  style/header/footer (`lib/views/viewTemplates.ts`), **BYO-LLM tailoring** from a
  pasted job posting (`lib/ai/viewTailor.ts`, no API key), a per-view
  **anonymization toggle** (`force_anonymized` — anonymized customers +
  initial-redacted references), and a synthetic **Skill Matrix** section
  (skill × years × proficiency × last-used; `lib/views/skillMatrix.ts`).
- **View customization** — per-view styling (density, body size, heading font,
  accent color, page margin, tag style; `lib/views/viewStyle.ts`), per-section detail
  levels (off / summary / full) and style overrides, a configurable
  **header/footer** (which contact fields show — including the business AND
  personal websites and the generic "other social" slot (stored in the
  historical `Resume.twitter` field) — labels, separators, name/title type
  sizing, profile photo + company logo placement, footer copyright/note;
  `lib/views/viewHeader.ts`), **per-view email/phone overrides** (a role with its own
  communication channel: `ViewHeaderConfig.email_override`/`phone_override`,
  applied in `buildHeaderLines` so every render target agrees; blank = the
  master value), and per-section sort modes (`lib/editor/sectionSort.ts`). A view
  saved before a header field key existed still offers it: `withHeaderDefaults`
  appends missing default fields hidden, so nothing renders until opted in.
  **Untrusted view config (from imports) is sanitised at the render boundary —
  see the security skill before touching `viewStyle`/`viewHeader`/`viewFilter`.**
- **Per-section `starred_only`** (`SectionStyle.starred_only`,
  `sectionStarredOnly`) — one view can list every course but only the featured
  projects. Tri-state: an explicit `false` beats a view-wide `starred_only`
  (hence `??`, not `||`), so the style panel offers view-default / starred /
  all rather than a checkbox.
- **Footer note placement** (`ViewFooterConfig.note_placement`,
  `viewHeader.footerLines`) — after / before the copyright on one line, or
  above / below it on its own. Composed once in `footerLines` and consumed by
  all three render paths, so a note can't sit beside the copyright in the PDF
  and above it in the preview. Absent = 'after' (how it always rendered).
- **Date format, ongoing wording and duration** — set on the Dates part's row,
  in the view-wide default part list or a section's own. Seven date formats
  (`DateFormat`: Mar 2021, March 2021, 2021 Mar, 03/2021, 03.2021, 2021/03,
  2021; the full month and 03.2021 came in 1.3.10). An ongoing end date reads
  Present, Today or Ongoing in the export language, is left open ("2021 –"), or
  takes the user's own text (`ongoing_label`); an optional duration follows the
  dates as (3y 2m), (3 yrs 2 mths) or in full (`lib/views/duration.ts`, words
  from `Intl`).
- **Fonts and colours per view** — heading and body font from one catalog
  (`lib/views/fonts.ts`; `'inherit'` = the app-wide default), a heading colour
  apart from the accent (`heading_color`), and an "install this font" link
  shown only for a font this computer lacks (`lib/views/fontDetect.ts`). The PDF
  maps every choice onto a standard-14 font or Roboto; Word names the font.
- **Optional facts per section** — team size and allocation, links, contact
  details and the like are parts that start hidden (`PartDef.group`, the groups
  declared in `lib/views/sectionExtras.ts`); a view shows them in the section's
  part list, and every export then prints them. `SectionStyle.extras` is the
  older switch, still read to derive the list of a section nobody arranged.
- **Section heading and note** — a section can hide its heading or print its
  own localized one (`heading_text`), and carry a localized note (`note_text`)
  below the heading, beside it or after the items, with its own bold, italic,
  alignment and spacing.
- **Summary columns, section icons, item dividers** — a plain Summary can flow
  into 1–3 columns (`summary_columns`; the ATS text stays one list); a section
  can show its icon before the heading (`section_icons` / `show_icon`,
  `lib/export/sectionIcon.ts`); the rule between items is on or off and one of
  seven styles (`DividerStyle`). The three hold in the preview, PDF and Word.
- **Start a section on a new page** (`page_break_before`), in the PDF, Word and
  printed HTML; with it on, the **spill fit** tightens the spacing of the
  sections before the break so they do not end on a page of stray lines
  (`lib/views/pageBreaks.ts`, measured on the real PDF layout; `spill_fit: false`
  turns it off).
- **A view's own item order** — sort mode "Custom (this view)" drags a
  section's items into an order only that view has (`ViewSection.order`,
  `lib/views/viewOrder.ts`, `ViewOrderList`); the master `sort_order` is untouched.
- **Section-row chips** — a collapsed section row lists its non-default choices
  (`ViewSectionRow.sectionConfigChips`): "Arranged parts", "Arranged groups"
  (stored groups), "Details group first" (an unarranged section still seeded by
  the retired `details_first` switch), "New page", "Custom heading", "Note", the
  date format and the rest.
- **Cover letters** (shape v10, `lib/export/coverLetter.ts` + `CoverLettersEditor`) —
  their OWN entity (`data.cover_letters[]`), a document-builder sibling of
  Resume Views in the "Tailored CVs" sidebar group (internal key `export`). A letter is per-APPLICATION and
  REFERENCES a view (`view_id`) — the CV it accompanies — so you write several
  against one view. Reader-facing fields are `LocalizedString` (DualField;
  multi-language like everything else); the body is plain multiline prose.
  The AI draft returns the body verbatim (prose, not JSON — unlike tailoring),
  grounded in the posting + the linked view's `applyView` catalog so the letter
  pitches the same story the tailored CV tells (or the master CV when no view is
  linked). Export to PDF / DOCX / text via `resolveLetterParts` (one shared
  parts resolver, so the three paths agree): the letter reuses the linked view's
  resolved fonts + accent so letter and CV read as one submission. NOT a resume
  section — `cover_letters` is in `NON_EXPORT_KEYS`, so it never appears inside a
  view. Backup round-trips it (`BackupV1.cover_letters?`, `validateBackup` gates
  it as an id-array); `wipeLocale` clears its localized fields.

## Imports and backup

- **CVpartner JSON import** and **portable JSON backup** (export + load) with
  a versioned format and a migration scaffold. Loading either kind of file
  from the picker creates a new resume (the in-editor "load file" button is
  gone — backup load is picker-only). The picker also imports **LinkedIn data
  exports** (.zip of CSVs, lazy fflate; `lib/import/importerLinkedIn.ts`),
  **Europass CVs** (SkillsPassport XML + profile JSON;
  `lib/import/importerEuropass.ts`) and **JSON Resume** files
  (`lib/import/importerJsonResume.ts` — positive detector that can never claim our own
  or CVpartner files; a skills entry with keywords becomes a SkillCategory
  plus member skills; JSON Resume "references" are testimonial quotes, so they
  land as Recommendations, not our contactable References).
- **AI-assisted import from PDF/Word** (`lib/import/aiImport.ts`,
  `components/AIImportModal.tsx`) — a *bring-your-own-LLM* flow, no external
  service or API key. The picker hands the user a downloadable template
  (`public/ai-import-template.md`, also served at `/ai-import-template.md`)
  describing a deliberately-simple exchange schema (`resumestudio-ai/v1`:
  plain strings, no ids, skills/roles by name). The user runs it in any LLM
  with their CV, pastes the returned JSON back, and `validateAIImport`
  (field-pathed errors) → `importFromAIDraft` (interns skills/roles into the
  shared registries, wraps strings as `LocalizedString`, links projects to
  jobs by employer name) builds a new resume after a preview. AI-format files
  dropped on the normal import zone are auto-routed too.
- **Per-section bulk add** (`lib/import/bulkImport.ts`,
  `components/ui/BulkImportModal.tsx`) — the narrow sibling of the AI import,
  for when a pile of material needs to land in ONE section of a resume that
  already exists. Every content section's `SortBar` carries a **Bulk add**
  button top-right (not Languages, not the registries); the lightbox generates
  section-specific instructions (Copy / Download .md) to paste into any LLM
  with the source material, then takes the returned `resumestudio-bulk/v1`
  JSON back. **One `BulkSectionSpec` per section** drives the instructions,
  validation, mapping, preview and duplicate keys — adding a section is adding
  a spec. The file carries a `section` discriminator checked against where the
  user stands (a Projects file can't land in Courses). Text fields accept
  `string | { no: …, en: … }` so an LLM fills both language columns in one
  pass, and the instructions name the resume's actual locales. The preview
  lists every item with a checkbox; likely duplicates (name matching in ANY
  locale + date) are flagged and unticked but overridable. Confirm applies via
  `replaceData` → one undo step, auto-saved. Skills/roles intern into the
  existing registries; a deselected item's registry entries never land. The
  `SortBar` renders for bulk even with zero items — an empty section is when
  it's most useful.

## AI assists

- **Runs can be cancelled and say when they were cut off** (`useAdvisors.cancel`,
  `AdvisorRun.truncated`); the route gives a reasoning model thinking room inside
  the unchanged caps. Quoted evidence is checked against what the run was sent
  (`lib/ai/advanced/quoteCheck.ts`).
- **Interview brief (B3)** — per claim of a view against a posting: questions,
  what to have ready, unsupported claims; text/Markdown export
  (`lib/ai/advanced/interviewBrief.ts`, `InterviewBriefPanel.tsx`).
- **Re-tailor an existing view** — the tailor's reply as ticked changes against
  the view as it stands (`lib/ai/advanced/viewRetailor.ts`, `RetailorPanel.tsx`).
- **Check before sending** (view toolbar, no AI) — what the view prints in the
  export language, checked for fallback language, leaked client names,
  impossible dates, unreviewed agent additions, refused links, declined referees
  and empty sections (`lib/views/preSendCheck.ts`, `PreSendPane.tsx`).
- **Unlinked skill scan** (Skill Registry, no AI) — registry skills an item's
  text names but does not link; tick and link as one undo step
  (`lib/skills/unlinkedSkills.ts`, `ui/UnlinkedSkillsPanel.tsx`).
- **LLM assists (BYO-or-run)** — every AI affordance renders ONE control,
  `components/ui/AssistRun.tsx`, over `POST /api/llm/complete` → `chatComplete()`.
  It owns the two promises: a provenance line saying where content goes
  (`providerBlurb`; "does not leave this computer" only when the server reports
  a LOCAL endpoint — derived from the HOST, so LM Studio on localhost counts and
  a remote Ollama doesn't, failing closed), and a once-per-session confirm before
  a remote *whole-CV* send. `sizeHint()` warns when a prompt looks too big for
  the model but never blocks. **BYO copy-paste is first-class**: the only path
  with no model configured, and a deliberate choice for big content.
  `extractJson()` unwraps the ```json fences and preambles models emit regardless
  of instructions — which also fixed pasting a fenced ChatGPT reply.
  Assists: **tailor / AI import / bulk add** (the existing
  buildX→validateX→applyX libs, unchanged — only the modals gained Run);
  **skill extraction** from a project's prose, interned against the registry via
  `skillKey` so React.js resolves to React and never duplicates it (no fuzzy
  matching: Spring Boot ≠ Spring); **anonymisation leak check** (pass 1 is free
  and needs no model — the store knows every real customer, so a literal scan of
  the rendered view catches "Led the Acme migration"; it reads the view in the
  language being exported, looks for a name as written in any language, and
  also runs when only single projects anonymise their client; pass 2 is an
  opt-in model residual for names never recorded, on a fully anonymised view); **project highlights** drafted from the
  description (reshaping, never invention); **page-limit fitting** (proposes whole
  items to cut through `excluded_item_ids` — never rewrites prose to fit);
  **cover-letter body** drafted from the posting + the linked view's filtered
  evidence (see below).
- **Advanced assists (high-end model only)** — a second AI tier that appears
  only when the operator ticks "This is a high-end model" (`llm_high_end`).
  Gated in exactly two places: `AdvancedAssistCard` renders nothing on the
  client, and `POST /api/llm/complete` 403s an `advanced: true` request on the
  server (which also grants the bigger budget: 240 k prompt chars / 16 k output
  tokens / 180 s). Declared rather than detected — a small model answers a
  whole-CV review fluently and wrongly rather than failing, and no model name
  reliably reports capability. Shared vocabulary: `shared/cvFields.ts` (which
  fields are prose and therefore rewritable), `lib/ai/advanced/cvDigest.ts` (the one way a
  CV is rendered into a prompt; the bilingual variant reads RAW locale slots so
  the fallback chain can't hide the gap it's looking for),
  `lib/ai/advanced/assistFindings.ts` (advisory results — no replacement text, unknown refs
  dropped not fatal) and `lib/ai/advanced/assistProposals.ts` (field rewrites — carries the
  original, refuses non-prose fields, re-checks at apply time so a field edited
  after the run is skipped rather than overwritten; one `replaceData` per batch).
  The whole-CV advisors live in the **AI advisors side pane** (header button,
  left of Settings; `editor/AdvisorsPane.tsx` in `layout/SideDock.tsx`), which
  narrows the editor and stays open across sections; the toast's "Show me"
  opens it where you are. Review findings are a **checklist** (done stays
  listed, ticked, with Reopen and "Hide done") and each offers **Suggest a fix**
  (`lib/ai/advanced/findingFix.ts`): a writing pass on that finding's item only,
  reviewed and applied through the proposals panel, which asks in a note when
  the fix needs a fact only the person has.
  Twelve shipped. The seven about the CV itself: **whole-CV review**,
  **consistency & voice pass**, **cross-language
  meaning check** (drift.ts's long-noted missing third signal), **achievement
  mining** (every proposal must quote its supporting sentence or it's dropped),
  **profile + competency-bundle generator** (requires a written focus brief —
  Run stays disabled without one, because the CV can't say which career you want
  to be read as having next), **view introduction draft** (written against the
  view's FILTERED content) and **per-section "what's missing"**.
  Then three more for the application itself: the **job fit report**
  (`lib/ai/advanced/jobFit.ts` — every requirement in a pasted posting scored
  evidenced/adjacent/missing with CV item citations; `adjacent` is the valuable
  one, and an `evidenced` row whose citation doesn't resolve is downgraded rather
  than believed), **letter angles + critique** (`lib/ai/advanced/letterAdvice.ts` — three
  complete alternative letters with the trade-off spelled out, or a second read
  of the one you wrote, checked against the linked view's evidence), and
  **freeform intake** (`intakeInstructions` — the same `resumestudio-bulk/v1`
  contract read out of an email or meeting notes; the BYO copy-and-paste path is
  untouched, so quality-assured imports through an external model still work).
  Then the **ATS keyword audit** (`lib/ai/advanced/atsAudit.ts` — pass 1 is a literal search
  over `buildViewText`'s real output and needs NO model; three-way status where
  `elsewhere` means "in your CV but this view excluded it", fixable without
  writing a word; a `missing` term never gets a suggestion and an unquoted
  `covered` is downgraded, so it can't become a keyword stuffer; pass 1 picks its
  terms from the registries in every locale, names the posting marks — a capital
  counts only where it is not positional — the bundled skill library and
  repetition, using the word lists in `postingWords.ts`; pass 2 reports beside
  its button and may call a term `noise`; it opens from the view toolbar in the
  side dock (`layout/SideDock.tsx`, shared with the AI advisors, one pane at a
  time), which narrows the editor rather than covering the preview, with Include buttons for excluded items carrying a term
  and a "Not relevant" set-aside) and
  **registry hygiene** (`lib/ai/advanced/registryHygiene.ts` — semantic merge + category
  proposals; proposal-only by construction, nothing pre-ticked, no "select all"
  for merges, each row states what it deletes and how many references it
  rewrites, a confirm names the totals, and a skill the user categorised is
  never re-categorised). See CLAUDE.md §15.
- **Bilingual glossary (C3)** (`src/lib/ai/glossary.ts` + `server/ai/glossary.ts`) —
  terminology consistency for the ORDINARY Draft translation, with no UI and no
  high-end gate. Harvested rather than inferred: registry names and short
  both-locale identity fields are already curated term pairs, and a name written
  identically in both columns is a do-not-translate instruction. Scoped per
  field so it stays a few lines and a small local model can honour it; derived
  per call, so nothing persists and no shape changes. Provider reach: `llm` via
  a prompt block, **DeepL** via a real glossary resource (cached by pair +
  content hash, best-effort), **Google v2** via `format=html` + `notranslate`
  spans (v2 has no glossary API — that's v3 Advanced), LibreTranslate unchanged.
  This is the prevention for what A3 detects.
- **AI summarize assist** (`server/ai/llm.ts` + `server/ai/summarize.ts`, `server/ai/ollamaDocker.ts`,
  `lib/ai/llmClient.ts`, `lib/ai/summarizeBatch.ts`) — drafts a one-line short
  description from a long one, mirroring the translate architecture: a
  pluggable server proxy (`LLM_PROVIDER` ∈ `off|ollama|openai|anthropic|gemini|mistral|compat`)
  with an app-driven **local Ollama in Docker** as the first-class option, keys
  server-side, availability memoized client-side. **No heuristic fallback** —
  unconfigured means the affordances don't exist. Two surfaces:
  - **Per column** — a Summarize button on `DualField`'s short-description
    input, shown when that column has source text. Same-locale: the model
    writes in the language it reads.
  - **Whole section** — "Bulk summarize (N)" (with a confirm dialog) in the section bar next to
    Bulk add, shown only when a backend is configured AND N > 0. The work list
    is every (item, *visible* locale) whose summary is empty and whose long
    description has text — `SUMMARY_FIELDS` maps source→target per section
    (Projects/Employment read `long_description`, Publications the `abstract`,
    Recommendations the `text`). Disabled items are skipped. Requests run
    sequentially (a local Ollama would drown in twenty at once) with progress
    and a stop control; results apply in ONE `replaceData` at the end — even
    when stopped or failed partway, so no completed work is lost, and the whole
    batch is a single undo step. Both surfaces share `summarizableSource` so
    the count can never disagree with the buttons. Drafts are review-required.
- **Project debrief interview** (`lib/ai/debrief.ts` + `DebriefModal`) — the
  maintenance ritual: when an engagement ends (Overview nudges for projects
  ended within 6 months, `debriefCandidates`; also a per-card button in the
  Projects editor), the app asks 3–6 pointed questions DERIVED from what the
  project lacks (no model needed to ask). Answers are reshaped — configured
  model or BYO copy-prompt/paste-JSON (`resumestudio-debrief/v1`) — into
  highlights, registry-interned skill links (`skillExtract` machinery: existing
  pre-ticked, new deliberate) and an optional short description; a drafted
  one-liner never overwrites an existing line without an explicit tick. Applies
  as ONE `replaceData` undo step and stamps `Project.debriefed_at`, which
  retires the nudge; "nothing new" stamps without changes.

## External agents (MCP)

- **External agents over MCP** (`server/mcp/`, CLAUDE.md §17) — AI tools
  connect to `/mcp` (Streamable HTTP, hand-rolled stateless JSON-RPC) with a
  scoped, expiring **agent token** issued in Settings → AI agents, or through
  **OAuth 2.1** (PKCE, a consent page in the app). Eleven tools: list/outline/read/
  search/registry/view reads, `describe_ops` (the full op reference), plus `propose_changes`, `apply_changes` (apply tier
  only), `list_changesets`, `withdraw_changeset`, and four prompt templates.
  Every field the editor shows is reachable (header, references, cover letters,
  the registries' own fields, `disabled`, order, a project's skills/roles/
  industries as one list), and so are views (create, edit, restyle, reorder,
  delete), highlights and adding a language. Writes are typed, compare-and-swap ops; **an agent
  may only add** — every rewrite, identity/date change, star, reorder and
  removal waits in the **Agent inbox**
  (header robot button) for the person, who decides each change, an item or
  everything, as one undo step; the header count is single changes. Opening every field kept the inbox safeguards: a removal states why, a
  replacement carries the rev the agent read, and the inbox and daily op caps hold. Apply-tier additions land at once and stay flagged (item card marker,
  view-editor export warning) until reviewed or reverted. Per-resume opt-out,
  view-scoped read grants, budgets, a read-inclusive audit log, agent
  snapshots under their own cap, and `scripts/mcp-bridge.mjs` for stdio-only
  clients (shipped in the desktop build).

## Desktop, sync, updates and hosting

- **Downloadable desktop build** — a portable folder (bundled Node + esbuild'd
  server + built client) with a double-clickable launcher that boots the app on
  a free loopback port and opens the browser. Data lives in a stable per-user OS
  folder; an optional cloud-synced folder (Google Drive/Dropbox/OneDrive) holding
  **one JSON file per resume** (`<slug>__<id>.json`) plus `resume-studio-registry.json` syncs
  CVs across computers via a newest-wins-by-id merge — kept current in BOTH
  directions **continuously while the app runs** (`backupScheduler` writes out;
  `backupWatcher` = fs.watch + a folder-fingerprint poll backstop merges other
  machines' edits in), not only at launch. The open editor polls its resume's
  `version` and shows `RemoteUpdateNotice` when a background merge advances it.
  Build with `npm run build:desktop`. See CLAUDE.md §8/§14 and `DESKTOP.md`. The
  persistence architecture is unchanged, so a later move to Electron is
  repackaging, not a rewrite.
- **Per-person backup files + right to be forgotten** — the sync folder's unit is
  one identified person, so a single CV can be handed over or deleted as one
  file. Deleting a resume removes its file and writes an id-only tombstone
  (`resume-studio-deleted-resumes.json`) that other machines honour, so an erasure can't be
  undone by the next machine to sync; a copy edited *after* the deletion is
  treated as a revival and kept. **Export all resumes (.zip)** in Settings
  bundles the same files into one archive, and importing that zip (or any single
  resume file) **merges by resume id** instead of duplicating — the bug that made
  setting up a second computer clone the whole list. `server/sync/backupFiles.ts`,
  `server/sync/backupZip.ts`, `POST /api/backup/import`.
- **Automatic updates (desktop build)** — the system-tray "Check for updates"
  item (plus an in-app picker banner + Settings → Version) checks GitHub
  Releases daily / on demand, toggles to "Install update (vX.Y.Z)" when a newer
  release exists, and on click downloads the per-platform `.tar.gz` and swaps
  the build in place via a detached per-OS script, then relaunches.
  `isUpdateSupported()`-gated (a source checkout or a container reports
  `supported:false`). No Electron, no code signing of the binaries — but every
  update's checksum must carry an Ed25519 release signature
  (`server/update/releaseSignature.ts`). See CLAUDE.md §14 and `DESKTOP.md` §6. A
  release may not hold this computer's build yet (a platform is added when its
  job is re-run): the banner and the Version tab then say so (`buildMissing`),
  offer no download of it (the banner links the release notes), and still offer
  the newest version before it that has a build
  (`update/releases.ts → findFallback`). The open
  tab **follows the restart** and reloads onto the new build
  (`lib/core/updateReload.ts` + `store/useUpdateReload.ts`); the relaunched launcher
  opens a browser only when no tab checks in within 15 s
  (`update/runtime.ts → waitForClient`).
- **Self-update for the web-host package** (`server/webhost/webhostUpdate.ts` +
  `webhostLayout.ts` + `webhostLoader.ts`) — Settings → Version installs a
  release on a hosted server: signed download, unpacked into `versions/<v>/`
  beside the running one, DB copied (`VACUUM INTO`, newest 3), `current.json`
  switched, restart via Passenger's `tmp/restart.txt` or an exit a supervisor
  catches. `app.js` is a loader that is never replaced and rolls back a version
  that does not confirm within 3 starts / 5 minutes. Opt-in **automatic
  install** (daily, after 10 minutes without a save), **Go back to v…**, and a
  stated reason when it may not run (container, no supervisor, read-only folder).
  See CLAUDE.md §14 and WEBHOSTING.md §8.
- **Manual-download fallback** — every surface left when the app cannot update
  itself points at the release page: a failed start shows a native *could not
  start* dialog with **Open download page** (`launcher.ts → failStart`,
  `notify.startFailureMessage`; a damaged DB keeps its own message), the
  launchers pre-check that `node` and `app/launcher.cjs` exist (an interrupted
  update), and a tab whose app has not come back two minutes after an install
  shows `UpdateStalledNotice` (`updateReload.trackOutage`/`stalledReleaseUrl`).
- **Menu entry + launch at sign-in** (`server/desktop/integration.ts`, Settings →
  Start & menu) — first launch of a packaged build adds a Start menu `.lnk` /
  `~/Applications` wrapper bundle / freedesktop `.desktop`; sign-in launch is
  opt-in and starts tray-only (`RESUME_BACKGROUND`). The OS is the record.
- **Web-host package + container image** — `npm run build:webhost` makes
  `resume-studio-webhost.zip` (one bundled `app.js` + `dist`, no npm install on
  the host; `server/webhost/webhost.ts` + `webhostEnv.ts` supply hosted defaults), and
  the `Dockerfile` builds the same tree into `ghcr.io/sveinmagnus/resumestudio`.
  Both start in **`setup` mode** (`RESUME_REQUIRE_ACCOUNTS`): locked until the
  owner exists. See `WEBHOSTING.md`.

## Accounts and access

- **Accounts and access** (CLAUDE.md §16, `.claude/architecture/accounts-and-authorization.md`)
  — a hosted instance authenticates a PERSON and scopes what they see: users,
  sessions (an HttpOnly cookie; `Authorization: Bearer` still works for scripts),
  grants and recovery codes (`server/auth/accounts.ts`); `server/auth/access.ts` is the
  ONE read/write rule (private by default, sharing grants READ, the owner sees
  everything, a hidden row answers 404). Four ways back in (owner link, recovery code,
  `npm run recover`, optional reset email), one redemption. Saves and snapshots carry
  `saved_by`, shown on picker cards and in History. The mode is derived from state:
  open (desktop) / token (`RESUME_API_TOKEN`) / accounts / setup. The desktop build
  never asks anyone to log in, but has an identity so a resume moving to a shared
  instance arrives with a descriptive author.

## Quality nets

- **Accessibility regression net** — `tests/components/a11y.test.tsx` runs
  jest-axe (dev-only) over the editor surfaces; keep new editors passing it.

## What's intentionally simple

- The **router** is a hand-rolled History API hook
  (`src/lib/core/router.ts`) — no dep. Routes: `/` picker, `/r/:id` editor,
  `/r/:id/:section` (active section in the URL — refresh keeps your place,
  Back walks sections), `/r/:id/views/:viewId` (one view open), plus a 404.
  The URL is canonical: `EditorRoute` two-way-syncs it with the store
  (URL→store first, store→URL second — order is load-bearing). Express prod
  has a catch-all so bookmarked URLs work.
- Styling is **inline `<style>` blocks per component** + CSS custom properties
  in `src/index.css`. No Tailwind, no CSS-in-JS lib.
