# Changelog

Notable changes to Cartavio Resume Studio. Newest first.

The version a build reports is the git tag it was built from; anything else
reports `Dev-<commit>`. Desktop builds update themselves — see
[DESKTOP.md](./DESKTOP.md).

## Unreleased

### Fixed

- **Shared registry: C, C# and C++ are three entries.** They were stored under
  one, so publishing a resume that had C and C++ linked both to the same
  shared entry, and the next time the resume opened they took its name. The
  registry now also keeps skills, roles and industries written in another
  alphabet (Cyrillic, Greek, Chinese): those were not published at all, or
  all landed on one entry. "Who knows what" lists them separately too.
- **The registry you already have is brought along when the app starts.**
  Nothing is deleted and no resume is rewritten. A skill that was linked to
  the wrong shared entry is unlinked the next time its resume opens and keeps
  its own name; publish the resume again to share it under the right one. If a
  skill was already renamed and saved (two skills called "C#"), rename it
  back by hand, or take the name from a snapshot from before.
- **Sync with a computer on an older version is safe for this one**: the names
  in its files are read, not the old keys. Update every computer that shares
  the folder, since an older one still merges these names for itself.
- **Renaming a shared entry to a name another entry has no longer fails.** Both
  entries are kept.

## 1.3.11 — 2026-12-29

### Added

- **Word files use Word's own styles.** A section heading is "Heading 1", an
  item title "Heading 2", body text "Body Text", and the rest have named styles
  of their own ("CV Item Details", "CV Tags", "CV Summary Line"…). Change a
  style in Word and the whole document follows; the same goes for a cover
  letter. Section headings are stored as written and put in capitals by the
  style, so that can be switched off too, and headings stay with the text under
  them across a page break. The file looks the same as before.
- **Check before sending.** The view editor has a new check that reads what a
  view will print, in the language you are exporting. It lists text that would
  come out in another language, client names that should be hidden, dates that
  cannot be right, additions by an AI agent nobody has reviewed, and links that
  will not print. It updates as you edit and needs no AI.
- **Skills you wrote about but never linked.** The Skill Registry page lists
  skills from your registry that a project, course or certification names in
  its text without linking. Tick the ones that are right and link them in one
  step. No AI.
- **Terminology check.** Overview shows terms you have written in more than one
  way, and titles translated differently in different places or differently
  from your registry. Each place opens with one click. Nothing is changed for
  you. No AI.
- **Fill a language.** Draft everything one of your CV's languages is missing
  in one go, from Overview. You read and edit the drafts and tick the ones to
  use. Text you already have is never replaced, and one undo takes the batch
  back.
- **Interview brief.** For a view and a job posting: what each claim invites an
  interviewer to ask, what to have ready, and which claims nothing in the
  document backs up. Copy it or download it as text or Markdown.
- **Re-tailor a view.** Check an existing view against a new posting and get
  suggested changes with reasons, including which of your own choices each
  would reverse. Nothing changes until you tick and apply.
- **Cancel a running AI assist.** Every assist has a Cancel button while it
  works. It stops the request, and a result you already had comes back.
- **You are told when an AI reply was cut off.** A reply that hit the model's
  length limit says it may be incomplete, and a model that used its whole
  budget before answering says that instead of showing a confusing error.

### Changed

- **Quoted evidence is checked.** Find buried achievements, the job fit report
  and the keyword check now verify every sentence the AI quotes from your CV. A
  made-up quote no longer counts as proof, and the panel says how many were
  affected. The job fit report shows the words each match rests on.
- **The AI advisors see more of the CV.** The skills, roles and industries
  linked to each entry, your spoken languages, certificate expiry dates and
  today's date. "Do my two languages say the same thing?" now compares job
  titles and other titles, not only descriptions. "Suggest what to cut" knows
  how old each entry is.
- **Long descriptions can be rewritten.** The AI assists no longer refuse a
  rewrite of a text over 4,000 characters; the limit follows the text.
- **Assists work better with reasoning models.** Every run leaves room for a
  model that thinks before it answers.
- **Clearer wording on where your text goes.** With a local model, the app says
  the text stays on the machine that runs Resume Studio, which on a hosted
  server is not your own computer.
- **A drafted cover letter waits for you.** The draft stays with its letter
  when you leave or reload, until you use or discard it. A draft for an empty
  letter is now also shown first instead of being written straight in.

### Fixed

- **"Tailor a view" and "Suggest what to cut" no longer send the AI the name of
  a client the document hides.**
- **An accepted achievement lands in the language the AI read**, also when you
  have switched language since.
- **A model served through Ollama's cloud is no longer described as local**, and
  a local model at an IPv6 address is.
- **Agent inbox: a new view that would show client names its base view hides
  says so**, instead of waiting for approval with no reason shown.
- **Suggested skills for an anonymized project no longer send the AI the
  client's name** where the project's own description mentions it.
- **A pasted job posting cannot steer the AI.** Job fit, the cover-letter draft,
  its angles and second opinion, and the ATS audit now tell the model the
  posting is text to read, as view tailoring and the interview brief already did.
- **A drafted cover letter no longer keeps its own sign-off** when the model
  put a blank line between "Kind regards" and the name.
- **Interview brief: a long claim quoted correctly is kept.** It was cut to
  600 characters before being checked against the CV, and then dropped as not
  found.
- **Check before sending sees text whose other language slot is empty in an
  imported file**, so an English fallback there is reported like any other, and
  it reports a Skills Showcase heading an agent added that nobody has reviewed.
- **Agents: changing an entry of an empty list gets a plain refusal** instead
  of an impossible index range.
- **A Word file's document properties carry a title and the app's name**, with
  times written the way Word writes them.
- **A font chosen for the name or title in a view's header is kept.** Only the
  four oldest choices were, and any other pick from the list fell back to the
  default in the preview and every export.
- **Agents: two "add a language" changes in one batch no longer lose one of
  them**, and a new view that lists items to include without naming sections now
  reads the sections it copies.
- **Agents: a date that does not exist (31 February) is refused** instead of
  rolling over to the next month.
- **Agent inbox: a link sent by registry id shows the entry's name**, not the id.
- **A text field damaged by an old import is no longer offered for an AI
  rewrite**, which could have replaced it with scattered characters.
- **A drafted view introduction that begins and ends with quoted phrases keeps
  its quote marks.**
- **A recommendation's link now takes its lead-in, bold and italic.** The
  controls were there, but no export drew them: "LinkedIn:" and the emphasis
  appeared in neither the preview nor the PDF, Word or text.
- **Skill chips follow their group's text size in PDF and Word**, as they did
  in the preview only. The inline skill list resizes too, and reads the same in
  the preview as in the exports (the label italic, the names upright).
- **A project with no customer no longer gets an italic heading** when the view
  uses the customer as the heading and the project name stands in.
- **An item with nothing left to show leaves no empty box in the preview.**
- **The custom separator field stays put while you retype it**, instead of
  vanishing when emptied.
- **Dragging a part onto its own place changes nothing**, so a section that
  follows the view's defaults keeps following them.
- **The short-description length hint counts at the size the text prints in**
  (it measured a larger size and warned too early).
- **Closing a side pane returns keyboard focus** to where it was opened from.
- **Agent inbox: accepting a change the agent has since withdrawn no longer puts
  it in the resume.** The inbox checks what is still waiting first, and takes an
  accepted change out again if the server will not record it.
- **Agent inbox: reverting one of an agent's additions keeps a skill, role or
  industry it created** while another item still uses it.
- **Agent inbox: what "Revert all" has to leave alone stays flagged.** An
  addition edited since cannot be reverted, and it used to count as looked at;
  now it keeps its marker until you choose Looks right.
- **AI drafts for an anonymized view or project no longer receive the client's
  real name.** The introduction draft, the cover-letter draft, its angles and
  its second opinion sent the recorded customer; they now get the alias the
  export prints, in the evidence text too.
- **Make the writing consistent and Suggest a fix read each text in full** and
  keep its paragraphs; they warn where bold or lists would be lost. A long
  description used to be rewritten from its first 1,200 characters and lose
  the rest.
- **A suggested rewrite never lands on text you edited after the run**, also
  when the reply was pasted from another AI, and it goes to the language it was
  written for. Results from before this update ask to be run again.
- **These two assists no longer rewrite a recommendation**, or fill a field
  from text that exists only in another language.
- **Writing assist: a one-line rewrite with "&" or "<" shows correctly** (it
  appeared as `&amp;`).
- **Suggested skills: adding several links all of them**, as one undo step.
  Only the last one was linked.
- **Draft translation translates titles again.** A role title, degree, course
  or project name whose other column was empty was treated as a name to leave
  alone, so Draft returned the source unchanged. Only organisation names are
  left alone now, and anything you wrote the same in both columns.
- **Drafting a cover letter never replaces what you wrote without asking.** A
  body that already has text gets the draft beside it, with Replace and
  Discard; text typed while the draft was being written is kept.
- **AI prompts name the language in words** ("Swedish (svenska)"), not by a
  code a model can misread (`se`, `dk`, `uk`).
- **Job fit and keyword check say when a long posting was cut** to its first
  20,000 characters.
- **A pasted introduction no longer includes the model's thinking.**
- **The anonymization check reads the language you are exporting**, not the
  one the editor happens to show, and looks for a client's name as written in
  any language. It now also runs when single projects anonymize their client
  in a view that does not anonymize everything.
