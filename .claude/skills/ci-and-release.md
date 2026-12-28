---
name: ci-and-release
description: How Resume Studio's GitHub Actions CI and release pipeline actually work, and how to triage a failing check. Use when a CI job (verify/e2e/desktop/webhost/depcheck) is red, when a `v*` release build fails or ships wrong artifacts, when cutting a release, or when touching .github/workflows/ci.yml or release.yml. Encodes the real failure modes these workflows were built to prevent (version drift, split releases, missing update sidecars, the SQLite runtime requirement).
---

# CI & release pipeline

Two workflows, one app (`codeql.yml` and `secrets.yml` only scan: CodeQL and
gitleaks). Read this before changing `.github/workflows/*` or when
a check is red. Pairs with CLAUDE.md §11 (verifying changes) and §14 (desktop
build & release invariants), and the `software-testing` skill (the local gate).

## 1. What runs, and where the same check runs locally

`ci.yml` (on every push to `main`/`master`, every PR, and as a reusable
workflow called by `release.yml`) has these jobs:

| Job | Steps | Local equivalent |
|---|---|---|
| **verify** | `npm ci` → `lint` → `check:text` → `check:arch` → `typecheck` → `check:env` → `test:coverage` → `build` → `check:bundle` | the §11 gate, in order (`npm test` is the same suite, uninstrumented) |
| **e2e** (one job per engine: chromium, firefox, webkit) | build → `playwright install --with-deps <engine>` → `playwright test --project=<engine>` | `npm run test:e2e` |
| **desktop** (ubuntu, windows) | `npm run build:desktop` → `node scripts/smoke-desktop.mjs` | the same two commands |
| **webhost** | `build:webhost` → `smoke-webhost.mjs` → `docker build` | the same |
| **depcheck** (advisory, `continue-on-error`) | `npx depcheck@1.4.7` | `npx depcheck@1.4.7` |

The suite runs ONCE per push, in `verify`, instrumented — the coverage ratchet
is enforced by that same run. Do not add a second job that re-runs it.

**Triage order = the gate order** (each catches what the previous misses):
lint → check:text → check:arch → typecheck → check:env → test → build →
check:bundle → e2e / desktop / webhost.
Reproduce locally with the *same* command the job ran before touching anything —
CI failures here are almost always real, not
environmental (the harness noise in `software-testing` §6 is about *local* runs).

- **verify red** → run `npm run typecheck` (covers all four projects: client,
  server, shared, tests), then `npm test`, then `npm run build`. The build catches what
  `tsc` can't: missing third-party exports, broken dynamic imports, lazy-chunk
  regressions (see the `export-pipeline` skill — `exporter`/`pdfmake` must stay
  split chunks).
- **check:env red** → the server reads an environment variable that
  `.env.example` does not mention. Document it there (operators copy that file);
  only a variable no operator ever sets (written by the launcher, the build or
  the platform) goes in `INTERNAL` in `scripts/check-env-names.mjs`, with why.
- **desktop red** → the launcher bundle did not build, or did not start with
  its own Node binary. The script prints the process output and the log file;
  a missing module in `launcher.cjs` is a server import esbuild cannot bundle
  to CJS, a missing `systray2` dependency fails the build itself.
- **check:arch red** → the cheapest failure on the list, and never ambiguous:
  you added a module and `.claude/architecture/architecture-map.md` does not name
  it under its folder (CLAUDE.md §3), or a doc names a path or § that does not
  exist. The output says which file and where it belongs. Add the line rather than
  reaching for an exception — the check is worth having only because the map has
  none.
