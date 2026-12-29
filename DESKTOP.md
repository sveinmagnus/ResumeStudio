# Resume Studio — Desktop build & cross-computer sync

This is the downloadable, self-deployable build: a double-clickable launcher
that starts the app locally and opens it in your browser, with your data stored
privately on your machine and an optional one-folder backup that syncs across
computers via Google Drive / Dropbox / OneDrive.

It is the **same** Express + SQLite + React app as the server build — just
packaged so a non-technical user can run it without installing Node, and wired
to keep data in a stable per-user location with a safe sync story. The
architecture is unchanged, so a future move to Electron is repackaging, not a
rewrite (see the desktop notes in CLAUDE.md §14).

---

## 1. Building the portable folder

```
npm ci
npm run build:desktop
```

This runs the client build and then `scripts/build-desktop.mjs`, producing a
self-contained `release/` folder:

```
release/
  node[.exe]                     ← the Node runtime (copied from your machine)
  Resume Studio.cmd              ← Windows launcher (shows a status/log window)
  ResumeStudio-Windows.vbs       ← Windows launcher, no console window (the
                                   one to pin / make shortcuts to)
  Resume Studio (no window).vbs  ← same shim under its legacy name — kept so
                                   updates FROM builds ≤1.2.1 can relaunch
                                   (their swap scripts bake this filename)
  ResumeStudio.ico               ← the brand mark for shortcuts (a .vbs cannot
                                   embed an icon; a shortcut can)
  Create Desktop Shortcut.vbs    ← one double-click: a Desktop shortcut with
                                   the Cartavio icon, targeting wscript.exe +
                                   the shim by name
  resume-studio.sh               ← Linux/macOS launcher
  Resume Studio.command          ← macOS Finder-double-clickable (macOS builds)
  Resume Studio.app              ← macOS: a minimal bundle wrapping the same
                                   launcher, because macOS attaches icons to
                                   bundles, not scripts (unsigned — the usual
                                   right-click → Open once)
  resume-studio.png +            ← Linux: the brand mark plus a helper that
  create-desktop-entry.sh          installs a .desktop menu entry with it
                                   (icons attach to .desktop entries there)
  mcp-bridge.mjs                 ← for AI tools that can only launch a command
                                   (§6a)
  docker-compose.yml             ← what the app starts LibreTranslate and
                                   Ollama with when you choose the Docker
                                   options in Settings
  README.txt                     ← end-user quick start
  LICENSE, PRIVACY.md, THIRD-PARTY-LICENSES.md, THIRD-PARTY-NOTICES.txt
  app/
    launcher.cjs                 ← the whole server, bundled by esbuild
    dist/                        ← the built React client
    node_modules/                ← only systray2 + its deps
```

Zip `release/`, hand it to a user, and they unzip + double-click. No install.

> **Build on each target OS.** The bundled Node binary is platform-specific
> (SQLite lives inside it — there is no native addon any more, so nothing else
> is). Run `npm run build:desktop` on
> Windows to make the Windows build, on Linux for Linux, on macOS for macOS.
> There is no cross-compilation step.

### Quick local run (no packaging)

```
npm run desktop
```

Builds the client and runs the launcher straight from the source via `tsx` —
handy for trying the desktop boot/sync behavior without assembling `release/`.

---

## 2. Launching & stopping

Double-click the launcher. A small window appears showing startup logs and the
URL, your browser opens the app automatically, and a **Resume Studio icon
appears in the system tray** (notification area).

**To stop the app, use the tray icon** — right-click it and choose **Quit Resume
Studio**. The tray menu also has **Open Resume Studio**, which reopens the app in
your browser (handy after you've closed the tab).

> Why the tray, and not a button in the web page? Closing the browser tab does
> **not** stop the app — the little local server keeps running. And quitting from
> inside the web UI would be confusing: any other open tab would then start
> erroring. The tray lives outside the page, so Quit is unambiguous. Quitting
> from the tray runs a clean shutdown (final backup written, database closed
> safely).

Other ways to stop, if you prefer: **close the launcher window**, or press
**Ctrl-C** in it — both do the same clean shutdown. (The windowless
`ResumeStudio-Windows.vbs` launcher has no window to close, which is exactly
why the tray Quit exists.)

If the tray icon doesn't appear (e.g. a minimal Linux desktop with no system
tray, or Docker-style headless box), the app still runs — just use the window /
Ctrl-C to stop it. The log notes when the tray is unavailable.