- **PDF: a highlights lead-in stays with its first highlight** instead of
  being left alone at the foot of a page.
- **Markdown export carries the bold and italic set on highlights and skills.**
- **The view toolbar counts promoted projects** when the view shows them
  without the Projects section (it read "0 items").
- **Agent inbox: undoing the removal of one of two identical highlights puts
  it back**; replacing a picture reads "The current picture → A new picture";
  a section added to or taken out of a view is said once, in plain words.
- **Agents: `get_view` reads back the description, the competencies and an
  arranged item order**, which an agent could set but not read.
- **The public site no longer loads a font from Google**; it uses your system
  font.
- **Agents: an addition that depends on a change still waiting for review now
  waits with it.** Applied on its own it could link an item to a skill that did
  not exist yet, and never would if you rejected the waiting change.
- **Agents: search stops at 100 hits** (each further section could add one),
  a token limited to one view names an anonymized project by its alias in
  `get_view`, and it no longer reads skill categories the view does not use.
- **Exports print the employment type and the co-author line in the export's
  language.** They printed the stored code ("part time") and "With …" in
  English in every language.
- **Skill matrix: fractional years read correctly in Polish, Russian and
  Ukrainian** ("2,5 roku", not "2.5 lat"), and every language gets its own
  decimal mark.
- **A tabulated section no longer draws an empty row** for an item with
  nothing to print.
- **Agents: a token limited to one view no longer reads that view's private
  note or the list of items it leaves out.**
- **Agents: setting one header row on a new view no longer hides phone, email,
  location and languages**, and styling a section the view does not list no
  longer switches it off. Removing one of two identical highlights removes the
  one that was named. Control characters are dropped from one-line fields.
- **Web-host package: going back to the previous version reports a failure**
  when it cannot start (a full disk, say). It used to leave the updater busy,
  refusing every check and install until the app was restarted by hand.
- **Releases: a platform added after publication is never seen as an unsigned
  update** while its files are still uploading.
- **Windows: an update installs when your user name or install folder has
  letters such as ø, å or é**, or a typographic apostrophe (O’Brien). The
  updater could not start from such a path, and the app said "The updater could
  not start, so Resume Studio kept running". The version you have installed
  writes the update script, so this takes effect from the update AFTER this
  one: if you are affected, download and install this version by hand once.
- **C, C# and C++ stay three skills** in a JSON Resume import and export and in
  the skills an AI suggests for a project; they were treated as one. A skill
  written in another alphabet (Cyrillic, Greek, Chinese) is no longer dropped
  there.
- **An anonymized project is hidden the same way everywhere.** A file that
  marked a project anonymized in an unusual form (`1` instead of `true`)
  printed the alias beside the client's contact persons and case-study link,
  showed an agent with a view-only token the real name, and was skipped by the
  anonymization check.
- **The anonymization check finds a client name in the genitive**
  ("Statnetts"), and one broken across two lines or typed with two spaces.
- **One damaged resume no longer empties the resume list.** The list failed for
  every resume, and a newer copy from the sync folder could not repair the
  damaged one.
- **Changing a section's sort order no longer holds back that resume's sync**
  after it was last sorted on a computer whose clock runs fast.
- **One incomplete file in a sync folder or backup no longer stops the others
  from being merged.**
- **Agents: a malformed request to the agent endpoints is answered as JSON**,
  no longer as an HTML page that could show file paths.
- **Keyword check: C#, .NET, C++ and S3 are found in a bulleted list** with no
  lower-case words on the line. A name of several words that the posting
  repeats ("Domain Driven Design") is listed once, no longer also word by
  word, and a registry name ending in a bracket keeps it.
- **AI summaries and translations lose less in clean-up.** A summary ending in
  a quoted name keeps its closing quote, and a one-line reply the model wrapped
  in a code fence keeps its first word.
- **Draft translation passes on how long a rate-limited AI provider asked you
  to wait.**
- **Text and Markdown export.** A recommendation of several paragraphs no
  longer prints a line holding only `""` between them. In Markdown, bold or
  italic text with a space at its edge is bold again, and a `|` in a skill name
  no longer splits the skill matrix into an extra column.
- **A recommendation with no name no longer prints a lone dash** in the
  preview and the HTML export.
- **A cover letter without a closing phrase is still signed** in the plain-text
  copy, and its PDF has no empty line above the name.
- **Bolding a single space between two words no longer joins them** when the
  text is saved.

## 1.3.10 — 2026-12-22

1.3.9 was never published; its changes are included here.

### Added

- **Accept or reject every change in the Agent inbox on its own.** Each change
  has its own buttons, next to the ones for the whole item. Additions an agent
  already made can be approved or reverted one by one too; the rest stay
  flagged until you have looked at them.
- **Part groups in Summary mode.** A section set to Summary now has the same
  groups as Full, without More details: Heading (the summary line), Details and
  Content. Drag a group or a part anywhere, hide a group, set its text size and
  separator, and start a new line at any part. It works in every section except
  Recommendations, which has no groups in Full either, and in the view-wide
  default. Views you have already arranged print as before.
- **A project's highlights can have a lead-in**, like the further-reading link:
  "Highlights:", "Results:", "Key achievements:", "Key deliverables:",
  "Responsibilities:" (in the export language) or your own words, on a line
  above the list, with its own bold and italic. Set it on the Highlights part.
- **Link lead-ins that fit the section.** Besides "Read more:" and "More
  information:", a project offers "Case study:", an employer "Website:", a
  credential "Verify:", a talk "Slides:" and "Recording:", a publication "Read
  online:", and a reference or recommendation "LinkedIn:", all in the export
  language.
- **Two more date formats:** the month in full (March 2021) and 03.2021.
- **AI agents can propose the rest of what you do in the editor:** remove or
  reorder a project's highlights; delete and reorder views; change a view's
  style, letterhead, footer and each section's settings, sort and item order;
  give a view its own description and competencies; set its export language and
  anonymization; and add a language. An agent can also look up which items use
  a role, industry or skill. Whatever replaces or removes still waits in the
  Agent inbox, which now shows each view setting before and after.

### Changed

- **A release no longer waits for every platform.** The builds that are ready
  are published, and a late one is added to the same release. Until then, the
  app on that platform says there is no build for it yet, instead of pointing
  at a download that is not there, and still offers any older version it can
  install.
- **The profile's text in Summary mode prints one step smaller in PDF and
  Word**, the size the preview and Full mode already used.

### Fixed

- **The Agent inbox marker shows how many changes are waiting.** It counted the
  batches an agent sent, so a batch of twenty changes showed as 1.
- **A change that builds on another one in the same submission waits for it.**
  Accepted by itself it was marked as out of date, or could link to a skill or
  role that was never added. It now stays in the inbox and says why.
- **AI agents can see every operation.** Claude Code reads only the first 2,048
  characters of a tool's description, so taking an industry or role off a
  project, removing, merging and creating views looked unsupported although they
  existed. Every operation is now listed within that limit, with a new
  `describe_ops` tool for the details. Reconnect the agent after updating.
- **An agent changing which sections a view shows no longer resets those
  sections' styling.**
- **"Ongoing" in Russian and Ukrainian exports** used a word for "now"; it now
  says the work continues.
- **A part dragged out of Content stays where you drop it.** The description,
  short description, highlights, skills, links and detail lines jumped back to
  Content when moved to Details or More details. They now stay, and print there
  at that group's size. Dropping a part on an empty group puts it in that
  group.
- **A skill showcase keeps its skills on the summary line** after its parts are
  edited, and under a view-wide default part list, which used to drop them. The
  same default no longer drops the profile's text in Summary mode.
- **Read-through mode follows a view's groups**, their order included.
- **Turning a project on or off scrolls the preview to the section you are in.**
  With Promoted Projects on, a change in Projects jumped to the promoted copy of
  the project further up.
- **A view section no longer shows a "Details first" label it cannot
  change.** The label came from the switch part groups replaced. A section
  whose groups you have arranged now says "Arranged groups"; one that has
  never been arranged and still starts with the details says "Details group
  first", and dragging the groups changes it.

## 1.3.8 — 2026-12-21

### Added

- **Bold and italic on every item part** in a view's part list, the long
  description excepted: the parts of a summary line or a heading, the details,
  and the blocks (short description, highlights, skills, detail lines, links).
  A fact off the heading starts italic, as PDF and Word have always printed it.
- **The further-reading lead-in has its own bold and italic**, apart from the
  link's.

### Changed

- **Dragging a group in the part list carries the whole group**: its header
  and parts follow the pointer, and they dim where they were.
- **The preview prints the details line in italics**, as the PDF and Word file
  do.

### Documentation

- **The README, the documentation site and the desktop, server and web-host
  guides describe everything since 1.3.4**: part groups and text sizes, the AI
  advisors pane and side dock, the preview that follows your edits, agent
  access and the inbox limits, setup mode on a new server, the merge on save,
  history and Copy diagnostics.
- **PRIVACY.md now says sign-ins end after 30 days without use**, as they have
  since 1.3.4; it said they never expired.

## 1.3.7 — 2026-12-21

### Added

- **Part groups for a full item.** In a view's Full mode an item's parts sit
  in four groups, Heading, Details, More details and Content, which you can
  drag into any order. Each group has its own eye, text size and (for the
  line groups) separator, and More details starts hidden. Any part can start
  a new line of its group, so a heading can run over two lines and still be
  one heading. This replaces the single fold line and the "Details line above
  the heading" switch; a view you arranged before prints as it did.
