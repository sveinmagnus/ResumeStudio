<!-- Moved out of CLAUDE.md §16 so it loads only when the work needs it. CLAUDE.md §16 keeps the summary. -->

# Accounts, authorization and the ways back in

The server used to authenticate a **secret**; it now authenticates a **person**,
and scopes what that person can see. Read this before touching `server/auth/auth.ts`,
`server/auth/accounts.ts`, `server/auth/access.ts`, `db.ts`'s query layer, or any route
that returns resume data.

### Four modes, derived from state — never declared

`authMode()` (`server/auth/auth.ts`) answers `open` / `token` / `accounts` / `setup` by looking
at what exists, not at configuration:

- **accounts** — any user row exists. A session cookie is the way in.
- **token** — no users, but `RESUME_API_TOKEN` is set. The pre-accounts
  behaviour, so an existing server survives the upgrade untouched.
- **open** — neither. The desktop build and local dev.
- **setup** — neither, but accounts are required: every API request is
  refused until the owner is created with the bootstrap code. Required when
  `RESUME_REQUIRE_ACCOUNTS=1`, and by DEFAULT on a production server
  (`NODE_ENV=production`, not the desktop build) unless
  `RESUME_REQUIRE_ACCOUNTS=0` — on a public address `open` means the first
  stranger to find the URL can read and write everything. The web-host build
  sets `1` explicitly as well.
  `RESUME_BOOTSTRAP_CODE` lets the operator CHOOSE the code (≥ 20 letters or
  digits) for hosts whose console cannot be read or that run several processes
  (each would otherwise hold a different generated code); it is never echoed
  to the log, and is inert once any account exists.

Derived rather than declared because an env var can disagree with the database,
and the failure of that disagreement is either a lockout or an open server. The
desktop build is `open` and **must stay that way** — one person on loopback
gains nothing from a login screen.

The mode is computed from the accounts store it is HANDED (`authMode(accounts)`),
never one held in a module variable: `createApp` builds its own auth middleware
over its own database, so two apps in one process never answer from each
other's.

**An open SERVER configures nothing.** On the desktop, open means the person at
the keyboard; on a server it means whoever found the address. Instance settings
written there persist in `settings.json` and outlive the owner's bootstrap —
mail relay and `app_base_url` included, which is how a visitor would receive
every later reset link. So `notOnOpenServer` refuses settings writes on a
non-desktop open instance, and `server/index.ts` listens on 127.0.0.1 when the
instance is open at boot (`RESUME_HOST` overrides, e.g. `0.0.0.0` for an open
container behind its own gate).

`RESUME_API_TOKEN` survives as a **service credential**: `userId: null`,
`role: 'owner'`. It authenticates but is nobody, so resumes it creates are left
unowned. Real people get accounts; scripts and CI get this. Named
`RESUME_API_TOKENS` are retired — converted into real accounts during bootstrap,
and dead thereafter.

### Authorization lives in ONE module

`server/auth/access.ts` is the only place that decides who may read or write a
resume, for the same reason `shared/lookup.ts` exists: a rule spread across eleven
query sites gets written ten times.

- **owner** sees and changes everything.
- **member** owns what they created; may READ `visibility: 'instance'`; may
  never WRITE a resume they do not own. Sharing grants read only, or "share with
  the team" would mean "let the team rewrite my CV".
- An **unowned** resume is visible only to an owner.

Two invariants that are easy to break and silent when broken:

1. **Every `ResumeDb` method takes a required `Viewer`.** Required, so a call
   site that has not thought about scope is a type error rather than a leak.
   Adding a method means adding the parameter.
2. **A row that exists but is not visible answers exactly as a nonexistent
   one** — `null` / `false` / 404, never 403. A distinct refusal tells a member
   which resume ids exist. This is why a member writing a shared resume gets 404,
   and why the client needs a read-only mode rather than trusting the server to
   say "forbidden".

`tests/server/scoping.test.ts` is the route × role matrix and is
negative-controlled: strip a guard and it goes red. Do not weaken it to make a
change pass.

Owner-only routes say so with the `ownerOnly` middleware rather than an
inline `requireOwner(res)` at the top of each handler. What a MEMBER may read
of the instance configuration is narrower than what an owner reads:
`GET /api/settings` shows them which providers and model are in use, never
hosts, URLs, the mail account or the sync folder, and `/api/backup/status`
gives them no path.

### Four reset triggers, ONE redemption

An owner-issued link, a recovery code, `npm run recover` on the machine, and the
optional reset email all `mintGrant` and all end at `POST /api/users/reset`.
Four ways in must not become four classes of bug, so there is exactly one place
that sets a password from a token. Add a trigger, never a second mechanism.

