---
title: "Features"
description: "What Cartavio Resume Studio does: side-by-side multi-language editing, Resume Views, PDF/DOCX/ATS export, imports, and optional AI assist."
---

[Home](index.html) · **Features** · [How-to](how-to.html) · [Download](download.html)

# Features

A tour of what Resume Studio does today. Most of these are visible the moment
you open the app — nothing here is buried behind config files.

## Editing

- **Dual-language side-by-side editing.** Every translatable field renders as
  two inputs at once. Pick any two of your supported locales as primary and
  secondary, swap them with one click, or hide the secondary column when you
  want to focus.
- **Translation assist on every field.** Each secondary input has a **Copy
  from primary** button (no network) and, when a translation provider is
  configured, a **Draft translation** button that pre-fills a machine
  translation for you to review. Drafts are always flagged as review-required.
- **Drafts that keep your terms.** A draft reuses the wording you already have:
  a skill, role, industry or title you have named in both languages is
  translated the way you wrote it, and a name you wrote the same way in both
  (a customer, an employer, a school) is left as it is. This works with DeepL,
  Google and the AI-model option; LibreTranslate and Azure translate the text
  as it stands.
- **Multiple translation providers.** LibreTranslate (Docker-managed local
  instance with a pick-your-languages install, or a remote URL you host),
  DeepL, Google Cloud Translation, Microsoft Azure Translator — or the AI
  model you configured for assist, with zero extra setup. Switch between
  them from Settings.
- **Re-detect languages.** A refresh button in the language switcher scans
  your content and adds any locale it finds to your supported list — handy
  after importing a CV.
- **Profiles with their own competencies.** Write several **profiles** — each a
  tag line plus a short and a long summary — and let every Resume View present
  one. The profile's tag line becomes that view's resume title. Each profile
  owns an ordered set of **key competencies** that travel with it: a view shows
  exactly the competencies of the profile it presents, in the order you set on
  the Profile page (drag to reorder, or pull in a batch of existing ones with
  checkboxes). Competencies live in a shared library, so the same one can belong
  to several profiles when you want to reuse it — and the Key Competencies page
  shows which profiles each one belongs to.
- **Course, certification and presentation dates & categories.** Group courses
  and certifications with a shared set of categories (an editor-only organizing
  aid, never exported) and filter by them while editing. Courses and
  presentations take a from/to date range like your other timeline sections — so
  a talk you've given regularly over a period reads correctly.
- **Rich text where it matters.** Project and role descriptions support
  bold, italic, underline, and bullet/numbered lists — and a collapsed card's
  preview shows that formatting, so a list reads as a list.
- **Collapsed cards you can scan.** A closed card shows the short facts you look
  for in a long list: a project's country, industries, team size and
  allocation; an employment's country; an education's country, study abroad and
  grade.
- **Countries where they matter.** Projects, employments and educations take a
  searchable country picker. Unset means "home" (your place of residence), so
  moving abroad moves every unset item at once; **No country** and
  **Multinational** cover the rest, and a view can print the country always or
  only when it isn't home.
- **Client contact persons on projects.** Keep the people at the client who can
  vouch for a project — name, role, phone, email — with one marked primary.
  They export only when a view switches them on, never on an anonymized project.
- **Reference consent.** Track whether each referee agreed to be named and when
  it was confirmed. The Overview warns about a referee your views export whose
  consent was never confirmed, or was confirmed more than two years ago.
- **A readable address per CV.** Each CV opens at an address made from its
  email (`/r/name-company`) instead of a long id; old links keep working.
- **Short descriptions that fit one line.** The field grows to show the whole
  text, and a counter under each language shows how much of one printed line it
  uses at the default font and size, turning amber when it would wrap.
- **Dates you can read back.** English dates are written day first
  (DD/MM/YYYY), and a typed date is read back to you ("Reads as 3 April 1980").
- **A side dock for the helpers.** The keyword check and the AI advisors open
  in a dock beside the editor that narrows it instead of covering it.
- **A start for an empty CV.** A new resume opens on a short "Start here" list,
  and its record takes the person's name once you enter it. Each browser tab is
  titled after the resume and the page or view it shows.
- **Profile photo and company logo.** Uploaded, downscaled in-browser,
  embedded in exports.