- **A text size for each group and for a summary's two lines**, in steps up
  or down from the view's body size, so the body size setting still scales
  everything together.
- **Short descriptions show in full while you edit.** The field grows to fit
  the text, and a counter under each language shows how much of one printed
  line it uses at the default font and size, turning amber when it would wrap.
- **The further-reading link can have a lead-in** ("Read more:", "More
  information:", in the export's language, or your own words) and can be bold
  or italic.
- **The section note on Promoted Projects** can be bold or upright, aligned
  left, centre or right, and given more or less space.
- **AI advisors in their own side pane**, opened from the header and kept open
  while you move between sections. Findings become a checklist, and each
  review finding offers a suggested fix you review before it is applied.
- **A side dock** for the keyword check and the advisors, which narrows the
  editor instead of covering it, and a draggable width for the view preview.

### Changed

- **PDF and Word print the content of an item one step smaller than its
  heading, and the details line two steps smaller**, in Summary and Full mode
  alike, as the live preview always has. Before, both printed everything at
  the body size. Each group's size can be changed in the view.
- **The further-reading link and the section note are spaced by the
  section's density** instead of a fixed small gap.
- **The custom heading and section note fields** in a view's section settings
  are the same compact size as the other settings.
- **The app's first download is smaller**, about 300 kB compressed: the view
  preview, the export wording, bulk add and the AI inbox now load when they
  are first needed instead of with the app.

### Fixed

- **Turning an item on or off in a view** moves the preview to that item, or
  to its neighbour once it is gone, instead of the top of the section; a
  setting changed on a section you can already see no longer moves the
  preview at all.

## 1.3.6 — 2026-12-21

### Fixed

- **The AI inbox safeguards are back.** 1.3.5 removed them by mistake while
  opening every editor field to agents. An agent again has to give a reason
  to propose removing anything, and has to quote the value it read before
  proposing to replace it. It can send no new proposals while 50 wait for
  review, and at most 50 changes per batch and 500 a day. A change to a
  project's industries, roles or skills always waits for you, and reordering
  a section needs the order the agent read. The new field access from 1.3.5
  stays.

## 1.3.5 — 2026-12-21

### Added

- **AI agents connected over MCP can reach every field the editor shows.**
  They can add, remove, replace and reorder a project's industries, roles and
  skills in one step, by name or id. They can also hide an item from exports,
  change the order of a section, and edit the header, references, cover letters
  and the skill, role, industry and skill-category registries. Anything that
  replaces or removes what is there still waits for you in the AI inbox.

### Changed

- **The AI inbox takes whatever an agent sends.** An agent no longer has to
  give a reason to propose a removal or quote the text it is replacing, and
  proposals are no longer refused once 50 wait for review. A change that no
  longer matches the resume when you accept it is still skipped, never forced.

### Fixed

- **Settings no longer says "This build doesn't update itself"** while the
  desktop app restarts to install an update. Settings opens on Version again.

## 1.3.4 — 2026-12-20

### Upgrading a server

- **A production server with no accounts now starts locked.** It waits for
  the owner account to be created with the one-time setup code, instead of
  treating every visitor as the owner. To keep running a server without
  accounts, set `RESUME_REQUIRE_ACCOUNTS=0`; it then listens on this computer
  only unless `RESUME_HOST` says otherwise. The desktop app is unchanged.
- **Sign-ins end after 30 days without use.** Set `RESUME_SESSION_IDLE_DAYS`
  to change that, or `0` to keep them open.

### Added

- **The preview follows the section you are configuring.** Changing a
  section's settings in a view scrolls the live preview to that section, and
  each section row has a "Show in preview" button.
- **Copy diagnostics** in Settings → Version: the version, and the last sync,
  update and server problem, ready to paste into a bug report.
- **An empty resume starts with a short "Start here" list**, and its record
  takes the person's name once one is entered.
- **Each tab is titled after the resume and the page or view it shows.**

### Changed

- **English dates are written day first** (DD/MM/YYYY), and a typed date is
  read back to you ("Reads as 3 April 1980"). Saved dates are unchanged.
- **Adding a language opens it as the second column**, from the second
  language's own menu.
- **The sidebar groups have new names**: About you, Tailored CVs, Experience,
  Education & credentials, More sections and Shared lists. Addresses are
  unchanged.
- **History reaches further back.** Saves by the same person fold into one
  entry per ten minutes, and the versions a sync, a conflict or a restore
  replaced are kept separately, marked "replaced".
- **JSON Resume and Europass follow the view's header.** Contact details the
  view overrides or hides are exported that way, so LinkedIn, website and
  nationality are left out unless the view shows them. A cover letter for an
  anonymised view no longer names the real clients.
- **Settings opens on AI assist**, hides the tabs a server cannot use, and
  names the environment variables that turn AI on there.
- **The bring-your-own-AI cards start folded** and sit after the content they
  work on.

### Fixed

- **Edits are no longer lost around a save.** Text typed while a save was
  running, a newer edit queued behind a save, "Keep mine" and "Discard mine"
  in the conflict dialog, and undo after a reload could each drop or
  overwrite work. Saves now go one at a time and retry on their own, and a
  conflict is decided value by value on top of the merged document.
- **Undo cannot reach back past another window's changes** once they have
  been merged in.
- **PDF export prints Polish, Russian and Ukrainian text in every font**, and
  the square bullet prints again.
- **The preview, PDF, Word and text exports agree** in seven places where they
  had drifted apart, among them empty summary lines, lists inside key points
  and the photo beside the name.
- **A view's editor and its export present the same profile.**
- **Turning dates back on in an older view prints them again.**
- **Projects added in bulk keep their industry.**
- **The live preview stays reachable on narrower screens**, and an opened card
  is no longer hidden under the header.
- **A hosted owner's agent-access switch no longer locks after saving
  settings.**
- **Sync pulls other computers' changes before it writes**, never writes over
  a newer file, and keeps deletions in the database as well as in the folder.

### Security

- **An unauthenticated visitor can no longer change a fresh server's
  settings** (see Upgrading a server).
- **A desktop update must be the version it was offered as, and newer than
  the running one**, so an old signed build cannot be republished as an
  update. Files the Windows updater runs with administrator rights are checked
  against their hashes first.
- **A hosted server no longer starts the sync folder** from a settings save.
- **Members see only the settings they need**; mail, internal addresses and
  the sync folder are owner-only.
- **One person's failed sign-ins no longer lock out everyone behind the same
  address**: signed-in requests are counted per person.
- **An agent cannot overwrite an item a person has edited**, even one the
  agent first added.
- **Releases are signed in a separate job** that holds the signing key and
  installs nothing, and are published only once every file is present.
- **An agent's change can be decided only once per review.** The inbox's
  record of a decision accepted one change listed as both accepted and
  rejected, and stored whichever came last; it is now refused.

## 1.3.3 — 2026-12-19

### Added

- **A note on Promoted Projects**, such as "Full descriptions follow under
  Projects". A view places it under the heading, beside it, or after the list,
  and it prints in the preview, PDF, Word, ATS text and Markdown.

### Fixed

- **The update screen follows the download.** Settings → Version read the
  status once when you clicked Install and then showed "Downloading… 0%" until
  the app restarted; the banner checked only every 15 seconds. Both now follow
  the download every second while it runs, and show no percentage until the
  download reports one.
- **The ATS keyword check finds real terms without a model.** It took every
  capitalised word for a requirement, so a Norwegian posting reported each
  bullet's first word. It now reads your registries, the skill library and what
  the posting repeats, in eight languages, and its second pass says what it
  found.
- **Merging two skills moves their course and certification links**, which
  were left pointing at the skill that was merged away.
- **A copy button no longer says "Copied" when the clipboard refused.**
- **An agent's addition to an existing item is flagged for review.** A
  highlight, a filled field or a link an agent added directly showed on the
  inbox badge only; the item's card and any view that exports it now warn too,
  as they did for new items.
- **In a view's item parts, a part's buttons stay on its first row**; options
  that do not fit beside the name wrap below it.

### Security

- **A hosted owner can no longer choose the program the server runs for mail.**
  The sendmail path could be set through the settings API, which let an owner's
  session start any program on the host. On a server it now comes from the
  environment only (`SENDMAIL_PATH`); the desktop app is unchanged.
- **Importing a backup zip is bounded as a whole.** Each file had a size limit
  but the archive did not, so a small upload could expand until the server ran
  out of memory.
- **The bundled LibreTranslate and Ollama containers listen on this computer
  only.** They were reachable from the local network, and Ollama has no login.
  If you started them from the app, restart them once to pick this up.
- **Changing a password cancels reset links that were not used yet.**
- **Signing out also removes saved AI runs** (advisor results and an
  interrupted "summarize all"), which held text from the CV in the browser.
- **Resending the email verification is rate-limited**, and "forgot password"
  answers before it does any work, so its timing no longer hints at whether an
  account exists.
- **A placeholder owner code copied from the hosting guide is refused**, and
  the guide's Docker example now generates one.
- **A crafted resume or view can no longer crash the editor or an export** by
  naming a language or header field after a built-in property.
- Development tools updated for published advisories. The app's own
  dependencies had none.

### Changed

- **Six dialogs share one frame**: AI import, bulk add, version history, agent
  inbox, conflict and "what's missing". They look as before, except that
  "what's missing" now fades in like the others and the agent inbox's close
  button is a shade lighter.
- Over 1,000 lines of duplicated and unused code removed, with no change in
  behaviour.

## 1.3.2 — 2026-12-19

### Added

- **One profile package per view.** A profile's Title, Introduction, Profile
  description and Competencies travel together, and a view can override each
  part on its own — a CV with no profile can still have a title and an
  introduction. The view editor lists its settings in the order the document
  prints them. Existing views are moved over on first open and print what they
  printed before.
- **The section sort is stored with the resume**, so it follows you to another
  browser, address or computer; a sort chosen in one tab is no longer erased by
  another.
- **Search in Skills, Roles and Industries**, and a Tidy card that folds away
  when little has changed since it last ran.
- **Courses and certifications can list the skills they taught or prove**, and
  a skill's usage panel lists them.
- **Promoted Projects honours "All items"**, with a role filter and quick find.
- **AI agents (MCP)** can propose removing and merging skills, roles and
  industries (always reviewed); link roles and skills by name on jobs, other
  roles, courses and certifications; take a single link off an item; and fill a
  missing translation of a registry name. The inbox names roles, skills and
  competencies instead of showing ids, and says what each change does.

### Changed

- **Each field has one name everywhere** — the section editor, the view's item
  parts, the AI review, the completeness check and bulk add (Customer, Course
  name, Provider, Issuer, Abstract, Awarded for, Their title…). Dates are Start
  and End in every section, and each editor lists an item's dates before its
  description, as every export prints them.
- **Recommendations print as a quote in Summary and Full alike**, Full quoting
  the testimonial and Summary the key extract. The testimonial's side of the
  separator decides whether the quote or the name comes first, and the name line
  reads the same in Summary, Full and every format. Tabulated is no longer
  offered for recommendations.
- **Every control in the view editor now changes the document.** A profile's
  key points can be shown in Summary (by name), a language's Europass levels on
  a Summary line, bold on any part of a quote's name line, showcase chips in
  Summary and tabulated sections, and the skill matrix follows its section's
  sort, density and divider (Summary shows the highlighted skills). A section
  following the view's "Tabulated" setting shows as Tabulated.
- **Skills, roles and industries can all be starred and hidden.** A skill's star
  is its highlight; a hidden skill is offered by no picker and left out of the
  skill matrix and showcase.
- **An item with no name** is headed by the next fact that can name it, the same
  in both details, and otherwise by "Untitled" in the export's language. A
  missing description is filled by the short description.

### Fixed

- **PDF and Word print a language's Europass levels** when understanding,
  speaking and writing differ (they were left out).
- **A profile's competencies print in the order the profile lists them**, not
  the library's order.
- **Deleting a skill, role or industry removes its links**, and deleting a
  competency removes it from every profile, wherever the delete starts. Deleting
  a category that holds entries now asks first.
- **Bulk add** puts project and employment text in the Description the editor
  shows, takes a project name, and accepts only known role types.
- **Awards can be starred**, and "Starred only" no longer empties Languages and
  References, whose items cannot be starred.
- The photo setting "beside name & title" now places it so in PDF too.

### Security

- **An anonymized project no longer exports its case-study link.** A link's
  address or its text usually names the client ("How Acme cut settlement
  time"), so an anonymized project now prints none, in every format — preview,
  PDF, Word, ATS text, Markdown and JSON Resume — as it already printed no
  client contacts. An AI agent reading through an anonymized view no longer
  sees it either.
- **An AI agent bound to one view sees only the skills, roles and industries
  that view uses.** It could read the whole list before, including names only
  hidden projects used, and those can be a client's.
- Updated three server dependencies with published denial-of-service fixes
  (body-parser, qs, ip-address).
- **The AI-agent connection page no longer presents an app's name as fact.**
  Any app can call itself "Claude"; the page now says the name is the app's own
  claim and leads with the address access will be sent to.
- **Registering AI apps is rate-limited**, so a flood of fake registrations can
  no longer block real connections for a day (now at most an hour, and only past
  20 registrations an hour from one address).
- **On the desktop, another page on your own computer can no longer make
  changes through the app.** A page served from a different local port was
  treated as the same site; a change now has to come from the app's own page.

## 1.3.1 — 2026-12-16

**On Windows, if you are on 1.2.14 to 1.3.0, download this version from the
release page once** and unpack it over the app folder (your data is not
touched). Those versions cannot install an update from inside the app; from
1.3.1 on, Install update works again.

### Added

- **AI agents (MCP) can read and propose every field.** Before, plain fields
  such as a publication's link and category could not be read at all, and
  could be set only when an agent created the item. A new `set_field` change
  covers all of them: links, types, categories, numbers, country, roles and
  skills by id, a profile's competency list, co-authors, project contacts and
  internal notes. Agents can also work with the anonymized customer, a link's
  text, and the spoken languages (name, level, CEFR). Every change to one of
  these fields waits in your inbox, even when the field was empty.

### Fixed

- **"Install update" on Windows no longer closes the app for nothing.** In
  1.2.14 to 1.3.0 the app started its updater in a way Windows PowerShell
  silently refuses: the updater exited before running a single step, the app
  had already shut down to make way for it, and nothing reopened it. The
  updater is now started through `wscript.exe`, and the app shuts down only
  after the updater has proved it is running. If it ever cannot start, the app
  stays open and says so. Because the fix is in the version doing the
  updating, an install still on 1.2.14 to 1.3.0 needs this release downloaded
  from the release page once.
- **The update tells you an administrator prompt is coming.** On an install in
  a protected folder (`C:\Program Files`), the banner and Settings → Version
  say beforehand that Windows will ask. After the first approved update the
  folder is writable, and later updates do not ask again.
- **A failed update now leaves a trace.** The script that swaps the files
  writes each step (start, the administrator decision and its answer, files it
  could not copy, the relaunch) to `update-apply.log`, and the next start
  copies it into `resume-studio.log`. An error nothing caught is written to the
  log before the app exits, and a disk error while downloading an update fails
  that update instead of ending the app.
- **Bold now shows on line two of a summary.** A part moved below the fold
  (for example a key competency's title, moved down beside its description)
  kept its bold setting, but the preview, PDF, Word and Markdown drew it plain.
  The same was true of a bold short description trailing line one.
- **A summary's short description stays on line one when you put it there.**
  The editor allowed the move, but the saved list was read back with the short
  description on line two.
- **Agent suggestions for an "empty" field are treated as additions again.** A
  field that looked empty but held whitespace or empty formatting (often left
  by an import) counted as having text. An agent's fill waited for review as a
  replacement, and just clicking into the field rewrote it, which made the
  pending suggestion stale when you accepted it. Blank now means empty
  everywhere, and clicking into a field no longer saves anything.

## 1.3.0 — 2026-12-15

### Added

- **A profile of its own for each Resume View.** In a view, under *This export*,
  pick the profile it presents — any profile, or start from another view's
  customized copy — and **Customize for this view** to edit its tag line,
  summaries and competency list without touching the master. When the master
  changes later, the view lists what changed and takes the master's text one
  field at a time. The profile generator can draft straight into the view. On
  the Profiles page each profile lists the views using it, as written or
  customized, with **Make a new profile from it** and **Copy into this profile…**.
- **Sort the Resume Views list** by creation date, alphabetically A–Z or Z–A, or
  arrange it by hand; the sidebar menu follows the same order.
- **Summary items in two or three columns**, per section or as a view default —
  compact for a list of headings. The preview, PDF and Word file all draw them;
  the ATS text stays one list.

- **A web-hosted server can update itself.** On the web-host package,
  Settings → Version now installs a new release from the app: it downloads and
  verifies the package, unpacks it beside the running version, copies the
  database, switches and restarts. Tick **Install new versions automatically**
  (off by default) and it checks once a day and installs once nobody has saved
  for ten minutes. A version that does not start is undone by itself, and **Go
  back to v…** returns to the previous one by hand. It needs a host that
  restarts the app (cPanel, Plesk, DirectAdmin, pm2, or a service declared with
  `RESUME_SELF_UPDATE=1`) and a folder the app can write; otherwise the tab
  says what is missing. Containers still update by pulling a new image.
  1.2.15 and earlier must be uploaded by hand once to get this.
- **Release signatures.** Every update's checksum is now signed, and the
  desktop app and the web-host package refuse an update whose signature does
  not verify against the key built into them, so a release replaced on GitHub
  is no longer installable.

- **A way out when the desktop app cannot start.** Updating from inside the app
  needs the app running, so every place left when it isn't now points at the
  manual route: download the latest release and unpack it over the app folder,
  with the data folder named as untouched. A failed start shows *Resume Studio
  could not start* with the reason and an **Open download page** button —
  before, the windowless launcher failed silently. The launchers check that
  the Node runtime and the app are present before starting (an interrupted
  update is the usual cause) and offer the same page. And a tab waiting for the
  app to come back from an update shows the download link once two minutes
  have passed, while still reloading by itself if the app returns.
- **Client contact persons on projects**, for bid references: name, role, phone
  and email, any number, one marked primary. A view exports them through a new
  *Contact persons* group (off by default), never on an anonymized project, and
  they are left out of what a view-scoped AI agent can read.

### Changed

- **View settings regrouped by how often they change.** The view editor runs:
  introduction; *This export* (profile, title, email and phone overrides, photo
  and logo side by side, starred only, anonymize, page limit); the keyword
  check; then *Document setup* — styling, header layout and footer, each folded
  away. Each section's settings put what covers the whole section (heading,
  new page, icon, columns) on top and how its items are drawn below, with
  **Show** (starred or all) beside the item list it decides.
- **The sidebar opens with Overview and Personal Details**, then *Export* —
  now including Profiles and Key competencies — then the CV's content.
- **The introduction-draft card folds away** once a view has an introduction.
- **Faster editing in long sections**: a card no longer redraws on every change
  elsewhere in the resume.
- **Smaller first load**: the profile generator and the new panels load when
  needed, taking about 30 kB (gzip) off what the browser fetches at start.
- `npm start` works from PowerShell and cmd.
- Under the hood: code the browser and the server both use moved to `shared/`
  (one copy instead of mirrored ones, and API types that can no longer drift),
  `src/lib` and `server/` are grouped by area, every environment variable the
  server reads goes through one typed module, routers take their database
  instead of a global, and the browser's API client is split by area.

### Fixed

- **Tabulated mode shows the short description.** It was left out of the grid
  in every section that has one — key competencies, projects, employment and
  eight more — in the preview, PDF and Word alike. A new test renders every
  section in every mode through every export and fails on any missing text.

## 1.2.15 — 2026-12-10

### Added

- **Start menu entry and launch at sign-in.** The desktop app adds itself to the
  Start menu (Windows), the Applications folder (macOS) or the application menu
  (Linux) on first launch. Settings → **Start & menu** removes it (and it stays
  removed) or starts the app quietly in the tray when you sign in. A moved app
  folder repoints the entries at its next launch.
- **A web-host package and a container image.** `resume-studio-webhost.zip`
  uploads to shared Node.js hosting (cPanel, Plesk, DirectAdmin) with nothing
  to install there; `ghcr.io/sveinmagnus/resumestudio` runs on Fly.io, Render,
  Railway or any Docker host. [WEBHOSTING.md](./WEBHOSTING.md) covers the host
  requirements and the panel settings.
- **`setup` mode.** With `RESUME_REQUIRE_ACCOUNTS=1` — the web-host default — a
  server with no accounts refuses every request until the owner is created,
  instead of being open to whoever finds the address first.
  `RESUME_BOOTSTRAP_CODE` lets you choose the one-time code where the console
  can't be read.

### Changed

- **An update reuses the tab you had open.** It reloads itself onto the new
  version when the app is back, and the relaunched app opens a browser only if
  no tab checks in. Takes effect from the first update made *by* this version.

## 1.2.14 — 2026-12-09

### Added

- **Duration after dates** — (3y 2m), 3 yrs 2 mths or 3 years 2 months, in the
  export language, per view or per section, counted to today when ongoing.
- **Item bullets on summary lines** as well as full items, in every export; on
  a line with tab stops the bullet rides the first column.
- **Collapsed cards show the facts you scan for** — a project's country,
  industries, team size and allocation; an employment's country; an
  education's country, study abroad and grade.

### Changed

- A part row's options are compact menus, so the Dates row fits on one line.
- A setting that does nothing in the section's current mode is greyed out
  instead of disappearing.

### Fixed

- **One updater window on Windows**, with administrator rights only when the
  install folder needs them; the waiting and probing happen out of sight.

## 1.2.13 — 2026-12-09

### Added

- **A view can order a section its own way.** "Custom (this view)" keeps the
  view's own order of a section's items without touching the master order or
  any other view; new items land beside their master-order neighbour.
- **Tab stops in a summary line.** Optional per part: what follows starts in a
  column shared across the section's items, in the preview, the PDF (fixed
  columns) and Word (real tab stops). The ATS text is unchanged.

### Changed

- **The Agent inbox groups by item**, with each field's languages side by side;
  accept or reject a whole item, everything at once, or single changes. An
  agent may leave 50 changesets waiting instead of 20.
- A collapsed card's preview shows its bold, italics and lists, and every card
  widens while two languages are shown.

## 1.2.12 — 2026-12-03

### Added

- **Bulk summarize can be continued.** A run that stops partway — a provider
  quota, an error, or Stop — keeps what finished and remembers the fields it
  did not reach; the button then reads "Continue bulk summarize (N left)". This
  works for a pass that *replaces* existing text too, where no field is empty
  to show where it stopped. A field edited by hand since the run started is left
  alone, and one that failed twice is skipped.
- **Bulk runs are paced for the provider's limits.** Settings → AI assist →
  "Pause between requests in a bulk run": Auto waits about 4.5 s between
  requests on Google Gemini (whose free tier refuses past about 15 a minute) and
  not elsewhere. A rate-limited answer is waited out, using the provider's own
  suggested wait, instead of ending the run; a wait over two minutes — a daily
  quota — stops it so it can be continued later.

## 1.2.11 — 2026-12-03

### Added

- **AI agents over MCP.** An AI tool (Claude Code, Claude Desktop, any MCP
  client) can connect to the app and read, search and change résumés directly
  — off until turned on in Settings → AI agents. The rule it works under: an
  agent may **add** on its own, and only a person may **replace or remove**.
  Rewrites, identity and date changes, stars and removals always wait in the new
  **Agent inbox**, applied as one undo step; additions from a token allowed to
  make them land at once and stay flagged — on the item and in the view
  editor's export warning — until reviewed or reverted. Tokens are scoped (own
  résumés, a list, or one view read-only), propose-only by default, expiring,
  revocable, and revoked with a password change; every call is audited without
  storing CV text. Connect with a token, by URL through OAuth with in-app
  consent, or through the stdio bridge the desktop build now ships. A résumé's
  owner can refuse agents on it. See CLAUDE.md §17 and PRIVACY.md §3.2a.