Redemption always ends every session for that user: a reset exists because the
old credential may be in someone else's hands.

- `/forgot` answers **identically** whether the account exists, has no address,
  or has an unverified one. It is a "does this person work here" oracle
  otherwise.
- Because it always answers 200, the general limiter (which skips successes)
  never fires on it — hence the separate, success-inclusive recovery limiter in
  `app.ts`. Do not fold them back together.
- The general (failure-counting) limiter keys a request that carries a LIVE
  session by its user, and everything else by address. Colleagues behind one
  office address used to share one bucket, so one person's bad logins stopped
  the office saving. Only a session that resolves earns a bucket of its own; a
  forged cookie counts against the address, or minting cookies would mint
  budgets.
- The bootstrap code is held **in memory**, so a restart re-issues it and it
  cannot be recovered from disk. Never ship "first visitor becomes the owner".

### The `Secure` cookie flag follows the CONNECTION

`server/auth/cookies.ts` is the one place it is decided, and it keys on `req.secure`
— never on `NODE_ENV`. Deciding it from the build was wrong in both directions:
a production server on plain http (a LAN box) set `Secure` on a cookie the
browser then discarded, and TLS terminated at a proxy with `trust proxy` unset
is the same mismatch in reverse.

The symptom was a **silent sign-in loop** in Safari, which is strictest about
it. Chrome and Firefox hid the same defect behind their trustworthy-origin
exemption for `http://localhost`, which does not extend to an arbitrary host —
so it was a LAN bug everywhere and only ever reproduced in WebKit.

The residual, and why the startup warning exists: an operator terminating TLS
upstream without `RESUME_TRUST_PROXY` now loses the flag rather than getting a
broken login. That is a downgrade instead of a break, so `server/index.ts` says
so loudly at boot.

### Passwords and sessions

`server/auth/passwords.ts` is scrypt from `node:crypto` — no dependency, and no
native addon (see `open-items.md` §3 for what the last one cost). Two things
that bite: the memory cost at the configured parameters exceeds Node's default
`maxmem` and must be passed explicitly, and the **async** form is mandatory —
`scryptSync` holds the event loop for the whole derivation and would stall every
other request.

Hashes are self-describing, so cost can be raised without invalidating anyone;
login upgrades a stale hash through `rehashPassword`, which deliberately does
NOT end sessions (it runs during a successful login).

Sessions are a table; the cookie carries an opaque id and the row stores its
SHA-256. They end on logout, a password change, or disable, and after
`RESUME_SESSION_IDLE_DAYS` without use (30 by default, `0` = never). There is
no absolute lifetime: a session in daily use lives on. The original design
(multi-user plan D2) had no idle limit either, but kept `expires_at` nullable
precisely so a policy could arrive as configuration; the limit was added after
review because a session id lifted from a profile backup otherwise worked for
as long as the account existed. An idle session is deleted when presented, and
each sign-in sweeps the rows of those never presented again.
`last_seen_at` is refreshed at most once per five minutes, because auto-save
fires about once a second per open editor.

### Four things an adversarial review found, and the rules they left behind

- **The bootstrap check and the insert must share a transaction.** Hashing a
  password is a several-hundred-millisecond yield, and two requests carrying one
  code both passed `hasAnyUser()` across it — one code, two owners.
  `accounts.createFirstOwner` does the check and the insert with no `await`
  between them. Hash BEFORE calling it, never inside.
- **A locked hash must cost what a real one costs.** `verifyPassword` rejects
  the `locked$` sentinel on its first line, so a locked account answered about
  ten times faster — and a locked account is precisely a converted legacy token:
  existing, password-less, waiting for a reset link. Login runs `dummyVerify`
  for it.
- **A password change clears every recovery code.** A code outlives the session
  that minted it and on its own sets a new password, so one harvested earlier
  survived the victim's only remedy. Regenerating a set costs the current
  password, like every other credential change. `/recover` re-issues, so
  spending your last resort does not leave you with none.
- **A username collides with USERNAMES.** `findByLogin` searches the email
  column too, so a row whose email was a bare word denied that word to a real
  colleague. Addresses are format-checked on the way in, and the collision check
  uses `usernameInUse`, which handles rows planted before the check existed.

### Email is optional and must stay so

`server/platform/mail.ts` is off by default and unlocks exactly one thing: self-service
reset. **No CV content is ever emailed.** Addresses are **rejected, never
sanitised** — a CR or LF injects a header, and `String.trim()` silently removes
exactly those two characters, which is how an injected address once came out
looking valid. Same rule as `server/persistence/resumeId.ts`.

### Identity without accounts