### Start menu and launch at sign-in

There is no installer, so the app adds itself: the **first time** you start it,
it puts Resume Studio in your **Start menu** (Windows), your **Applications
folder** where Launchpad and Spotlight find it (macOS), or your **application
menu** (Linux). **Settings → Start & menu** has two checkboxes:

- **Show Resume Studio in the Start menu** (or Applications folder / menu).
  Untick it and it stays gone; the app does not add it back.
- **Start Resume Studio when I sign in.** Off until you tick it. It starts
  *quietly*: just the tray icon, no browser window. Open it from the tray or the
  menu when you need it.

| | Menu entry | Launch at sign-in |
|---|---|---|
| Windows | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Resume Studio.lnk` | the same shortcut in the `Startup` folder, with `/background` |
| macOS | `~/Applications/Resume Studio.app` (a small wrapper that opens this folder's app) | `~/Library/LaunchAgents/no.cartavio.resumestudio.plist` |
| Linux | `~/.local/share/applications/resume-studio.desktop` | `~/.config/autostart/resume-studio.desktop` |

These point at the folder you unpacked. **Move the folder** and the entries are
repointed the next time you start the app from its new place. **Before you
delete the folder for good**, untick both boxes; otherwise delete the files
listed above by hand. Your data is elsewhere (§3) either way.

`Create Desktop Shortcut.vbs` (Windows) and `create-desktop-entry.sh` (Linux)
still ship, for a shortcut on the desktop itself.

The launcher takes port **80** if it is free (so the address needs no `:port`
suffix at all) and falls back to **1923** when something else already owns 80 —
IIS, another local server, an OS reservation. Either way it writes the chosen
URL into the window + log, and you can pin a port in **Settings → Local
address** (§4a).

---

## 3. Where your data lives

The live SQLite database and a log file live in a **private per-user folder**,
deliberately *outside* the `release/` folder so you can move, replace, or delete
the app folder without touching your data:

| OS | Data folder |
|----|-------------|
| Windows | `%APPDATA%\ResumeStudio` |
| macOS | `~/Library/Application Support/ResumeStudio` |
| Linux | `$XDG_DATA_HOME/resume-studio` or `~/.local/share/resume-studio` |

Override with `RESUME_DATA_DIR` if you want it elsewhere.

The database keeps snapshot history per resume (the in-app **History**
button): one entry per person per ten minutes of editing, plus the versions a
sync, a conflict or a restore replaced, kept apart so later edits never push
them out. Accidental edits are recoverable independently of backups.

---

## 4. Settings

Click the **gear icon** (top-right of the resume picker) to open Settings. This
is where a desktop user turns features on or off — no shell variables, no
editing the launcher. It is one form with one **Save**; the tabs just organize
it. Changes land in `settings.json` in the data folder (§3) and take effect
immediately.

- **Version** — the installed version, **Check for updates**, **Install
  update** (see §6), and **Copy diagnostics**: the version and the last sync,
  update and server problem, ready to paste into a bug report.
- **Translation** (the "Draft translation" button on the second language) —
  pick a provider:
  - **Off** (default) — no machine translation. "Copy from primary" still works.
  - **LibreTranslate — local (Docker-managed)** — the app runs a LibreTranslate
    container for you via Docker. Requires **Docker Desktop** installed and
    running. You **choose which languages to install** (each is a
    few-hundred-MB download, so the first start takes minutes; English is
    always included — the engine pivots through it). Use **Start / Stop /
    Check status**, then **Save** to auto-start it on every launch. Nothing
    leaves your machine.
  - **LibreTranslate — remote URL** — an instance you host elsewhere, with an
    optional API key.
  - **DeepL** — paste a DeepL API key. Free and Pro keys both work
    (auto-detected from the `:fx` suffix). Best quality for
    Norwegian/Swedish/Danish.
  - **Google Cloud Translation** — paste an API key.
  - **Microsoft Azure Translator** — paste the key and its **region** (e.g.
    `westeurope`).
  - **Use the AI model from the AI assist tab** — no config at all: translation drafts
    run on whatever model the AI assist tab configures.
  - For any provider except "off", **Test connection** drafts one short phrase
    to confirm the key/URL works. CV text only ever travels browser → this
    app → the chosen provider.
- **AI assist** — the model behind every AI feature: Summarize, the advanced advisors, every "Run with my AI" button,
  and (optionally) translation:
  - **Ollama — local (Docker-managed)** — the app runs an Ollama container and
    pulls your chosen model for you (Docker Desktop required; models are
    GB-scale downloads). Content never leaves your machine.
  - **Ollama — remote URL**; **OpenAI**, **Anthropic**, **Google Gemini** or
    **Mistral** (API key); or **any OpenAI-compatible endpoint** (URL +
    optional key — LM Studio, Groq, OpenRouter, …).
  - The **model** field lists what the provider offers right now. For Ollama
    that is what your instance has already pulled plus a starting list of
    open-weight models with their download sizes. **Refresh** reads the list
    again, and the field stays free-text so any name works. **Test** runs one
    tiny summary.
  - Tick **This is a high-end model** to unlock the advanced advisors.
  - Every AI button in the app states whether content stays on the machine
    that runs Resume Studio (on the desktop app, this computer) or is sent to
    the configured provider, based on where the endpoint actually is. A model
    Ollama serves from its cloud counts as a provider.
- **AI agents** — lets AI tools connect over MCP, and issues their tokens (§6a).
- **Appearance** — the app-wide default heading/body fonts that views with
  fonts set to "inherit" pick up.
- **Sync & backup** — the cloud-synced folder described in §5, and **Back up
  to a file**: export every resume as a zip, or save the open one.
- **Local address** — a readable name for this computer instead of the IP (§4a).
- **Start & menu** — the Start-menu entry and starting at sign-in (§2).

> On a server (VPS) deployment the gear shows these read-only instead: there,
> they are controlled by environment variables, not the app. An owner can still
> switch AI agents on, check for updates and export a backup from it.

## 4a. A name instead of `127.0.0.1`

The app opens at **`http://resumestudio.localhost`** by default — no
configuration needed, on every OS. **Settings → Local address** lets you pick a
different name, or opt back to the bare IP ("Use the IP address"). Two kinds of
name are offered, and they cost different amounts:

