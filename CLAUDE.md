# Resume Studio — Project Guide for Claude Code

This file is read on every session. Read it first before touching code. It
holds the **invariants and conventions**; the exhaustive feature catalog lives
in `.claude/feature-map.md`, and `knowledge.yaml` (repo root) indexes every
knowledge artifact here — consult it to pick the right doc/skill for a task.

---

## 1. What this is

A web app that lets a consultant maintain **one master resume across multiple
languages** and extract **targeted variants** (Resume Views) for different
audiences. Scaffolded conversationally, continued in Claude Code.

**Core promise:** the consultant edits once (in the language they choose), can
view/edit any field in two languages side-by-side, and exports polished `.docx`
or `.pdf` files via a Resume View — a curated subset of the master CV.

### Feature summary

The full feature-by-feature summary — including the AI provider wire protocols,
reasoning-model handling and `llm_*` config naming — is in
**`.claude/architecture/feature-summary.md`**; the exhaustive catalog with design detail
is `.claude/feature-map.md`. In one line: multi-resume, multi-language master CV
(15 locales, dual-column editing), shared registries, Resume Views with export to PDF,
DOCX, ATS text/Markdown, Europass, JSON Resume and HTML, cover letters, BYO-LLM assists
(two tiers, §15), imports, the desktop build with sync and auto-update (§14), accounts
(§16) and external agents over MCP (§17).

**Intentionally simple:** the router is a hand-rolled ~220-line History API
hook (`src/lib/core/router.ts`, no dep; the URL is canonical, `EditorRoute`
two-way-syncs it — URL→store then store→URL, order load-bearing). Each
history entry also carries a **UI snapshot** (scroll + expanded card) so Back
returns you where you were; it is stamped CONTINUOUSLY, never at `navigate()`
time, because `setActiveSection` clears `expandedItemId` before navigation
runs. Restore uses `openItem` (not the toggling `setExpandedItem`).

**A resume's URL is a readable address, not its UUID** (`lib/core/resumeSlug.ts`):
derived from the header email — `name-domain`, a DASH between the parts,
symbols stripped within each, TLD dropped (`sveins@gmail.com` →
`/r/sveins-gmail`), the TLD as a third dash-joined part when the short form
collides (`/r/sveins-gmail-com`), the UUID when there is no usable email or
even that collides.
DERIVED, never stored — no second field to drift. `EditorResolver` (App.tsx)
turns the segment back into the id against the resume list (the local cache
offline); the UUID stays a working address forever, it just rewrites in place
(replace, never push — Back must not step through spellings). An ambiguous
slug resolves to NOTHING (picker), never to a guess — the wrong person's CV
is worse than a bounce. `ResumeMeta.email` exists (json_extract at read) so
the picker and resolver can derive addresses without fetching documents.

**Navigation is real links, not onClick.** Every sidebar item — each section and
each Resume View — is an `<a href>` rendered by `<Link>`, so Ctrl/Cmd-click,
middle-click and "Open in new tab" work; two sections of one CV side by side is a
genuine editing need. `<Link>` intercepts only the plain left-click, and anything
a nav item does IN ADDITION to navigating (closing the mobile drawer) must check
`isPlainLeftClick` first, or opening a section in a second tab also moves the tab
you're still reading. Nav items do NOT call `setActiveSection` — the URL⇄store
effect owns that, so there is one path, not two.

Styling is inline `<style>` blocks per component + CSS custom properties. No
Tailwind, no CSS-in-JS.

Wishlist: §12.

---

## 2. Stack and conventions

| Layer | Choice | Notes |
|---|---|---|
| Runtime | **Node 24+** (hard requirement) | `node:sqlite` is flagged on 22 and below. `engines` + CI + `build-desktop.mjs` all enforce it |
| Build | Vite 8 (Rolldown) | `npm run dev` / `npm run build` / `npm run preview` |
| Framework | React 19 + TypeScript | Strict mode on |
| State | Zustand (single store) | See `src/store/useStore.ts` |
| Persistence | Express + **`node:sqlite`** (multi-row `resumes` + scoped `resume_snapshots`) | See `server/`. `server/persistence/sqlite.ts` is the only module that touches it. Per-id localStorage fallback in `lib/sync/localCache.ts` |
| Routing | Hand-rolled History API hook | `src/lib/core/router.ts` — `useRoute()`, `navigate()`, `<Link>`. No dep. |
| Tests | Vitest (+ jsdom for browser-tied tests) | `npm test`, `npm run test:watch`, `npm run test:coverage` |
| Icons | lucide-react | **Tree-shaken**: import each icon by name, never `import * as` |
| DOCX export | `docx` npm package | **Lazy-loaded** (~378 kB chunk, ~106 kB gzip) — only fetched when the user clicks Export DOCX |
| PDF export | `pdfmake` (vector) | **Lazy-loaded** (~950 kB lib + one font module per family — Roboto alone is ~835 kB) — one-click `.pdf` download built from the section catalog in `lib/export/pdfExporter.ts`, mirroring the DOCX exporter. Its own render engine, so it applies every view style control (§7) but is not pixel-identical to the HTML preview |
| Drag-and-drop | `@dnd-kit/core` + `@dnd-kit/sortable` | Pointer + keyboard sensors |
| Styling | Inline `<style>` blocks per component + CSS custom properties in `src/index.css` | No Tailwind, no CSS-in-JS lib — keep it that way |

### Code style rules
- **TypeScript strict mode.** `npm run typecheck` covers client, server, shared AND
  tests — four projects, because they need different `lib`/`types` and neither
  build config may ever compile a test file. `tsconfig.tests.json` owns
  `tests/`, `e2e/` and the three root config files (DOM + node + vitest/playwright
  types, plus `src/**/*.d.ts` for the ambient module declarations);
  `tsconfig.lint.json` now just extends it, so ESLint's type-aware rules and the
  compiler can never disagree about what a test file's types are. Tests went
  unchecked for a long time and it cost real coverage: fixtures named fields the
  types do not have (`proficiency` on `ProjectSkill`), calls carried arguments
  the function had stopped taking (`importFromEuropassXml(xml, 'en')`,
  `buildViewHtml(store, view, locale, {header, footer, tokens})`), and two
  section arrays were misspelled (`work_experience`, `honors_awards`) so the
  suites believed they were exercising employment and awards while both were
  empty. A fixture asserting a shape the app cannot produce is a test that
  passes and proves nothing.
- **`npm run lint` must be clean** (CI runs it first). `eslint.config.js` is
  deliberately NOT a style guide — no formatting opinions, no import ordering.
  Every rule in it either enforces an invariant written down in this file or
  catches a class of bug the type system can't see. What it holds:
  - **Project invariants** (`no-restricted-syntax` / `no-restricted-imports`):
    lucide namespace imports, a static import of `lib/export/exporter`/`lib/export/pdfExporter`,
    `process.env` in client code, `transition: all`, `dangerouslySetInnerHTML`,
    `target="_blank"` without `rel`, `lib/export/exportStrings` reaching into
    `components/`, redefining a `.pf-*` primitive in a component `<style>`
    block (§6), and `font-size` below the 11px minimum (§6).
  - **A raw control character in a string literal** (`Literal[raw=…]`). A NUL
    makes git and grep treat the whole FILE as binary: `git diff` hides the
    change behind "Binary files differ", and `grep`/ripgrep report only
    "Binary file … matches" without the line or its number — so an edit escapes
    review and a sweep returns something that does not read as a hit. Write `\u0000`. Three instances existed when
    the rule was added. It matches the RAW source, so the escape is legal and
    the raw byte is not.
  - **Conventions that were previously discipline-only**, each measured at zero
    violations before being switched on: `eqeqeq` (with `{ null: 'ignore' }` —
    the `== null` nullish check stays idiomatic), `import-x/no-default-export`
    in `components/`/`lib/`/`store/` (§2; `main.tsx` and `App.tsx` sit outside
    those and need no exception), and `consistent-type-imports` — which is a
    layering rule, not a style one: an unmarked type-only import is a real
    runtime module edge, and those are what `no-cycle` and §3 police.
  - **The §3 layering, mechanically** (`import-x/no-restricted-paths`): lib/ may
    not import components/ or store/; types/ imports nothing; store/ may not
    import components/ **except** `ui/ConfirmDialog` (imperative by design).
    Plus `no-cycle`, because the codebase already dodges one by hand.
  - **Type-aware rules** (five, chosen individually — the full preset is not
    enabled): `no-floating-promises`, `no-misused-promises`, `await-thenable`,
    `require-await`, `return-await`. Cheap here because `void f()` is already
    the house fire-and-forget marker, so they only fire on unmarked promises.
  - **Accessibility** (`jsx-a11y`), complementing the jest-axe suite: axe only
    sees what a test mounts, this sees all ~80 components.
  - **Test correctness** (`@vitest/eslint-plugin`, `testing-library`): a
    `findBy*` without `await` is always truthy and always passes.
  Rules that are OFF are off with a recorded reason, never silently: the React
  Compiler rules (no compiler adopted), three jsx-a11y interaction rules
  (enlarged hit-areas next to real controls — adding tabIndex would create a
  duplicate tab stop, which is worse), and three testing-library/vitest rules
  that fight this suite's deliberate style. Read the config before adding to it.
  `eslint-plugin-jsx-a11y` still declares a peer of `eslint@<=9` (6.10.2 is its
  latest); it runs fine on 10, so `package.json → overrides` pins that peer to
  `$eslint`. **Never regenerate `package-lock.json` with `--legacy-peer-deps`
  or `--force`** — that writes a lockfile whose peer conflicts `npm ci` then
  rejects, and CI fails at Install before a single gate runs (it did, in
  `216f9e1`). Drop the override once the plugin ships an eslint-10 peer.
