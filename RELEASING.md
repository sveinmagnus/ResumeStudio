# Releasing

Cutting a release is a CHANGELOG section and four commands. Everything else
here is the checking that happens before them, and it exists because the
release path has already gone wrong in five distinct ways (listed at the end) —
each of which is now guarded, and each of which is worth understanding before
you trust the guard.

## The one-minute version

First add the release's `## X.Y.Z — date` section to
[CHANGELOG.md](./CHANGELOG.md): the release fails in its first minute without
it. Then bump the version:

```bash
npm version patch --no-git-tag-version
```

Then commit the CHANGELOG, `package.json` and `package-lock.json`, tag, and
push the tag:

```bash
git commit -am "chore(release): 1.0.1"
```

```powershell
git tag v1.0.1
```

```powershell
git push origin main --tags
```

The tag triggers `.github/workflows/release.yml`. Nothing becomes public until
the checks (1 and 2) pass and every build has finished; then **each platform that
built is released**, and one that did not is added later:

1. **preflight** — the tag matches `package.json` and `package-lock.json`, and
   CHANGELOG.md has a section for the version. Fails in the first minute.
2. **ci** — the whole CI workflow, called as a reusable workflow: lint,
   typecheck, the suite with the coverage ratchet, build, bundle budget,
   Playwright on three engines, the desktop and web-host smoke tests. The suite
   runs once, here, never in the OS build jobs.
3. **build** (Windows, macOS Apple Silicon, macOS Intel, Linux) and **webhost**
   — build, start the bundle (`scripts/smoke-desktop.mjs` /
   `smoke-webhost.mjs`), package, hand the files on as workflow artifacts. No
   secret, `contents: read`.
4. **image** — build the container, start it and check it answers
   (`scripts/smoke-image.sh`), push `:<version>` only.
5. **sign** — the one job that reads `RESUME_RELEASE_SIGNING_KEY`. No `npm ci`;
   it runs in the `release` environment.
6. **publish** — gathers what was built, verifies each platform whole, checksums
   and signatures included (`scripts/check-release-assets.mjs`; a full release is
   19 files), creates the release as a **draft**, uploads, checks the asset list
   again, names any platform still missing in the notes, then publishes it and
   moves the image's `:latest`.

**When a job fails, use "Re-run failed jobs" on that run. Never delete and
re-push the tag.** The run is red but the other platforms are out. The re-run
builds the missing one, picks up the finished jobs' artifacts (kept seven days,
so re-run within the week) and adds it to the published release, updating the
notes. It never replaces a platform that is already attached, and never takes
"latest" back from a newer release. Re-tagging is what produced two releases for
v0.8.0.

**While a platform is missing**, its installed copies are offered the newest
version that has their build, or told there is none yet; the direct download link
for it (`releases/latest/download/…`) answers 404. So do re-run it. A job GitHub
has no machine for is given up after about 15 minutes, which is how long the
other platforms wait for it.

**The version number is your call.** Default to a patch bump unless you decide
otherwise.

---

## Before you tag

### 1. The gates CI runs

The release runs the CI workflow itself, so main being green is the real
precondition. Locally, one command runs the same gates in CI's order (lint,
check:text, check:arch, check:env, typecheck, the suite under coverage, build, bundle
budget):

```powershell
npm run verify
```

`check:text` catches raw control characters anywhere git tracks — including
Markdown, which ESLint does not cover; `check:arch` a module missing from the
architecture map or a doc path that no longer exists; `check:env` an
environment variable the server reads that `.env.example` does not document.
CI also builds and starts the desktop bundle on Windows and Linux
(`npm run build:desktop`, then `node scripts/smoke-desktop.mjs`) and runs
Playwright on three engines (`npm run test:e2e` locally).

### 2. The gate CI does *not* run

```powershell
npm run test:mutation
```

A pre-release audit, deliberately kept out of the per-commit path. It reports
which assertions are missing rather than pass/fail — read it, don't just run
it. (On Windows, Firefox may fail to launch locally under `npm run test:e2e`;
that is an OS-level spawn block, not a test failure. CI runs all three engines
on Linux.)

```bash
npm audit
```

Should report zero. A high-severity advisory in a *production* dependency
blocks a release; a dev-only one is a judgement call.

### 3. The things no gate can check