## 1.2.4 – 1.2.10 — 2026-12-01 to 2026-12-02

### Added

- **Item parts.** Every section's items are one ordered list of parts — title,
  client, role, dates, country, description, highlights, skills, links,
  contacts — that a view arranges per section and mode: order, show or hide,
  bold, and a fold between the heading and the details (full) or line one and
  line two (summary). A view-wide default by role (title, organisation, dates…)
  covers every section you haven't arranged. Views arranged before keep their
  look. A project's name is now its title, with the client beside it.
- **Start a section on a new page**, in the PDF, the Word file and printed HTML,
  with a spill fit that tightens the spacing before the break when that saves a
  page holding a few stray lines.
- **Countries on employment and education**, like projects: a searchable picker,
  unset meaning home (your place of residence), **No country** and
  **Multinational**, and a view choosing to print it always or only when it
  isn't home.
- **Wording per view:** how team size reads ("Team of 5", "5 people", your own
  text) and how an ongoing end reads (Present, Today, Ongoing, an open dash,
  your own text), translated for all 15 export languages; a selectable heading
  separator and role separator.
- **Testimonials get a key extract** in the recommender's own words, and Bulk
  summarize can fill only empty fields or redo them all.
- **One-click install of an older release** while the latest has no build for
  your computer yet, beside the manual download of the latest.
