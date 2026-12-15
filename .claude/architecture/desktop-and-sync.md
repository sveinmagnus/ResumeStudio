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
  of a staged temp file — no user-supplied text ever reaches a command line, and
  success is confirmed by re-reading the file, never by a helper's exit code
  (a cancelled prompt exits 0). Port preference is **80, then 1923**, because
  a developer machine running IIS is the normal case; an explicitly pinned port
  is the only candidate tried. The launcher only opens a configured name after
  `resolvesToLoopback()` confirms it reaches this machine — otherwise a removed
  hosts entry would present as "the app won't start".
- **Paths come from `server/platform/config.ts`** (pure). The launcher sets `RESUME_DB_PATH` + `RESUME_CLIENT_DIR` before `createApp()`/first DB use. **Data dir** is per-user OS-standard (`%APPDATA%\ResumeStudio`, `~/Library/Application Support/ResumeStudio`, `~/.local/share/resume-studio`), overridable via `RESUME_DATA_DIR` — matches Electron's `app.getPath('userData')`.
- **Sync model = ONE FILE PER RESUME, NOT the live DB in the cloud folder.** `RESUME_BACKUP_DIR` holds `<slug>__<resume-id>.json` per resume (`resumestudio-resume/v1`), plus `resume-studio-registry.json` (`resumestudio-registry/v1`) and `resume-studio-deleted-resumes.json` (`resumestudio-tombstones/v1`), each written atomically — see `server/sync/backupFiles.ts`. **One file per person because erasure has to be actionable per person:** a resume is one identified individual's data, and with a monolith "remove this person from the backups" meant rewriting a file containing everybody else. Merge is **newest-wins per resume by `saved_at`, union** (`db.restoreResumes`, `merge` mode). Live SQLite in a sync folder is intentionally avoided (corruption); `RESUME_DB_JOURNAL=TRUNCATE` is the documented escape hatch.
- **Identity is the id INSIDE the file; the filename is a hint.** `scanBackupDir` keys on `resume.id`, so two machines converge on one resume even mid-rename, and `writeResumeFiles` deletes the stale-named file afterwards. The slug is ASCII-folded (Nordic letters transliterated, combining marks stripped) so Windows/macOS/Linux derive byte-identical names from the same resume. A write pass **never deletes a file for an id it doesn't hold** — another machine may have just published a resume this one hasn't merged, and treating "not in my DB" as "delete" would make two machines erase each other's new work every round.
- **Every inbound path merges by id.** `POST /api/backup/import` (zip, single resume file, or legacy combined JSON) shares `restoreResumes` with folder sync. This fixes a real duplication bug: dropping the sync file on the picker — the obvious way to set up a second computer — used to run each resume through `createResume`, minting a NEW id per import, which then synced back and duplicated machine one. `isMergeableBackupFormat` (client) is the router; `resumestudio/v1` deliberately does NOT match, because that download carries no identity and legitimately creates a new resume.
- **Deletion propagates via tombstones.** `DELETE /api/resumes/:id` calls `recordDeletion`: removes the resume's file(s) and appends `{id, deleted_at}` to `resume-studio-deleted-resumes.json` — **id and timestamp only**, so the record that propagates an erasure is not itself personal data. `applyTombstoneRules` treats a delete as just another timestamped change: a copy saved AFTER the deletion is a revival and is kept. Erasure runs AFTER the merge so a stale file can't resurrect the resume, and a pending tombstone is checked against the LOCAL row's `saved_at` (a resume edited here but not yet published has no file arguing for it). Tombstones expire after `TOMBSTONE_TTL_MS` (1 year).
- **Registries are carried twice, on purpose.** `resume-studio-registry.json` syncs the whole instance registry, AND each resume file embeds the canonical entries that resume references in full (id, kind, localized name, extra) — so a single file lifted out of the folder can recreate the registry it depends on in a fresh instance. `db.mergeRegistry` unions by key (newest-wins by `updated_at`, keeps the existing id, never deletes); a dangling `canonical_id` degrades to per-resume display, fixable by re-publishing.
- **Sync runs continuously, both directions (not just at launch).** `backupScheduler` polls the DB and writes edits OUT on `backup_interval_ms`, gated on `storeSignature` = resumes **+ registry** (`resume-studio-registry.json` is its own file now, so gating on resume `saved_at` alone would leave it stale); `backupWatcher` (fs.watch on the folder + a `folderFingerprint` poll backstop for cloud/network folders where events are unreliable) merges other machines' edits IN. The fingerprint covers every JSON file's name/size/mtime — one file's mtime would miss another machine ADDING a person, which touches nothing existing. This matters because the app is normally left running for days, so a launch-only boot restore would rarely re-read the folder. Both are owned by `backupRuntime` and started/stopped together by `reconfigureBackup`/`stopBackup`. **Feedback-loop guard:** before merging, the watcher compares the folder's `backupSignature` to the live DB's — our own scheduler write matches, so it's a no-op. The watcher merge bumps each affected resume's `version`, which the open editor's `version` poll notices → `RemoteUpdateNotice` (reload); half-written files mid-sync land in `scan.unreadable`, which holds the change gate back so the next tick retries.
- **The pre-split monolith is read, then retired.** `resume-studio-backup.json` (`resumestudio-store/v1`, `server/sync/backup.ts`) still parses through `reconcileSources`, so an existing folder upgrades with nothing lost; once every resume it held has its own file, `writeResumeFiles` deletes it. Leaving it would keep a file holding everyone's CV that per-person erasure can't touch.
- **`db.close()`** does `wal_checkpoint(TRUNCATE)` then close. Keep shutdown ordering: `tray.kill()` → `flushBackup()` → `closeDefaultDb()` → `server.close()`.
- **System-tray icon = the user's Quit affordance** (`desktop/tray.ts`, `systray2`). Tray Quit calls the same `shutdown()` — never add a "quit" control to the web UI. Gotchas: register `onClick`/`onError` only after `await systray.ready()`; the CJS↔ESM interop puts the `SysTray` constructor in different places under `tsx` vs the bundle (`tray.ts` resolves defensively). `systray2` is **external + vendored** in the build; best-effort (any failure → null, app keeps running).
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
  operator's own identity). Everything else — ports, the local hostname, the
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
- **Updates live in `server/update/`; each build brings an `UpdateInstaller`.** `update/runtime.ts` owns the check, the state machine and the status, and installs only through the installer it was seeded with — it knows nothing about swap scripts or version folders. A new way of installing is a new installer, never a branch in the runtime. **Desktop = staged-swap, not Electron** (`desktop/installer.ts`): `update/releases.ts` finds the per-platform `.tar.gz` (host-allowlisted — SSRF guard), `update/verify.ts` downloads and verifies it, the installer extracts with system `tar` and validates the tree. To replace files a running process can't overwrite (esp. `node.exe` on Windows) it writes a detached per-OS swap script (`buildSwapScript`) that waits for our PID, mirrors the staged build over `RESUME_INSTALL_DIR`, relaunches, and self-deletes. Gated by `isUpdateSupported()` — a source checkout or a container reports `supported:false` and 403s. `RESUME_NO_UPDATE` disables; `RESUME_UPDATE_REPO` overrides. Keep `assetNameFor` in `updater.ts` and its copy in `build-desktop.mjs` in sync.
- **Every update is SIGNED, not just checksummed.** The `.sha256` sidecar must carry an Ed25519 signature (`<asset>.sha256.sig`) by a key in `update/releaseSignature.ts → RELEASE_PUBLIC_KEYS`; verification runs over the sidecar's exact bytes before it is parsed, and `installBlocker` treats an unsigned release as uninstallable. CI signs with the `RESUME_RELEASE_SIGNING_KEY` secret and FAILS the release without it — an unsigned release would install nowhere. An env var may REPLACE the trusted keys (`RESUME_UPDATE_PUBLIC_KEY`, for a fork) but never switch verification off.
- **The web-host package updates itself; a server otherwise never does** (`server/webhost/webhostUpdate.ts`, WEBHOSTING.md §8). This reversed the old "a server must never rewrite its own files", so the conditions are narrow and each is checked in `selfUpdateBlocker`: started through the loader, not a container (`RESUME_IN_CONTAINER`, set in the Dockerfile), a SUPERVISOR that restarts it (Passenger/pm2 detected, anything else declared with `RESUME_SELF_UPDATE=1` — guessing wrong takes the site down), and a folder it can write (probed). It is an `UpdateInstaller` for the same `update/runtime.ts` (plus `autoInstall` and `rollback`), so status, progress and the tab's reload-on-new-version are shared with the desktop. Layout: `app.js` is a LOADER that is never replaced; each version lives in `versions/<v>/`; `current.json` switches atomically. A new version starts on TRIAL — the loader counts starts, the server confirms itself `CONFIRM_AFTER_MS` after boot, and an unconfirmed version is abandoned for `previous` after 3 starts or 5 minutes. The DB is copied (`VACUUM INTO`, newest 3 kept) before the switch, and nothing the running version needs is touched until then. The automatic install is OFF by default (`<data>/self-update/settings.json`), checks daily, waits for 10 minutes without a resume save (`update/activity.ts`), and never retries a version that already failed to start. Install, auto and rollback are owner-only. Status is readable by anyone signed in, so its messages carry no server paths (`UpdateFailure` is the only installer error text shown).
- **Version source of truth (don't reintroduce the v0.3.2 drift bug).** A *published* build's version is the **git tag** — `release.yml` derives it from `GITHUB_REF_NAME`, exports `RESUME_APP_VERSION`, and **hard-fails if `package.json` doesn't match the tag**. To cut a release: bump `package.json` **and** `package-lock.json`, commit, then tag `vX.Y.Z`. Local `npm run build:desktop` (no env) uses `package.json`.
- **Two version strings, and only CI may claim the release one.** `APP_VERSION` stays a bare semver (the updater compares it to the latest release); `APP_VERSION_LABEL` is what humans read — `v<semver>` **only** when `RESUME_BUILD_CHANNEL=release`, which is set in exactly one place (`release.yml`, beside the tag check), otherwise `Dev-<commit>`. The channel is **declared, never sniffed**, for the same reason as `llm_high_end` (§15): a local `build:desktop` produces a near-identical tree, so anything the tree can observe about itself would let a working copy claim to be the artifact users downloaded. The tray, the Version tab, the picker footer and the update banner all render the server's label **verbatim** — don't re-add a `v` prefix at a display site, since `Dev-…` has no version number to prefix.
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
- **Windows update UX:** the person sees **ONE window**. The app starts the script as a **hidden coordinator** (it waits, probes, relaunches); the coordinator opens exactly one visible **worker** window with the progress bar (file-by-file `Copy-Item`) — elevated when the probe says the folder needs it, plain otherwise. Elevation always needs a new process (Windows gives an elevated process its own console), which is why the step before it is hidden: a protected install used to show a plain console and THEN an elevated one. The **relaunch is windowless** and comes from the UNELEVATED coordinator, never the elevated worker, or the app would run as administrator; via `wscript.exe` (invoked by name — never by file association, which opened a text editor and was the original install bug) running `Resume Studio (no window).vbs`. POSIX stays a detached `sh` script. **The swap never waits on a bare PID** — a freed PID can be reassigned within the shutdown handoff, and `Wait-Process -Id <pid> -Timeout 60` once sat a full minute on the stranger (a ~70s update that should have taken ~10). Windows waits (bounded) until no process is running the *installed* `node.exe`; POSIX bounds its wait and checks the PID still names a node process. A locked destination file is **renamed aside** (`*.updater-old`, swept next run) rather than retried into oblivion — the plain retry loop once exhausted its budget on `node.exe` and silently skipped it, leaving the new app on the old binary; any file that still fails is named in a visible WARNING, never skipped silently. **Access denied is not a lock** — under `Program Files` the user can overwrite files they own but not CREATE one, so every file new in a release used to "retry a lock" for 20 s and fail. The script **probes write access to every target folder BEFORE copying** (`Test-CanWrite`); if any refuses, the coordinator starts the worker elevated ONCE up front (`-Worker <list> -Admin`, the same `Copy-UpdateFiles` loop) and grants the installing account's SID Modify on the install dir so later updates don't prompt. Never "always elevate": that prompts writable installs forever and locks out standard users. A denied copy the probe missed still goes to the elevated backstop, unless the user already declined. See `DESKTOP.md §6`.

---