- **e2e red** → the job boots the REAL prod server and runs BOTH suites in
  `e2e/` on all three engines: `smoke.spec.ts` (create → edit/auto-save/reload →
  view preview → unknown-id bounce) and `a11y.spec.ts` (axe with real layout,
  plus keyboard-only journeys). The job name says "smoke" but the command is a
  bare `npx playwright test`, so an accessibility regression reports here too —
  check which spec failed before assuming a functional break. Failure artifacts:
  the job uploads `test-results/` as
  `playwright-traces-<engine>` on failure (7-day retention) — open the trace before
  guessing. Keep this suite thin (happy paths only); a flaky assertion here is
  usually a missing readiness wait, not a product bug (`software-testing` §5).
  Which engines fail is itself the diagnosis: **all three** is a product bug,
  **firefox only, locally, on Windows** is the browsers-path trap documented in
  `playwright.config.ts` (not the app).
- **depcheck red does NOT block merge** — it's advisory (`continue-on-error`,
  `|| true`), surfaced in the job summary. It flags unused deps + phantom
  (undeclared) imports. Act on real findings; never "fix" CI by making it
  blocking. It's the cheap guardrail chosen instead of migrating npm→pnpm.

Node is pinned to **24** across all jobs, and it is a hard requirement rather
than a preference: storage is `node:sqlite`, which Node 22 and below gate behind
`--experimental-sqlite`. The desktop build bundles whatever Node it runs on, so
`build-desktop.mjs` probes `process.execPath` for a usable `node:sqlite` and
hard-fails instead of shipping a release that dies on first save.