The desktop build has no accounts but does have an identity (Settings:
username, display name, email). It stamps `saved_by` and travels with an
exported resume as `ResumeBackupEntry.author`.

`author` is **descriptive, never authorising**. A file cannot prove who wrote
it, so an import assigns nothing from it — the importer owns what they import,
and an owner corrects it afterwards via `POST /api/resumes/:id/owner`. That
route is what makes the import rule safe to keep.

---

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §11, Operations

```
npm run dev            # client (Vite, 5173) + server (Express, 3001)
npm run build          # production build to dist/      npm start   # production server
npm test               # vitest run                     npm run test:e2e  # build + Playwright
npm run typecheck      # client + server + shared + tests
npm run lint           # eslint (CI gate)
npm run check:text     # raw control characters anywhere git tracks
npm run check:arch     # the architecture map + every path and § in the agent docs
npm run check:bundle   # initial-payload budget (needs a build first)
npm run check:env      # every env variable server/ reads is in .env.example
npm run verify         # every gate above, in CI order, the suite under coverage
npm run clean          # every generated folder, Stryker sandboxes included
npm run test:coverage  # coverage ratchet
npm run test:mutation  # Stryker, pre-release audit (flags after --)
npm run desktop        # build client + run the desktop launcher from source
npm run build:desktop  # the portable release/ folder
npm run gen:icons      # section-icon SVGs       npm run gen:taxonomy  # skill-taxonomy JSON
```

**Verifying a change:** `npm run verify` (lint → check:text → check:arch → check:env →
typecheck → test:coverage → build → check:bundle), then click through the affected UI. Before committing anything touching
HTML/string templating, the server, auth, persistence, imports or exports, run the
security skill (`.claude/skills/security-review.md`).

- Copy `.env.example` to `.env`. An injected `PORT` is the CLIENT's port; move the API
  with `RESUME_SERVER_PORT`, never `PORT` (`scripts/dev-server.mjs`).
- `data/resume.db` is gitignored, WAL and foreign keys on (snapshot CASCADE needs them);
  a file DB is chmodded `0600`, `data/` `0700` (no-op on Windows).
- Every response carries CSP and the security headers (`server/app.ts`); fonts and
  scripts are `'self'`. The auth-gated API has a failure-counting rate limiter
  (`RESUME_RATE_LIMIT_MAX`, `RESUME_RATE_LIMIT_WINDOW_MS`), keyed by user for a signed-in
  request and by IP otherwise. `RESUME_API_TOKEN` protects a
  deployed instance without accounts; empty disables it (fine for local dev only). A
  production server runs open only with `RESUME_REQUIRE_ACCOUNTS=0`, and then on loopback
  unless `RESUME_HOST` says otherwise. `RESUME_SESSION_IDLE_DAYS` (30; `0` = never) ends
  an unused sign-in.
- Translation is optional and not part of `npm run dev` (`npm run dev:translate`).
- CVpartner project skills may have proficiency 0 throughout; don't assume non-zero.

**Do not change without good reason:** the dual-view pattern (§5), the shared registry
design, the CVpartner locale detection, the `loadStore`/`replaceData` split (§7), the
lazy export chunks.

### CLAUDE.md §16, Accounts and authorization

Read **`.claude/architecture/accounts-and-authorization.md`** before touching
`server/auth/`, the query layer in `server/persistence/db.ts`, or any route returning
resume data.

- **Auth mode is derived from state, never declared**: open / token / accounts / setup.
  The desktop build is `open` and must stay so. **A production server starts in `setup`**
  (accounts required unless `RESUME_REQUIRE_ACCOUNTS=0`); an open SERVER refuses settings
  writes (`notOnOpenServer`) and listens on loopback. Owner-only routes use `ownerOnly`.
- **The accounts store is per app**: `createApp` builds its own auth from its own
  database, and `authMode(accounts)` takes the store it is asked about. Never reintroduce a
  module-level one.
- **`server/auth/access.ts` is the ONE place that decides read/write.** Every `ResumeDb`
  method takes a `Viewer`; a row that exists but is not visible answers like a missing
  one (404, never 403). `tests/server/scoping.test.ts` is the matrix: never weaken it.
- Four reset triggers, **one redemption** (`POST /api/users/reset`), which ends every session.
- `/forgot` answers identically in every case and has its own success-counting limiter.
- The `Secure` cookie flag follows the CONNECTION (`server/auth/cookies.ts`), never `NODE_ENV`.
- scrypt is async-only; the bootstrap check and insert share one transaction; a locked
  hash costs what a real one does; a password change clears recovery codes.
- Mail is optional; addresses are rejected, not sanitised; no CV content is ever
  emailed. `author` on an import is descriptive, never authorising.