- **`resumestudio.localhost`** (the default) — works immediately, in any
  browser, with nothing installed. The whole `.localhost` domain is reserved for
  "this computer" (RFC 6761) and browsers resolve it themselves without asking
  DNS.
- **`resumestudio.local`** — needs **one line added to your system hosts file**,
  which needs administrator approval. In exchange it works everywhere, not just
  in browsers: `curl`, scripts, other tools.

Pick one and press **Save**. For the `.local` name, **Set up** asks the OS for
elevation (a UAC prompt on Windows, your password on macOS/Linux) and adds a
clearly delimited block to the hosts file:

```
# >>> Resume Studio (managed) >>>
127.0.0.1	resumestudio.local
# <<< Resume Studio (managed) <<<
```

Nothing outside that block is touched, **Remove the entry** takes it back out
again, and the panel always shows the equivalent one-line command if you would
rather do it yourself than approve a prompt from a downloaded app. Only
`.local` and `.localhost` names are accepted — a typo must not be able to point
`mail.yourcompany.com` at your own machine.

Combined with the port rule (§2), the everyday address becomes
`http://resumestudio.localhost` when port 80 is free, or
`http://resumestudio.localhost:1923` when it is not.

Two caveats worth knowing:

- **macOS resolves `.local` through Bonjour/mDNS**, which can win over the hosts
  file. If a `.local` name doesn't resolve there, use the `.localhost` one — it
  needs no setup anyway. The Settings panel says this on macOS.
- The name is **still loopback only**. It resolves on this computer and nowhere
  else; nothing about it exposes your CVs to the network. The desktop build's
  Host guard accepts loopback addresses, any `.localhost` name, and the one name
  you configured — nothing else.

## 5. Backup & sync across computers

This is the recommended way to use one set of CVs on several machines.

**How it works.** In **Settings → Sync & backup**, under **Sync folder**, set a
cloud-synced folder (Google Drive / Dropbox / OneDrive). Resume Studio then
keeps **one JSON file per resume** in that folder, named after the resume and
its permanent id:

```
…/Google Drive/ResumeStudio/
  bjorn-odegard-cv__3f2a1b2c-….json     ← one person, standalone and portable
  ada-lovelace-cv__7c9e0d41-….json
  resume-studio-registry.json           ← the shared skill/role registry
  resume-studio-deleted-resumes.json    ← erasure markers (ids + times only)
```

A resume is one identified person's data, so it gets its own file: you can hand
a single CV to someone by sending one file, and you can remove one person from
your backups by deleting one file — without touching anybody else's. Each
resume file also embeds the registry entries it links to (full name, id and
all), so a file lifted out on its own can still recreate them when imported
somewhere new.

Files are written atomically (so the sync client never sees a half file):

- once at startup,
- whenever the store changes while running (about once a minute, only if
  something actually changed — no idle churn),
- once on a clean shutdown,
- and on demand from the picker's **Sync & backup** panel ("Back up now").

The filename's `__<id>` suffix is the resume's permanent identity. Renaming a
resume renames its file (the old one is removed, never left behind as a second
copy), and every machine derives the same name from the same resume — so two
computers converge on one file rather than accumulating one each.

> **Upgrading an existing folder.** Older versions kept everything in a single
> `resume-studio-backup.json`. That file is still read, so nothing is lost; once
> every resume in it has been written out as its own file, it is removed. Leaving
> it would keep a copy of every person's CV in a file that per-person deletion
> can't act on.

Resume Studio **merges in** anything newer from that folder continuously while it
runs — not only at launch. It watches the folder (and re-checks it on a
short interval as a backstop, since cloud-drive folders don't always fire file
events), so edits made on another computer land here within seconds of the sync
service delivering them, even if this machine has been left running for days.
It still also merges once at startup. So the typical flow is:

1. On computer A, open **Settings** and set the backup folder to e.g.
   `…/Google Drive/ResumeStudio`, then use the app normally.
2. On computer B, set the **same** synced folder in Settings. B pulls A's
   resumes in automatically (the log shows `sync-in: +N new` at launch, and
   `backup-watch: merged from sync folder` when it picks up a later change). If
   the resume you're viewing on B was updated on A, a small **"updated on
   another device — Reload"** notice appears above the editor.

**Merge rules (safe by design).** Merging is *newest-wins per resume*, keyed on
each resume's permanent id and last-saved time, and a union across machines:

- A resume that's newer in the folder replaces the local copy.
- A resume you don't have yet is added.
- A resume that's newer locally is kept.
- **Nothing is deleted** by a restore except resumes you explicitly deleted (see
  below). A restore also drops a snapshot first, so you can undo it from History.
- Your **shared skill registry** ("who knows what") rides along too, so if you
  share skills across resumes on one machine, the links come through on the
  others — merged by skill, newest name wins, never deleted.

This means it's last-writer-wins if you edit the *same* resume on two machines
without syncing in between — fine for a single person hopping between computers,
but it is not a real-time multi-writer collaboration system.

### Deleting a person's data everywhere

Deleting a resume in the app deletes it here *and* in the sync folder: the
resume's file is removed and a marker is written into `resume-studio-deleted-resumes.json`
recording only its id and the time. Other computers see that marker and remove
their copy too, instead of helpfully syncing the resume back — which is what
would otherwise make a deletion silently undo itself.