- **Other gates** — `npm run check:bundle` asserts the initial-payload budget
  (340 kB gzip) and that the heavy chunks stay lazy; `npm run test:coverage`
  enforces a ratchet (global 78 % statements / 81 % lines, `src/lib` 86 % / 89 %)
  set just below current so it catches decay, not noise; `npm run test:mutation` (Stryker over
  `src/lib`, `server/` **and** `shared/`) is an **audit you run before a release**, not a
  CI gate — it reports which assertions aren't there. All three are logic
  whose failure is silent: a wrong branch in `src/lib` is a data defect, and a
  wrong one in `server/` is a wrong answer to "may this person read this row".
  It measures ONE module at a time (`scripts/mutation-run.mjs`) and generates a
  scoped config per module — `stryker.config.json` is only for a bare
  `npx stryker run`. `npm run check:arch` fails when a module is
  missing from the §3 architecture map, because a map that quietly stops being
  complete makes a module read as one that does not exist — the next reader
  writes a second one beside it. `npm run check:text` fails on a raw control character
  anywhere git tracks — ESLint covers the same ground for `.ts`/`.tsx` only, and
  the last stray NUL landed in CLAUDE.md, outside its reach. `.gitattributes`
  backs it up on git's side (`diff` keeps a file textual to `git diff`/`git grep`
  regardless of content), but plain grep ignores that file, so the CI check is
  the enforcement. CI also runs CodeQL (`security-extended`) and gitleaks.
- **A map lookup on a key that came from DATA goes through `shared/lookup.ts`**,
  never `MAP[key] ?? fallback`. Every object literal inherits `toString`,
  `constructor`, `valueOf` and friends, so a lookup with one of those as the key
  returns a **function** — neither null nor undefined, so `??` hands it straight
  to a caller expecting a string, a number or an array. No prototype pollution
  needed; the key alone does it, and keys reach these maps from imported resume
  and view JSON. Both failure shapes were live: a value INTERPOLATED into output
  (`presentLabel('toString')` writing a function body into an exported date) and
  a value USED (`slotsFor('toString').map(…)` throwing, so a crafted view
  crashed the exporter). `tests/lookup.test.ts` pins the helper AND its callers.
  The server mirrors the rule with `Object.hasOwn` (it targets ES2022, the
  client ES2020) — `server/ai/translate.ts` takes its locale off the request body.
- **No `any`** unless interfacing with truly unknown shapes (e.g. raw imported JSON). Use `unknown` then narrow.
- **No default exports** for components — use named exports, now enforced by `import-x/no-default-export` in `components/`/`lib/`/`store/`. (`main.tsx` and `App.tsx` are the only existing default exports; they are entry points and sit outside those paths.)
- **Inline styles via `<style>` tag inside the component.** Each component owns its CSS. Tokens come from `src/index.css` (see §6). The only utility classes in `index.css` are widely-shared widgets: `.check-row`, `.skip-link`, `.sr-only`, `.pf-*` (plain-field primitives — wrap/label/input/year-stepper/ongoing) and `.ta-*` (the translation-assist buttons and notes `DualField` and `RichField` both draw, `components/ui/AssistControls.tsx`). **`.pf-*` must stay in `index.css`, not a component's own `<style>` tag** — a component-scoped style block only exists in the DOM while that component is mounted, so a page using a bare `.pf-input` without ever mounting `TextField`/`DateField` gets an unstyled browser-default textbox (this regressed the registry `CategoryField` once already — see git history).
- **Accessibility conventions (v0.3.1)** — hold these invariants when touching UI:
  - Every form control gets a programmatic name (`htmlFor`/`useId`, or
    `aria-label`). `DualField`/`RichField` name each column
    `"<label> (<locale name>)"` and set `lang={bcp47(locale)}` (WCAG 3.1.2).
  - Async status/errors are live regions: `role="status"` for ok/progress,
    `role="alert"` for failures. `SaveStatus` renders a *persistent* status
    wrapper — don't conditionally unmount a live region.
  - A titled dialog is a `components/ui/ModalShell` (overlay, card, title,
    close button); it sets only its own size. Modals go through
    `components/ui/useDialog.ts` (initial focus, Tab trap,
    Esc, focus restore) + `aria-modal` + `overscroll-behavior: contain`.
  - No `transition: all` — list properties. Reduced-motion is handled
    globally in `index.css`; never add a per-component override.
  - Focus: global `:focus-visible` ring; inputs that draw a box-shadow ring
    keep it, but `forced-colors` falls back to a real outline (global rule).
  - Text colors come from the AA-verified tokens (see §6) — never use
    `--secondary-ink` (cyan) for text; that's what `--secondary-ink-text`
    is for. Status text uses the `--ok/warn/err-ink` + `-wash` pairs.
- **Comments are sparse, WHY-only, and never narrate the edit.** Full rules +
  the review pass: `.claude/skills/code-comments.md`. In brief: no commented-out
  code, no end-of-line comments, no "added/changed/now" vocabulary, and terse
  never means vague.
- **Lucide icons must be imported by name**, e.g. `import { Star, ChevronDown } from 'lucide-react'`. Do not import `* as Icons` — it breaks tree-shaking and bloats the bundle by ~700 kB.
- **No `process.env` at runtime in the client.** This is a pure browser app once it leaves Vite. The Express server is the only place that reads env vars.
- **Run `npm run build` after substantial changes** — Vite's prod build catches issues `tsc --noEmit` misses (missing exports from third-party packages, dynamic import problems).
- **Run `npm test` before committing.** CI also runs typecheck + test + build (`.github/workflows/ci.yml`).

### Naming
- Files: `PascalCase.tsx` for components, `camelCase.ts` for libraries.
- Types: `PascalCase`, no `I` prefix.
- Store actions: imperative verbs (`addItem`, `updateItem`, `moveItem`, `replaceData`).
- Locale codes follow CVpartner where compatible: `en`, `no`, `se`, `dk`. The original `int` is normalized to `en` on import.

---

## 3. Architecture map

The one-line-per-module map lives in **`.claude/architecture/architecture-map.md`** —
read it before adding or looking for a module. It is a gate, not a promise:
`npm run check:arch` fails when a module under `shared/`, `src/lib`, `src/store`,
`server/` or `scripts/` is not named there.

The tree at a glance:

```
shared/       imported by BOTH browser and server: ES2020, no DOM, no Node, imports neither
              tree. types/ (the data model), contracts (HTTP shapes), itemTemplates,
              cvFields, agentPatches, skillKey, llmReply, lookup
src/lib/      pure logic, by area: core, editor, insights, sync (api/ inside), views,
              export, import, skills, ai, ai/advanced, agents
src/store/    Zustand store + hooks — the only place data lives
src/components/  shell, layout/, ui/, settings/, editor/ (sections/, registries/, views/)
server/       app.ts + index.ts + version.ts at the root; auth/, persistence/, sync/, ai/,
              agents/, platform/ (incl. runtimeConfig — every env read), webhost/,
              http/, routes/ (factories taking the db), mcp/, update/, desktop/
scripts/      build, gates, codegen, recovery
```