**Workflow-level hardening (don't regress):** `ci.yml` runs with
`permissions: contents: read` (least privilege — CI never writes), a
`concurrency` group that supersedes redundant **PR** runs but never cancels an
in-flight run on `main`, and a `timeout-minutes` on every job so a hang can't
burn the 6-hour default. `release.yml` sets `permissions: {}` at the top and
grants per job: `contents: read` everywhere, `packages: write` on `image` and
`publish` (which moves the image's `:latest`), and `contents: write` on
`publish` alone. If you add a job, give it a
`timeout-minutes` and its own `permissions`.

**Actions are SHA-pinned (supply-chain hardening) — keep them that way.** Every
`uses:` in both workflows points at a full **commit SHA** with a trailing
`# vX` comment, not a floating tag. A moved tag can't silently swap the code
that runs in CI or builds the release artifacts users auto-update from.  The
release publishes with the `gh` CLI on the runner, so no third-party action
touches the release or the signing key. When adding an
action, resolve its SHA (`gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`)
and pin to that, `# <version>`. **`.github/dependabot.yml`** (github-actions
ecosystem only, weekly, grouped into one PR) is what keeps these pins current —
without it, SHA pins rot silently. Don't replace a SHA pin with a bare tag to
"simplify"; that's the regression this closes.

## 2. The release pipeline (`release.yml`, on `v*` tags)

```
preflight ─┐
ci ────────┼─> build (×4 OS) ─┐
           ├─> webhost ───────┼─> sign ─┐
           └─> image ─────────┴─────────┴─> publish
```

- **Nothing is public until `publish`**, which needs `preflight`, `ci` and `sign`
  to succeed and every build to have FINISHED. **The platforms that built are
  released; a failed one is added by "Re-run failed jobs"** (the owner's decision,
  December 2026). `scripts/check-release-assets.mjs` verifies each platform whole
  (`--dir`), lists what the release does not hold whole (`--upload`), checks the
  result (`--names`) and names what is missing in the notes (`--missing-note`).
  A new release goes through a **draft**, then `--latest` and the image's
  `:latest`; a published one only gains files, and neither `latest` moves back. Drafts are invisible to `releases/latest` and to
  the updater's fallback search (`findFallback` skips `draft`), so an
  installed copy cannot see a half-built release.
- **The suite runs once**, as `ci` (a `workflow_call` of `ci.yml`). The OS
  build jobs do not re-run it; that is what timed out on the Intel Mac runner in
  1.3.3. Each build job instead starts the bundle it built
  (`smoke-desktop.mjs`) before handing it on as an artifact.
- **The signing key reaches one job.** `sign` runs in the `release`
  environment, sparse-checks out only `scripts/sign-release.mjs` and
  `server/update/releaseSignature.ts`, runs no `npm ci`, and uploads only
  `.sig` files. Build jobs hold `contents: read` and no secret.
- **The image is pushed only after it starts** (`scripts/smoke-image.sh`), and
  only as `:<version>`; `:latest` moves in `publish`.
- **Version = the git tag**, checked once in `preflight` against
  `package.json` AND `package-lock.json`; baked into the builds via
  `RESUME_APP_VERSION`. `RESUME_BUILD_CHANNEL=release` is declared in the build
  jobs and nowhere else.
- **CHANGELOG section required**: `scripts/release-notes.mjs` fails preflight
  when CHANGELOG.md has no `## X.Y.Z ` section.
- **Asset families** (the header comment in release.yml and
  `check-release-assets.mjs` are the list — keep both accurate): human
  downloads `ResumeStudio-<os>…` (stable names, docs link them); updater
  archives `resume-studio-<os>-<arch>.tar.gz` (must match
  `releases.ts → assetNameFor`; `tests/server/releaseScripts.test.ts` pins it);
  their `.sha256` (updater fails closed without it) and `.sha256.sig`; the
  web-host zip with both sidecars.

## 3. Cutting a release (checklist)

1. Bump **`package.json` AND `package-lock.json`** to `X.Y.Z`, write the
   CHANGELOG section, commit. (Version numbers are the owner's call — default to
   a patch bump; don't volunteer semver advice.)
2. Green `main` first — the release re-runs CI, but a red main just fails it.
3. `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. Watch the run: `gh run watch` / `gh run list --workflow=release.yml`. With a
   required reviewer on the `release` environment it waits at `sign`.
5. A failed job → **Re-run failed jobs**. Never delete and re-push the tag.
6. A bad release that already published → RELEASING.md "Pulling a bad
   release" (mark it pre-release, roll forward with the next patch).

## 4. Common release failures → cause

- **preflight: "Tag vX does not match package.json / package-lock.json"** →
  tagged before bumping. Nothing was built or published: fix, commit, and tag
  the corrected commit (the bad tag can be deleted — nothing references it yet).
- **preflight: "CHANGELOG.md has no section"** → same: write it, commit, re-tag.
- **A build or smoke job red** → re-run failed jobs if it is a flake (the Intel
  Mac runner is the usual one); otherwise fix on main and cut the next patch.
  The other platforms are already released; the re-run adds this one.
- **"The job was not acquired by Runner"** → GitHub had no machine (Apple Silicon,
  1.3.9). Not our fault: re-run later, within the seven days artifacts are kept.
- **publish: "is incomplete, missing from assets"** → a build job's artifact lacked a file;
  `check-release-assets.mjs` names it. Never bypass the check: a release
  without an updater archive strands every install on that platform.
- **sign: "RESUME_RELEASE_SIGNING_KEY is not set" / "does not match any public
  key"** → the `release` environment's secret is missing or wrong. Never "fix" it
  by removing the signing step: every installed copy would refuse the release.
- **Desktop build hard-fails on `node:sqlite`** → the runner dropped below Node
  24. Keep `node-version: '24'` everywhere.

## 5. Reference

- `.github/workflows/ci.yml`, `.github/workflows/release.yml` — the header
  comments there are load-bearing; update them when you change behaviour.
- CLAUDE.md §14 — the update invariants (server/update/ + the two installers) the release pipeline serves.
- `scripts/build-desktop.mjs` — emits the updater asset + sidecar, and
  THIRD-PARTY-NOTICES.txt (`scripts/third-party-notices.mjs`).
- RELEASING.md — the human procedure, the `release` environment setup, and
  pulling a bad release.
- For docs-grounded GitHub Actions *syntax* questions (not this repo's
  triage), use the `github-actions-docs` skill.