The marker deliberately contains no name and no content, so the record that
propagates an erasure isn't itself a copy of the data being erased. Markers
expire after a year (long enough for a laptop that's been offline).

One exception, on purpose: a resume that was **edited after** the deletion is
kept. A delete is treated as just another timestamped change, so newer still
wins and a stale deletion can't destroy work someone did afterwards.

If you delete a resume file from the folder by hand *without* deleting the
resume in the app, the app will publish it again on its next backup — the app's
copy is still there. Delete it in the app to remove it for good.

### Why not just put the database in Google Drive?

Because a live SQLite file (plus its `-wal`/`-shm` sidecars) inside a cloud-sync
folder is a known corruption trap: the sync client uploads the pieces at
inconsistent moments and two machines can clobber each other. The JSON files
sidestep that entirely — only plain, atomically-written files sync, and the
merge is deterministic. (If you really want the live DB in a synced folder
anyway, set `RESUME_DB_JOURNAL=TRUNCATE` so no WAL sidecars are left around —
but the JSON route above is strongly preferred.)

### Manual / portable backups

Independent of the sync folder, **Settings → Sync & backup** has a **Back up to
a file** section that offers two different things:

- **Export all resumes (.zip)** — the backup. One archive holding exactly the
  same files the sync folder does: one JSON per resume, plus
`resume-studio-registry.json`.
  Each person is still their own file inside it, so a single CV can be pulled
  out or left out. Drop the zip on the resume picker to restore: resumes are
  matched by their permanent id and **updated in place, never duplicated**, so
  re-importing the same backup twice is harmless. You can also drop a single
  resume file from the archive (or from the sync folder) on the picker.
- **Save this resume to a file** — a copy, offered while a resume is open. One
  resume's portable JSON with no identity attached; loading it creates a *new*
  resume. That's the point: it's
  how you fork a CV or hand one to somebody, not how you back up.

**History** keeps server-side snapshots per resume, independently of both.

> Available on every build, including a VPS deployment — the zip needs no
> configured sync folder.

---

## 6. Automatic updates

Resume Studio keeps itself current from its **GitHub Releases**, with no
installer and no app store — the same self-contained portable folder, swapped in
place.

**How it checks.** The app checks for a newer release **once shortly after
launch and then daily**, and you can check on demand. The tray menu shows the
**installed version** in its header, then:

- **System tray** — right-click the Resume Studio tray icon. **"Check for
  updates"** is always available; click it to check now (a native popup reports
  "you're on the latest version" if there's nothing new). **"Install update"**
  sits below it and is greyed out until an update is ready.
- **When an update is found** (by the manual or the daily check) a pop-up
  appears — *"New version X available"* with **Install** / **Cancel**. Cancel
  just dismisses it; the update stays available via the tray's **Install update**
  item and the in-app banner.
- **In the app** — the resume picker shows an **"Update available"** banner with
  an **Install update** button (and a *Release notes* link); **Settings →
  Version** shows your current version with a **Check for updates** button; and
  the picker footer always shows the installed version.

**What the version string tells you.** A build published by the release workflow
reads `v<semver>` (`v1.0.1`). Anything else reads `Dev-<commit>` — a local
`npm run build:desktop`, or a run from source. Only CI sets the release channel,
so a working copy cannot claim to be the artifact users downloaded; the two are
otherwise near-identical trees. Every surface above renders the string verbatim,
which is why a `Dev-…` build shows no version number to prefix.

**How it installs.** Click **Install** (the pop-up), or **Install update** (tray
or banner). The app downloads the new build for your OS, **checks it against the
SHA-256 published with the release** and refuses to install anything that
doesn't match, then a small **updater window opens and shows a progress bar**
while it swaps the files and restarts onto the new version. Your data is
untouched — it lives in the per-user folder (§3), not inside the app folder that
gets replaced.

**Cross-platform, by design.** This works on Windows, macOS and Linux without
Electron. Because a running program can't overwrite its own files (especially
the Node binary on Windows, which is locked while running), the install hands
off to a tiny helper script that waits for the app to exit, copies the new
files with a progress bar, and relaunches. On Windows you see one updater
window: the waiting and checking happen out of sight, and the copy then runs in
a single PowerShell window, with administrator rights only when the install
folder needs them (see below).
The wait watches for processes actually running the installed `node.exe`
(bounded — never a bare PID, which the OS can hand to an unrelated process the
moment the app exits), and a file something still holds locked is renamed aside
so the new copy lands immediately; anything that genuinely cannot be replaced is
named in a visible warning rather than skipped silently.
An install under a protected folder such as `C:\Program Files` lets you
overwrite the files you own but not create new ones, so a release that adds a
file (the `.ico`, a new `.vbs`) needs administrator rights. Before copying
anything, the updater checks whether your account can create files in every
folder it will write to. If not, Windows asks **once**, up front, and the
one updater window opens with administrator rights, does the whole copy and gives your account Modify rights on the
install folder, so later updates never ask again. A folder you can already
write to never prompts. Decline and the update installs what your own rights
allow, naming the rest in the warning; installing outside `Program Files`
(for example under `%LOCALAPPDATA%`) avoids the question entirely.
The update banner and Settings → Version say beforehand when that prompt is
coming. The app shuts down for an update only once the updater has started:
if it cannot start, the app stays open, says so, and nothing is changed.
Each update's steps are recorded in `update-apply.log` in the data folder, and
the next start copies them into `resume-studio.log` (lines marked
`[updater]`).

