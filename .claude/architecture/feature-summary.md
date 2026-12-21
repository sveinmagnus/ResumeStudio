<!-- Moved out of CLAUDE.md §1 so it loads only when the work needs it. -->

# Feature summary

The full catalog with per-feature design detail is in
`.claude/feature-map.md`. At a glance, what works today:

- **Core editing** — multi-resume (`/` picker, `/r/:uuid` editor), debounced
  auto-save to Express+SQLite with per-id localStorage fallback, undo/redo,
  drag-and-drop reordering, global content search (Ctrl/Cmd+K), per-section sort
  modes + a display-only editor **type Filter** (editor-only Category
  vocabularies for courses/certifications; never exported).
- **Profiles & competencies** — several **Profiles** (`key_qualifications`); a
  view presents exactly one, whose tag line is the default resume title. Each
  profile owns an **ordered competency bundle** (`competency_ids`, shape v12): a
  view shows exactly that bundle. Competencies are a shared library reusable
  across profiles. See §4.
- **Multi-language** — dual-view editing (§5), translation assist (Copy +
  server-proxied LibreTranslate/DeepL/etc. Draft), locale re-detection.
  **15 offered locales** (`LOCALE_LABELS`), all Latin/Cyrillic-script European:
  every one is fully translated in every export surface, and tests fail if a
  new code lands without its translations. Don't add a locale you can't
  translate everywhere — that's what the 19-language/4-translated state this
  replaced looked like from the user's side.
- **AI assist (BYO backend)** — server-proxied summarize (Docker-managed local
  Ollama / OpenAI / Anthropic / Google Gemini / Mistral / any OpenAI-compatible
  endpoint) drafts a one-line short description from a long one: per-column in
  `DualField`, or the whole section via "Bulk summarize" (confirmation-gated) in
  the section bar (`lib/ai/summarizeBatch.ts`). Drafts are always review-required.
  The one-click buttons are hidden when nothing is configured; the larger
  assists still offer copy-prompt / paste-reply (§15). **Both paths send the item's
  HEADING with the text** (`summaryContext()`, derived from `cvFields`'
  `prose: false` identity fields) — a model shown only a description has no way
  to know the customer and job title are already printed above the line, so it
  restated them, which is what the field is for. The prompt also bans hedging by
  name and offers "write a shorter line" as the escape, because a padded "might
  have been involved in…" is worse in a CV than three true words.
  **Provider wire protocols:**
  `llm.ts → endpointFor()` splits on `protocol` — most speak OpenAI **Chat
  Completions** (ollama/openai/compat/gemini/mistral; Gemini via Google's
  OpenAI-compat endpoint, both Bearer-auth); **anthropic** is the native
  **Messages** API (`x-api-key`+`anthropic-version`, top-level `system`, no
  `temperature` — current Claude models reject it, `content[].text` reply). The
  model field is a free-text input plus a **controlled pick-list**
  (`settings/ModelField.tsx`) of what the provider actually offers, fetched by
  `server/ai/llmModels.ts` (`GET /api/llm/models`, or a POST carrying the pending
  form values so a just-pasted key works before Save). **No hardcoded hosted
  model ids** — a curated shortlist rots and fails late (`gemini-2.5-flash` was
  offered after Google retired it). Ollama keeps `lib/ai/ollamaCatalog.ts` only
  because it carries DOWNLOAD SIZES no endpoint reports. Not a `<datalist>`:
  browsers filter those by the input's current value, so the list vanished once
  a model was picked. The same model can also power **translation**
  (`translate_provider: 'llm'`) and the **writing coach** instead of a separate
  engine — `llm.ts → chatComplete()` is the one shared chat round-trip.
  **A REASONING model thinks out loud first, and both halves of that bite.**
  `chatComplete` strips the `<thought>`/`<think>`/… wrapper (`stripReasoning`,
  mirrored in `lib/ai/llmAssist.ts` and cross-checked by
  `tests/reasoningReply.test.ts`) because the deliberation is not the answer:
  `summarize.ts` takes the reply's FIRST LINE, and `extractJson` hunts for
  brackets — and thinking prose is full of them, which is how a production
  install on `gemma-4-31b-it` answered every assist with "JSON.parse:
  unexpected character at line 1 column 1". `extractJson` now finds the first
  BALANCED value that actually parses rather than slicing first-bracket to
  last. The other half is budget: such a model spends `max_tokens` on thinking
  BEFORE it writes, so a cap sized for the answer stops it before there is one
  (measured: ~900 tokens of deliberation on a two-line course description,
  ~4,900 on a harder one). Hence `ASSIST_MAX_TOKENS` (8k) and the 8192 route
  cap — a cap is not a spend, so sizing for the slow case is free — and an
  answer that is empty after stripping is an ERROR naming the budget, never
  text handed to a caller to fail on later.
  **Config is named `llm_*` / `LLM_*`, never `summarize_*`** — the model powers
  far more than that one feature now; the old names are still read as a
  fallback (settings `legacyKey`, env fallback in `llm.ts`) so upgrades don't
  drop a configured key. A `llm_high_end` flag (declared by the operator, never
  sniffed) gates the **advanced assists** — see §15.
- **Registries** — shared Skill / Role / Industry registries with merge,
  usage counts, and a "By category" view (renamable Skill **and** Role
  categories); `SkillCategory` entities drive skill grouping + the Skills
  Showcase; Quadim skill-taxonomy autocomplete, normalization, related-skills,
  and offline auto-categorization. Shared registries also propagate across
  resumes and ride the desktop sync (§14).