- **Drag-and-drop reordering** on every section, with keyboard up/down
  buttons retained for accessibility.
- **Undo / Redo** with debounced history (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z).
- **Global search** (Ctrl/Cmd+K) across every section, skill, role, and the
  header — jump straight to any item.
- **Career timeline.** An overview chart of employments, education, and
  projects, with work-history-gap detection and a full-width zoom.
- **Cross-language drift check.** The Overview flags fields whose two
  languages have drifted apart — a number that changed on one side but not
  the other (a wrong headcount, a dropped percentage, a timeline that runs a
  year longer in one language), or prose that grew in one language while the
  other stayed a stub. Click a flag to jump straight to the field. It's the
  natural companion to the completeness meter: one tells you what's missing,
  the other what's out of sync.
- **Freshness warnings.** The overview flags expired or expiring
  certifications and suspiciously long "ongoing" items; anything you've
  checked can be snoozed for a year.
- **Claims your CV can back up.** Offline checks on the Overview flag an
  "expert" rating with no dated project behind it, a showcased skill no project
  uses, a competency nothing mentions — and the same sentence sold twice in
  different items.
- **Project debrief.** When a project ends, the Overview offers a five-question
  debrief that turns your answers into highlights, skills and a summary for you
  to review. The questions need no AI; the answers can go through your model or
  any AI you paste them into.

## Skills, roles & categories

- **Shared registries.** Skills, roles, and industries live once and are
  referenced everywhere — rename a skill and every project updates.
- **Registry merge.** The "Løsningarkitekt" vs "Løsningsarkitekt" problem:
  pick one as canonical, the other gets rewritten everywhere it's referenced
  and removed.
- **Skill categories & showcase.** Group skills into your own categories
  (drag-and-drop between them), highlight the ones to showcase, and the
  exported "Skills Showcase" section builds itself from those choices.
- **Curated skill library.** Autocomplete against 1,200+ canonical skill
  names so imports and typing don't mint near-duplicates; related-skill
  suggestions; one-click **auto-categorization** of uncategorized skills —
  offline, no service involved.
- **Skill matrix.** An exportable skill × years × proficiency × last-used
  table derived from your project history.

## AI assist — bring your own model

One model powers every AI feature, and you choose where it runs: a **local
Ollama** (the app can run it in Docker for you — your CV never leaves the
machine), **OpenAI**, **Anthropic**, **Google Gemini**, **Mistral**, or **any
OpenAI-compatible endpoint** (LM Studio, Groq, OpenRouter, …). The model field
offers a live pick-list of what your provider actually has. Every AI button
states plainly whether content stays on the machine that runs Resume Studio or goes to your provider,
results are always drafts you review before they touch your CV, and with no
model configured the buttons simply hide. Every feature also has a **manual
path** — copy a generated prompt into whatever AI you already use and paste the
answer back — so nothing requires an API key.

- **One-line summaries.** Draft a short description from a long one — per
  field, or "Bulk summarize" for a whole section at once (with a confirmation
  that explains what will run, and a choice to fill only empty fields or redo
  them all). A bulk run that stops partway — a quota, an error, Stop — can be
  continued, and runs are paced for providers with per-minute limits.
- **Key extract from a testimonial.** For recommendations, the assist quotes the
  core point in the recommender's own words rather than summarising it.
- **Job-posting tailoring.** Paste a posting and get a proposed view:
  section detail levels, item exclusions, a drafted intro, and a gap list.
- **Skill suggestions.** Propose the skills a project's prose demonstrates,
  matched against your existing registry so it links "React" rather than
  minting "React.js".
- **Drafted project highlights** from the project description.
- **Strengthen the wording.** Coach an existing description into tighter,
  stronger prose — grounded in what you actually wrote, never inventing
  employers, numbers, or claims. It sees the entry's own fields (name, dates,
  issuer…), so it won't restate them or ask you for facts that already have a
  field — and text that already reads well is told so instead of reworded.
- **Assists keep working while you do.** Start one and carry on — move to
  another item, another section, or reload the page. The spinner is still there
  when you come back, a finished suggestion waits until you accept or discard
  it (ticks and all), and a notice tells you the moment it's ready wherever you
  happen to be.