**If the app vanished on "Install update" in 1.2.14 to 1.3.0:** those
versions started their updater in a way Windows PowerShell silently refuses,
so the app closed and nothing replaced or reopened it. Start the app again and
it is still on the version you had; download the next version from the release
page once, after which updating works from the app again.

**If every update says "The updater could not start", up to 1.3.10:** those
versions wrote the update script in a form Windows PowerShell misreads when
your user name or the install folder has a letter such as ø, å or é, or a
typographic apostrophe (O’Brien). Nothing is changed and the app keeps
running. Download 1.3.11 or later from the release page once and unpack it
over the app folder; after that, updating works from the app again.

On Windows the relaunch uses the **no-window launcher**
(`ResumeStudio-Windows.vbs`, falling back to its legacy `Resume Studio
(no window).vbs` name for older trees), so after an update the app runs
without a console window —
exactly as if you had started it windowless yourself; quit it from the tray
icon as usual.
**No second browser window.** The tab you clicked Install in keeps checking
in through the restart and reloads itself once the new version answers, so
when you come back to it you find the same window, updated. The relaunched app
waits up to 15 seconds for an open tab to check in and opens a browser only
when none does (you installed from the tray with no tab open, or the app came
back on a different port). A tab holding edits that have not reached the
server yet waits for them to save before it reloads. This applies from the
first update made *by* a build that has it; the update that installs it still
opens a new window. The downloaded asset is a `.tar.gz` (extracted with the system
`tar`, present on Windows 10+/macOS/Linux).

> The desktop build is **not code-signed**. The updater swaps files inside the
> app folder you already trust and relaunches directly, which avoids the
> first-run Gatekeeper/SmartScreen prompts — but if your OS still warns, that's
> why. The checksum check catches a corrupted or tampered *download*, and the
> checksum file itself must carry the **release signature** (below), so a
> release replaced on GitHub by someone without the signing key is refused too.
> The web-host package uses the same check to update itself (WEBHOSTING.md §8);
> a server started from source or a container never self-updates.

**Release signing.** Every `.sha256` sidecar is signed in CI
(`scripts/sign-release.mjs`) with an Ed25519 key held only as the
`RESUME_RELEASE_SIGNING_KEY` Actions secret, and the signature is published as
`<asset>.sha256.sig`. The public half is built into the app
(`server/update/releaseSignature.ts → RELEASE_PUBLIC_KEYS`), and an update
whose signature does not verify is not installed. The signing step fails the
release job when the secret is missing or does not match a built-in key, so an
unsigned release is never published. To rotate: add the new public key to
`RELEASE_PUBLIC_KEYS` beside the old one, release, switch the secret to the new
private key, and drop the old public key a few releases later. A fork that
publishes its own releases sets `RESUME_UPDATE_PUBLIC_KEY` to its own public
key along with `RESUME_UPDATE_REPO`.

**Turning it off.** Set `RESUME_NO_UPDATE=1` before launching to disable the
background check and the install action entirely.

**When the app cannot update itself.** Every way of updating above needs the
app running, so the places that remain when it isn't all point at the same
manual route — download the latest release
(`https://github.com/sveinmagnus/resumestudio/releases/latest`) and unpack it
over the app folder; the data folder (§3) is separate and is kept:

- **The app fails to start.** The launcher catches the failure and shows
  *Resume Studio could not start* with the reason, where the data and the log
  are, and an **Open download page** button. A damaged database is the
  exception: it gets its own message (§8), because a new copy would not fix it.
- **The app folder is missing files** — typically an interrupted update. Before
  starting anything, the launchers (`ResumeStudio-Windows.vbs`,
  `Resume Studio.cmd`, `resume-studio.sh` and the macOS bundle) check that the
  Node runtime and the app are there, and otherwise show the same offer; the
  `.cmd` also opens the page itself and leaves its window open.
- **The app does not come back from an update.** The tab that was waiting for
  it shows a notice with the download link once two minutes have passed with no
  answer, and still reloads by itself if the app does return.