- **Real links in exports:** every stored web address is a clickable link in the
  preview, the PDF and the Word file, and `[text](url)` in Markdown.

### Changed

- Tabulated summaries size each column by what it holds in the PDF and Word.
- The view editor's toolbar docks in the sticky header, so Export and the
  preview toggle never need a scroll back up.
- Dates are shown and typed in the primary language's order.
- The font "Install" link shows only for a font this computer lacks.

### Fixed

- **Windows updates under Program Files.** A release adding a file needed
  rights the user did not have, and the updater retried it as a lock. It now
  checks write access first and asks for administrator rights once, up front.
- "Update translation" follows which language's words changed, not which field
  last had focus.

## 1.2.3 — 2026-09-02

### Added

- **Presentations and Publications carry a Category.** The same editor-only
  vocabulary Courses and Certifications already use, not a second copy: the
  question a category answers — which subject area is this — doesn't change
  with the section, so a view can select the security material whether it was a
  course, a certificate, a talk or a paper. Both sections also gain the
  Category facet in the view editor's "By type" quick-select and the
  editor-side type Filter. A publication carries it *alongside* its exported
  publication type: what kind of artefact and what subject area are different
  questions, and neither subsumes the other. Never exported, on any of the four.

### Fixed

- **A chosen section sort reset itself to Custom order.** Three separate
  defects behind one symptom. The sort mode was never persisted — it lived only
  in memory, so every reload dropped you back to Custom, and a remote-update
  reload or a snapshot restore did the same mid-session; it is now stored per
  resume and restored on load. Pressing Move up on the top row (or Move down on
  the bottom) moved nothing but still rewrote the saved order and switched the
  section to Custom; a reorder that cannot move anything now changes nothing,
  and those arrows are disabled at the list boundaries. And a reorder while a
  type Filter was on was measured against the unfiltered list, so dragging the
  second visible row above the first sent it to the top of the whole section,
  past every hidden item — hidden items now keep their position.
- **The item-category label could return a function.** `courseCategoryLabel`
  read its map with a key taken straight from stored resume JSON, so
  `'toString'` returned the inherited method rather than falling back — and the
  card subtitle that interpolates it printed
  `function toString() { [native code] }`. It goes through `lib/lookup.ts` now,
  like every other data-keyed lookup.
- **Assists failed against a model that thinks out loud before answering.**
  Reported on a production install: a `<thought>` block ahead of the reply
  broke JSON extraction (the deliberation is full of brackets, and the slice
  ran from the first to the last), and such a model spends its token budget
  thinking before it writes anything, so a cap sized for the answer stopped it
  before there was one. Extraction now takes the first balanced value that
  actually parses, string-aware.