- **Open an exported `.docx` in Word.** `tests/exportIntegrity.test.ts` proves
  the package is structurally valid OOXML — well-formed parts, no dangling
  relationships, every content type declared — which is what makes Word offer
  to "recover" a file. It cannot tell you the document *looks* right. Check one
  in Word, one in LibreOffice, and a PDF in a real reader.
- **The upgrade actually working.** See below; this is the big one.
- **A visual pass** over an editor page and a view preview.

### 4. Version bookkeeping

- `package.json` **and** `package-lock.json` must both carry the new version.
  The release workflow hard-fails if either disagrees with the tag.
- Add the release to [CHANGELOG.md](./CHANGELOG.md) as a `## X.Y.Z — date`
  section, before tagging: the workflow copies that section into the GitHub
  release notes, which is what the app's **Release notes** link opens and what
  the in-app update notice quotes (cut at a heading or paragraph past 2,000
  characters, `server/update/releases.ts → trimNotes`). **With no section the
  release fails in preflight** — write it, commit, then tag.
- **Bring every document up to the release**, in the same commit as the
  CHANGELOG section. Walk the release's CHANGELOG entries and check each one
  against: [README.md](./README.md); the Pages site in `docs/` (`index.md`,
  `features.md`, `how-to.md`, `download.md`); [DESKTOP.md](./DESKTOP.md),
  [DEPLOYING.md](./DEPLOYING.md) and [WEBHOSTING.md](./WEBHOSTING.md);
  [PRIVACY.md](./PRIVACY.md) and [SECURITY.md](./SECURITY.md); `.env.example`
  for any new variable; and the internal docs `knowledge.yaml` indexes
  (CLAUDE.md, `.claude/feature-map.md`, the architecture and skill docs). A
  shipped plan in `plans/` is deleted, with every reference to it. After the
  release is published, check the repository's description and topics still
  describe the app. No gate reads prose, so a stale page only shows when a
  user follows it.
- If dependencies changed, re-check [THIRD-PARTY-LICENSES.md](./THIRD-PARTY-LICENSES.md)
  (the command to re-read them is at the bottom of that file). The per-package
  licence texts are generated into each bundle's `THIRD-PARTY-NOTICES.txt` at
  build time; nothing to maintain by hand there.

### 5. The signing environment (once per repository)

The `sign` job runs in a GitHub environment named `release`. Create it under
**Settings → Environments** and:

- add `RESUME_RELEASE_SIGNING_KEY` there as an **environment secret**, then
  delete the repository-level secret of the same name, so no other job or
  workflow can reference it;
- under **Deployment branches and tags**, allow tags matching `v*` only;
- optionally add yourself as a **required reviewer**: every release then waits
  for one click before anything is signed, which is the last point where a
  release built from a compromised dependency can be stopped.

Without the environment configured the workflow still runs (GitHub creates an
unprotected one on first use), and the build jobs still never see the key —
they do not reference it — but the approval and the tag rule are what make the
key unreachable from anywhere but a tagged release.

---

## Rehearse the upgrade — the step worth more than the rest

**Auto-update is the only failure that cannot be fixed by shipping a fix**,
because the fix would ship through the mechanism that is broken. Every install
in the field would have to be replaced by hand.

What CI covers now: every push builds the desktop bundle on Windows and Linux
and starts it with its own Node binary (`scripts/smoke-desktop.mjs`), and every
release does the same on all four targets before anything is published — so a
launcher that no longer bundles, or a vendored dependency gone missing, stops
the release instead of reaching users. `tests/server/updater.test.ts` covers the
decision logic, and the swap scripts are checked as text.

What CI still cannot exercise is the swap itself: a detached script that waits
on the running process's PID, replaces files that process holds open
(`node.exe` on Windows), and relaunches windowless via `wscript.exe`. Automating
it needs three things the workflow does not have, which is why it remains the
manual step below:

- **An older build to update from.** The rehearsal that matters is the
  published version updating to the new one, since the swap script that runs is
  generated by the OLD build. CI would have to download the previous release and
  run it, spawned from node as the app spawns it (a PowerShell-launched run hid
  the 1.2.14–1.3.0 failure).
- **A signed archive before publishing.** The updater refuses an unsigned
  archive, and only the `sign` job holds the key; a test key would mean
  rehearsing with `RESUME_UPDATE_PUBLIC_KEY` set, which is not the path users take.
- **A release feed it may fetch from.** The updater only downloads from GitHub
  hosts (`isAllowedHost`), so it cannot be pointed at the draft's local files.

