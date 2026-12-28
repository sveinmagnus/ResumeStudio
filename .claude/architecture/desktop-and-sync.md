<!-- Moved out of CLAUDE.md §14 so it loads only when the work needs it. CLAUDE.md §14 keeps the summary. -->

# Desktop build & cross-computer sync

Full end-user + build docs in **`DESKTOP.md`**. Load-bearing invariants for working here:

- **Two server entries, one app.** `server/index.ts` (VPS/dev, `tsx`) and `server/desktop/launcher.ts` (desktop) both call `createApp()`. Don't fork app logic per entry — differences are env/wiring only.
- **The launcher is bundled to CJS** (esbuild; only `systray2` is external — there is no native addon left to keep out). So **launcher code must not use `import.meta`/`__dirname`** — it uses env + `process.cwd()`. `app.ts`/`db.ts` guard `import.meta.url` (`import.meta.url ? … : process.cwd()`) because esbuild emits `""` for it; don't "simplify" that back or the bundle crashes at boot.
- **The local address is a NAME, and the guard knows two kinds** (`server/platform/localHost.ts`).
  `resumestudio.localhost` needs no setup — RFC 6761 reserves the whole
  `.localhost` TLD for loopback, browsers resolve it internally, and it is not
  delegated in the DNS root, so `app.ts`'s rebinding guard accepts **any**
  `.localhost` name unconditionally. **It is also the DEFAULT**
  (`DEFAULT_SETTINGS.local_hostname`): the launcher opens the name on every OS
  with zero configuration, and an ABSENT `local_hostname` key coerces to it —
  that absence was exactly why an upgraded install kept opening `127.0.0.1`. An
  explicitly stored `''` remains the Address tab's "Use the IP address" opt-out
  and is preserved. `resumestudio.local` needs a hosts-file
  line, so it is accepted only when the user configured it
  (`RESUME_LOCAL_HOSTNAME`). Names are constrained to those two suffixes: an
  arbitrary one written into a hosts file could shadow a real site on the user's
  machine. The hosts rewrite is a PURE text transform over a delimited managed
  block (nothing outside it is ever touched) plus a per-platform elevated COPY
  of a staged temp file (`elevatedHostsCommand`) — no user-supplied text ever
  reaches a command line, the privileged side runs no script from disk (inline
  `-EncodedCommand` on Windows; argv into `osascript`/`pkexec sh` elsewhere) and
  installs only bytes that still hash to what was staged, and
  success is confirmed by re-reading the file, never by a helper's exit code
  (a cancelled prompt exits 0). Port preference is **80, then 1923**, because
  a developer machine running IIS is the normal case; an explicitly pinned port
  is the only candidate tried. The launcher only opens a configured name after
  `resolvesToLoopback()` confirms it reaches this machine — otherwise a removed
  hosts entry would present as "the app won't start".