- **A busy provider read as a broken configuration.** A 5xx fell through to
  "The AI model returned an error" — the same wording a wrong model name gets —
  so a user had no way to know that clicking Run again was the whole fix. A 5xx
  now reads as temporary, and the 429 message points at the plan for that
  model rather than the account.
- **Field assists died when you left the item they were started on.** The card
  renders its body only while expanded, so a panel holding its run in component
  state lost it the moment anything else was opened. The three in-item assists
  now run through the advisor store, scoped per item, so a run in flight still
  reports Working… when you come back and a finished suggestion waits for you.

## 1.2.2 — 2026-09-01

The Resume Views list stops being a table of contents and becomes a launchpad.

### Added

- **Export straight from the views list.** Clicking anywhere on a view's line
  opens it — the card body is a real `<a href>`, so Ctrl/middle-click puts two
  views side by side — and each row carries its own Export dropdown, so the
  routine open-export-go-back round trip collapses into the list itself.
- **Export all chooses its language.** A selector beside Export all picks the
  editing primary, the secondary, or **both at once**, named by the actual
  languages rather than by slot. "Both" produces one file per view per
  language, with the locale code riding the view-name half of the filename —
  without it the two languages of one view download under the same name and the
  browser dedupes one into "…(1)". Offered only while a language pair is being
  edited, since with one language there is nothing to choose.
- **The selector governs row exports too**, so one visible choice explains every
  file the page produces. A row became a batch of one on the shared export
  engine, rather than teaching a second code path about locale lists.
- **Clear formatting on the rich-text toolbar.** A paste can arrive with
  allowed-but-unwanted formatting the sanitiser rightly keeps; undoing it by
  hand meant selecting each stretch and reversing one command at a time. Whole
  field by design, disabled when there is nothing to clear, and it rides the
  normal store path so undo covers it.
- **Branded launcher icons on all three platforms.** A script file cannot carry
  an icon on any OS, so each platform ships its native vehicle: on Windows the
  windowless shim becomes `ResumeStudio-Windows.vbs` with an `.ico` beside it
  and a one-double-click "Create Desktop Shortcut". The legacy shim filename
  still ships — every build through 1.2.1 bakes it into its update swap script.

### Fixed

- **The writing coach asked for facts the entry already carried.** The
  "Strengthen description" prompt sent only the description, so the model asked
  for dates, durations and credential names that have dedicated fields beside
  it — and, with nothing else to offer, produced cosmetic rewords. It now
  carries the entry's own facts and is told not to ask for anything that has a
  field; "return it unchanged" is named as the honest answer to good text, and
  a verbatim rewrite shows as "already reads well" with nothing to apply.
- **Search surfaced technical id fields.** The denylist named ids one at a time
  and missed the rest — competency bundles, role id lists, a registry's
  canonical id, a cover letter's view id — so a query landing inside an opaque
  UUID produced a hit naming no field the user has ever seen. Replaced with a
  shape rule that covers any key that is `id` or ends in `_id`/`_ids`.
- **A resume's other languages were a click away, invisibly.** Adding a third
  language grew the Primary/Secondary option lists but nothing showed it. The
  "Add" row is now a "More" select that lists the languages already on the
  resume under "Switch secondary to".
- **Escape closed the whole Settings dialog** instead of the tab popout, which
  bound its handler to `document` while the modal stops Escape at the dialog
  card — below it on the way up, so the popout's handler never ran.
- **The narrow-width tab fallback was a sideways scroll bar**, showing only
  what fit before the fold. It is a burger popout listing every tab at once,
  and the rail moved back to the left of the panel.

## 1.2.1 — 2026-08-26

Readable resume addresses, and a Personal Details section that says what each
field is for.

### Added

- **A resume's URL is a readable address, not its UUID.** `/r/6f3a1c2e-…` told
  nobody whose CV they were looking at; an address is now derived from the
  header email — `name-domain`, TLD dropped (`sveins@gmail.com` →
  `/r/sveins-gmail`), with the TLD appended when two people share the short
  form. Derived, never stored, so there is no second field to drift, and the
  UUID stays a valid alias forever — a bookmarked link keeps working and
  rewrites in place. Resolution is deliberately strict: a segment matching
  several resumes resolves to **nothing** and bounces to the picker, because
  opening the wrong person's CV is worse than a bounce.
- **Personal Details, restructured into three purposeful groups** — Identity
  (name and date of birth as write-once fields, since an always-editable input
  invites the accidental edit those two never need), Contact details and online
  profiles (adding a personal website, and replacing the Twitter/X slot with a
  general social one), and Photo & company.
- **Per-view contact overrides.** A board seat or an agency submission can carry
  its own email and phone, applied at one point so the preview, PDF, DOCX and
  ATS text all agree.
- **The social slot names its own platform** — "Instagram:", "X:", "Bluesky:"
  instead of a generic label — from a curated map for platforms whose domain
  cannot spell their name, plus a hostname fallback that handles the long tail
  with no list. A label you customised always wins.
- **The Settings tab list became a vertical rail**, six tabs having outgrown the
  modal's width as a horizontal bar.

### Fixed

- **Typing into an empty write-once field kept only the first letter.** The
  field treated "has a value" as "stop editing", so it unmounted on the first
  keystroke and every later character went nowhere. Focus now marks editing in
  progress, so the input lives until blur.
- **A registry-only change from another machine never synced.** The desktop
  watcher's feedback-loop guard compared resume signatures only, so a canonical
  skill or role rename published with no resume touched was skipped permanently
  until some resume also changed. The write gate had been widened for exactly
  this case when the registry became its own file; the read gate was missed.
  Found by the overnight mutation sweep, which also left ~240 tripwire tests
  across modules whose silent-failure logic ran in no test.
- **The desktop update swap was slow and dishonest.** A 1.0.0 → 1.2.0 update
  took 71 seconds for a ~10-second copy, and `node.exe` was never replaced at
  all — the app ran new code on the old binary. The wait was a bare
  `Wait-Process` on a PID that can be reassigned during the shutdown handoff,
  so it sat its whole timeout on a stranger; and a locked destination burned
  its retry budget and was then skipped **silently**. The wait now watches the
  real condition, and a locked file is renamed aside rather than skipped.
- **"Show me" left you on a page showing nothing.** The section-gaps toast
  navigated to the section and stopped, with the results still behind a modal
  nothing opened. The toast now leaves a one-shot reveal the owning surface
  consumes; a view-scoped run opens the view rather than the views list.

## 1.2.0 — 2026-08-25

The truth-and-maintenance release. Everything before this stored and shaped a
CV; this release helps keep it *true and current* — the claims backed, the
prose unrepeated, the references consenting, the just-finished project captured
while you still remember it — and teaches the app one more open interchange
format plus two new ways to read and share a view.

### Added

- **Project debrief interview.** When an engagement ends, the Overview nudges:
  "recently finished — capture it while it's fresh." The interview asks three
  to six pointed questions *derived from what the project lacks* (no AI needed
  to ask), and your answers are reshaped — by your configured model, or through
  the copy-prompt/paste-reply path with any AI — into project highlights,
  registry-interned skill links and a short description. Everything is a review
  list you tick: existing skills pre-ticked, new registry entries a deliberate
  click, and a drafted one-liner never replaces a line you wrote without an
  explicit tick. Applying is one undo step; "nothing new" retires the nudge
  too. Also available any time from the project card.
- **Claim–evidence check.** An Overview panel for the claims the CV's own
  structure doesn't back: a 4–5/5 skill rating with no dated project behind it,
  a showcased skill no project links, a role claiming years with no linked
  engagements, a key competency no project or employment prose ever mentions.
  Offline and structural, like the cross-language check beside it — hints with
  a click-to-open, not verdicts, and each row can be dismissed for a year once
  you've judged it defensible.
- **Repetition check.** The same achievement sold twice — usually pasted into
  both the employment and its project — found by sentence-level matching
  (exact and near-identical) plus whole-field similarity, across every
  language. A summary restating its own long description is by design and never
  flagged; both sides of a real pair are one click away.
- **Reference consent tracking.** A reference is another person's contact data,
  so each now carries a consent status — not asked / asked / confirmed (with a
  stamped date) / declined. Only export-included references are policed:
  declined-but-still-exported is the loudest warning, never-confirmed next, and
  a confirmation older than two years asks to be refreshed. Private references
  never nag.
- **Read-through mode.** "Read through" in the view editor opens the view as
  one flowing document — what the PDF says, minus the layout — with a flag
  gutter on every item and a notes rail. Flags survive leaving to fix the first
  one ("Open in editor" jumps straight to the flagged card), persist per view,
  and the button shows how many are still standing.
- **Single-file HTML export.** One self-contained `.html` per view: brand fonts
  inlined, images already embedded, opens straight from disk or an email
  attachment with nothing to reach back for. If a font can't be fetched the
  export degrades to system fallbacks rather than failing.
- **JSON Resume import and export.** The open jsonresume.org format joins
  CVpartner, LinkedIn and Europass. Import detects the format positively (our
  own files can never be misrouted), turns a skills group's keywords into a
  skill category with members, and lands JSON Resume "references" — testimonial
  quotes — as Recommendations, not as our consent-bearing References. Export is
  per-view like every other format: exclusions, anonymization and the view's
  skill-section choices all hold, so an anonymized view leaks no client name
  through a skill list.