---

## 6a. AI agents (MCP)

Settings → **AI agents** turns on an MCP endpoint at `<app address>/mcp` and
issues **agent tokens** — named, expiring, revocable, scoped to your resumes
(or a list of them, or one view read-only), and **propose-only by default**.
Agents may add to a resume on their own (with the right token); anything that
rewrites or removes your text waits in the **Agent inbox** (the robot button in
the editor header). Every call an agent makes is listed under the token's
**Activity**. Full rules: CLAUDE.md §17.

Connecting a client:

- **Claude Code** — Settings shows the exact `claude mcp add --transport http …`
  line, with the token, when you create one.
- **Clients that connect by URL (OAuth)** — give them `<app address>/mcp`; they
  open a page in Resume Studio asking what to allow. Hosted connectors (e.g.
  claude.ai) can only reach a server on the internet, not this machine.
- **Clients that can only launch a command (stdio)** — use the bundled bridge,
  run by the bundled node:

  ```json
  {
    "command": "<install folder>/node",
    "args": ["<install folder>/mcp-bridge.mjs"],
    "env": { "RESUME_MCP_URL": "http://resumestudio.localhost:1923/mcp", "RESUME_MCP_TOKEN": "rsa_…" }
  }
  ```

  (On Windows the runtime is `node.exe`.) The bridge holds no logic; it
  forwards each message to `/mcp`, so the app must be running.

---

## 7. Configuration reference

Most users never touch these — **Settings** (§4) covers translation and the sync
folder, with everything else defaulted. These env vars are an advanced/override
layer (set them in the shell or the launcher shim before launching). On the
desktop build, `settings.json` is authoritative: it's seeded from these on the
first run, then overrides them.