- **Anonymization check.** Scan a view for real client names that leaked
  through in prose, in the language you are exporting. It runs for a view that
  anonymizes every client and for single projects set to anonymize theirs.
- **Cover-letter draft.** Turn a job posting plus the CV you're sending into a
  drafted letter body — grounded in your real experience, never invented.
- **Page-fit advice.** When a view runs over its page limit, get concrete
  suggestions for what to cut.
- **AI import and bulk add** — see the Import section below.

### The advanced assists

If the model you configured is a strong one, tick **“This is a high-end model”**
in Settings and a second tier appears. These read the *whole* CV and make
comparative judgements about it — the kind of work a small local model answers
fluently and wrongly, which is why you declare it rather than the app guessing.
With the box unticked they are simply not there.

- **Review my whole CV.** A prioritised list of what a reader would hold
  against it: descriptions with no outcome, wildly uneven detail, repeated
  phrasing, timeline gaps. Every finding links straight to the item.
- **Consistency & voice.** One register across the document — same person, same
  tense, technology names spelled the same way — as a batch of before/after
  rewrites you tick to apply.
- **Cross-language meaning check.** Does the Norwegian actually say what the
  English says? Catches dropped sentences and terms translated three ways.
- **Achievement mining.** Finds outcomes buried in long prose and proposes them
  as highlights or competencies — quoting the sentence that supports each one,
  and filling both language columns.
- **Job fit report.** Requirement by requirement against a posting: what you can
  evidence, what you can't, and what you *nearly* can — the gap you can close
  honestly by naming something you already did.
- **ATS keyword audit.** Reads the text a view actually exports and reports
  which of a posting's terms appear in it. **The first pass needs no AI at
  all.** Its most useful verdict is “in your CV but excluded by this view” —
  fixed by re-including an item, with no writing.
- **Profile generator, view introductions, and “what's missing” per section.**
- **Registry hygiene.** Proposes skill merges and categories for the
  uncategorised tail. Proposal-only: nothing is pre-ticked, every row states
  what it deletes and how many references it rewrites, and a confirm names the
  totals first.
- **Cover-letter angles and critique.**
- **Interview brief.** For a view and a job posting: what each claim invites an
  interviewer to ask, what to have ready, and which claims nothing in the
  document backs up. Copy it or download it as text or Markdown.

Every sentence an advisor quotes from your CV is checked against the CV: a
made-up quote does not count as proof, and the panel says how many were
affected. Any run can be **cancelled**, and a reply the model cut short says so.

Three more helpers need only an ordinary model, a translator, or nothing:

- **Re-tailor a view.** Check an existing view against a new posting and get
  suggested changes with reasons, including which of your own choices each would
  reverse. Nothing changes until you tick and apply.
- **Fill a language** (Overview). Draft everything one of your CV's languages is
  missing in one go, read and edit the drafts, and tick the ones to use. Text
  you already have is never replaced; one undo takes the batch back.
- **Checks that need no AI.** *Check before sending* (view toolbar) reads what a
  view will print in the export language and lists text that would come out in
  another language, client names that should be hidden, impossible dates,
  unreviewed agent additions and links that will not print. *Unlinked skills*
  (Skill Registry) finds registry skills your text names but never links. The
  *terminology check* (Overview) finds one term spelled or translated in more
  than one way.

The advisors live in their own **side pane**, opened from the header and kept
open while you move between sections; it narrows the editor instead of
covering it. Findings become a **checklist** you tick off as you fix them, and
each review finding offers a **suggested fix**: a separate writing pass for
that item alone, shown as a proposal you review before it is applied.

Runs survive you walking away from them: results are kept per CV, so you can go
and fix the thing a finding just told you about and come back to the rest.

## AI agents (MCP) — let your own AI work on your CV

Turn it on under **Settings → AI agents** and an AI tool you already use —
Claude Code, Claude Desktop, any MCP client — can read your résumés and propose
changes directly, instead of you copying prompts back and forth. It can reach
every field the editor shows: the header, references, cover letters, the
registries, a project's industries, roles and skills (by name or id), the order
of a section and whether an item is hidden from exports. It can also take a role
or industry off one item, merge or remove registry entries, remove or reorder
highlights, add a language, and work on your views: create, delete, reorder and
restyle them, letterhead and footer included.