### Quality

- The whole wave went through a pre-release audit: a live click-through of
  every new surface, the three-engine browser suite, axe accessibility checks
  over the three new components (clean), and a mutation-testing pass over all
  eight touched modules with targeted tests added for what it caught —
  boundary conditions, disabled-item filters and orderings the first tests
  asserted from only one side.

## 1.1.0 — 2026-08-22

Multi-user accounts for hosted instances. A server used to authenticate a
shared secret; it now authenticates a person, and scopes what each person can
see. The desktop build is untouched by all of it — one person on loopback gains
nothing from a login screen, so it never shows one.

### Added

- **Accounts and roles.** Sign in with a username or email address and a
  password (scrypt from `node:crypto` — no new dependency, no native addon).
  An **owner** sees and administers everything; a **member** owns what they
  create, may read what a colleague has shared, and may write only their own.
  Sharing grants READ — "share with the team" never means "let the team rewrite
  my CV". A resume that exists but is not yours to see answers as if it did not
  exist, so ids cannot be enumerated. Sessions never expire on a timer; they
  end on sign-out, a password change, or an account being disabled.
- **First-run setup with a one-time code.** A fresh instance prints a bootstrap
  code to its console — "first visitor becomes the owner" is a race a port
  scanner wins, so the trust boundary is "can read this machine's log", where
  it already sits. The first account becomes the owner, inherits any existing
  resumes, and receives ten single-use **recovery codes**, shown once.
  A token-authenticated instance keeps working untouched; start it with
  `RESUME_SETUP=1` to migrate, and any named legacy tokens become real accounts
  awaiting a reset link. `RESUME_API_TOKEN` survives as a service credential
  for scripts and CI — it authenticates but is nobody.
- **Four ways back in, one mechanism.** An owner-issued reset link, a recovery
  code, `npm run recover` on the machine itself, and — when mail is configured
  — a self-service reset email. All four end at the same redemption, and
  redeeming any of them signs out every session for that account.
- **Optional email**, off by default: sendmail or a dependency-free SMTP client
  (STARTTLS/TLS, AUTH PLAIN/LOGIN), used for exactly two messages — the reset
  link and address verification. An address must be verified before a reset
  will be mailed to it, and **no CV content is ever emailed**. Addresses with
  control characters are rejected outright, never sanitised.
- **Team administration** for owners: invite links that carry their role,
  enable/disable, promote/demote (never the last owner), owner-issued resets,
  and editing a colleague's identifiers. Members edit their own profile;
  changing a login identifier or replacing recovery codes costs the current
  password, so a borrowed screen cannot take the account over.
- **Hosted settings, the safe subset.** A hosted owner can configure mail, the
  app's base URL and their identity from the gear icon; everything
  machine-level (ports, folders, hostnames, providers) stays with the
  environment, because a web request that could move those is how an instance
  talks itself off the network. On a server, `settings.json` is a sparse
  overlay holding only what was saved in the app — delete it and the instance
  is back on its environment.
- **Identity without accounts.** The desktop build gets an optional profile
  (username, display name, email) so saves are attributed and an exported
  resume carries its author — descriptive, never authorising: an import assigns
  nothing from it.
- **The app shell loads offline** (a minimal service worker, deliberately not a
  PWA): the editor opens and cached work is readable while the server or
  network is away. `/api` responses are never cached — the worker has no code
  path that could.
- **Session cookies follow the connection, not the build.** `Secure` is set
  when the request arrived over TLS — deciding it from NODE_ENV broke sign-in
  on plain-http LAN boxes in Safari (and only visibly there). Behind a TLS
  proxy, set `RESUME_TRUST_PROXY`; the server warns at startup when that looks
  forgotten. CSRF is a double-submit pair; recovery routes carry their own
  success-inclusive rate limit so the mail-sending endpoint cannot be a mail
  bomb, while accepting an invitation counts only failures — a whole office
  onboarding through one NAT address is not an attack.

### Fixed

- **A hosted instance could overwrite its own environment with defaults.** The
  settings file was read as if every key in it had been chosen, but the parser
  fills absent keys in — so the first in-app save wrote all 36 keys and handed
  the default set authority over the operator's real environment:
  `RESUME_APP_BASE_URL` cleared (reset links became bare unopenable paths) and
  `MAIL_TRANSPORT` forced off, silently. Presence is now read from the raw
  file, and a server's save accumulates only the keys actually set.
- **Spending a recovery code threw the replacement set away.** Setting a
  password clears every code, so the server mints ten more and returns them
  once — the client read a field the server never sent, told the user "that was
  your last recovery code", and dropped the only readable copy. The profile's
  "generate a new set" button could never succeed either: the endpoint requires
  the current password and the form never asked for one.
- **The hosts-file reader counted an inline comment's words as managed
  hostnames**, diverging from the sibling that reads the same line correctly.

### Tested

The suite grew from 6,403 to **7,093 tests in 227 files**, and the mutation
audit now covers `server/` — where every authorization decision lives — as
well as `src/lib`: `access.ts`, the one module that answers "may this person
read this row", measures **100%**. New end-to-end journeys drive the whole
account lifecycle on all three browser engines, WebKit included, against a real
server with a real SMTP sink — which is how three of the bugs above were found.

## 1.0.2 — 2026-08-20

A security fix and the tail of the mutation-testing work 1.0.1 started. No new
features; nothing about the app looks different.

### Fixed

- **A resume id could write outside the sync folder.** A resume id arrives
  inside an imported or synced file and is the one field on that path that
  becomes a filename — `<slug>__<id>.json`, joined onto the sync folder. Only
  the slug half was sanitised, so an id of `x/../../../../tmp/pwn` wrote
  elsewhere on disk; on the desktop build nobody had to click anything, because
  the watcher merges inbound files and the scheduler republishes them a minute
  later. Both readers now charset-check the id against one shared rule
  (`server/resumeId.ts`), and the filename builder throws as a second lock at
  the interpolation site. Rejected rather than sanitised: an id is an identity,
  and quietly rewriting one merges a person's CV into the wrong row.
- **Six more `MAP[key] ?? fallback` reads** on maps keyed by data, the same
  inherited-property hole 1.0.1 swept out of 21 others. Three were one line
  copied around (`LOCALE_LABELS[c]?.name ?? c`), now a single `localeName`.
- **Two AI assists shared one reply schema id, and one of those collided with a
  file format the importer merges by identity.** The registry-hygiene assist
  stamped `resumestudio-registry/v1` — byte-identical to the sync folder's
  registry file — and the importer routes anything under that prefix straight
  to the server's merge endpoint, so a saved hygiene reply dropped on the picker
  was read as a registry to merge rather than refused. Page-fit and job-fit
  shared a second id. Both renamed; the file format could not move, because it
  is what is already on disk in users' sync folders.
- **A bulk-imported skill or role kept its padding.** The name was trimmed into
  the key it matched on but not into the entry it created, so `" Kubernetes "`
  became its own registry entry — visible in the registry, the skill matrix and
  every export as a second skill.

### Removed

Three pieces of code with no reachable caller, each surfaced by a mutant that
could not be killed because nothing ran the line: a `hasExtras` helper the view
editor never used, a `'number'` field kind no bulk-import spec declares (with
its validator branch, example value and doc label), and a `year_to` guard
repeated at four import sites that `yearMonth` already made redundant.

### Tested

The mutation score over `src/lib` went **87.1 % → 90.6 %** across three passes,
with mutants no test executed at all falling from 351 to 144. The suite is now
**6,403 tests in 196 files**.

Four modules the export rework had shipped without tests of their own account
for most of it: `itemLayout` (2.3 % → 100 %), `sectionExtras`, `sectionIcon` and
`viewTemplates`. The rest went to assertions that existed but proved less than
they read as — a Content-Security-Policy checked only for its first directive,
`completeness` field lists exercised for three sections of fifteen, export
endpoints asserted through mocked responses that held whatever URL was
requested, and a divider control checked for "the output changed" rather than
for which rule was drawn.

One existing test passed for the wrong reason and was fixed: `fontInstallInfo`
was asked about a family name rather than a catalog id, so it returned null
because the id was unknown, not because that font needs no install.

Where a surviving mutant is equivalent it is recorded as such in the commit
that examined it — including two guards proven unreachable by probe rather than
by assumption, which are kept as defensive code rather than removed to move a
number.

### Changed (development)

`npm run check:arch` is now a CI gate: CLAUDE.md's architecture map has to name
every module under `src/lib`, `src/store`, `server/` and `scripts/`. The map was
short by 48 of ~100 lib modules when it was measured, and a module missing from
a map that calls itself complete reads as a module that does not exist.

---

## 1.0.1 — 2026-08-19

**What you export is now what you saw.** 1.0.0 shipped four render targets that
quietly disagreed with each other; this release makes the preview, the PDF, the
Word file and the ATS text say the same things and draw them the same way. The
rest of the cycle was a mutation-testing pass over `src/lib` — not new
behaviour, but the assertions that would have caught these defects earlier.

### Fixed