So before a release that matters — certainly before a major one:

1. Install the **currently published** build on a real machine, per OS.
2. Push the new tag. If the `release` environment has a required reviewer,
   the run waits at `sign` — approve it.
3. In the installed old build: tray → **Check for updates** → install.
4. Confirm it restarts, reports the new version, and the data directory
   survived. If it does not, pull the release (below) before more installs take it.

If you only do this on one OS, do it on Windows: it is the platform with the
file-locking problem, the visible PowerShell swap window and the `wscript.exe`
relaunch that once opened a text editor instead of the app.

## After the release

- The asset set is checked by the workflow before it publishes — four human
  archives, and five update archives (four `.tar.gz` and the web-host zip) each
  with its `.sha256` and `.sha256.sig`: 19 files. Every platform in a release
  is whole; one that is missing is named at the end of the notes and in a
  warning on the run: re-run its job. The
  list lives in `scripts/check-release-assets.mjs`; when macOS Intel runners
  disappear (Fall 2027), drop both Intel names there with the job.
- The first time an image is published GitHub may make the package private; set
  it to public under the package's settings, or every `docker pull` in
  WEBHOSTING.md fails.
- Download one archive and launch it.
- Confirm the build reports `v<version>`, not `Dev-<commit>`. If it says
  `Dev-…`, the workflow did not declare the release channel and the artifact is
  mislabelled.

---

## Pulling a bad release

**The desktop policy is roll forward.** A desktop install updates only to a
HIGHER version than it runs (`server/update/runtime.ts`, `releases.ts →
checkForUpdate`) and has no "go back" — the previous version's files are gone
once the swap finishes. So a bad release is never undone on the machines that
took it; it is superseded by the next version. Only the web-host package can go
back (Settings → Version → **Go back to v…**).

What to do, in order:

1. **Stop new installs taking it.** On the release page: **Edit → Set as a
   pre-release** (and untick "latest"). `releases/latest` then answers with the
   previous release, which every install already has, so nothing more updates;
   the fallback search skips pre-releases too. Do NOT delete the release or the
   tag: an install mid-download loses its archive, the version number cannot be
   reused (re-tagging is forbidden), and the installs that took it still need a
   higher number to move on.
2. **Move the container's `:latest` back**, so a fresh `docker pull` gets the
   good version:

   ```bash
   docker buildx imagetools create -t ghcr.io/sveinmagnus/resumestudio:latest ghcr.io/sveinmagnus/resumestudio:<previous>
   ```

3. **Ship the next patch version** — the fix, or a plain revert of the bad
   change — through the normal release. It becomes `latest` and every install,
   including those on the bad version, updates to it.
4. **Tell hosted owners** they can go back from Settings → Version until the
   patch ships; instances with automatic installs on stop picking it up as soon
   as step 1 is done.

A release that never published needs none of this: the draft stays a draft.
Delete the draft, fix, bump the version, tag again.

---

## Failures this process has already had

Kept because each one looked impossible until it happened.

- **Two releases for one tag.** Three matrix jobs each "created the release if
  absent" — a check-then-act race. v0.8.0 published with no macOS download.
  Fixed by creating the release once, before the matrix; now it is created only
  in the final `publish` job.
- **A public release missing a platform.** The release was created public
  before the builds ran, so a failed OS job left it public and incomplete:
  1.3.2 failed on the Intel Mac job after three archives and the image were
  public, and 1.3.3 shipped with no Intel Mac updater archive after that job
  timed out in the test suite. Fixed by running the suite once, building without
  it, and publishing a draft only after its assets are verified.
- **One platform holding back the rest.** The rule after that was "complete or not
  at all", and 1.3.9 stayed unpublished because GitHub had no Apple Silicon
  runner, twice, with every other build finished. Its tag exists, but there is
  no release to download for it; 1.3.10 carries its changes. The unit is now
  the platform: whole or absent, and added later.
- **A stale version baked into artifacts.** `package.json` was not bumped with
  the tag, so builds self-reported an old version and every client sat in a
  perpetual "update available" loop. Fixed by deriving the version from the tag
  and hard-failing on a mismatch.
- **`npm ci` failing before any gate ran.** A lockfile regenerated with
  `--legacy-peer-deps` wrote peer conflicts that `npm ci` then rejected. Never
  regenerate the lockfile with `--legacy-peer-deps` or `--force`.