### Layered design — these layers must stay clean
1. **`shared/types/`** has zero runtime imports. Pure type definitions.
2. **`shared/`** imports neither `src/` nor `server/` (ESLint), and no DOM or Node API (`tsconfig.shared.json`).
3. **`lib/`** is pure logic. No React (`core/router.ts` excepted). A few touch DOM/browser APIs but stay unit-testable (jsdom).
4. **`store/`** owns mutable state. Only place where data lives.
5. **`components/`** read from the store and call store actions. **No business logic in components — if a computation is more than one line, it goes in `lib/`.**

---

## 4. The data model — read this carefully

The data model was carefully designed across several iterations. Don't change shapes without considering the consequences.

### Localization
Every translatable field is a `LocalizedString = Record<string, string>` keyed by locale. Resolution chain (`lib/core/locales.ts → resolve()`):
1. Requested locale
2. Fallback locale (default `"en"`)
3. First non-empty value (skips empty strings — see the bug fixed in commit `3da1b99`)

**Never** check `value[locale]` directly in components — always go through `resolve()` so the fallback chain works.

### Dates
- `YearMonth = { year: number, month: number | null }` — month-precision. `month: null` means only year is known.
- `end: null` on date ranges means ongoing.
- **Courses use a `start`/`end` range** (shape v11) like the other ranged
  sections — the pre-v11 single `completed` date migrated to `end` (a new course
  defaults `end` to today). `end: null` = ongoing, as everywhere.
- **Presentations use a `start`/`end` range too** (shape v13), for talks given
  regularly over a period — same shape/migration as Courses (`date` → `end`).

### Editor-only organizing fields (never exported)
Some fields exist purely to organize the editor and are stripped from every
export (like the anonymization/internal-notes fields):
- **`category`** on **Course / Certification / Presentation / Publication** — ONE
  shared, English-only vocabulary (`lib/editor/courseCategories.ts`), mirroring
  employment/position types. Drives the per-section **type Filter** and the view
  editor's "By type" quick-select (`lib/views/viewItemSelect.ts`), never a heading.
  One vocabulary across all four because the question it answers — which subject
  area is this — doesn't change with the section, so a view can select the
  security material whether it was a course, a certificate, a talk or a paper.
  Additive/optional on all four; no shape bump. Note it is **orthogonal to
  `Publication.publication_type`**, which says what KIND of artefact it is and
  IS exported — publications carry both facets, and neither subsumes the other.
- Every section with a type/facet (item category, position/publication/
  employment type, project/employment role) offers a display-only **Filter**
  control beside Sort — it hides rows in the editor only, never in views/exports.

### Rich text — ONE kind of line break
Description-shaped fields store sanitised HTML (`lib/core/richText.ts`). The storage
shape is **canonical**: after `sanitizeRich` the root holds only `<p>`, `<ul>`
and `<ol>`; a `<p>` holds only inline content. Every break — a `<br>`, a raw
newline in a text node, a blank line — is turned into a **paragraph boundary**
by `blockify`, with the inline formatting rebuilt around each half. The one
exception is inside an `<li>`, where a break stays a `<br>` (splitting there
would invent a bullet nobody wrote) and every renderer draws it as a real break.
Plain text (imports, the view intro, cover-letter bodies) goes through
`plainParagraphs`, which applies the same rule.

**Why it's an invariant, not a preference.** A value could encode "new line"
three ways, invisible in the editor, and each rendered differently per target:
the `<p>` got spacing, the `<br>` got a tight break, and a raw newline was a
break in the editor and the PDF but a plain SPACE in the HTML preview and in
Word. So: the editor emits one thing (Enter *and* Shift+Enter both route
through `exec('insertParagraph')`, which pins `defaultParagraphSeparator` to
`p` with the caret live — Chrome ignores that command at focus time, and its
default `<div>` is unwrapped by the allowlist, silently merging the two lines),
`parseRichBlocks` canonicalises before walking so legacy values render the same,
and the paragraph gap is ONE number: `PARA_GAP_LINES` (0.5 of a line box →
1.5-line spacing), surfaced as `paraGapEm`/`paraGapPt`/`paraGapTwips` on
`StyleTokens` and consumed by the editor, HTML, DOCX and PDF alike.
`tests/paragraphSpacing.test.ts` pins all four against every encoding.

### Shared registries
- **`Skill`** — global registry (`data.skills`), referenced by `ProjectSkill` via `skill_id`. `countSkillReferences()`.
- **`Role`** — global registry (`data.roles`), referenced by `ProjectRole` + `WorkExperience.role_id`. `countRoleReferences()`.
- **`Industry`** — `data.industries`; a project references one or more via `Project.industries[]` (`ProjectIndustry` links; shape v4 — single `industry_id` pre-v4). `countIndustryReferences()`. All three merge through the generic `mergeRegistry` / `countRegistryReferences`.
- **`SkillCategory`** (shape v6) — `data.skill_categories`; a skill links to at most one via `Skill.category_id`. Lighter than the other three: no `mergeRegistry` yet (delete + reassign covers it), but has `renameSkillCategory` + curated `moveSkillCategory` reorder (drives both the By-category editor header order AND the Skills Showcase group order).
- **Deleting** a skill, role or industry removes every reference with it, in one
  undo step: `removeItem` on a registry section routes through
  `merge.ts → removeRegistryEntry` (project links, employment/position `role_ids`,
  course/certification `skill_ids`). A link left behind kept printing in exports
  from its snapshot name with nothing left to edit it from.
- **Snapshot names**: `ProjectSkill.name`, `ProjectRole.name`, `ProjectIndustry.name` are denormalized copies of the registry name at link time, so a rename doesn't rewrite history. `merge.ts` updates these when it rewrites references. (`SkillCategory` has no per-link snapshot — `category_id` resolves live via `categoryNameIndex()`.)
- **Role registry categories** are renamable (plain-string rename in
  `RegistryCategoryView`), matching `SkillCategory`.

### Profiles & competencies — the bundle model
- **`KeyQualification`** (a "Profile", `data.key_qualifications`) is ONE package of
  the parts a document opens with: `tag_line` = the **Title** under the name,
  `summary_short` = the **Introduction** that opens the document (above every
  section), `summary` = the **Profile description** (the profile section), and its
  competency bundle. Multiple profiles are allowed, but **a view presents exactly
  ONE** — the first non-disabled, non-excluded one (`viewFilter.ts →
  selectedViewProfile`, enforced in `applyView`). Title and introduction reach
  every export through `viewFilter.viewTitle` / `viewIntroParagraphs` (title falls
  back to the legacy master title). The profile SECTION never prints the
  introduction — that would print it twice. Both details draw the full shape,
  each from its own part list: Summary prints the description and, only when
  the view turns the part on, the key points by name; Full adds them with their
  text. The Title part (off by default, since it doubles as the document's
  title) controls whether the tag line also shows in the profile body.
- **`KeyCompetency`** (`data.key_competencies`) is a **shared library** of
  headline strengths (title + description + optional `short_description`).