- **It may add; only you may replace or remove.** Filling an empty field,
  adding a project from your notes, a highlight, a skill, or a tailored view
  are additions. Rewriting your text, changing a customer, employer or date,
  starring, and removing anything always wait in the **Agent inbox** (the robot
  button at the top of the editor), where you accept or reject each change on its
  own, a whole item, or everything — applied as one undo step.
- **Proposals only, unless you choose otherwise.** A token can also be
  read-only, or allowed to make additions directly; those are flagged on the
  item and in the view editor until you have approved or reverted them, one by
  one or together, so nothing an
  agent invented reaches an exported CV without you being told.
- **You choose the reach.** All your résumés, a few of them, or only what one
  view exports (anonymization included) — the right grant for letting someone
  else's agent ask about your CV. Any résumé can refuse agents altogether.
- **It cannot overwrite what it did not read**, and it cannot overwrite an edit
  you made after it read: changed text is skipped, never forced. To propose a
  removal it must give a reason; to propose a replacement it must quote what it
  read. A change to a view lists each setting before and after. Turning off a
  view's anonymization always waits for you. A change to a project's industries, roles or skills always waits for
  you.
- **It cannot flood you.** No new proposals while 50 wait for review, and at
  most 50 changes per batch and 500 a day.
- **Every call is listed** under the token's Activity, and any token can be
  revoked at once. Tokens expire.
- **Connect by token or by URL.** Settings shows the exact line for Claude Code;
  tools that connect by URL ask you to approve them in the app instead. The
  desktop build also ships a small bridge for tools that can only launch a
  local command.

What an agent reads is sent to the AI service that tool uses, under that
service's terms. It is off until you turn it on.

## Teams and accounts (self-hosted)

The desktop app never asks you to sign in — it is your machine, and a login
screen would be friction and nothing else. A self-hosted instance can hold
several people instead.

- **Setting it up is one code.** The server prints a one-time setup code when it
  starts with no accounts. Spend it, and the account you create becomes the
  **owner** and takes ownership of every résumé already there.
- **Invite by link.** The owner generates a single-use link and passes it on
  however they already talk. No email server required.
- **Your résumés are private by default.** Nobody else on the instance sees
  them until you share one — and sharing makes it **readable, never editable**.
  A colleague opening a shared CV gets it read-only; they cannot change your
  words.
- **The owner can see everything.** Deliberate, and stated plainly here because
  it is the sort of thing you should not discover later: it is what makes
  staffing work, whole-instance backups, and recovering a CV after somebody
  leaves possible.
- **Sign in with your username or your email** — whichever you remember.
- **Four ways back in** if you forget your password: a recovery code you saved
  when the account was made, a link the owner mints for you, an email link if
  the owner has configured mail, or — for an owner locked out with nobody above
  them — a command run on the server itself.

Email is optional and off unless the owner configures it. It is used for exactly
two things: a password-reset link and confirming an address. **No CV content is
ever emailed**, and an address only receives resets after its confirmation link
has been followed.

## Multi-resume

- **One app, many master CVs.** Keep separate CVs for different lines of
  work, joint ventures, or career chapters. The picker is the home screen;
  each CV has its own URL, history, and supported languages.
- **Per-resume language pair.** Each CV remembers which two languages you
  were last editing in.
- **"Who knows what" skill matrix.** With more than one CV in the instance, the
  picker offers a skill × person grid across everyone — who has which skill and
  at what proficiency, with a filter for the skills more than one person shares
  (team overlap) versus the ones only a single person holds (bus-factor risks).
  Click a name to open that CV.
- **Shared registries across CVs.** From the same panel, "Share registries
  across resumes" links matching skills, roles and industries to one shared
  registry — after which renaming a skill in any CV updates it in all of them,
  while each person keeps their own proficiency and highlights.

## Resume Views — targeted exports

- **Curated subsets of the master CV.** A view names a set of sections to
  include, items to exclude, a starred-only toggle, and a custom intro.
- **Purpose note.** Jot down why a view exists — which client, tender, or role
  it's for — as a private reminder shown on the view (with an edit pencil).
  It's never exported.
