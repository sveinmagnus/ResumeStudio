# Cartavio Resume Studio

A multi-language consultant resume manager. Maintain one master CV across
languages, then export multiple formats — PDF, Microsoft Word, or ATS text — 
as targeted variants for different audiences.

Built for a single consultant or small teams; runs as a small self-hosted web app (React +
Express + SQLite) with offline-tolerant persistence and self-contained data storage without
any external dependencies or cloud services required.

---

## Download and run as a self-updating package

The easiest way to run Resume Studio is the **portable desktop app** — no
install and no Node required. Get the newest build for your OS:

**➜ [Download the latest release](https://github.com/sveinmagnus/resumestudio/releases/latest)**

Direct downloads (these URLs always point at the most recent release; if one
answers "not found", that build is still on its way, so take it from the
[previous release](https://github.com/sveinmagnus/resumestudio/releases)):

| OS | Download |
|----|----------|
| Windows | [ResumeStudio-windows-x64.zip](https://github.com/sveinmagnus/resumestudio/releases/latest/download/ResumeStudio-windows-x64.zip) |
| macOS (Apple Silicon) | [ResumeStudio-macos.zip](https://github.com/sveinmagnus/resumestudio/releases/latest/download/ResumeStudio-macos.zip) |
| macOS (Intel) | [ResumeStudio-macos-x64.zip](https://github.com/sveinmagnus/resumestudio/releases/latest/download/ResumeStudio-macos-x64.zip) |
| Linux | [ResumeStudio-linux-x64.tar.gz](https://github.com/sveinmagnus/resumestudio/releases/latest/download/ResumeStudio-linux-x64.tar.gz) |

Unzip, double-click the launcher, and the app opens in your browser. The first
launch adds it to the Start menu / Applications / application menu, and it keeps
itself up to date (tray → **Check for updates**). If it ever cannot start, it
offers the download page: unpack the latest release over the old folder — your
CVs live elsewhere and are kept. Full details in [DESKTOP.md](./DESKTOP.md).

## Run it at a web host

For a team, or to reach it from anywhere, run the same app on a server.
[**resume-studio-webhost.zip**](https://github.com/sveinmagnus/resumestudio/releases/latest/download/resume-studio-webhost.zip)
is ready to upload to a host with Node.js 24 hosting (cPanel, Plesk,
DirectAdmin) — nothing to install there — and the Docker image
`ghcr.io/sveinmagnus/resumestudio` runs on Fly.io, Render, Railway or any
Docker host. It starts locked until you create the owner account with a
one-time code. On a host that restarts the app (cPanel, Plesk, DirectAdmin,
pm2), the package installs new versions itself from Settings → Version, on
request or automatically, and undoes one that will not start.
[WEBHOSTING.md](./WEBHOSTING.md) lists the host requirements and the settings,
step by step.

---

## Run from source

Needs **Node.js 24 or newer** (the storage layer is the built-in `node:sqlite`,
which older Node versions keep behind a flag) and git.

```bash
git clone https://github.com/sveinmagnus/resumestudio.git
cd resumestudio
npm ci
npm run dev
```

Opens the client on `http://localhost:5173` and the API on `http://localhost:3001`.

For production:

```bash
cp .env.example .env
npm run build
npm start                  # serves dist/ + API from the same Express process
```

The server reads `.env` at startup; anything set in the real environment wins
over it. A production server starts locked: it prints a one-time setup code,
and nothing else works until you use it to create the owner account.

**Deploying this on a VPS?** [DEPLOYING.md](./DEPLOYING.md) is the sibling of
DESKTOP.md for the server build: TLS termination (the app has no HTTPS path),
`NODE_ENV=production`, `RESUME_TRUST_PROXY`, rate limiting, off-box backups,
a systemd unit, and the accounts model — who can see and change what.

On Windows, if PowerShell blocks scripts, use `npm.cmd` instead of `npm`, or
run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

---

## Using it

[**How to use Resume Studio**](https://sveinmagnus.github.io/ResumeStudio/how-to.html)
([source](./docs/how-to.md)) walks through the first hour: add a CV, edit in two
languages, build a Resume View, export, then the day-to-day tasks.

## What's in the box

The full feature tour lives on the
[documentation site](https://sveinmagnus.github.io/ResumeStudio/features.html)
— this is the short version:

- **Multi-resume.** One instance holds any number of master CVs; the picker is
  the home screen, each CV has its own URL, history, and language pair.
- **Dual-language side-by-side editing.** Every translatable field renders as
  two inputs at once — pick any two locales, swap with one click, hide the
  secondary column when you want focus.
- **AI assist, bring-your-own model.** Automatic Docker-managed Ollama setup or 
  point the app at another local Ollama, Mistral, Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint.
  The configured model powers the whole assist suite: one-line summaries (per field or
  "Bulk summarize" for a whole section), skill suggestions from project prose, drafted
  project highlights, an anonymization leak check, and over-length page-fit
  advice. With a model you declare strong enough, the **AI advisors** side pane
  adds a whole-CV review, a consistency pass, an **interview brief** for a view
  and a posting, and more; their findings become a checklist, and each finding
  offers a suggested fix you review before it is applied. Sentences an advisor
  quotes from your CV are checked against it, any run can be cancelled, and a
  reply the model cut short says so. Every button says honestly whether content
  stays on the machine that runs the app or leaves it, based on your
  configuration; every result is a review-before-apply draft; and with no model
  configured the buttons simply hide.
- **Checks that need no AI.** **Check before sending** reads what a view will
  print in the export language and lists text that would come out in another
  language, client names that should be hidden, impossible dates and unreviewed
  agent additions. The Skill Registry lists skills your text names but never
  links, and Overview shows terms spelled or translated in more than one way.
- **Translation assist.** Per-field optional **Draft translation**
  proxied through your own server, and **Fill a language** to draft everything
  one language is missing in one go, reviewed before anything is written.
  Providers: Self-hosted [LibreTranslate](https://libretranslate.com/)
  (Docker-managed or remote, with a pick-your-languages install), DeepL,
  Google Cloud Translation, Azure Translator — or the same local/remote LLM
  you configured for AI assist, with zero extra setup. A draft keeps the
  wording you already use: skill, role and industry names you have written in
  both languages are reused, and a name you wrote the same way in both (a
  customer, an employer) is left alone (DeepL, Google and the LLM option).
- **Resume Views — targeted exports.** Curated subsets of the master CV:
  per-section detail levels (off / summary / tabulated / full), item
  exclusions and bulk selection, starred-only, custom intro, per-view styling
  (density, fonts, colors, dividers, bullets, section icons, custom
  headings, date formats, per-section sort and layout), **named templates**
  (compact technical / formal management / minimal one-pager), a configurable
  header/footer (localized contact fields, photo + logo placement), and a
  **live preview pane** with a page-count estimate, which you can widen and
  which follows the section or item you are configuring. The preview, the PDF, the
  Word file and the ATS text all state the same facts and honour the same style
  controls (the Word file uses Word's own styles, so it can be restyled there); the optional extras (links, team/allocation metrics, referee
  contact details, grades, expiry dates…) are switched on **per view** rather
  than differing per format, and every group starts off. Export as **PDF**
  (one-click vector download), **DOCX** (lazy-loaded
  [`docx`](https://docx.js.org/)), ATS-friendly **plain text / Markdown**, or
  **Europass XML** (the `SkillsPassport` format public tenders ask for), a
  standalone **HTML** page with its fonts inside, or **JSON Resume** — with
  every heading, month name and label a client reads localized in all 15
  offered languages. Each section's items are an ordered list of **parts**
  (title, client, role, dates, country, description…) you arrange, show, hide,
  bold and italicise per view, in **groups** (heading, details, content, and
  more details in Full mode) that you reorder, hide and size as a whole.
  A view can also order a section its own way, add how long
  each item lasted, line summaries up in columns, and start a section on a new
  page. A **read-through mode** reads the view as one document and lets you
  flag what to fix.
- **Tailor a view to a job posting.** Paste the posting and either run it
  with your configured model in one click, or run the generated prompt in any
  LLM you trust and paste the JSON back — get a proposed view with detail
  levels, exclusions, a drafted intro, and a gap list.
- **Cover letters.** A letter per application, referencing the Resume View it
  accompanies and borrowing its letterhead + fonts. Draft the body from the
  job posting with your own model (grounded in your real CV, nothing invented),
  then export to PDF, DOCX, or text.
- **Anonymized submissions.** A per-view toggle renders every project with
  its anonymized customer alias and redacts reference names to initials —
  for agency/broker submissions where client names must not leak.
- **Skill matrix.** A view section rendering skill × years × proficiency ×
  last-used (the competency-matrix format tenders ask for), derived from the
  skill registry and project history.
- **Rich content.** Limited rich text (bold/italic/underline/lists) in
  descriptions, uploaded profile photo with cropper, company logo, key
  competencies, recommendations, countries on projects, jobs and education, and
  client contact persons on projects for bid references.
- **AI agents over MCP.** Turn it on in Settings and an AI tool you already use
  (Claude Code, Claude Desktop, any MCP client) can read your résumés and
  propose changes to any field the editor shows, take a role or industry off an
  item, and create, restyle, reorder or delete views. An agent may **add** on its
  own; anything that rewrites or removes waits in the in-app **Agent inbox** for
  you to accept per change, and a change that no longer matches the resume is
  skipped, never forced.
  Tokens are scoped, expiring, revocable and audited; off by default.
- **Truth checks.** The Overview flags claims the CV does not back (an expert
  rating with no dated project behind it, a showcased skill nothing uses), the
  same sentence sold twice, and references whose consent was never confirmed;
  a finished project offers a short **debrief** that turns your answers into
  highlights and skills.
- **Import.** portable JSON backups, **LinkedIn data exports** (.zip), **Europass**
  (XML/JSON), **JSON Resume**, FlowCase/CVpartner JSON, an **AI-assisted import** from any
  PDF/Word CV, and a per-section **bulk add** that turns pasted source
  material into many items at once — both AI flows run with your configured
  model or as a bring-your-own-LLM copy/paste, no external service required.
  Imported skills are **normalized** to a curated skill library's canonical
  spellings so you don't accumulate near-duplicates.
- **Skill intelligence.** A local, dependency-free skill library (Quadim,
  Apache-2.0) powers canonical-name autocomplete, **related-skill suggestions**
  in the registry, and authoritative classifications in the skill-matrix export.
- **Shared registries with merge.** Skills, roles, **and industries** each live
  once and are referenced everywhere; "Merge this into…" consolidates
  duplicates ("Finance" / "finance") and rewrites every reference. With more
  than one CV in the instance you can **share a registry across resumes** — a
  rename in any CV then propagates to all of them (each person keeps their own
  proficiency/highlights) — and a **"who knows what"** skill × person matrix on
  the picker shows team overlap vs. bus-factor risks.
- **Career timeline.** The Overview draws your employments and projects as a
  timeline and flags gaps in your work history.
- **Cross-language drift check.** The Overview flags fields whose two languages
  have drifted — a number changed on one side but not the other, or prose that
  grew in one language while the other stayed a stub — and jumps you to the
  field. A false positive can be permanently ignored.
- **Global search.** Ctrl/Cmd+K opens a command palette that searches every
  section, registry and field, and jumps straight to the match.
- **Stay current.** An Overview "Needs attention" panel flags expired/expiring
  certifications and long-running "ongoing" entries; the picker badges resumes
  you haven't touched in a while.
- **Accounts, when you want them.** A self-hosted instance can hold several
  people: the first account created becomes the **owner**, invites the rest by
  link, and each person's résumés are **private by default**. Sharing one with
  the team makes it readable, never editable. The owner can see everything —
  needed for staffing, backups, and recovering a colleague's CV after they
  leave. Sign in with a username or an email address; get back in via a
  recovery code, a link the owner mints, an optional reset email, or — on a
  server run from source — `npm run recover` on the machine itself. The desktop
  build never asks you to log in at all.
- **Offline-tolerant persistence.** Auto-save (debounced ~1 s) to SQLite via
  Express, a per-resume localStorage queue that survives outages, reconnect
  draining, and optimistic concurrency with a keep-mine / discard-mine
  conflict dialog; edits that do not touch the same value merge silently.
  Server-side **version history** restorable from the header: saves by the same
  person fold into one entry per ten minutes, and versions a sync, conflict or
  restore replaced are kept separately, marked "replaced". Saves made by AI
  agents are kept under a cap of their own, so they never push yours out.
- **Editing comfort.** Undo/redo, drag-and-drop reordering everywhere (with
  keyboard fallback), skill/role registries with merge, usage
  breakdowns, and autocomplete linking. Short descriptions show how much of one
  printed line they use, and the keyword check and AI advisors open in a side
  dock that narrows the editor instead of covering it.
- **Desktop build.** A portable folder with bundled Node — unzip,
  double-click, edit. System-tray icon, automatic updates from GitHub
  Releases, in-app Settings, and cross-computer sync via a JSON backup file
  in your existing cloud folder (Drive/Dropbox/OneDrive) — one file per CV, so
  removing one person from the backups is deleting one file. Adds itself to the
  Start menu (or the macOS/Linux equivalent) and can start quietly at sign-in;
  Settings → Version has **Copy diagnostics** for a bug report.
  See [DESKTOP.md](./DESKTOP.md).

---

## Architecture

```
React 19 + TypeScript + Vite
  ├── Zustand store (one resume in memory at a time)
  ├── Express + node:sqlite (multi-row `resumes` + per-resume `resume_snapshots`)
  └── localStorage offline queue (per-resume fallback + reconnect outbox)
```

Detailed conventions live in [CLAUDE.md](./CLAUDE.md) — read that before
making non-trivial changes.

### Layout
```
shared/          code both the browser and the server import; types/ is the data model
src/
├── store/       the Zustand store: the only place data lives, plus undo and auto-save
├── lib/         pure logic by area: core, editor, insights, sync, views, export,
│                import, skills, ai, agents
├── components/  React UI (shell, layout, ui primitives, settings, editors)
└── App.tsx      routes + the URL⇄store sync
server/          Express API + SQLite, by area: auth, persistence, sync, platform,
                 http, ai, agents, mcp, update, desktop, webhost, routes
scripts/         build, CI gates, codegen, recovery
tests/           Vitest suites mirroring the source tree; e2e/ holds Playwright
```

Every module, folder by folder: [.claude/architecture/architecture-map.md](./.claude/architecture/architecture-map.md).

---

## Scripts

| Command | Does |
|---|---|
| `npm run dev` | Concurrently runs Vite (5173) and Express (3001) |
| `npm run build` | Production client bundle to `dist/` |
| `npm run preview` | Serve `dist/` to verify the prod build |
| `npm start` | Production: serves `dist/` + API from one Express process |
| `npm test` | One-shot Vitest run |
| `npm run test:watch` | Watch mode |
| `npm run test:coverage` | v8 coverage report (HTML in `coverage/`) |
| `npm run typecheck` | `tsc --noEmit` for the client, the server and the tests |
| `npm run desktop` | Build the client and run the desktop launcher from source |
| `npm run build:desktop` | Assemble the portable desktop `release/` folder (per target OS) |
| `npm run build:webhost` | Build the web-host upload zip in `release-dist/` (see WEBHOSTING.md) |
| `npm run recover` | Mint a password-reset link from the server machine itself |
| `npm run test:e2e` | Build, then run the Playwright smoke + accessibility suites |
| `npm run verify` | Every gate below, in CI order, with the suite under coverage |
| `npm run lint` | ESLint — a CI gate, not a style pass (see `eslint.config.js`) |
| `npm run check:bundle` | Assert the initial-payload budget and that the heavy chunks stayed lazy |
| `npm run check:arch` | Assert every module is named in the architecture map and every path a doc cites exists |
| `npm run check:env` | Assert every environment variable the server reads is documented in `.env.example` |
| `npm run check:text` | Fail on a raw control character in any tracked file |
| `npm run test:mutation` | Stryker mutation testing — a pre-release audit, not a gate |
| `npm run dev:translate` | Start the bundled LibreTranslate Docker service (`translate:down` stops it) |

CI (`.github/workflows/ci.yml`) runs lint + check:text + check:arch + check:env
+ typecheck + test + build + check:bundle on every push and PR, plus the coverage ratchet,
the Playwright suites on Chromium/Firefox/WebKit, CodeQL, and gitleaks.

---

## Configuration

`.env` (copy from `.env.example` — that file documents every variable in
detail; this is the overview). The server reads `.env` at startup, and anything
already set in the real environment wins over it, so a systemd unit or a Docker
`-e` is never overridden by a stray copy. On the **desktop build** you don't edit `.env`
at all: the in-app Settings screen (gear icon on the picker) manages
translation, sync, and updates.

| Variable | Default | Meaning |
|---|---|---|
| `RESUME_API_TOKEN` | empty | Bearer token for scripts and CI. Once accounts exist, people sign in instead. |
| `RESUME_API_TOKENS` | empty | **Retired.** Named tokens still work until you create the first account, which converts each into a real account. |
| `RESUME_REQUIRE_ACCOUNTS` | empty | A production server with no accounts and no token refuses every request until the owner account exists. `0` = run it open instead, on this computer only and unable to change its settings. |
| `RESUME_HOST` | empty | Interface to listen on. Unset = every interface, or `127.0.0.1` while the instance is open. |
| `RESUME_SESSION_IDLE_DAYS` | `30` | Days a sign-in may go unused before it ends (`0` = never). |
| `RESUME_BOOTSTRAP_CODE` | empty | Choose the one-time owner-setup code yourself (≥ 20 letters or digits) — for hosts whose console you can't read. Never logged; inert once an account exists. |
| `RESUME_TRUST_PROXY` | empty | Set when TLS ends at a reverse proxy, so secure cookies and client IPs are right. |
| `RESUME_MCP_ENABLED` | empty | `1` = allow AI agents on `/mcp` (also switchable in Settings → AI agents). |
| `RESUME_APP_BASE_URL` | empty | Absolute URL this instance is reached at — needed before a reset or confirmation email is sent, and what makes invite and reset links absolute. |
| `MAIL_TRANSPORT` + `SMTP_*` | `off` | Optional outbound email, used only for password reset and address confirmation. Set in the environment; the app has no settings screen for mail yet. |
| `PORT` | `3001` | Express listen port (the desktop launcher picks a free port itself). |
| `TRANSLATE_PROVIDER` | empty | Translation backend: `off` / `libretranslate` / `deepl` / `google` / `azure` / `llm` (`llm` reuses the AI-assist model below). Unset + `LIBRETRANSLATE_URL` set = `libretranslate` (back-compat). |
| `LIBRETRANSLATE_URL` / `LIBRETRANSLATE_API_KEY` | empty | Self-hosted LibreTranslate base URL + optional key. |
| `DEEPL_API_KEY` | empty | DeepL key (Free vs Pro auto-detected from the `:fx` suffix). |
| `GOOGLE_TRANSLATE_API_KEY` | empty | Google Cloud Translation v2 key. |
| `AZURE_TRANSLATOR_KEY` / `AZURE_TRANSLATOR_REGION` | empty | Azure Translator key + resource region. |
| `LLM_PROVIDER` + `LLM_MODEL` | empty | AI-assist backend: `off` / `ollama` / `openai` / `anthropic` / `gemini` / `mistral` / `compat`, plus the chat model name. Powers Summarize, every "Run with my AI" button, and `TRANSLATE_PROVIDER=llm`. Per-provider URL/key vars in `.env.example`. Pre-rename `SUMMARIZE_*` names still work. |
| `LLM_HIGH_END` | empty | Set to `1` to declare the model strong enough for the **advanced assists** (whole-CV review, consistency pass, achievement mining, semantic drift, positioning). Hidden and server-refused otherwise. |
| `RESUME_RATE_LIMIT_MAX` / `RESUME_RATE_LIMIT_WINDOW_MS` | `50` / `900000` | Failure-focused API rate limiter (only ≥400 responses count, so auto-save is never throttled). |
| `RESUME_DATA_DIR` | per-user OS folder | Desktop build: where the live SQLite DB + log live. |
| `RESUME_BACKUP_DIR` | empty | Desktop build: cloud-synced folder for the backup files — one JSON per resume, plus a registry file and an id-only tombstone file (cross-computer sync). |
| `RESUME_BACKUP_INTERVAL_MS` | `60000` | Desktop build: how often changed resumes are written out to that folder. |
| `RESUME_DB_JOURNAL` | `WAL` | SQLite journal mode (`TRUNCATE` escape hatch if the DB must live in a synced folder). |

In dev/VPS mode the SQLite database lives at `data/resume.db` (gitignored):
one row per resume in `resumes`, plus per-resume snapshot history in
`resume_snapshots` (50 entries each, one per person per ten minutes, plus up to
20 versions something replaced and up to 20 saved by AI agents; duplicates
skipped). WAL mode is on.
The desktop build keeps the same schema in `RESUME_DATA_DIR` instead.

### Enabling AI assist and translation support (optional)

The "AI assist" and "Draft translation" buttons need a configured provider. The zero-key
option is a self-hosted [LibreTranslate](https://libretranslate.com/) and/or [Ollama](https://ollama.com/)
instance — a `docker-compose.yml` is bundled to run both alongside the app:

```bash
npm run dev:translate     # docker compose up -d libretranslate (first boot pulls models)
# then in .env:
#   LIBRETRANSLATE_URL=http://localhost:5000
npm run dev               # restart so the server reads the URL
npm run translate:down    # stop the service when you're done
```

The same file runs Ollama for AI assist:

```bash
docker compose up -d ollama
# then in .env:
#   LLM_PROVIDER=ollama
#   LLM_OLLAMA_URL=http://localhost:11434
#   LLM_MODEL=<a model you have pulled into that Ollama>
```

By default the bundled LibreTranslate installs English, Norwegian, Swedish and
Danish — each language is a few hundred MB — and caches them in a named Docker
volume; set `LT_LOAD_ONLY` to install a different set.
Key-based providers (DeepL, Google, Azure) are configured via
`TRANSLATE_PROVIDER` + the matching key instead, and `TRANSLATE_PROVIDER=llm`
translates with the AI-assist model using `LLM_PROVIDER` — see `.env.example`. 
On the desktop build, all of this lives in Settings, which can also start/stop 
the Docker services and pick the installed languages for you.

LLM assist and translation are entirely optional — without them, "Copy from primary" still
works and the other buttons stay hidden. CV text only travels browser → app server →
the provider you configured; there is no third-party middleman.

---

## Licence, privacy and security

- **[LICENSE](./LICENSE)** — proprietary; © Cartavio AS, all rights reserved.
  Published builds may be installed and run; the source is not licensed for
  reuse. Your résumé content is yours and is unaffected by this.
- **[PRIVACY.md](./PRIVACY.md)** — what is stored, where, and what leaves your
  machine. Short version: no CV content does, unless you configure an AI or
  translation provider or a sync folder, or let an AI agent connect; the
  desktop app's only request by default is the check for a newer version. No
  Cartavio account, no telemetry, no Cartavio-operated server.
- **[SECURITY.md](./SECURITY.md)** — how to report a vulnerability (privately,
  via GitHub), and what is in and out of scope.
- **[THIRD-PARTY-LICENSES.md](./THIRD-PARTY-LICENSES.md)** — the open-source
  components that ship inside the app, including the bundled fonts and the
  Apache-2.0 skill taxonomy.
- **[CHANGELOG.md](./CHANGELOG.md)** — what changed, newest first.

---

## Working with the codebase

Releasing is documented in [RELEASING.md](./RELEASING.md).

See [CLAUDE.md](./CLAUDE.md) for:
- The data model and layered architecture
- Store patterns (`updateItem` / `moveItem` / `replaceData` / `loadStore`)
- The dual-language `DualField` invariant
- The Cartavio brand tokens used throughout the UI
- Testing conventions
- Future work and known quirks