- **A profile OWNS an ordered bundle** of competencies:
  `KeyQualification.competency_ids: string[]` (shape v12). A view renders
  **exactly the selected profile's bundle, in bundle order** (strict scoping) —
  minus any individually excluded / disabled / (starred-only) members. A
  competency id may appear on **several** profiles' bundles (reuse). Membership
  lives only on the profile (single source of truth); it's edited from the
  Profile card (add / add-existing / reorder / remove) and viewed in the Key
  Competencies library (which shows each competency's bundle membership). This
  replaced the inert, editor-only `KeyCompetency.profile_id` grouping + "By
  profile" facet that shipped in v11 — see `migrate.ts → migrateBundleMembership`.
- **A view overrides its profile PART BY PART** (`ResumeView.profile`, a `ViewProfile`):
  a part present there is the view's own (an empty value included — "no
  introduction here"), a part absent follows the profile. There is NO other
  per-view title or introduction: `header.title_override` and `introduction` were
  folded in by shape v15 (`shared/viewProfile.ts → liftLegacyViewFields`, which the
  server's view scope also applies to resumes not yet opened). Every export and the
  MCP view scope read the package through `shared/viewProfile.ts`
  (`withViewProfile` / `resolveViewPackage`): overrides apply only while the view
  presents the master they were written against (otherwise inert); `source_id: null`
  is a **view-only package** for a CV with no profile — title and introduction
  only. Each overridden part keeps its `base` — what the profile said when it was
  overridden — so a later profile change is shown and taken part by part, never
  silently. Switching the presented profile carries the view's own parts along
  (`rebaseVariant`). Editing lives in `lib/views/viewProfile.ts`; the view editor
  shows the parts in document order (heading + images → title + contact →
  introduction → description → competencies).

### Resume Views
`ResumeView` (in `data.views`) is the "targeted resume" config: name, its profile package overrides (§4), enabled sections in display order, excluded-items list, starred-only toggle, optional page limit. `lib/views/viewFilter.ts → applyView()` produces a filtered `ResumeStore`; the exporter and HTML renderer consume it.

### What's an entity vs. an embedded array
- Tables (`projects`, `educations`, `courses`, …) live as top-level arrays in `ResumeStore`.
- Sub-collections tightly bound to a parent (a project's roles/skills) are **embedded arrays** on the parent. Don't promote these to top-level tables. (Profile competencies are the deliberate exception: they're a *shared* top-level library referenced by id from `KeyQualification.competency_ids`, so one competency can be reused across profiles — see the bundle model above.)

### Disabled vs. starred
- `disabled: true` excludes from all exports and overview lists. Soft-delete.
- `starred: true` is featured/highlighted ordering. Used by `ResumeView.starred_only`.

---

## 5. Multi-language UI — the dual-view pattern

The single most important UX requirement: **every translatable field renders as two inputs side-by-side**, primary language left, secondary right. The user can pick which two locales are visible (independent of the resume's supported locales), swap them, hide the secondary column, or **re-detect locales** (`LanguageSwitcher`'s re-detect scans every `LocalizedString` and merges new locales into `resume.supported_locales`). All controls live behind ONE compact header button (the trigger shows e.g. "EN / NO" and opens a popover).

**Implementation:**
- `useStore().primaryLocale` and `useStore().secondaryLocale` (the latter can be `null` = single-column mode).
- `DualField` reads these directly and renders 1 or 2 inputs. Callers just pass the `LocalizedString` and a setter — they never touch locales.
- The secondary input gets a subtle cyan tint (`--secondary-tint`); the primary uses navy accent on focus.
- In two-language mode the open card **breaks out wider** (`.ec-wide` on `EditorCard`, gated on `secondaryLocale`, capped `min(1240px, max(100%, calc(100vw - 350px)))`) so each language gets comfortable width without fields overflowing. Single-language mode stays normal width.
- The secondary column carries two **translation-assist** affordances: **Copy** (no network) and, when a backend is configured, **Draft** (server-proxied, "review required"). Editing the secondary clears the draft annotation. Both are pure UX sugar over the same `onChange`.

**Rule:** Every component that touches a `LocalizedString` must use `DualField`. Never render a single text input bound to one locale.

---

## 6. Design tokens and styling

CSS custom properties in `src/index.css` are the design system:

```css
--paper, --paper-raised, --paper-sunken    /* backgrounds */
--ink, --ink-soft, --ink-faint             /* text */
--line, --line-strong                      /* borders */
--accent (#002E6E), --accent-bright, --accent-wash  /* Cartavio navy (verified from live site) */
--secondary-tint, --secondary-line, --secondary-ink /* Cartavio cyan #00B8DE — borders/washes/icons ONLY (2.4:1 on white) */
--secondary-ink-text (#007696)             /* the TEXT-safe cyan twin (≥4.5:1) — all cyan-family text uses this */
--ok-ink/--ok-wash, --warn-ink/--warn-wash, --err-ink/--err-wash  /* status pairs, every ink ≥4.5:1 on its wash AND on paper */
--gold (#9a7b3f)                           /* star/featured indicator */
--serif: 'Open Sans Condensed' weight 300  /* heading font — matches cartavio.no */
--sans: 'Ubuntu' + system                  /* body font — matches cartavio.no */
--r-sm/--r-md/--r-lg                       /* border radii */
--shadow-sm/-md/-lg
```

**Aesthetic:** Cartavio brand — pure white backgrounds, navy (#002E6E) primary accent, cyan (#00B8DE) secondary/highlight. Open Sans Condensed (300) headings, Ubuntu body. Verified from cartavio.no CSS. No warm/sepia tones. Brand skill: `.claude/skills/cartavio-brand.md`.

**Fonts are self-hosted** (`public/fonts/*.woff2` + `@font-face`, preloaded from `index.html`) — no Google Fonts CDN (GDPR, offline, `font-src 'self'`). Don't reintroduce a fonts CDN.

**Configurable view fonts** (`lib/views/fonts.ts`): a catalog of brand + common cross-platform families. A view's `heading_font`/`body_font` is a catalog id or `'inherit'` (the app-wide default, stored in `lib/core/appPrefs.ts` localStorage, edited in Settings). `viewStyle.withResolvedFonts` maps `'inherit'` → the concrete id at each export boundary (the pure exporters take an optional `globalFonts` param). PDF can't embed arbitrary fonts, so each family maps onto a pdfmake standard-14 base font (`pdfFont`: Times/Helvetica/Courier — no binaries; brand fonts keep embedded Roboto). Word references the name (can't embed) → `installUrl` surfaces a "download & install" link. **We deliberately do NOT bundle new font binaries** (the chosen "light" approach) — don't add `@fontsource`/font files without confirming.

**Minimum text size is 11px** (bumped in v0.3.1). Don't add new text below 11px.

**Contrast is verified against all THREE surfaces, not just white.** `--paper`,
`--paper-raised` and `--paper-sunken` are different backgrounds, and a token
that clears AA on white can fail on the sunken one — `--ink-faint` did exactly
that (4.83:1 on paper, 4.37:1 on sunken, and field labels sit on sunken inside
an expanded card). Two consequences worth holding: **never dim text with
`opacity`** on a container — it composites the text toward the background, so
the real ratio is whatever the blend lands on and no token can tell you what
that is; and `--gold` is an **indicator colour only** (3.6:1 — clears the 3:1
non-text threshold, fails the 4.5:1 text one). `e2e/a11y.spec.ts` is what
actually enforces this: the jsdom axe suite cannot, because jsdom has no layout
and its colour-contrast rule is inert.

**Utility classes** (use instead of redefining inline): `.check-row`, `.skip-link`, `.sr-only`, `.pf-*`, `.ta-*`. `index.css` also owns the global `:focus-visible` ring, `forced-colors` outline fallback, and `prefers-reduced-motion` collapse — don't duplicate those per component.

When adding a component, copy the inline `<style>` pattern from an existing one (e.g. `DualField.tsx`). Use the tokens; don't introduce new colors casually.

---

## 7. The store — patterns to follow

> Before changing `src/store/**`, `lib/sync/localCache.ts`, or the auto-save / boot /
> undo flow, read the **store & persistence skill**
> (`.claude/skills/store-and-persistence.md`) — it spells out the
> `loadStore`-vs-`replaceData` split and the `mutationCount`/`mutate()` contract
> whose silent breakage has caused real bugs.

### Reading
```ts
const projects = useStore(s => s.data.projects)
```

### Generic CRUD (use these — don't write custom mutations per section)
```ts
const { addItem, updateItem, removeItem, moveItem, reorderItem } = useStore()

addItem('projects', newProject)                          // top of custom order + opens the card
addItem('roles', reg, { open: false })                   // nested registry create: don't steal focus
updateItem('projects', projectId, { customer: localized }) // shallow merge
removeItem('projects', projectId)                        // no-op if id unknown
moveItem('projects', projectId, toIndex)                 // drag-and-drop target
reorderItem('projects', projectId, 'up' | 'down')        // keyboard fallback (thin wrapper over moveItem)
```

`addItem` places the new item at the **top** of custom (`sort_order`) order (editors also render their Add button above the list), and in date-sort modes an **undated item floats to the top** until dated. It also **opens the new item's card** by default; pass `{ open: false }` for a registry entry created from *inside* another editor so it doesn't collapse the parent card. The generic functions are typed (`updateItem('projects', id, {...})` autocompletes to `Project` fields).

### The two contracts that break silently (full detail in the skill)
- **`loadStore(store, locales?)`** = I/O (server/file load): resets `mutationCount` to 0, runs `migrateStore()`. **`replaceData(store)`** = in-app rewrite (undo, merges, restores): bumps `mutationCount` so auto-save + undo see it, never migrates. `unloadStore()` ejects on unmount. Calling `loadStore` for an in-app rewrite silently skips undo AND may never save.
- **Every mutating action goes through the private `mutate()` helper** (auto-bumps `mutationCount`; auto-save and undo key off it — a raw `set()` is invisible to both). Return `null` from the updater for a no-op so invisible changes don't bump.

Navigation: `setActiveSection(key)` / `setExpandedItem(id)`. Undo/redo: `useUndoRedo` in `AppHeader` — see the skill.

### The editor's sort mode is a DISPLAY preference, and it persists
`sectionSort` never enters `data`: nothing about it is resume content, so it
must not auto-save, snapshot, bump `version` or land on the undo stack. But it also must
not evaporate — it lived only in Zustand memory, so every reload (and every
`loadStore`, i.e. also a remote-update reload and a snapshot restore) silently
dropped the user back to Custom. It is stored per resume in localStorage
(`lib/editor/sortPrefs.ts`), restored inside `loadStore`, and written by BOTH
`setSectionSort` and the flip-to-Custom that `moveItem` performs — persisting
one without the other resurrects a stale mode over a hand-baked order.

**A save writes ONE section into the stored record, never the tab's whole map**
(`saveSortPref`), and other tabs adopt the change through the `storage` event
(`watchSortPrefs`, wired in `useResumePersistence`). Sections are routinely open
side by side in several tabs, and a tab that wrote its in-memory map erased
every sort chosen elsewhere since it opened: those sections reopened in Custom
order with nobody having reordered anything. Every hand reorder control goes
through `useReorderGuard`, which asks before a computed order is replaced.

**The server row is the authority** (`section_sort` + `section_sort_at` beside
the document, `PUT /api/resumes/:id/sort`, `store/sortSync.ts`); localStorage is
its cache and the offline fallback. localStorage alone is per address, and the
desktop app does not always open at the same one (port 80 vs 1923, the
configured name vs 127.0.0.1), so a sort set at one was missing at the next.
The write bumps neither `version` nor `saved_at` — a sort change can never 409
a save — and the sync file carries the record on its OWN timestamp, newest
wins, because a content-gated merge would never move a sort-only change. A
resume the viewer cannot write is sorted in their browser only.

The type filter is deliberately NOT persisted; it hides rows, and silently
restoring a filtered view is worse than re-picking it.

**A reorder that cannot move anything must change nothing** — no `sort_order`
rewrite, no mode flip, no `mutationCount` bump. `moveItem` treats `from === to`
as a no-op in every mode, `reorderItem` refuses to run off either end, and the
card's arrows are disabled at the list boundaries.

**A reorder index means a position in the list the user is LOOKING at.** That
list is the section sorted, then type-filtered, then reordered by the
expanded-card pin — and the pin lives in a React ref inside `useStableExpanded`,
so the store cannot rebuild it. `moveItem`/`reorderItem` therefore take an
optional `visibleIds`, which `SortableList` (its `ids` prop) and `EditorCard`
(`useSortable`'s `items`) already hold. The store rearranges only those rows,
writing them back into the slots they already occupied so a **hidden item keeps
its absolute position**; omit `visibleIds` and the full sorted order is assumed,
which is what it is when no filter is on. Without this, dragging the second of
two visible rows above the first sent it to the top of the whole section, past
every filtered-out item.

### Adding a new section
1. Add the array to `ResumeStore` in `shared/types/store.ts`.
2. Add the empty array to both `emptyStore()` and `freshStore()` in `lib/core/freshStore.ts`.
3. Add an entry to `SECTIONS` in `lib/core/sections.ts`. Sidebar *group* order comes from `GROUP_ORDER` (overview, then export); SECTIONS order drives the view editor's default section sequence. If the section is edited on another section's page, extend `canonicalSectionKey()`.
4. Add the icon import to `Sidebar.tsx`'s `ICON_MAP`.
5. Create the editor component and wire it into `App.tsx`'s `EditorRoute` switch (the key is auto a valid URL segment; EditorRoute validates against SECTIONS). Any new `lib/`, `store/`, `server/` or `scripts/` module also needs its line in the §3 map — `npm run check:arch` will tell you.
6. If sortable by `sort_order`, wrap `<EditorCard>`s in `<SortableList section="…" ids={…}>`. Else pass `sortable={false}` to each card.
7. If it should appear in Resume View exports: add **one descriptor** to `lib/views/sectionCatalog.ts` (title/subtitle + `summary()`/`full()` data views). Every render path (HTML/PDF, DOCX, text/Markdown) consumes the catalog through its generic adapter. Descriptors return **data only** — adapters own escaping; never build markup in a descriptor. **`ctx.target` selects LAYOUT ONLY** (title sizing, spacing, title composition) — never which FACTS an item carries. Optional facts are per-VIEW, declared as a group in `lib/views/sectionExtras.ts` and read via `ctx.extras`; see the note below on why. Views pick it up via `isExportableSection` + `normalizeViewSections`; give it a `defaultViewDetail` if not `full`. A **synthetic** section (derives its items instead of owning a store array, like `promoted_projects`) is declared once in `lib/views/viewSectionPlan.ts` — add its `RENDER_KEY` entry and a `sectionItems` branch there, never a `key === '…'` check in a renderer. See the **export-pipeline** and **security** skills.
8. If you add a configurable **style/header field** to a view, it is untrusted-import surface — sanitise at the render boundary (`viewStyle.ts → deriveTokens` / `viewHeader.ts → withHeaderDefaults`) and add a breakout regression test. See the security skill.
9. If sortable by something other than `sort_order`, wire it into `lib/editor/sectionSort.ts`.

**Exports: one set of facts, one set of looks, across the preview, PDF, Word and ATS
text.** Optional facts are chosen per VIEW (`lib/views/sectionExtras.ts`, every group off
by default), never per target; a style control reaches every target that can express
it, described once (`lib/views/itemLayout.ts`, `viewStyle.dividerSpec`, `lib/export/sectionIcon.ts`);
an item is a list of PARTS (`lib/views/itemParts.ts`) whose defaults are DERIVED from the
older settings; a view can order a section its own way (`ViewSection.order`); page
breaks and the spill fit measure on the real PDF layout. The why, the history and
the guarding suites (`exportParity`, `exportVisualParity`, `sectionCatalog`):
**`.claude/architecture/views-and-exports.md`** — read it before changing a renderer.

---

## 8. Persistence

> The **store & persistence skill** carries the working detail: the full
> `/api/resumes` route grammar, the boot sequence (dirty-queue-wins), the save
> sequence (250 ms queue / 1 s PUT / abort / 409 routing), and the offline →
> reconnect-drain → conflict machinery. Summary of the architecture:

- **Source of truth**: SQLite via Express (`server/persistence/db.ts`) — `resumes` (one row
  per CV, with a **`version`** optimistic-concurrency token) + `resume_snapshots`
  (FK, `ON DELETE CASCADE`). **Outbound queue / offline fallback**: one
  `PendingRecord` per resume in localStorage (`lib/sync/localCache.ts`); a dirty
  record is an unsynced edit awaiting flush. **In-memory**: the Zustand store
  holds one resume at a time (`currentResumeId`).
- **Conflict** = 409 from a stale `base_version`. A 409 is **not** a conflict by
  itself: `useResumePersistence` first tries a **three-way merge**
  (`lib/sync/threeWayMerge.ts`) of `base` / `mine` / `theirs`, and when the two sides'
  edits don't overlap it applies the result via `replaceData` and re-saves at the
  server's version — silently, no modal. Only a value BOTH sides changed
  differently reaches the non-blocking `ConflictModal`, which then lists just
  those values (keep mine / discard mine). This is what stopped one drag in
  another window presenting as "48 projects differ" here: `moveItem` renumbers
  `sort_order` across a whole section, and a merge attributes every one of those
  to the side that made them.
  - **The base document is held in memory only** (`baseData` ref). Persisting it
    beside the queued edit would double a pending record that already carries
    base64 images against a ~5 MB localStorage cap. No base (offline edits queued
    by a previous session, a reload mid-conflict) → `conflicts: null` → the modal
    falls back to the whole-document diff, i.e. the old behaviour.
  - Array ORDER is deliberately not merged: every sortable section displays by
    `sort_order`, never by position in the JSON, so merging it would invent a
    conflict nobody can see.
  - Sync decisions are pure functions in `lib/sync/syncEngine.ts`; connectivity
    recovery is health-poll-confirmed (`lib/sync/connectivity.ts`).
- **Backup** (`lib/sync/backup.ts`, per-resume `BackupV1`): loading one from the
  picker creates a **new** resume, because that download carries no identity.
  Distinct from the server's identity-bearing sync files (§14), which merge by
  resume id instead.
- **Live sync (desktop)**: the sync folder holds **one file per resume**
  (`server/sync/backupFiles.ts`) and is kept current in BOTH directions while the app
  runs, not only at launch — `backupScheduler` writes our edits out,
  `backupWatcher` (fs.watch + folder-fingerprint poll backstop) merges other
  machines' edits in as a sync service drops them into the folder. The open
  editor polls its resume's server `version` and, when a background merge moved
  it past what the editor holds (and there are no local edits), surfaces
  `RemoteUpdateNotice` → one-click reload. With local edits the next save 409s
  into the conflict modal instead. See §14.
- **Snapshots** (server-side, 50/resume, deduped, stored **image-free** via
  `stripSnapshotImages`; restore re-attaches current images). The History modal
  restores via **`replaceData`** so a restore is undoable + re-saved.
- **Data-shape versioning** (`lib/core/migrate.ts`): `shape_version` (absent = 1;
  `CURRENT_SHAPE_VERSION` = 15). `migrateStore()` is the single choke point for
  data entering from outside (`loadStore` + snapshot restore; `replaceData`
  never migrates). Migrations are **idempotent shape-sniffers**. Newer-build
  data loads best-effort (stamp never downgraded; `NewerDataNotice`). **Bump
  only for structural migrations** — additive optional fields stay covered by
  `with*Defaults` render tolerance. The three most recent bumps: **v13** (`migratePresentationDates`
  — Presentation `date` → `start`/`end` range, mirroring Courses' v11),
  **v14** (`stripSkillTags` — the scaffold-era `skill_tags` array, declared on
  ten entities and read by none, is dropped on load rather than left to linger
  in stored resumes), and **v15** (`liftViewPackages` — a view's
  `header.title_override` and `introduction` become parts of its profile
  package; a view that showed the short summary nowhere gets an explicit empty
  introduction, and one that printed it in a Summary-mode profile section gets it
  as its introduction with that section switched off, so exports keep saying
  what they said). The full version history lives in the header comment of
  `lib/core/migrate.ts`.
- **Translation assist**: the client never calls a translation backend directly
  — `POST /api/translate` proxies to the configured provider
  (`TRANSLATE_PROVIDER` ∈ `off|libretranslate|deepl|google|azure|llm`; unset +
  `LIBRETRANSLATE_URL` → libretranslate for back-compat). Keys/URLs stay
  server-side; per-provider locale maps differ; errors never echo upstream
  detail. The client memoizes `GET /api/translate/status` once; drafts are
  always review-required.
  - **`llm`** carries no config: it borrows the Summarize model via
    `chatComplete()`. A locale it can't NAME (`languageNameOf`) is rejected up
    front rather than sent as a bare code for the model to guess at.
  - **Pinning the target language is the whole game on a small model.** en→no
    coming back Swedish was reported twice, and naming "Norwegian Bokmål" more
    often in the system prompt did not fix it. What the prompt does now: the
    target is restated in the USER turn (above the delimited source and below
    it), because a chat template renders the system message far from the
    generation point and some Ollama modelfiles dilute it; the closing line is
    `languageDirective()` — the instruction WRITTEN IN the target language,
    which is the one anchor that separates bokmål from svenska; and temperature
    is 0. Never write the wrong language's name into the prompt ("not Swedish")
    — that puts Swedish in the context, which is the opposite of the goal.
    Behind that sits `looksWrongLanguage()`: two distinct function-word/letter
    markers of a neighbouring mainland-Scandinavian language trigger exactly ONE
    retry with the miss named. Two markers, not one, so a Swedish customer name
    in correct Norwegian doesn't cost a re-run.
  - **Per-provider locale maps must track the 15 offered locales.** DeepL wants
    UPPERCASE (its fallback upper-cases; the others lower-case). This is the
    surface that silently breaks when a locale is added — a wrong code doesn't
    throw, it returns the wrong language or a 400.
  - **Docker LibreTranslate installs only the picked languages**
    (`translate_languages` → `ltLoadOnly()` → `LT_LOAD_ONLY`, read by
    docker-compose.yml). Each language is a few-hundred-MB Argos package.
    `en` is always installed (Argos pivots through it) and the current
    primary/secondary are force-selected — see `lib/ai/translateLanguages.ts`.

---

## 9. Importer notes (CVpartner format)

> Full detail in the **CVpartner import skill** (`.claude/skills/cvpartner-import.md`)
> — format quirks, importer invariants, table-test discipline. Read it before
> touching `importer.ts` / `migrate.ts`.

`src/lib/import/importer.ts` maps CVpartner JSON to `ResumeStore`. The two invariants
worth knowing without opening the skill: localized values come in two shapes
(object AND interleaved array — `localized()` handles both; `int` → `en`), and
the export's `language_codes` is unreliable, so locales are detected by
recursive content scan. **If modifying the importer:** add cases to
`tests/importer.test.ts` (table-driven, pins every documented behavior).

### Per-section bulk add (`lib/import/bulkImport.ts`)

The narrow sibling of `aiImport.ts`: it ADDS ITEMS TO ONE SECTION of the open
resume instead of building a new one. The user pastes source material into
their own LLM with the generated instructions and pastes the JSON back
(`resumestudio-bulk/v1`). Invariants:

- **One `BulkSectionSpec` per section drives everything** — generated
  instructions, validation, mapping, preview label, duplicate keys. Adding a
  section = adding a spec, nothing else. Content sections only: **not**
  Languages, **not** the registries (`isBulkSection`).
- **`section` is carried in the file** and checked against the section the user
  is standing in, so a Projects file can't land in Courses.
- **Text fields take `string | { locale: text }`** — a plain string lands in the
  primary locale; an object fills several language columns at once (the point:
  the master CV is multi-language). `bulkInstructions` names the resume's actual
  locales so the model knows which to fill.
- **`dupKeys` returns one key per locale** and a match on ANY of them flags a
  duplicate — an incoming NO+EN item must match an existing NO-only one, which
  a single representative name silently missed (fixed; regression-tested).
- Registries intern against what the resume **already** has (all locales of each
  name), so a bulk add reuses skills/roles rather than duplicating them.
- Apply through **`replaceData`** (never `loadStore`) so the batch is one undo
  step and auto-saves — see §7.

---

## 10. Testing

**Before writing tests or doing QA, read the testing skill:
`.claude/skills/software-testing.md`.**

### Running
```
npm test                  # one-shot, headless
npm run test:watch        # watch mode
npm run test:coverage     # v8 coverage
npm run test:e2e          # build + Playwright smoke suite
```

### Coverage shape
- **`lib/`** — every pure-logic library has a `.test.ts`. Security-regression suites live in `viewFilter.test.ts` (XSS escaping + `<style>`/attribute breakout), `viewStyle.test.ts` (`sanitizeHexColor`), `viewHeader.test.ts` (boundary validators).
- **`store/useStore.ts`** — generic CRUD, `moveItem`/`reorderItem`, `mutationCount` semantics.
- **React components** — `tests/components/*.test.tsx` (RTL) cover every editor, shell, and ui primitive (render → interact → assert through the store).
- **Server** — `tests/server/*.test.ts` (node env): `db`, `translate`/`translateDocker`, `settings`, `config`, `backup`, `auth` (bearer + cookie matrix), plus route suites via **supertest** against `createApp()` with `RESUME_DB_PATH=':memory:'`.
- **E2E smoke** — `e2e/smoke.spec.ts` boots the REAL prod server and drives create → edit/auto-save/reload → view preview → unknown-id bounce. Keep it thin (happy paths only).
- **E2E accessibility** — `e2e/a11y.spec.ts` runs axe with REAL layout (so contrast is actually evaluated, unlike the jsdom suite) plus keyboard-only journeys: skip link, reaching a field by Tab, and a visible focus ring on every stop. The two suites are complementary, not redundant — see §6.
- **Export integrity** — `tests/exportIntegrity.test.ts` asserts the DOCX is a valid OOXML *package* (well-formed parts, no dangling relationship ids, every content type declared), which is what decides whether Word offers to "recover" the file. `exporter.test.ts` asserts what the document SAYS; this asserts that it opens. Its negative-control block corrupts a real archive to prove the checks can fail.
- **Scale** — `tests/scale.test.ts` + `tests/server/scale.test.ts` measure a realistic large CV (50 projects × 15 locales + images, `tests/helpers/largeStore.ts`) against the payload-weight thresholds and the render budgets, and pin that snapshots stay image-free. The budgets are set above today's measurements: read the printed number before changing one.
- **Fixtures** — `tests/fixtures.ts` exports `emptyStore()` + `makeProject()`/`makeWork()`/… — use these so shape changes are one-place fixes. That includes the
  denormalized project links: `makeProjectSkill()` / `makeProjectRole()` /
  `makeProjectIndustry()`. Build them with the makers rather than an inline
  literal — the literals were where the drift lived, each one missing the `id`
  and `sort_order` the real link carries and several naming a `proficiency`
  field `ProjectSkill` has never had.

### Not covered
- The **live LibreTranslate round-trip** (proxy paths are unit-tested with mocked `fetch`; no model in CI).
- Server modules read env **lazily**, so tests vary config with `vi.stubEnv` and `createApp()` has no import-time side effects.

### Conventions
- Default test env is `node`; component tests opt in with `// @vitest-environment jsdom`.
- `tests/setup-rtl.ts` registers jest-dom matchers + `afterEach(cleanup)` — under jsdom only; a node-env file loads none of it.
- **Component `<style>` blocks are inert under jsdom** unless the file calls `enableComponentCss()` (`tests/helpers/componentCss.ts`) before its first render. jsdom runs the full cascade for every element a role query touches, which was most of the suite's CPU and the cause of its load-dependent timeouts. Only assertions on what CSS hides need it (the two axe files do); everywhere else an element hidden by a class rule is visible to queries.
- The store is a module-level singleton — call `resetStore()` (`tests/helpers/store-reset.ts`) in `beforeEach`; seed with `useStore.setState(...)`.
- Adding a test: pure-logic → `tests/*.test.ts`; store action → `tests/store.test.ts` (include a no-op assertion); component → `tests/components/<Name>.test.tsx`; server → `tests/server/` (`createResumeDb(':memory:')`, `vi.stubEnv`, supertest over `createApp()`).

---

## 11. Operational notes

### Common commands
```
npm run dev              # client (Vite, 5173) + server (Express, 3001) via concurrently
npm run dev:client       # just Vite      npm run dev:server   # just Express (tsx watch)
npm run build            # production build to dist/    npm run preview  # serve dist/
npm test                 # vitest run      npm run typecheck    # client + server + tests tsc
npm run test:watch       # vitest watch    npm run test:coverage  # v8 coverage + ratchet
npm run test:e2e         # build + Playwright (smoke + a11y, three engines)
npm run lint             # eslint (CI gate)   npm run lint:fix     # eslint --fix
npm run check:bundle     # initial-payload budget (needs a build first)
npm run check:text       # raw control characters anywhere git tracks (CI gate)
npm run check:arch       # every module is named in the §3 architecture map (CI gate)
npm run test:mutation    # Stryker over src/lib + server/ + shared/ — slow, pre-release audit (full re-measure: npm run test:mutation -- --force; flags go after --)
npm start                # production server (NODE_ENV=production)
npm run desktop          # build client + run the desktop launcher from source (tsx)
npm run build:desktop    # assemble the portable release/ folder (per target OS)
npm run gen:icons        # regenerate the section-icon SVGs
npm run gen:taxonomy     # rebuild the slim Quadim skill-taxonomy JSON
```

### Verifying changes
After any significant change: 1. `npm run lint` (clean) → 2. `npm run check:text` (clean) → 3. `npm run check:arch` (clean — only bites if you added a module) → 4. `npm run typecheck` (clean) → 5. `npm test` (green) → 6. `npm run build` (clean — catches what tsc misses) → 7. `npm run check:bundle` → 8. for UI, click through the affected flow. CI runs steps 1–7 in that order, plus the coverage ratchet, the Playwright suites on three engines, CodeQL, gitleaks, and an advisory depcheck. Before committing anything touching HTML/string templating, the server, auth, persistence, imports, or exports, run through the **security skill** (`.claude/skills/security-review.md`).

### Server / env
- Copy `.env.example` to `.env`; set `RESUME_API_TOKEN` for a deployed instance (empty disables auth — fine for local dev).
- `data/resume.db` is gitignored, WAL on, foreign keys on (required for snapshot CASCADE). `createResumeDb` defensively drops the pre-multi-resume `resume_store` table.
- **Hardening (`server/app.ts`):** CSP + `X-Content-Type-Options`/`X-Frame-Options`/`Referrer-Policy`/`Permissions-Policy` on every response (CSP `'self'` scripts/fonts + inline styles; fonts self-hosted). Auth-gated API is rate-limited with a **failure-focused** limiter (`skipSuccessfulRequests`), tunable via `RESUME_RATE_LIMIT_MAX`/`_WINDOW_MS`.
- **DB file ACLs:** `createResumeDb` chmods a file-backed DB to `0600`, `defaultDb` tightens `data/` to `0700`. Best-effort, no-op on Windows.
- **Translation is optional.** Bundled `docker-compose.yml` runs LibreTranslate (`en,nb,sv,da`); `npm run dev:translate` (`translate:down` to stop), then set `LIBRETRANSLATE_URL` + restart. Intentionally *not* part of `npm run dev` (first boot pulls a multi-GB image). Unset = Draft hides, Copy still works.

### Known quirks
- An injected `PORT` means the CLIENT's port. `npm run dev:server` goes through `scripts/dev-server.mjs`, which pins the API to `RESUME_SERVER_PORT ?? 3001` before handing off to `server/index.ts` — so the in-app preview (which injects `PORT=5173`) no longer has Express win the race for 5173 and leave Vite's `/api` proxy pointing at nothing. Use `RESUME_SERVER_PORT`, never `PORT`, to move the API.
- `.pdf` export is a **vector one-click download** via lazy-loaded `pdfmake` (`lib/export/pdfExporter.ts`) — no print dialog, no pop-up. Like the DOCX path it's a *separate* render engine (bundled Roboto font, not the brand Open Sans Condensed/Ubuntu), so its layout is close to but not pixel-identical with the HTML preview. Don't statically import `lib/export/pdfExporter.ts` or `pdfmake` from any always-loaded file.
- The DOCX exporter (`lib/export/exporter.ts`) is lazy-loaded via dynamic import in `views/ViewEditor.tsx` (~378 kB chunk). Don't statically import it from any always-loaded file.
- CVpartner project skills may have proficiency=0 across the board — don't assume non-zero.

### What NOT to change without good reason
- The dual-view multi-language pattern (DualField). It's the whole point of the app.
- The shared role/skill registry design.
- The CVpartner importer's locale detection (handles real-world malformed exports).
- The `loadStore` vs `replaceData` split (§7) — load-bearing for undo + auto-save.
- The lazy import of `lib/export/exporter.ts` (removing it adds ~350 kB to the initial bundle).

---

## 12. Future work

**Everything not yet built lives in `plans/open-items.md`.** It holds the
unbuilt features with their design notes and cost, the deferred infrastructure
with the condition that should trigger each, and — the part that matters most —
the decisions that are CLOSED, so they stop being re-proposed. Read it before
proposing anything.

`plans/` holds that file plus, at most, the plan for whatever is **in flight**
right now — currently `plans/item-parts.md`, built and awaiting the owner's
review. A plan whose work has shipped is deleted,
because the deliberation belongs in git history and a stale plan reads like a
commitment.

**Recently shipped — don't re-propose.** The catalog is
`.claude/feature-map.md → Recently shipped`. In brief: multi-resume, offline
editing + conflict safety + three-way merge, the desktop build with JSON sync and
auto-update, the section-descriptor catalog + export templates + BYO-LLM
tailoring + ATS text/Markdown, LinkedIn/Europass/AI import, the Quadim
skill-taxonomy integration, the showcase→category unification, the Industry
registry + generic `mergeRegistry`, career timeline, global search, cross-resume
shared registries, the Profiles rework and profile bundles, cover letters, the
v0.3.1 UX/accessibility wave, the v0.10 advanced-assist tier (twelve assists +
the bilingual glossary), multi-user accounts with per-resume ownership (§16),
the non-PWA offline shell, external agents over MCP (§17), and the 1.0.1 export parity work — one set of facts and
one set of style choices across the preview, PDF, Word and ATS text, with the
optional extras chosen per view (`lib/views/sectionExtras.ts`) rather than per target.

**Two things are settled and are not open questions:**

- **UI chrome is English-only, permanently** (July 2026) — no `t()` layer, and an
  English literal in a component is not a defect. **Export chrome is a different
  thing and is already localized** for all 15 locales; the boundary is that a
  string is localized if it lands in an exported `.pdf`/`.docx`/`.txt`. ESLint
  enforces it — `lib/export/exportStrings.ts` cannot be imported from `src/components/**`.
- **An application/tender log is out of scope** — it pulls the product toward
  bid-management software. This stays a resume tool.

---

## 13. Working with this project in Claude Code

- **`knowledge.yaml` (repo root) is a KCP manifest** — a machine-navigable index of every knowledge artifact (this file, `.claude/skills/` + `.claude/feature-map.md`, `DESKTOP.md`, `plans/`, docs, CI policies) with intent, dependencies, and `validated` dates. Consult it to pick a doc/skill; when you change a document, update its unit's `validated` date. Spec: https://github.com/Cantara/knowledge-context-protocol
- **Always read the relevant file before editing.** Files are small; reading is cheap.
- **`shared/types/` is the source of truth.** When in doubt about a field, look there.
- **Store actions are generically typed.** Use them; use `mutate()` for new actions.
- **Inline styles live next to the component.** Don't extract to global CSS unless truly cross-cutting.
- **Before adding a dependency**, check the bundle size (`npm run build`). Every dep ships to users; if used in one place, lazy-load it like `exporter.ts`.
- **The `docx` library uses `italics: true`, not `italic: true`.** tsc catches it.
- **Lucide icons:** check the icon exists first (`grep -o "IconName" node_modules/lucide-react/dist/esm/lucide-react.js`). `IdCard` doesn't exist here; use `SquareUser` etc.
- **Don't reach for `loadStore` to apply an in-app computed store.** Use `replaceData` (§7).
- **`useSortable` is no-op outside a `<SortableContext>`** but `<EditorCard>` still shows a drag handle. Pass `sortable={false}` for non-reorderable cards.

If a request is large or touches many files, propose a plan first, then proceed once confirmed.

---

## 14. Desktop build & cross-computer sync

Full invariants: **`.claude/architecture/desktop-and-sync.md`** (read it before touching
`server/desktop/`, `server/sync/`, `server/update/`, `server/webhost/` or
`platform/settings.ts`); end-user and build docs in `DESKTOP.md` and `WEBHOSTING.md`.
The rules most often broken:

- **Two server entries, one app** — `server/index.ts` and `server/desktop/launcher.ts` both call `createApp()`; differences are env/wiring only.
- **The launcher is bundled to CJS**: no `import.meta`/`__dirname` in launcher code; keep the `import.meta.url ? … : process.cwd()` guards in app.ts/db.ts.
- **Sync = one JSON file per resume, identity is the id INSIDE the file**, newest-wins by `saved_at`; every inbound path merges by id; deletions travel as id+timestamp tombstones; a write pass never deletes a file for an id it does not hold. Never put the live SQLite DB in a sync folder.
- **Machine settings are desktop-only**; a hosted owner edits `OWNER_EDITABLE_KEYS`. On a server `settings.json` is a sparse overlay — read presence from the RAW parse, accumulate saves.
- **Settings reach code through the environment** (`applyToEnv`) and are read at call time through `platform/runtimeConfig.ts`.
- **Every update is signed** (Ed25519 over the `.sha256` sidecar); an unsigned release installs nowhere. Each build installs through its own `UpdateInstaller`; never branch the runtime per build.
- **A published version is the git tag**; only CI may set `RESUME_BUILD_CHANNEL=release`. Display sites render the server's label verbatim.
- Shutdown order: `tray.kill()` → `flushBackup()` → `closeDefaultDb()` → `server.close()`. Tray Quit is the only quit control.

---

## 15. The advanced (high-end) assists

Full design: **`.claude/architecture/advanced-assists.md`** (read it before adding or
changing an assist). The rules:

- **The gate is declared, never sniffed** (`llm_high_end`), enforced in `AdvancedAssistCard` on the client and with a 403 on `POST /api/llm/complete` `advanced: true` on the server. Without it the Run button is absent (never disabled) and the copy-prompt / paste-reply path remains.
- Build advisors on the shared vocabulary: `shared/cvFields.ts` (prose vs identity — identity is never rewritten) and `lib/ai/advanced/cvDigest.ts` (raw locale slots, never `resolve()`).
- **Drafts never save**: review, tick, apply — through `replaceData` as one undo step; re-check at apply time and skip a field edited since the run.
- **No invented facts**: unknown references are dropped with a note; quotes are the evidence.
- **Runs live in `store/useAdvisors.ts`** (separate from the resume store, never saved/synced/undone), keep the RAW reply, resolve per suggestion, and are read through `store/useAdvisorRun.ts`.
- C4 (registry hygiene) is proposal-only by construction; B4 pass 1 needs no model.

---

## 16. Accounts, authorization and the ways back in

Full rules and their history: **`.claude/architecture/accounts-and-authorization.md`**
(read it before touching `server/auth/`, `persistence/db.ts`'s query layer, or any route
returning resume data). The invariants:

- **Auth mode is derived from state, never declared**: accounts / token / open / setup. The desktop build is `open` and must stay so.
- **`server/auth/access.ts` is the ONE place** that decides read/write. Every `ResumeDb` method takes a required `Viewer`; a row that exists but is not visible answers exactly like a missing one (404, never 403). `tests/server/scoping.test.ts` is the matrix — never weaken it.
- Four reset triggers, **one redemption** (`POST /api/users/reset`), which ends every session.
- `/forgot` answers identically for every case; it has its own success-counting limiter.
- The `Secure` cookie flag follows the CONNECTION (`auth/cookies.ts`, `req.secure`), never `NODE_ENV`.
- scrypt is async-only; the bootstrap check and insert share one transaction; a locked hash costs what a real one does; a password change clears recovery codes.
- Mail is optional, addresses are rejected not sanitised, and no CV content is ever emailed. `author` on an import is descriptive, never authorising.

---

## 17. External agents over MCP

Full rules: **`.claude/architecture/mcp-agents.md`** (read it before touching
`server/mcp/`, `server/agents/`, `routes/agents.ts` or the inbox). The invariants:

- **An agent may ADD; only a person may REPLACE or REMOVE.** `mcp/ops.ts` classes every op; the token tier decides (`read` / `propose` default / `apply`), and a replacement always waits in the person's inbox.
- **What is absent is the point**: no tool deletes a resume or an item outright, changes ownership/visibility/opt-out, restores a snapshot or changes settings. Removing an item, and removing or merging a registry entry, are proposal-only ops (always a replacement, a reason required). `tests/server/mcp.test.ts` pins the tool list.
- No whole-document writes; every patch is compare-and-swap (`shared/agentPatches.ts`, one applier for server and browser); plain text in, never markup.
- `/mcp` takes agent tokens only (hashed, expiring, revoked with the issuer's password); off unless `mcp_enabled`. A grant narrows, never widens — intersected in `access.ts`.
- Applied-but-unreviewed additions stay flagged until a person looks, including a warning on any view that would export one.