- **Per-section detail levels.** Each section can be Off, Summary, Tabulated
  (aligned columns), or Full — so a one-pager and a deep technical CV share
  the same source data. Sections can also flip to starred-only individually
  and be bulk-selected by type facets (e.g. only Research publications).
- **Per-view styling.** Density, body size, fonts, heading and accent
  colors, page margin, tag style, item dividers and bullets, section icons,
  custom section headings, date formats, per-section sort and summary
  layout — all stored on the view, not the master CV.
- **Arrange every fact of an item.** Each section's items are a list of parts —
  title, client, role, dates, country, description, highlights, skills, links —
  that you drag into order, show or hide, and make bold or italic. A view-wide default by role (title,
  organisation, dates…) sets every section you haven't arranged yourself.
- **Part groups.** An item's parts sit in groups — Heading, Details and
  Content, plus More details in Full mode — that you drag into any order, each
  with its own eye, text size and (for the line groups) separator; More details
  starts hidden. A part can start a new line of its group, so a heading can run
  over two lines and still be one heading. Drag parts from group to group: a
  description or a skill list can sit among a full item's details. Dragging a
  group carries the whole group.
- **A text size per group**, in steps up or down from the view's body size, so
  the body size still scales everything together. By default an item's content
  prints one step smaller than its heading and the details line two steps
  smaller, in the preview, the PDF and the Word file alike.
- **The small wording choices.** How dates read — Mar 2021, March 2021,
  03/2021, 03.2021, year first, or the year alone; how long each item lasted
  after its dates —
  (3y 2m), 3 yrs 2 mths or 3 years 2 months, in the export language; how an
  ongoing end reads (Present, Today, Ongoing, an open dash, or your own words);
  how team size reads ("Team of 5", "5 people"…); and which separator goes
  between roles or between the heading parts.
- **Columns that line up.** Optional tab stops in a summary line start what
  follows in a column shared across the section's items, so dates of different
  widths no longer zig-zag. Bullets work on summary lines too.
- **A view's own order.** "Custom (this view)" lets one view order a section's
  items its own way without touching the master order or any other view.
- **Start a section on a new page** — and the app tightens the spacing before
  the break, a step at a time, when that saves a page holding a few stray lines.
- **Read-through mode.** Read the view as one flowing document, flag what needs
  fixing as you go, and jump to each flag; the flags stay until you clear them.
- **Configurable header and footer.** Choose which contact fields appear,
  the labels and separators, name/title type size, photo and logo placement,
  and a footer note.
- **Live preview pane.** The document re-renders as you tune the view, with a
  page-count estimate against your page limit. Drag its edge to make it wider.
  It follows what you are configuring: changing a section's settings scrolls to
  that section, turning an item on or off scrolls to that item, and each
  section row has a "Show in preview" button.
- **Lead-ins and section notes.** An item's link and a project's highlights
  can have a lead-in, with a bold and italic of its own: a preset in the
  export's language ("Read more:" or one that fits the section, such as "Case
  study:", "Verify:" or "Slides:"; "Results:" or "Key achievements:" for
  highlights), or your own words. The note on
  Promoted Projects can be bold, aligned and spaced as you like.
- **Export templates.** Named presets (compact technical, formal management,
  minimal one-pager) that seed a view's style, header/footer, and section
  detail in one click.
- **Job-posting tailoring.** Paste a job posting and run it with your
  configured model in one click — or copy the generated prompt into any LLM
  and paste the answer back. Either way the view reorders and trims itself
  for that role, as a proposal you review first.
- **Page limit with real advice.** Set a page budget, watch the live
  page-count estimate, and ask the AI what to cut when you're over.
- **Anonymized variants.** A per-view toggle that anonymizes customers and
  redacts references to initials — for tenders and broker submissions. An
  anonymized project prints neither its client contacts nor its case-study
  link, since both usually name the client.
- **Per-view export language** — the same view can ship in English to one
  client and Norwegian to another.
- **Promoted Projects** and **Skill Matrix** as synthetic sections — surface
  starred projects or a skills table without restructuring the master.

## Cover letters

- **A letter per application, paired with a view.** A cover letter is its own
  document that references the Resume View it accompanies — write several
  against one CV, one per role you apply for.