- **Resume Views & export** — targeted section/item selection, per-view style +
  header/footer, export templates, BYO-LLM tailoring, anonymization, skill
  matrix, per-view sort, a per-section **item-parts list** (order, show/hide,
  bold and italic for every fact of an item; a full item arranged in draggable
  groups with line breaks and a text size per group — `lib/views/itemParts.ts`);
  export to PDF / DOCX (lazy) / ATS text+Markdown /
  Europass XML / **JSON Resume** (jsonresume.org interchange) / **single-file
  HTML** (fonts inlined, opens from disk — `lib/export/htmlExport.ts`); a resizable
  live preview pane, a side dock (keyword check, AI advisors) that narrows the
  editor instead of covering it, plus a **read-through mode** (the view as one flowing document with
  flag-and-fix annotations that survive navigation — `lib/views/readThrough.ts`).
  **Cover Letters** are their own entity referencing a view, with
  PDF/DOCX/text export (`CoverLettersEditor`, `lib/export/coverLetter.ts`).
- **Import** — CVpartner JSON, LinkedIn (.zip), Europass XML, JSON Resume
  (positive detector, never the fallback), AI-assisted
  PDF/Word (BYO-LLM), per-section bulk add (BYO-LLM, `lib/import/bulkImport.ts`),
  portable JSON backup, and the identity-bearing backups (a sync file, a
  whole-set `.zip`) which **merge by resume id** rather than creating copies.
- **Truth & maintenance** — the Overview's structural, offline checks beside
  drift: **claim–evidence** (`lib/insights/claimEvidence.ts` — expert ratings with no
  dated usage, showcased-but-unused skills, unmentioned competencies) and
  **repetition** (`lib/insights/redundancy.ts` — the same sentence sold twice across
  items); **reference consent tracking** (status + confirmed-date on each
  reference, warned via `freshness.ts` for export-included ones only); and the
  **project debrief interview** (`lib/ai/debrief.ts` — a recently-ended project
  nudges for a five-question debrief whose answers become highlights/skills/
  summary through review-required drafts; questions need no model, answers can
  go through BYO copy-paste).
- **Persistence & safety** — auth-gated server (accounts with cookie sessions
  that end after an idle limit, bearer and named tokens; a production server
  starts in `setup` mode, §16), offline editing + three-way merge, per-resume
  snapshot history (coalesced per author per window), freshness
  warnings, storage readout, React error boundary.
- **Desktop** — downloadable portable build with cross-computer JSON sync and
  auto-update (§14, `DESKTOP.md`).
- **External agents (MCP)** — an AI tool connects to `/mcp` with a scoped agent
  token (or OAuth) and reads, searches and changes resumes through typed ops.
  An agent may only ADD on its own; rewrites and removals wait in the in-app
  Agent inbox, and applied additions stay flagged until reviewed (§17).

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §1, What this is

A web app for keeping **one master resume across languages** and extracting
**targeted variants** (Resume Views) for different audiences. The consultant edits
once, sees any field in two languages side by side, and exports `.docx`, `.pdf`,
ATS text/Markdown, Europass, JSON Resume or HTML through a view.

One line of everything else: multi-resume, 15 locales with dual-column editing,
shared registries, cover letters, BYO-LLM assists in two tiers (§15), imports, a
desktop build with sync and auto-update (§14), accounts (§16) and external agents
over MCP (§17).

- **Router:** hand-rolled History API hook (`src/lib/core/router.ts`, no dependency).
  The URL is canonical; `EditorRoute` syncs URL→store, then store→URL (the order is
  load-bearing).
- **Back restores where you were:** each history entry carries a UI snapshot (scroll +
  expanded card), stamped CONTINUOUSLY, never at `navigate()` time, because
  `setActiveSection` clears `expandedItemId` before navigation runs. Restore uses
  `openItem`, not the toggling `setExpandedItem`.
- **A resume's URL is derived from the header email, never stored**
  (`lib/core/resumeSlug.ts`): `sveins@gmail.com` → `/r/sveins-gmail`, the TLD added
  on collision, the UUID when there is no usable email. The UUID stays a working
  address and is rewritten in place (replace, never push). **An ambiguous slug
  resolves to nothing** (the picker), never to a guess: the wrong person's CV is
  worse than a bounce.
- **Navigation is real links:** every sidebar item is an `<a href>` via `<Link>`, so
  Ctrl/Cmd-click and middle-click open a new tab. `<Link>` intercepts only the plain
  left-click; anything a nav item does besides navigating (closing the mobile drawer)
  must check `isPlainLeftClick` first, or opening a second tab also moves this one.
  Nav items never call `setActiveSection`: the URL⇄store effect owns that.

**Detail:** `.claude/architecture/feature-summary.md` (features, AI wire protocols);
`.claude/feature-map.md` (what exists, by area).

### CLAUDE.md §5, Multi-language UI: the dual-view pattern

The most important UX requirement: **every translatable field renders as two inputs
side by side**, primary left, secondary right.

- **Every component that touches a `LocalizedString` uses `DualField`** (or `RichField`).
  Never a single input bound to one locale.
- `primaryLocale` / `secondaryLocale` (null = one column) live in the store; `DualField`
  reads them, callers pass only the value and a setter.
- The visible pair is independent of `resume.supported_locales`; the switcher (one
  header button, a popover) can swap, hide the secondary, and re-detect locales.
- The secondary column has a cyan tint (`--secondary-tint`) and the translation assists:
  **Copy** (no network) and, when a backend is configured, **Draft** (review required;
  editing clears the annotation).
- In two-language mode the open card widens (`.ec-wide` on `EditorCard`).
