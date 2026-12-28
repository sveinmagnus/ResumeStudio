---
title: "How to use Resume Studio"
description: "Step-by-step guide to Cartavio Resume Studio: create a master CV, add languages, build Resume Views and export."
---

[Home](index.html) · [Features](features.html) · **How-to** · [Download](download.html)

# How to use Resume Studio

A walkthrough of the things you'll do in your first hour, then the day-to-day
tasks once you're set up. If you haven't installed it yet, head to the
[download page](download.html) first.

## Contents

- [First launch](#first-launch)
- [Add your first CV](#add-your-first-cv)
- [Edit in two languages](#edit-in-two-languages)
- [Build a Resume View](#build-a-resume-view)
- [Export to PDF or Word](#export-to-pdf-or-word)
- [Snapshot history & undo](#snapshot-history--undo)
- [Translation assist](#translation-assist)
- [AI assist](#ai-assist)
- [Connect your own AI agent (MCP)](#connect-your-own-ai-agent-mcp)
- [Sharing an instance with colleagues](#sharing-an-instance-with-colleagues)
- [Sync CVs across computers](#sync-cvs-across-computers)
- [Backups](#backups)
- [Stopping & uninstalling](#stopping--uninstalling)
- [Troubleshooting](#troubleshooting)

---

## First launch

Double-click the launcher for your platform (see the [download page](download.html)
if you're not sure which file). The app claims a free local port (80 if it's
available, so the address needs no `:port` suffix at all, otherwise 1923), your
browser opens automatically to the home screen, and a **Resume Studio icon
appears in the system tray**. `Resume Studio.cmd` (Windows) and
`Resume Studio.command` (macOS) also open a small log window that prints the
address; `ResumeStudio-Windows.vbs` shows only the tray icon.

The app is reachable at a name rather than an IP: **`resumestudio.localhost`**
works in any browser with nothing to set up. Settings → **Local address** can
also offer `resumestudio.local`, which every tool resolves (curl, a script,
another device's browser pointed at this machine) at the cost of one
administrator prompt to add a line to the system hosts file. Either way the
server still listens on loopback only.

That home screen is the **picker** — your list of CVs. It starts empty.

The first launch also adds Resume Studio to the **Start menu** (Windows), your
**Applications** folder (macOS) or the **application menu** (Linux), so you can
start it from there next time. To have it start by itself when you sign in —
quietly, in the tray, with no browser window — tick **Start Resume Studio when
I sign in** under **Settings → Start & menu** (the exact wording follows your
system).

Stop the app at any time from the **tray icon → Quit Resume Studio** (closing
the browser tab does not stop it). Closing the launcher window or pressing
**Ctrl-C** in it works too; the tray is the way to quit the no-window `.vbs`
launcher.

## Add your first CV

Two ways to start, both from the picker:

1. **Start fresh** — opens an empty CV on a short **Start here** list. Add
   sections as you go; the CV takes the person's name once you enter it.
2. **Import** — bring an existing CV in:
   - a **CVpartner** JSON export (languages your export under-declared are
     detected from the content),
   - a **LinkedIn** data-export `.zip`,
   - a **Europass** XML or JSON file,
   - a **JSON Resume** `resume.json`,
   - a Resume Studio **backup** file (`.json`), or
   - **any PDF / Word CV via AI import** — paste the text, run it with your
     configured model (or any LLM you trust, manually, with the
     [instruction template](ai-import-template.html) the dialog downloads),
     and preview the result before it becomes a resume.

Each CV gets its own URL, so you can keep multiple master CVs (one per line of
business, joint venture, or career chapter) side by side. Use the picker — or
the resume dropdown in the editor header — to switch between them.

## Edit in two languages

The big idea: **every translatable field shows both languages on screen at
once.** No tabs, no toggling. The primary language is on the left, the
secondary on the right with a soft cyan tint.

From the header's **language switcher** you can:

- Pick which language is primary and which is secondary.
- Swap them with one click.
- Hide the secondary column when you want to focus on one language.
- Click the refresh icon to **re-detect languages** in your content (handy
  after import, in case your file had locales the metadata didn't list).

The two columns are independent — typing in the secondary input never touches
the primary, and vice versa.

> **Tip:** the **Overview** section shows your translation completeness as a
> percentage per language, plus exactly which fields are missing. **Fill a
> language** there drafts everything a language lacks in one go: you read and
> edit the drafts, tick the ones to use, and nothing you already wrote is
> replaced.

## Build a Resume View

A **Resume View** is a curated subset of your master CV with its own intro,
styling, and section choices — that's what you actually send to a client.

1. Open **Resume Views** (under **Tailored CVs** in the sidebar) and add a new
   view.
2. Give it a name, a custom **introduction**, and (optionally) a page limit.
3. Tick the **sections** to include and drag them into the order you want.
4. For each included section, pick a **detail level** — *Off*, *Tabulated*
   (one row per item, in aligned columns), *Summary* (one line per item), or
   *Full*.
5. Exclude individual items you don't want in this view (e.g. early-career
   roles for a senior position).
6. Toggle **starred only** if the view should show only your starred
   projects/skills/etc.
7. Tune the **styling** (density, font, accent color, margins, tag style) and
   the **header/footer** (which contact fields, labels, separators, photo and
   logo placement, footer note) — these live on the view, not the master CV.
8. Open a section's **parts** to arrange what each item prints: drag the parts
   into order, hide them, make them bold or italic. The parts sit in
   groups (Heading, Details and Content, plus More details in *Full* mode);
   drag a part into another group or a group to move it whole, and give each
   group its own text size and separator.

The **live preview pane** re-renders as you tune the view, and shows a
page-count estimate against your page limit, so you can dial it in without
exporting first. Drag its edge to widen it. It scrolls to the section or item
you just changed, and each section row has a **Show in preview** button. A one-click **template** (compact technical, formal
management, minimal one-pager) is the fastest starting point — apply one,
then adjust.

## Export to PDF or Word

From inside the Resume View editor, pick the **export language**, open the
**Export view** menu, and choose a format:

- **PDF** — downloads a `.pdf` in one click. No print dialog, no pop-ups.
- **Word (.docx)** — downloads a `.docx` file. The first export fetches the
  word-export library (cached afterward), so the very first click can feel a
  touch slower. The file uses Word's own styles: section headings are
  **Heading 1**, item titles **Heading 2**, text **Body Text**, and the rest
  have styles named "CV …". To change the look of the whole document in Word,
  change the style (right-click it in the Styles gallery → Modify) rather than
  the text.
- **HTML (single file)** — one standalone page with its fonts inside.
- **Text (ATS)** and **Markdown** — ATS-friendly plain formats for application
  portals that mangle rich documents.
- **Europass XML** — the `SkillsPassport` file public-sector tenders often
  require. It carries identity, work history, education and languages (with
  CEFR levels); sections Europass doesn't define — projects, courses,
  certifications and so on — aren't part of that format, so reach for PDF or
  Word when you need them.
- **JSON Resume** — the open jsonresume.org format, for other tools.

Every export respects your view's section list, detail levels, exclusions,
styling, and header/footer — and all document labels (headings, months,
"Present", contact labels) come out in the export language.

## Snapshot history & undo

Resume Studio saves snapshots of your CV as you work: one per 10 minutes of
editing (the last 50 kept per CV), plus up to 20 versions that a sync, a
conflict or a restore replaced, and up to 20 saved by AI agents. The
**History** button in the header opens the list — pick any
entry, preview it, and restore it in one click.

- A restore is itself a saved mutation, so you can undo it (Ctrl/Cmd+Z) if it
  wasn't what you wanted.
- Snapshots are per-CV, so restoring one CV never touches another.

Beyond snapshots, the editor has **undo / redo** with debounced history:

- **Ctrl/Cmd+Z** — undo
- **Ctrl/Cmd+Shift+Z** — redo

Or use the arrow buttons in the header.

## Translation assist

When you start filling in the secondary language, two buttons appear next to
each field:

- **Copy from primary** — duplicates the primary value into the secondary
  field. No network, no provider needed. A good starting point if you'll
  edit the wording yourself.
- **Draft translation** — appears only when a translation provider is
  configured. Sends the field's primary value to your chosen provider and
  pre-fills the result. The draft is always flagged as **review-required**;
  editing the field clears the flag.

To turn on **Draft translation**, click the **gear icon** in the picker to
open **Settings**, then pick a provider:

| Provider | What you need | Notes |
|---|---|---|
| **LibreTranslate — local (Docker)** | Docker Desktop installed | You pick which languages to install (each a few-hundred-MB download on first start). Use Start / Stop / Check status. Fully self-hosted. |
| **LibreTranslate — remote URL** | The URL of a LibreTranslate instance you host | Optional API key. |
| **DeepL** | A DeepL API key | Free and Pro keys both work. Best quality for Norwegian/Swedish/Danish. |
| **Google Cloud Translation** | A Google Cloud API key | |
| **Microsoft Azure Translator** | The key + a region (e.g. `westeurope`) | |
| **Use the AI model from the AI assist tab** | An AI assist backend (next section) | Zero extra config — drafts run on that model. |

After saving, **Test connection** drafts one short phrase to confirm the
configuration works.

CV text only ever travels from your browser through the app to the provider
you chose — there is no Resume Studio backend in the loop.

## AI assist

The AI features — one-line summaries, "Bulk summarize", job-posting
tailoring, AI import, bulk add, skill suggestions, drafted highlights, the
anonymization check, and page-fit advice — all run on **one model you
configure** in **Settings → AI assist**:

- **Local Ollama (Docker-managed)** — the app starts the container and pulls
  your chosen model for you. Your CV never leaves the machine the app runs on;
  the buttons say so.
- **A remote Ollama, OpenAI, Anthropic, Google Gemini, Mistral, or any
  OpenAI-compatible endpoint** (LM Studio, Groq, OpenRouter…) — paste a URL
  and/or key. The buttons then say content is sent to that provider, and
  whole-CV tasks confirm once per session before the first send.

Pick a model — the field lists what your provider actually offers right now,
fetched from the provider itself rather than a built-in shortlist that goes
stale when a model is retired (for a local Ollama it also shows download sizes)
— then hit **Test** and Save. Every AI result is a
draft you review before it touches your CV.

No model configured? Every AI feature still works manually: copy the
generated prompt into whatever AI you already use and paste the answer back.
Nothing is ever sent by the app itself on that path.

If your model is a strong one, tick **This is a high-end model** in the same
tab to unlock the advanced assists — whole-CV review, consistency and voice,
the cross-language meaning check, achievement mining, the job fit report and
the ATS keyword audit. They open in the **AI advisors** side pane from the
header, which stays open while you move between sections. Tick findings off as
you fix them, or ask for a **suggested fix** and review it before it is
applied. A run can be cancelled while it works. See the
[feature list](features.html#the-advanced-assists).

Before you send a view, press **Check before sending** in its toolbar. It
needs no AI: it reads what the view will print in the export language and lists
anything that would come out in another language, client names that should be
hidden, dates that cannot be right and agent additions nobody has reviewed. The
same toolbar has **Interview brief** (what each claim invites an interviewer to
ask, for a posting you paste) and **Re-tailor** (suggested changes to this view
for a new posting; nothing changes until you tick and apply).

## Connect your own AI agent (MCP)

Instead of copying prompts back and forth, an AI tool you already use —
Claude Code, Claude Desktop, or any other MCP client — can read your CVs and
propose changes directly.

1. Open **Settings → AI agents** and tick **Allow AI agents to connect**. (On a
   shared server, only the owner can do this.)
2. Give the token a name, choose **What it may do** — *Propose changes* is the
   safe default — and **Which resumes** it may reach, then **Create token**.
3. Copy what the app shows: a ready-made `claude mcp add …` line for Claude
   Code, or a JSON snippet for other clients. **The token is shown only once.**
   Tools that connect by URL instead ask you to approve them in the app.

The agent can reach every field the editor shows. It may **add** on its own —
fill an empty field, add a project or a highlight, create a view. It can propose
everything else you do in the editor: take an industry or role off a project,
merge duplicates, reorder, delete or restyle a view. Anything that **rewrites or removes** waits in the
**Agent inbox** (the robot button at the top of the editor): open it, compare
the current and proposed text side by side, and accept or reject per change,
per item, or all at once. The number on the button is how many changes wait
for you. Each token's calls are listed under its Activity, and
you can revoke it at any time.

What the agent reads is sent to the AI service that tool uses, under that
service's terms. Agents are off until you turn them on.

## Sharing an instance with colleagues

Only relevant if you run Resume Studio as a **server** for more than one person.
The desktop app is single-user and never asks you to sign in.

**First run.** Start the server and look at its output: it prints a one-time
setup code. Open the app, enter the code, and create your account — it becomes
the **owner** and takes ownership of every CV already on the instance. Save the
recovery codes it shows you; that screen appears once.

At a web host, where the server's output is often hard to read, set
`RESUME_BOOTSTRAP_CODE` to a code of your own (at least 20 letters or digits)
instead, and remove it once the owner exists. A production server stays
locked — every page asks for the code — until then. Sign-ins end after 30 days
without use. See
[WEBHOSTING.md]({{ site.repo_url }}/blob/main/WEBHOSTING.md).

**Adding someone.** Open the account menu (the button with your name) →
**Team** → *Invite somebody*. Copy the link and send it to them however you
normally would. They open it, pick a password, and they are in.

**What they can see.** Nothing of yours, unless you share it. Each person's CVs
are private by default. Sharing one makes it **readable and not editable** — a
colleague opening it sees a read-only copy and cannot change your words. As the
owner you can see everyone's, which is what makes staffing and backups work.

**If someone forgets their password.** Any of these work:

- they use a **recovery code** from the set they saved when the account was made;
- you open the account menu → **Team** and press **Reset link** on their
  account;
- they click **Forgot password?** — only if you have configured email;
- and if *you* are locked out with no other owner, run `npm run recover` on the
  server, which lists the accounts and mints a link. That command belongs to a
  server run from source; for the web-host package or the container, see the
  last note in [WEBHOSTING.md]({{ site.repo_url }}/blob/main/WEBHOSTING.md).

**Handing over a CV.** If a résumé ends up owned by the wrong person — most
often after importing somebody's backup, since whoever imports it owns it — an
owner can reassign it from the picker. A file cannot prove who wrote it, so the
app never guesses from its contents.

## Sync CVs across computers

If you want the same set of CVs on more than one machine, use the backup
folder feature. **This is not real-time collaboration** — it's a sync for one
person hopping between computers.

1. On computer A, open **Settings → Sync & backup** and, under **Sync folder**,
   paste in a folder inside your cloud sync client (Google Drive, Dropbox,
   OneDrive). Save.
2. Use the app normally. Resume Studio writes **one JSON file per CV** in that
   folder, atomically, whenever your CVs change (about once a minute, only if
   something actually changed) — plus a shared registry file, so a single CV
   file can rebuild the skills and roles it references on a fresh machine.
3. On computer B, set the **same** folder in Settings. B pulls in A's CVs
   automatically — at launch, and then **continuously while it runs**: it
   watches the folder and merges anything newer your sync client drops in,
   within seconds, without a relaunch. (You can still force it from the
   picker's **Sync & backup** panel with **Restore from folder**.) If the CV
   you happen to have open was updated on the other machine, an **"updated on
   another device — Reload"** notice appears above the editor.

**Merge rules** (safe by design):

- A CV that's newer in the backup replaces the local copy.
- A CV that's only in the backup is added.
- A CV that's only local stays.
- A restore drops a snapshot first, so it's reversible from History.
- **The only thing that removes a CV is deleting it yourself.** Deleting one
  writes a marker — its id and the time, nothing else — that the other machines
  honour, so a delete on one computer doesn't come back from another. Edit a CV
  after deleting it elsewhere and the edit wins: a newer copy counts as a
  revival.

If you edit the *same* CV on two machines without syncing in between, the last
one to sync wins. (If a background sync brings in a change to a CV you have
open, the Reload notice offers it; if you *also* have unsaved edits, the next
save merges the two, and only a value both sides changed raises the
**Conflict** dialog for you to decide.)

## Backups

Two independent backup mechanisms; use whichever fits the situation:

- **Per-CV export** — with the CV open, **Settings → Sync & backup → Save this
  resume to a file** downloads a single `.json` file for it. Versioned and
  portable. Loading it from the picker creates a new CV rather than overwriting
  one.
- **Sync folder** (Settings → Sync & backup) — the per-CV JSON files in your
  cloud-sync folder, described above. **Export all resumes** in the same tab
  also downloads exactly those files as one `.zip`, which you can drop back on
  the picker later; it merges by CV rather than creating copies. On a server
  the tab is called **Backup**.

And, server-side, your saves are snapshotted automatically (one per 10 minutes
of editing, the last 50 per CV).

## Stopping & uninstalling

- **Stop the app** — tray icon → **Quit Resume Studio** (or close the
  launcher window / Ctrl-C in it).
- **Move the app** — drag the folder anywhere. Your data is in the per-user
  folder (see the [download page](download.html#what-you-get)), not in the
  app folder.
- **Uninstall** — first untick both boxes under **Settings → Start & menu**, so
  no menu or sign-in entry is left pointing at nothing; then delete the app
  folder. Delete the per-user data folder separately if you also want to remove
  your CVs.

## Troubleshooting

- **The browser didn't open.** Use the tray icon → **Open Resume Studio**, or
  open the URL the launcher window prints. Some pop-up / launch blockers
  prevent the auto-open.
- **Where are the logs?** `resume-studio.log` in the per-user data folder.
- **The app won't start.** It shows a **Resume Studio could not start**
  message naming the problem, with an **Open download page** button. Updating
  from inside the app needs the app running, so the fix is to download the
  latest release and unpack it over the app folder. Your CVs are kept in the
  per-user data folder and are not touched. The same applies if the app folder
  is missing files — usually after an interrupted update.
- **The app didn't come back after an update.** The page you had open keeps
  waiting and reloads itself when the new version answers. If it hasn't after
  two minutes, it shows a notice with a link to the download page — follow it,
  and unpack the new version over the app folder.
- **The update check fails.** You can always update by hand: download the
  latest release from
  [GitHub]({{ site.repo_url }}/releases/latest) and unpack it over the app
  folder.
- **"Draft translation" button is missing.** Open **Settings**, pick a
  provider, and save. With the Docker option, models download on first
  launch — until that finishes, drafts will fail and **Test connection**
  reports "not reachable".
- **AI buttons are missing.** No model is configured — set one up in
  **Settings → AI assist** (or use each feature's manual copy/paste path,
  which is always there).
- **"Restore from folder" is greyed out.** No backup file exists in the sync
  folder yet — click **Back up now** on the first machine first, and wait for
  your cloud client to sync the file across.
- **Conflict dialog popped up.** That CV was edited somewhere else (another
  browser tab, or another machine that synced first) and both sides changed the
  same values. Everything else has already merged; the dialog lists only those
  values and lets you **keep your version** of them or take the other side's.
- **The port is busy.** The launcher tries port 80 first (so the address needs
  no `:port` suffix at all), then 1923, then climbs from there. Check the
  launcher window for the actual URL. Pin one with `RESUME_LOCAL_PORT`, or in
  Settings → Local address.

If something else goes wrong, **[file an issue]({{ site.repo_url }}/issues)** —
paste what **Settings → Version → Copy diagnostics** gives you, and include
`resume-studio.log` and your OS.

---

That's the tour. **[Head back to the home page →](index.html)**