- **Paths come from `server/platform/config.ts → resolvePaths`, and nowhere else** (pure). It is the ONE resolver: the launcher, db.ts's default database, settings.ts, the web-host updater and the server's corrupt-database message all ask it — a second resolver in db.ts once disagreed with it, so that message could name a file that did not exist. The database default differs by build and that difference is deliberate: desktop (`RESUME_DESKTOP`, which the launcher sets FIRST) → `<dataDir>/resume.db`; web-host → `RESUME_DB_PATH` derived from `RESUME_DATA_DIR` in `webhostEnv.ts`; a server from a checkout → `<checkout>/data/resume.db` whatever `RESUME_DATA_DIR` says, so a deployment that set it for settings never finds its database moved. The launcher then pins `RESUME_DATA_DIR` + `RESUME_DB_PATH` + `RESUME_CLIENT_DIR` before `createApp()`. **Data dir** is per-user OS-standard (`%APPDATA%\ResumeStudio`, `~/Library/Application Support/ResumeStudio`, `~/.local/share/resume-studio`), overridable via `RESUME_DATA_DIR` — matches Electron's `app.getPath('userData')`.
- **The desktop log carries the whole server, and a person can send it.** The launcher tees `console.log/info/warn/error` into `resume-studio.log` (a windowless launch has no console, so the server's own reports — a failed request, a resume skipped in the sync dump — used to go nowhere). `server/platform/diagnostics.ts` keeps the latest sync / update / server failure in memory; Settings → Version → **Copy diagnostics** (`GET /api/diagnostics`, owner-only, no resume content) assembles them with the paths, the version and the log tail. `/api/health` does one indexed read, so it answers 503 when the database does not.
- **Sync model = ONE FILE PER RESUME, NOT the live DB in the cloud folder.** `RESUME_BACKUP_DIR` holds `<slug>__<resume-id>.json` per resume (`resumestudio-resume/v1`), plus `resume-studio-registry.json` (`resumestudio-registry/v1`) and `resume-studio-deleted-resumes.json` (`resumestudio-tombstones/v1`), each written atomically — see `server/sync/backupFiles.ts`. **One file per person because erasure has to be actionable per person:** a resume is one identified individual's data, and with a monolith "remove this person from the backups" meant rewriting a file containing everybody else. Merge is **newest-wins per resume by `saved_at`, union** (`db.restoreResumes`, `merge` mode). Live SQLite in a sync folder is intentionally avoided (corruption); `RESUME_DB_JOURNAL=TRUNCATE` is the documented escape hatch.
- **Identity is the id INSIDE the file; the filename is a hint.** `scanBackupDir` keys on `resume.id`, so two machines converge on one resume even mid-rename, and `writeResumeFiles` deletes the stale-named file afterwards. The slug is ASCII-folded (Nordic letters transliterated, combining marks stripped) so Windows/macOS/Linux derive byte-identical names from the same resume. A write pass **never deletes a file for an id it doesn't hold** — another machine may have just published a resume this one hasn't merged, and treating "not in my DB" as "delete" would make two machines erase each other's new work every round.
- **Every inbound path merges by id.** `POST /api/backup/import` (zip, single resume file, or legacy combined JSON) shares `restoreResumes` with folder sync. This fixes a real duplication bug: dropping the sync file on the picker — the obvious way to set up a second computer — used to run each resume through `createResume`, minting a NEW id per import, which then synced back and duplicated machine one. `isMergeableBackupFormat` (client) is the router; `resumestudio/v1` deliberately does NOT match, because that download carries no identity and legitimately creates a new resume.
- **Deletion propagates via tombstones, and the DB remembers them.** Every `deleteResume` writes `{id, deleted_at}` to the `resume_tombstones` table in the same transaction; `DELETE /api/resumes/:id` also calls `recordDeletion` (removes the resume's file(s), appends to `resume-studio-deleted-resumes.json`) — **id and timestamp only**, so the record that propagates an erasure is not itself personal data. The DB copy is what makes an erasure survive a folder that was offline at delete time: the sync merges (`pullFromFolder`, `honourTombstones`) skip any copy saved at or before a known deletion, folder tombstones are recorded into the DB as they are read, and the next write pass publishes the union and removes the stale file. A MANUAL import ignores DB tombstones (choosing the file is the decision) and clears the one it overrides. `applyTombstoneRules` treats a delete as just another timestamped change: a copy saved AFTER the deletion is a revival and is kept. Erasure runs AFTER the merge so a stale file can't resurrect the resume, and a pending tombstone is checked against the LOCAL row's `saved_at` (a resume edited here but not yet published has no file arguing for it). Tombstones expire after `TOMBSTONE_TTL_MS` (1 year).
- **Registries are carried twice, on purpose.** `resume-studio-registry.json` syncs the whole instance registry, AND each resume file embeds the canonical entries that resume references in full (id, kind, localized name, extra) — so a single file lifted out of the folder can recreate the registry it depends on in a fresh instance. `db.mergeRegistry` unions by key (newest-wins by `updated_at`, keeps the existing id, never deletes); a dangling `canonical_id` degrades to per-resume display, fixable by re-publishing.
- **The write pass writes only what differs, and never over newer or unread work** (`writeResumeFiles`). It compares each file's embedded `saved_at` + sort timestamp (`scan.fileStamps`): equal → untouched (no fresh mtime for a cloud client to mistake for a newer edit); a file for that id holding a NEWER copy, or a target that would not read, → nothing written or removed for that id (`deferred`, and the scheduler keeps its gate open to retry). The registry and tombstone files are rewritten only when their content differs. **Pull before push:** `reconfigureBackup` merges the folder before the scheduler's first tick, and the launcher's boot restore uses the same `pullFromFolder`. An unreadable file no longer blocks the merge of every other file; it only holds back erasures that tick and keeps the change gate open.
- **`saved_at` is stamped monotonically and clamped on the way in** (`server/persistence/stamps.ts`): a local save is `max(now, previous + 1 ms)`; an inbound stamp is canonicalised and taken as written within `MAX_FUTURE_SKEW_MS` (1 h) of this clock, clamped beyond it. Not clamped to now: that would stamp a local edit before the faster machine's copy it replaced.
- **Sync runs continuously, both directions (not just at launch).** `backupScheduler` polls the DB and writes edits OUT on `backup_interval_ms`, gated on `storeSignature` = resumes **+ registry** (`resume-studio-registry.json` is its own file now, so gating on resume `saved_at` alone would leave it stale); `backupWatcher` (fs.watch on the folder + a `folderFingerprint` poll backstop for cloud/network folders where events are unreliable) merges other machines' edits IN. The fingerprint covers every JSON file's name/size/mtime — one file's mtime would miss another machine ADDING a person, which touches nothing existing. This matters because the app is normally left running for days, so a launch-only boot restore would rarely re-read the folder. Both are owned by `backupRuntime` and started/stopped together by `reconfigureBackup`/`stopBackup`. **Feedback-loop guard:** before merging, the watcher compares the folder's `backupSignature` to the live DB's — our own scheduler write matches, so it's a no-op. The watcher merge bumps each affected resume's `version`, which the open editor's `version` poll notices → `RemoteUpdateNotice` (reload); half-written files mid-sync land in `scan.unreadable`, which holds the change gate back so the next tick retries (the readable files still merge).
- **The pre-split monolith is read, then retired.** `resume-studio-backup.json` (`resumestudio-store/v1`, `server/sync/backup.ts`) still parses through `reconcileSources`, so an existing folder upgrades with nothing lost; once every resume it held has its own file, `writeResumeFiles` deletes it. Leaving it would keep a file holding everyone's CV that per-person erasure can't touch.
- **`db.close()`** does `wal_checkpoint(TRUNCATE)` then close. Keep shutdown ordering: `tray.kill()` → `flushBackup()` → `closeDefaultDb()` → `server.close()`.
- **System-tray icon = the user's Quit affordance** (`desktop/tray.ts`, `systray2`). Tray Quit calls the same `shutdown()` — never add a "quit" control to the web UI. Gotchas: register `onClick`/`onError` only after `await systray.ready()`; the CJS↔ESM interop puts the `SysTray` constructor in different places under `tsx` vs the bundle (`tray.ts` resolves defensively). `systray2` is **external + vendored** in the build — its dependency closure is COMPUTED from the installed package.json files (`scripts/third-party-notices.mjs → packageClosure`), and the build hard-fails if it does not resolve, because a build without a tray is an app nobody can quit on a windowless launch. At runtime it stays best-effort (any failure → null, app keeps running).
- **Both bundles ship `THIRD-PARTY-NOTICES.txt`** — every npm package inlined into the client and server bundles with its own licence file, plus (desktop) the Node runtime's licence. Generated at build time from what is installed; esbuild's `legalComments: 'none'` stays, because the notices file is where those texts live now.
- **Three backup concepts, don't conflate:** `src/lib/sync/backup.ts` = per-resume client download, no identity, creates a copy (`resumestudio/v1`); `server/sync/backupFiles.ts` = the sync folder's per-resume files, identity-bearing (`resumestudio-resume/v1`); `server/sync/backupZip.ts` = the manual "Export all resumes" archive, which is just those same files zipped (`GET /api/backup/export`, `POST /api/backup/import`). `server/sync/backup.ts` is now only the LEGACY combined format's reader.
- **MACHINE-level settings are desktop-only; a hosted owner edits a named
  subset.** The launcher sets `RESUME_DESKTOP=1`; `settings.ts → isDesktop()`
  gates the full editable surface. `loadOrInitSettings()` seeds `settings.json`
  from env, then `applyToEnv()` pushes it back onto `process.env` so the
  lazily-env-reading translate/backup code picks up changes with no restart.
  Keep translate/backup reading **env**; route runtime changes through
  `applyToEnv` (+ `reconfigureBackup` for the stateful scheduler). A VPS never
  sets `RESUME_DESKTOP` → `/api/settings` reports `managed:false`, and PUT
  refuses anything outside `OWNER_EDITABLE_KEYS` (mail, the base URL, the
  operator's own identity). The sendmail PATH is not among them: it names the
  program the server runs, so on a server it comes from the environment only.
  Everything else — ports, the local hostname, the
  sync folder — is a property of the machine, and a web request that could move
  those is how an instance talks itself off the network.
  - **The file means something different on each.** On the desktop it is an
    authoritative SNAPSHOT of everything. On a server it is a **sparse OVERLAY**
    on the environment: it holds only the owner-editable keys actually saved,
    and only those are projected onto env at startup. Both halves are
    load-bearing and both were wrong. Presence must be read from the RAW parse,
    never from a `coerce`d object — coerce fills in every key, so
    `saved[key] !== undefined` is always true, and that dead guard projected
    every unsaved key's DEFAULT over the operator's real environment. And a
    save must accumulate into the file rather than merge into
    `loadSettings()`, which answers `DEFAULT_SETTINGS` when there is no file —
    so the first save wrote all 36 keys, handing the whole default set
    authority over the environment from then on. Live symptoms:
    `RESUME_APP_BASE_URL` cleared (invite and reset links became bare
    unopenable paths) and `MAIL_TRANSPORT` forced to `off` (mail stopped),
    silently.
- **Managed translate = the app drives Docker** (it doesn't bundle the engine). `translateDocker.ts` shells out argv-only; best-effort, never throws into the request path. After changing translate settings the client calls `resetTranslationAvailability()`. Keys are write-only over the API (`toView()` returns `*_set` booleans, never the value).
- **Updates live in `server/update/`; each build brings an `UpdateInstaller`.** `update/runtime.ts` owns the check, the state machine and the status, and installs only through the installer it was seeded with — it knows nothing about swap scripts or version folders. A new way of installing is a new installer, never a branch in the runtime. **Desktop = staged-swap, not Electron** (`desktop/installer.ts`): `update/releases.ts` finds the per-platform `.tar.gz` (host-allowlisted — SSRF guard), `update/verify.ts` downloads and verifies it, the installer extracts with system `tar` and validates the tree. To replace files a running process can't overwrite (esp. `node.exe` on Windows) it writes a detached per-OS swap script (`buildSwapScript`) that waits for our PID, mirrors the staged build over `RESUME_INSTALL_DIR`, relaunches, and self-deletes. Gated by `isUpdateSupported()` — a source checkout or a container reports `supported:false` and 403s. `RESUME_NO_UPDATE` disables; `RESUME_UPDATE_REPO` overrides. Keep `assetNameFor` in `update/releases.ts` in sync with its copies in `build-desktop.mjs` and `check-release-assets.mjs` (`tests/server/releaseScripts.test.ts` pins the checker's list; a build script that names an archive differently fails that check at publish).
- **Every update is SIGNED, not just checksummed.** The `.sha256` sidecar must carry an Ed25519 signature (`<asset>.sha256.sig`) by a key in `update/releaseSignature.ts → RELEASE_PUBLIC_KEYS`; verification runs over the sidecar's exact bytes before it is parsed, and `installBlocker` treats an unsigned release as uninstallable. CI signs with the `RESUME_RELEASE_SIGNING_KEY` secret and FAILS the release without it — an unsigned release would install nowhere. An env var may REPLACE the trusted keys (`RESUME_UPDATE_PUBLIC_KEY`, for a fork) but never switch verification off. **The signature does not say which version is inside**, so after extracting, `stageUpdate` reads the version the build baked into its launcher shim and refuses it unless it equals the advertised version and is newer than the running one (`stagedVersionProblem`): without that, someone who can publish a release but not sign could attach an OLD signed build to a new tag and roll every desktop back.
- **The web-host package updates itself; a server otherwise never does** (`server/webhost/webhostUpdate.ts`, WEBHOSTING.md §8). This reversed the old "a server must never rewrite its own files", so the conditions are narrow and each is checked in `selfUpdateBlocker`: started through the loader, not a container (`RESUME_IN_CONTAINER`, set in the Dockerfile), a SUPERVISOR that restarts it (Passenger/pm2 detected, anything else declared with `RESUME_SELF_UPDATE=1` — guessing wrong takes the site down), and a folder it can write (probed). It is an `UpdateInstaller` for the same `update/runtime.ts` (plus `autoInstall` and `rollback`), so status, progress and the tab's reload-on-new-version are shared with the desktop. Layout: `app.js` is a LOADER that is never replaced; each version lives in `versions/<v>/`; `current.json` switches atomically. A new version starts on TRIAL — the loader counts starts, the server confirms itself `CONFIRM_AFTER_MS` after boot, and an unconfirmed version is abandoned for `previous` after 3 starts or 5 minutes. The DB is copied (`VACUUM INTO`, newest 3 kept) before the switch, and nothing the running version needs is touched until then. The automatic install is OFF by default (`<data>/self-update/settings.json`), checks daily, waits for 10 minutes without a resume save (`update/activity.ts`), and never retries a version that already failed to start. Install, auto and rollback are owner-only. Status is readable by anyone signed in, so its messages carry no server paths (`UpdateFailure` is the only installer error text shown).
- **A release holds each platform whole or not at all.** `release.yml` runs CI once (reusable call), builds and smoke-starts every target with no secret, signs in ONE job (`release` environment, no `npm ci`), and publishes, through a draft, every platform that built once `scripts/check-release-assets.mjs` has verified all its files. A platform that failed is added to the published release by re-running its job; until then its installs get `findFallback`'s version, or `buildMissing` (nothing to download either). Drafts are invisible to `releases/latest` and to `findFallback`, so the updater cannot see a half-built release. A failed job is re-run, never re-tagged; a bad published release is marked pre-release and superseded (RELEASING.md — the desktop rolls forward only).
- **Version source of truth (don't reintroduce the v0.3.2 drift bug).** A *published* build's version is the **git tag** — `release.yml` derives it from `GITHUB_REF_NAME`, exports `RESUME_APP_VERSION`, and **hard-fails if `package.json` or `package-lock.json` doesn't match the tag**. To cut a release: bump `package.json` **and** `package-lock.json`, commit, then tag `vX.Y.Z`. Local `npm run build:desktop` (no env) uses `package.json`.
- **Two version strings, and only CI may claim the release one.** `APP_VERSION` stays a bare semver (the updater compares it to the latest release); `APP_VERSION_LABEL` is what humans read — `v<semver>` **only** when `RESUME_BUILD_CHANNEL=release`, which only `release.yml` sets (its build, web-host and image jobs, after `preflight` has checked the tag), otherwise `Dev-<commit>`. The channel is **declared, never sniffed**, for the same reason as `llm_high_end` (§15): a local `build:desktop` produces a near-identical tree, so anything the tree can observe about itself would let a working copy claim to be the artifact users downloaded. The tray, the Version tab, the picker footer and the update banner all render the server's label **verbatim** — don't re-add a `v` prefix at a display site, since `Dev-…` has no version number to prefix.
- **Menu entry + launch at sign-in** (`desktop/integration.ts`, Settings → Start & menu).
  There is no installer, so the app adds these itself: on the FIRST launch of a
  packaged build (the shims export `RESUME_INSTALL_DIR`; a source checkout never
  gets one) it adds the menu entry — Start menu `.lnk`, a wrapper bundle in
  `~/Applications`, or a freedesktop `.desktop` file. Launch at sign-in is never
  added unasked: Startup-folder `.lnk` with `/background`, a LaunchAgent, or an
  XDG autostart entry, each setting `RESUME_BACKGROUND=1` so the launcher starts
  in the tray with no browser. **The OS is the record**: status is read from the
  files, so a hand-deleted shortcut reads as off. The only state kept is
  `desktop-integration.json` in the data dir — that the menu entry was offered
  (a removal sticks) and the install folder (a moved folder repoints existing
  entries at the next launch). The `.lnk` is written by PowerShell reading its
  paths from `RS_*` env vars, and on macOS only a bundle carrying our own id is
  ever deleted.
- **When the app cannot update itself, point at the release page.** In-app
  updating needs the running app, so each surface left when it isn't offers the
  manual route (download, unpack over the folder, data untouched): the
  launcher's `failStart` (a native dialog with **Open download page** — the
  windowless `.vbs` start was silent before), a pre-flight check in every
  launcher shim for `node` + `app/launcher.cjs` (an interrupted update leaves
  nothing that could report), and `UpdateStalledNotice` in a tab whose app has
  not answered for `STALL_MS` after an install. A damaged DB keeps its own
  message — a fresh copy would not fix it. `releasesPageUrl()` in `update/releases.ts`
  and `RELEASES_URL` in `build-desktop.mjs` must name the same page.
- **Windows update UX:** the person sees **ONE window**. The app starts the script as a **hidden coordinator** (it waits, probes, relaunches); the coordinator opens exactly one visible **worker** window with the progress bar (file by file) — elevated when the probe says the folder needs it, plain otherwise. Elevation always needs a new process (Windows gives an elevated process its own console), which is why the step before it is hidden: a protected install used to show a plain console and THEN an elevated one. The **relaunch is windowless** and comes from the UNELEVATED coordinator, never the elevated worker, or the app would run as administrator; via `wscript.exe` (invoked by name — never by file association, which opened a text editor and was the original install bug) running `Resume Studio (no window).vbs`. POSIX stays a detached `sh` script. **The swap never waits on a bare PID** — a freed PID can be reassigned within the shutdown handoff, and `Wait-Process -Id <pid> -Timeout 60` once sat a full minute on the stranger (a ~70s update that should have taken ~10). Windows waits (bounded) until no process is running the *installed* `node.exe`; POSIX bounds its wait and checks the PID still names a node process. A locked destination file is **renamed aside** (`*.updater-old`, swept next run) rather than retried into oblivion — the plain retry loop once exhausted its budget on `node.exe` and silently skipped it, leaving the new app on the old binary; any file that still fails is named in a visible WARNING, never skipped silently. **Access denied is not a lock** — under `Program Files` the user can overwrite files they own but not CREATE one, so every file new in a release used to "retry a lock" for 20 s and fail. The script **probes write access to every target folder BEFORE copying** (`Test-CanWrite`); if any refuses, the coordinator starts the worker elevated ONCE up front (the same `Copy-UpdateFiles` loop) and grants the installing account's SID Modify on the install dir so later updates don't prompt. Never "always elevate": that prompts writable installs forever and locks out standard users. A denied copy the probe missed still goes to the elevated backstop (the worker leaves `needs-admin.txt`, the coordinator opens it), unless the user already declined. **Nothing elevated is read from disk unchecked**: staging is in the person's data folder, which anything running as them can rewrite before the UAC click. The worker is its own file (`apply-update-worker.ps1`), and the process is handed a short inline bootstrap (`-EncodedCommand`, kept far below ShellExecute's limit) that reads it, checks its SHA-256 against the digest the app baked in, and runs those bytes from memory (exit 3 otherwise). The worker checks the file list `stageUpdate` wrote straight after extraction (`update-manifest.txt`, its digest baked into the worker) and then every file against it BEFORE copying any — a changed file aborts the whole copy, leaving the old install whole — and writes each file from the very bytes it hashed. The residual: the unelevated coordinator script itself is a file; whatever can rewrite it can already run as the person. Rehearsed spawned from node (clean, tampered payload, tampered worker), not with a real UAC prompt. See `DESKTOP.md §6`.
- **Never spawn `powershell.exe` straight from node, and never shut down before the updater is running.** The app spawns its updater `detached`, which on Windows means a process with NO console, and Windows PowerShell 5.1 started that way exits at once, code 0, without running a line. 1.2.14 to 1.3.0 did exactly that: the app shut down for an update that never began, nothing relaunched it, and it was reported for weeks as a crash (first wrongly blamed on a hidden UAC prompt — a rehearsal that started the script from PowerShell, not from node, could not see it). The coordinator is started through `wscript.exe` running `apply-update.vbs` (`Run …, 0, False`: hidden, with a console of its own); 1.2.13 got its console from `cmd /c start`, with a window. And the script's FIRST act writes `coordinator-started` in staging: `applyStaged` waits for it (`waitForMarker`, 15 s) and only then calls `requestShutdown`; without it the install fails as an `UpdateFailure` and the app stays up. **Rehearse an updater change the way the app runs it** — spawned from node, detached, `stdio: 'ignore'`. Every swap also leaves a log: `<data>/update-apply.log` (outside staging, which the script deletes), copied into `resume-studio.log` (marked `[updater]`) by the next launch. `installNeedsElevation` feeds `needsElevation` in the status so the banner and Version tab say an admin prompt is coming. The launcher writes an uncaught exception to the log synchronously before exiting (a GUI launch has no console). Tray progress refreshes once per whole percent.

---

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §14, Desktop build and cross-computer sync

Read **`.claude/architecture/desktop-and-sync.md`** before touching `server/desktop/`,
`server/sync/`, `server/update/`, `server/webhost/` or `server/platform/settings.ts`.
User docs: `DESKTOP.md`, `WEBHOSTING.md`.

- **Two server entries, one app**: `server/index.ts` and `server/desktop/launcher.ts`
  both call `createApp()`; they differ only in env and wiring.
- **The launcher is bundled to CJS**: no `import.meta`/`__dirname` in launcher code; keep
  the `import.meta.url ? … : process.cwd()` guards in app.ts/db.ts.
- **Sync = one JSON file per resume; identity is the id INSIDE the file**, newest wins by
  `saved_at`; every inbound path merges by id; deletions travel as tombstones, kept in
  SQLite too; a write pass pulls first, writes only what differs, never over a newer or
  unreadable file, and never deletes a file for an id it does not hold. `saved_at` is
  stamped monotonically and inbound stamps are clamped (`server/persistence/stamps.ts`). **Never put the live SQLite DB
  in a sync folder.**
- Live sync runs in both directions while the app runs (`backupScheduler` out,
  `backupWatcher` in); the open editor offers a reload (`RemoteUpdateNotice`) when a
  merge moved its resume and it has no local edits; with local edits the next save
  409s into the conflict path instead.
- **Machine settings are desktop-only**; a hosted owner edits `OWNER_EDITABLE_KEYS`. On a
  server `settings.json` is a sparse overlay: read presence from the RAW parse.
- **Settings reach code through the environment** (`applyToEnv`), read at call time
  through `server/platform/runtimeConfig.ts`.
- **Every update is signed** (Ed25519 over the `.sha256` sidecar); an unsigned release
  installs nowhere. A staged build must be the advertised version and newer than the
  running one, and nothing run elevated is read from disk without a hash check. Each
  build installs through its own `UpdateInstaller`; never branch the runtime per build.
- **A release ships the platforms that built, each whole**: signed in one job that holds
  the key and runs no `npm ci`, published after its files check out. A failed job is
  re-run, which adds its platform; never re-tagged (`RELEASING.md`).
- **A published version is the git tag**; only CI may set `RESUME_BUILD_CHANNEL=release`.
  Display sites render the server's version label verbatim.
- Shutdown order: `tray.kill()` → `flushBackup()` → `closeDefaultDb()` → `server.close()`.
  Tray Quit is the only quit control.