| Variable | Purpose | Default |
|----------|---------|---------|
| `RESUME_DATA_DIR` | Where the live DB + log live | per-user OS folder (§3) |
| `RESUME_BACKUP_DIR` | Cloud-synced folder for the per-resume backup files (usually set via Settings) | unset (sync off) |
| `RESUME_BACKUP_INTERVAL_MS` | How often to refresh the backup files when changed | `60000` |
| `LIBRETRANSLATE_URL` | LibreTranslate base URL (usually set via Settings) | unset (translate off) |
| `LIBRETRANSLATE_API_KEY` | Optional LibreTranslate key | unset |
| `LLM_PROVIDER` / `LLM_MODEL` / `LLM_HIGH_END` (+ per-provider URL/key vars) | AI-assist backend seed values (usually set via Settings → AI assist; see `.env.example`). Pre-rename `SUMMARIZE_*` names still read as a fallback. | unset (AI assist off) |
| `RESUME_DB_PATH` | Exact DB file (overrides data-dir derivation) | `<dataDir>/resume.db` |
| `RESUME_DB_JOURNAL` | SQLite journal mode | `WAL` |
| `RESUME_CLIENT_DIR` | Where the built client lives | set by the launcher shim |
| `RESUME_COMPOSE_FILE` | docker-compose file for managed translate | set by the launcher shim |
| `PORT` / `RESUME_LOCAL_PORT` | Pin the port. Set explicitly, it is the ONLY candidate tried (an OS-assigned port is used if it's taken, and the log says so) | unset (try 80, then 1923) |
| `RESUME_LOCAL_HOSTNAME` | The `.local`/`.localhost` name the app opens at and accepts as `Host` (usually set via Settings → Local address) | `resumestudio.localhost` |
| `RESUME_NO_BROWSER` | Don't auto-open a browser (headless/CI) | unset |
| `RESUME_BACKGROUND` | Set by the sign-in entry: start in the tray, no browser. Read once and dropped | unset |
| `RESUME_API_TOKEN` | Require a bearer token (not needed for loopback-only) | unset |
| `RESUME_MCP_ENABLED` | Let AI agents connect over MCP at `/mcp` (usually set via Settings → AI agents; see §6a) | unset (off) |
| `RESUME_NO_UPDATE` | Disable the auto-updater (background check + install) | unset (updates on) |
| `RESUME_UPDATE_REPO` | GitHub `owner/repo` to check for releases | `sveinmagnus/resumestudio` |
| `RESUME_UPDATE_PUBLIC_KEY` | Release-signing public key(s), base64 SPKI, replacing the built-in ones (a fork's own releases) | the built-in key |
| `RESUME_INSTALL_DIR` | The portable build root to swap on update (set by the shim) | derived from `RESUME_CLIENT_DIR` |
| `RESUME_APP_VERSION` | The running version. Baked into the shim at build time — from the **git tag** in a CI release (which must match `package.json`), or `package.json` for a local `build:desktop`/`tsx` run | from `package.json` |

The server binds **loopback only** (`127.0.0.1`), so the app is never exposed to
your local network.

---

## 8. Troubleshooting

- **Nothing opened in the browser.** The window/log prints the URL — open it
  manually. Pop-up/launch blockers can stop the auto-open.
- **"The database is damaged" on startup (or the app doesn't appear at all).**
  A bad shutdown, a failing disk, or a cloud client syncing `resume.db` itself
  can leave the file unreadable. The app **refuses to start rather than
  replacing it** — starting fresh would look identical to "the app deleted my
  CVs" and would overwrite a file that may still be recoverable. It says so in
  a popup and in `resume-studio.log` (§3), naming the file.

  To recover: quit the app, rename `resume.db` (e.g. to `resume.db.damaged`) —
  keep it, don't delete it — and start the app again. It creates an empty
  database, and then:
  - if you use a **sync folder**, your resumes come straight back from it (§5);
  - otherwise use **Import** with your most recent backup.

  Delete the damaged file only once you've confirmed your data is back. And if
  a sync client is replicating the data folder itself, stop it: sync the
  per-resume JSON files instead (§5 explains why).
- **Where are the logs?** `resume-studio.log` in the data folder (§3). For a
  bug report, start with Settings → Version → **Copy diagnostics**.
- **"Resume Studio could not start".** The popup names the reason; the full
  error is in `resume-studio.log`. **Open download page**, download the latest
  release and unpack it over the app folder — your data is in the data folder
  (§3) and is not touched. If the reason is a port (`EACCES`, `EADDRINUSE`),
  pin a free one with `RESUME_LOCAL_PORT` instead.
- **"Restore from folder" is greyed out.** No resume files exist in the sync
  folder yet — click **Back up now** on the first machine first (or let it run a
  minute), and make sure the cloud client has finished syncing the files down to
  this machine.
- **The same resume appears twice.** Older builds created a *new* resume every
  time a backup was dropped on the picker, so setting up a second computer that
  way duplicated the list — and then synced the duplicates back. Imports now
  match on each resume's permanent id and update in place, so this can't recur;
  delete the extra copies once and they stay gone.
- **Moved the app and lost data?** You didn't — data is in the per-user folder
  (§3), not in `release/`. Set the same backup folder in Settings on the new copy
  if you also want the synced backup.
- **Translate "Draft" button missing.** Open **Settings** and choose Local
  (Docker) or Remote URL, then **Save**. With the local option, the container's
  first run downloads models — until that finishes, **Check status** / **Test
  connection** report "not reachable" and drafts will fail.
- **Docker option says "not available".** Install Docker Desktop and make sure
  it's running, or use a Remote URL instead.
- **"Check for updates" never finds anything / the install didn't restart.**
  The check needs internet access to GitHub. The install replaces the app folder
  and relaunches a few seconds after the app exits, and an open tab reloads itself
  once it is back — if it does not, reopen it from the tray's **Open Resume Studio**. The update log lines
  are in `resume-studio.log` (§3). If an anti-virus blocks the swap helper
  script, download the new release manually instead. Set `RESUME_NO_UPDATE=1` to
  turn the feature off.
- **"Update rejected: the download did not match its signed checksum."**
  The downloaded file isn't byte-for-byte what the release says it should be,
  or the checksum's signature did not verify — usually a corrupted or
  truncated download (a proxy, a flaky connection). It
  was discarded and nothing was installed; try again. If it keeps happening,
  download the release manually from GitHub rather than forcing the update.
- **The update has "no build for this computer yet".** A release goes out with
  the platforms that are ready, and yours was not. The app offers it once it is
  added, and offers an older version in between if there is one.
- **The update says "download manually" instead of offering Install.** The
  release publishes no checksum or signature for your platform's build, so the
  app won't install it unverified. Grab it from the release page.