- **Drafted from the posting.** Paste the job posting and draft the letter body
  with your configured model (or copy the prompt into any LLM), grounded in the
  CV you're actually sending — it won't invent employers or numbers.
- **Matching letterhead.** The letter borrows the linked view's fonts and your
  contact details, so letter and CV read as one submission. Export to PDF,
  DOCX, or plain text, in any of your languages.

## Export

- **What you previewed is what you send.** The live preview, the PDF, the Word
  file and the ATS text state the same facts and honour the same style choices.
  Optional extras — links, team size and allocation, referee contact details,
  grades, expiry dates, locations — are switched on **per view**, so what an
  export contains is something you chose rather than a side effect of which
  button you pressed. Every group starts off.
- **PDF** — a one-click vector download, rendered from the same section
  catalog as the preview.
- **DOCX** (`.docx`) via the [`docx`](https://docx.js.org/) library, lazy-
  loaded so the bundle only grows when you actually export. The file uses
  **Word's own styles** (Heading 1 for sections, Heading 2 for items, Body Text,
  and named "CV …" styles for the rest), so changing a style in Word restyles
  the whole document.
- **Plain text & Markdown** — ATS-friendly exports for application portals
  that mangle formatted documents.
- **A single HTML file** — the view as one standalone page with its fonts
  inside, which opens from disk with no internet connection.