- **The preview did not contain what the export contained.** The section
  catalog carried a different set of FIELDS per target: the Word and PDF files
  printed a project's team size, allocation and highlights, an education grade,
  a certification expiry and credential URL, presentation and publication URLs
  and referee contact details — and the HTML preview carried none of them. The
  document a consultant checked before sending was not the document they sent,
  and the ATS text export shipped less than either. A further eight fields were
  editable and reached no export at all: the employment headcount triple, the
  company URL, a project case-study URL, an award's "awarded for", a
  recommendation link and a study-abroad marker.
- **Seven view style controls moved the preview and nothing else** — skill tags
  (chips vs inline), item dividers, summary layout, full-item layout, aligned
  summary columns, section icons, and, in Word alone, density's line height.
  Two of the four full-item layouts rendered identically in the PDF and the Word
  file, so even at the defaults the preview and the PDF disagreed about where a
  CV's dates sit.
- **A map lookup keyed on an inherited property name returned a function.**
  `MAP[key] ?? fallback` was the idiom in 21 places, and every object literal
  inherits `toString`, `constructor`, `valueOf` and `hasOwnProperty` — which are
  neither null nor undefined, so `??` handed one straight to a caller expecting
  a string or an array. Both failure shapes were live: a date field could be
  exported containing `function toString() { [native code] }` and the same value
  sent to a translation provider as a target language; elsewhere a crafted view
  crashed the exporter instead of falling back to a default layout, and the
  translation language check returned a 500 instead of "no opinion". Keys reach
  these maps from imported resume and view JSON, and on the server from the
  request body. No prototype pollution is needed — the key alone does it.
- **The ATS text export dropped the "Skills:" label** that every other export
  carries, and the preview's inline tag list dropped it too.

### Added

- **Optional export content is chosen per view, not per target**
  (`lib/sectionExtras.ts`). Links, team and allocation metrics, referee contact
  details, company size, highlights, the project lead-in line, location, grade,
  expiry, study abroad and "awarded for" are declared per section and switched
  on per view. **Every group defaults off**, including the ones the Word and PDF
  exports used to ship unconditionally: an existing view renders less until it
  opts in, which is the point — what an export contains is now a decision rather
  than an accident of which button was pressed.
- **A local name for the desktop build, and port 80 when it is free.**
  `resumestudio.localhost` works in any browser with no setup (RFC 6761 reserves
  the TLD for loopback); `resumestudio.local` needs one elevated hosts-file
  write and is offered only once configured. The hosts rewrite touches only its
  own delimited block, passes no user text to a command line, and confirms
  success by re-reading the file rather than trusting an exit code — a cancelled
  UAC prompt exits 0.
- **Intel macOS release assets.** The updater fails closed without a matching
  archive, so an absent `resume-studio-macos-x64.tar.gz` left every Intel Mac
  silently unable to update itself.
- **Project country and reference LinkedIn** became editable, and export behind
  their groups. The country renders as a name via `Intl`, so there is no country
  table to maintain per locale. The certification expiry is now localized; it
  printed English in every language.

### Tested

A mutation-testing campaign over `src/lib` added **~16,700 lines of tests**
across 77 files, including ten new suites. The suite runs **6,195 tests in 192
files**. Two new parity suites hold the fixes above in place:
`tests/exportParity.test.ts` renders one view through all five outputs and
asserts each fact reaches every one of them, and
`tests/exportVisualParity.test.ts` flips each style control and asserts the
exact set of targets whose output moved — so a purely visual choice leaking
into the ATS text fails as loudly as a missing one.

Where a surviving mutant turned out to be equivalent, it is recorded as such in
the commit that examined it rather than papered over with an assertion that
proves nothing. One real dead branch fell out of the audit: the global search
snippet trimmer had a no-match arm no caller could reach.

### Known format limits

Both deliberate, both commented at the code. Word draws the section icon from
Office 2016 onward — its required raster fallback is blank, because an older
Word cannot draw a vector glyph and a missing icon beats a wrong bitmap. The
ATS text has no chips, so it keeps the "Skills:" label the chip style drops:
pick "Inline list" if a Word file headed for an ATS needs that label too.

---

## 1.0.0 — 2026-08-12

The 1.0.0 release is a **quality and assurance milestone, not a feature
release**. Everything the app does was already there in 0.10.2; this cycle went
looking for the ways it could be wrong.

### Fixed

- **Field labels failed WCAG AA contrast inside expanded cards.** `--ink-faint`
  had been verified against the white background only (4.83:1) but labels sit
  on `--paper-sunken`, where it measured 4.37:1 — under the 4.5:1 floor.
  Darkened to pass on all three surfaces. The existing jsdom accessibility
  suite could not see this: jsdom has no layout engine, so axe's colour-contrast
  rule is inert there.
- **Unlabelled controls in the Resume Views editor.** The hex colour inputs had
  no accessible name (only the paired swatch did), and the header typography
  selects and size inputs took their name from a `<span>` covering two controls,
  so neither inherited one.
- **Disabled header rows were dimmed below AA.** `opacity: .55` composites text
  toward the background; the field name measured 4.07:1. Raised to `.7`
  (6.76:1), which still reads as off.
- **The development server reported a release version number.** A dev build
  claimed `0.10.2`, indistinguishable from the artifact users downloaded. Builds
  now report `Dev-<commit>` unless the tagged release workflow declares
  otherwise; the semver the updater compares is unchanged.
- **The dev API server collided with the client's port.** Launchers that inject
  `PORT` to choose the client port also drove the API server, so the two raced
  for one port and the app loaded with every request failing.
- **`nanoid` advisory** (GHSA-28wg-ghj8-5hjv, GHSA-2v37-7h3g-55p8) resolved by
  patch bumps in the dependency tree.

### Added

- **DOCX package integrity tests** covering what makes Word offer to "recover"
  a file: malformed XML parts, dangling relationship ids, and undeclared content
  types. Includes negative controls that corrupt a real archive, so the checks
  are proven able to fail.
- **Real-browser accessibility suite** (`e2e/a11y.spec.ts`) — axe over the main
  routes with real CSS applied, plus keyboard-only journeys: skip-link
  behaviour, reaching and editing a field by Tab alone, and a visible focus
  indicator on every focusable control.
- **Scale measurements** for a realistic large CV (50 projects × 15 locales with
  a photo): payload weight against the offline-queue thresholds, and render
  budgets for the view filter, HTML preview, text export and global search.
  Server-side, that snapshots stay image-free as history accumulates.
- **Licensing and policy documents**: `LICENSE`, `THIRD-PARTY-LICENSES.md`,
  `SECURITY.md`, `PRIVACY.md`, `RELEASING.md`. The desktop build now hard-fails
  if the legal texts are missing rather than shipping without them.
- **A per-entry size cap on client-side zip import**, matching the guard the
  server already applied.

### Measured, not changed

A large CV (50 projects, 15 locales, 300 kB photo) weighs **1.30 MB**, of which
**35.7 %** is images. That crosses the picker's "large" warning line but stays
well under the 2.5 MB offline-queue risk line. This is the evidence
`plans/open-items.md` names as the trigger for a content-addressed asset table;
it is recorded here so the decision can be made from a number.

---

## 0.10.x — 2026-07-29 onward

**The advanced (high-end) assist tier.** Twelve AI assists that read the whole
CV rather than one field, gated behind an operator-declared `llm_high_end`
flag: whole-CV review, consistency and voice proposals, cross-language meaning
comparison, achievement mining, profile and competency generation, view
introduction drafting, per-section gap analysis, job-fit reporting, cover-letter
angles, freeform intake, ATS keyword audit, and registry hygiene proposals.
Plus the **bilingual glossary** (C3), which harvests term pairs from the
registries to keep terminology stable in translation.

Also in this line: rich text gained **one canonical kind of line break**, so the
editor, HTML, DOCX and PDF all render a paragraph boundary identically.

## 0.9.x — 2026-07-22 onward

**Cross-resume shared registries** (a rename in one resume propagates to all,
carried in backups and desktop sync), **profile competency bundles**, and
**continuous desktop sync** — the sync folder is now merged in both directions
while the app runs, not only at launch.

## 0.8.x — 2026-07-16 onward

Cover letters as their own entity, and the first half of the shared-registry
work.

## 0.5.x–0.7.x — 2026-07

The desktop build matured: portable per-OS bundles, system tray, auto-update
with checksum verification, and cross-computer JSON sync with per-resume files,
tombstone-based deletion propagation, and three-way merge so non-overlapping
edits reconcile without a conflict prompt.

## 0.4.x — 2026-06-15 onward

The **section-descriptor catalog** (one descriptor feeds every render adapter),
**export templates**, **BYO-LLM view tailoring**, **per-view anonymization**,
**ATS plain-text and Markdown exports**, **LinkedIn and Europass importers**,
the **skill matrix**, the full **Quadim skill-taxonomy integration**, the
**storage readout**, and **freshness warnings**.

## 0.3.x — 2026-06-12 onward

The **UX and accessibility wave**: programmatic names on every form control,
live regions for async status, focus management in modals, the AA-verified
colour tokens, and an 11px minimum text size. Plus the generic `mergeRegistry`,
the Industry registry, the career timeline, and global content search.

## 0.2.x — 2026-06-09 onward

Multi-resume support, offline editing with conflict safety, server-side
snapshot history, and the live preview pane.

## 0.1.0 — 2026-06-05

First tagged release. The core promise: one master CV across multiple
languages, dual-language side-by-side editing, Resume Views as curated subsets,
and PDF/DOCX export.

---

Per-commit detail for any release is in git history and on the
[releases page](https://github.com/sveinmagnus/resumestudio/releases).