- **JSON Resume** — the open [jsonresume.org](https://jsonresume.org/) format,
  for other tools and themes. It exports the view, so exclusions and
  anonymization hold.
- **Real links.** Every web address in an export — a case study, a credential,
  a referee's LinkedIn — is a clickable link in the PDF, the Word file and the
  preview.
- **Europass XML** — the `SkillsPassport` format EU and Norwegian public
  tenders ask for, and the round-trip partner of the Europass import. Covers
  identity, work history, education and language skills (with CEFR levels);
  the sections Europass has no concept of stay in the richer PDF/DOCX exports.
- **Fully localized output.** Every piece of document chrome a client reads —
  section headings, month names, "Present", contact-field labels, skill-matrix
  columns, language levels — ships translated in all 15 offered languages, so
  a Norwegian or German export never leaks English labels.
- **Language proficiency done properly.** Spoken languages render as a
  compact one-liner or a full Europass CEFR passport (A1–C2 per skill),
  your choice per view.

## Import & backup

- **CVpartner JSON import.** The importer handles both shapes CVpartner
  emits (object and interleaved-array localized values), normalises `int` →
  `en`, scans content for under-declared locales, and links projects to work
  experiences through the source IDs.
- **LinkedIn import.** Drop the LinkedIn data-export `.zip` on the picker and
  get a working resume.
- **Europass import.** Reads both SkillsPassport XML and Europass profile
  JSON.
- **JSON Resume import.** A `resume.json` from jsonresume.org becomes a CV,
  skills with keywords included.
- **AI-assisted import from PDF or Word.** Paste your CV's text and run the
  import with your configured model in one click — or download the
  [instruction template](ai-import-template.html), run it in any LLM, and
  paste the JSON back. Either way you preview the result before it becomes a
  resume.
- **Per-section bulk add.** Paste raw source material (an old CV chapter, a
  course list, a project log) and turn it into many items in one reviewed
  batch — with the same one-click-or-manual AI choice, and duplicates
  detected against what the section already has.
- **Portable JSON backup.** "Save this resume to a file" in Settings → Sync &
  backup; versioned format with a migration scaffold so older backups keep
  loading.
- **Export and import everything.** "Export all resumes" downloads one `.zip`
  of every CV; importing it (or a single file from a sync folder) on another
  instance merges by CV instead of creating copies.
- **Server-side snapshot history.** Saves are snapshotted — one restore point
  per 10 minutes of editing, the last 50 per resume, plus up to 20 versions a
  sync, a conflict or a restore replaced, and up to 20 saved by AI agents, which
  never push yours out. The header's **History** button restores any
  version — and the restore itself is undoable.

## Persistence & offline tolerance

- **Auto-save** to a local SQLite database (debounced ~1 s).
- **localStorage fallback** per resume, so a momentary outage never costs
  work. Edits flush the moment the server returns.
- **Status visible in the header** — Saving / Saved / Offline / Queued /
  Conflict, with a count of any resumes still waiting to sync.
- **A warning before a CV gets too heavy.** The picker shows a CV's size, and
  how much of it is images, once it passes 1 MB, and marks it more strongly
  from 2.5 MB, where the browser's offline copy is at risk. A save over 10 MB
  is refused and says why. The picker's footer shows the database size.
- **Optimistic concurrency with a merge.** If two devices race on the same
  resume, edits that touch different values merge silently. Only a value both
  sides changed reaches the **Conflict** dialog, which lists just those values
  and lets you keep your version of them or take the other side's.

## Cross-computer sync (desktop)

- **Backup folder in your existing cloud sync** (Google Drive, Dropbox,
  OneDrive). Resume Studio writes **one JSON file per CV** there, atomically,
  and merges newer content back in **continuously while it runs** — not only at
  launch — so edits made on another computer land within seconds of your sync
  client delivering them, even if you leave the app open for days. If the CV
  you're viewing was updated elsewhere, a small **"updated on another device —
  Reload"** notice appears.
- **One file per person, on purpose.** A CV is one identified individual's
  data, so removing someone from your backups is deleting one file — not
  editing a document that holds everybody. You can also hand a single CV to
  someone by sending its file.
- **Newest-wins per CV.** A restore drops a snapshot first, so it's reversible
  from History. Nothing is removed except CVs you deleted yourself: a deletion
  writes an id-and-timestamp marker the other machines honour, and a copy saved
  *after* the deletion counts as a revival and is kept.
- **No real-time multi-writer.** Designed for one person hopping between
  computers, not for two people editing the same CV at once.

## Updates and the desktop app

- **Automatic updates.** The desktop app checks GitHub Releases daily (or on
  demand from the tray / Settings) and installs a new version in place with
  one click — no reinstall, your data untouched. The browser tab you had open
  reloads itself onto the new version, instead of a second window opening.
- **Updates on a web host too.** The web-host package installs a new version
  from Settings → Version, or by itself once a day if the owner ticks
  *Install new versions automatically*. It copies the database first, and a
  version that will not start is undone without anyone touching the server.
  Every update, desktop or hosted, must carry the Resume Studio release
  signature, or it is not installed.
- **A way out when it won't start.** If the app cannot start — or does not come
  back from an update — it says so and offers the download page, so you can
  unpack a fresh copy over the old one. Your CVs live in a separate folder and
  are not touched.
- **Copy diagnostics.** Settings → Version copies the version and the last
  sync, update and server problem, ready to paste into a bug report.
- **In the Start menu, and at sign-in if you like.** The first launch adds the
  app to the Start menu (Windows), the Applications folder (macOS) or the
  application menu (Linux). Settings → Start & menu can also start it quietly
  in the tray when you sign in.

## Privacy & security posture

- **Your CV never leaves your machine** unless you point translation or AI
  assist at a remote provider — and the app says exactly where content goes
  before you run anything. Local options (Docker LibreTranslate, Ollama)
  keep everything on your computer.
- **No Cartavio account, no telemetry, no analytics.**
- **Loopback-only on desktop.** The local server binds `127.0.0.1` — the app
  is never exposed to your network, including when you reach it under the
  friendly local name (`resumestudio.localhost`) instead of the IP.
- **Accounts when self-hosted.** A server holds personal accounts with
  private-by-default CVs (see Teams and accounts above). A production server
  starts locked: nothing is reachable until the owner account is created with a
  one-time code, so a fresh install on a public address is never open. A server
  you choose to run without accounts listens on its own computer only.
  Sign-ins end after 30 days without use.
- **Content sanitised at the render boundary.** Rich text, view styling, and
  imported view configs are sanitised before they reach the export or preview
  pipelines.

The full detail — every host the app can contact, what each provider receives,
how sync folders and deletion work — is in
[PRIVACY.md](https://github.com/sveinmagnus/resumestudio/blob/main/PRIVACY.md).
To report a security issue, see
[SECURITY.md](https://github.com/sveinmagnus/resumestudio/blob/main/SECURITY.md).

---

Ready to try it? [Head to the downloads.](download.html)
