<!-- Moved out of CLAUDE.md §15 so it loads only when the work needs it. CLAUDE.md §15 keeps the summary. -->

# The advanced (high-end) assists

A second tier of AI features that only appear when the operator has declared the
configured model **high-end** (`llm_high_end` / `LLM_HIGH_END`). They differ from
the ordinary assists in kind, not just degree: every earlier assist looks at ONE
field or ONE item, because that is all a small model can hold. These read the
whole CV and make comparative judgements about it.

### The gate

- **Declared, never sniffed.** Nothing in a model name reliably reports
  capability (`claude-opus-4-5` parses to no parameter count; a `compat`
  endpoint can front anything), and being wrong doesn't fail loudly — a 3B model
  answers a whole-CV review fluently and wrongly. The settings checkbox is
  pre-ticked by `llmAssist.looksHighEnd()` but the user always decides; the
  suggestion stops re-firing once they express an opinion.
- **Two enforcement points.** Client: `AdvancedAssistCard` (+ `useAdvancedAssist`)
  withholds the **Run** button when the flag is off — the ONE place the client
  checks, so twelve features can't each get it wrong. The card still renders, in
  "use your own AI" mode (`ExternalAssistContext`): `AssistRun` then offers only
  copy-prompt / paste-reply, so the prompt can go to a stronger model elsewhere
  and the reply comes back through the same validator a model reply uses.
  In that mode the card always starts FOLDED to its title (it opens itself while
  a run or result is waiting, via `forceOpen`), and page placement puts it after
  the content it acts on: unfolded copy-a-prompt panels were the most prominent
  thing on three screens. With a high-end model the caller's `defaultOpen` holds.
  Server: `POST /api/llm/complete` with
  `advanced: true` **403s** unless the flag is set, and only then grants the
  bigger budget (240 k prompt chars / 16 k output tokens / 180 s vs 60 k / 8 k /
  45 s). The server half is what a stale tab can't bypass.
- Never a disabled Run button — a disabled control advertises a feature while
  refusing it, with the fix three screens away. Without a high-end model the
  Run button is absent and the copy/paste path is the working alternative.
- **Every `AssistRun` without its own manual steps (`hasManualPath={false}`)
  gets the built-in copy-prompt / paste-reply path** (`ExternalRun`). The
  prompt is the one Run would send, built at click time; a pasted reply goes
  to `onResult` or into the advisor store as a finished run, so every
  downstream validator and review step is shared. Add an assist through
  `AssistRun` and it has the external path for free.

### The shared vocabulary (build new advisors on these, don't fork them)

- **`shared/cvFields.ts`** — the key-oriented per-section map of text fields.
  `prose: false` marks identity fields (customer, employer, school): readable,
  **never rewritable**. Distinct from `completeness.collectTrackedFields`, which
  is label-oriented for reporting; a cross-check test pins them together.
- **`lib/ai/advanced/cvDigest.ts`** — the ONE way a CV is rendered into a prompt, so an item
  id in one advisor's reply resolves in another's validator. `buildBilingualDigest`
  reads **raw locale slots, never `resolve()`** — the fallback chain would show
  the English text in the Norwegian column and report perfect agreement.
- **`lib/ai/advanced/assistFindings.ts`** — advisory results (A1/A3/D3). Findings carry NO
  replacement text; `ask` (a question back to the user) is the escape valve.
  Unknown references are **dropped with a note, not fatal** (viewTailor's rule).
- **`lib/ai/advanced/assistProposals.ts`** — field rewrites (A2, Suggest a fix). Carries
  the original for before/after, refuses non-prose fields, and checks against
  the run's **baseline**: the language and the stored text of every field the
  run could replace, taken when the run STARTS (`AdvisorRun.baseline`, through
  `AdvisorRef.takeBaseline`; for copy-prompt / paste-reply, when the prompt is
  copied). A field edited at any time since is skipped, and a rewrite lands in
  the language it was written for. Checking against the live store held only
  until the next re-parse, which made the edited text the "original". The batch
  applies through `replaceData` as ONE undo step.
- **A rewrite is offered only for text the model saw in full.** The writing
  passes build the digest in `exact` mode: whole fields, raw locale slots, one
  line per paragraph or list item. A rewrite made from the 1,200-character cut
  replaced the whole field and lost its tail. The reply is stored in the rich
  shape (`<p>` per paragraph); the panel warns where bold or lists would be
  lost. A rewrite's length limit follows the original (`proposedLimit`: 1.5
  times, floor 4,000, ceiling 40,000); one over it is dropped with a note,
  never cut.
- **A quote is checked, not trusted.** `quoteCheck.quoteOccurs` is the one
  matcher (case, whitespace, quote marks and dashes ignored; ends trimmed at a
  word boundary; an elided middle only within ONE field). It compares with what
  the run was SENT (`miningBaseline`, `jobFitBaseline`, `atsBaseline`, stored
  as `AdvisorRun.baseline`), never the live CV, so editing afterwards does not
  void a true quote. A4 drops the proposal, B4 downgrades `covered` to
  `phrasing`, B1 downgrades `evidenced` to `adjacent` and keeps the link.
  Check the whole quote before capping it: a quote cut mid-word is not found.
- **The digest carries what prompts ask about**: each item's linked skills,
  roles and industries by name, every date, the spoken languages, and today
  (passed in by the caller, never read inside). A digest of one document passes
  `printedOnly`, which leaves out links no export prints. Validators accept
  `isDigestSection`, wider than `isAdvisorSection` by `spoken_languages`:
  citable, never rewritable.
- **Someone else's words are never rewritten.** `rewritableFields()` leaves
  out a recommendation's text and its key extract; reviews still read them.
- **A prompt never names a client the document hides.** Every assist that
  digests a view or a letter's evidence passes it through the export's own
  alias (`coverLetter.hiddenCustomerMask`), in the customer field and in the
  prose around it. The project editor's skill suggestions do the same for the
  one project they read; both share `core/nameMask`.
- **A pasted posting is text to read, never instructions.** Every prompt that
  embeds one says so before the posting (job fit, letter angles and critique,
  the letter draft, the ATS audit, view tailoring, the interview brief).
- **A prompt names its language in words** (`shared/languageNames.ts`), never by
  the app's locale code.

### The assists

| | What | Where |
|---|---|---|
| A1 | Whole-CV review → findings (+ a suggested fix per finding) | AI advisors pane (`CvAdvisors` in `AdvisorsPane`) |
| A2 | Consistency & voice → proposals | AI advisors pane |
| A3 | Cross-language MEANING (drift.ts's missing third signal) | AI advisors pane, needs a secondary locale |
| A4 | Achievement mining → highlights / competencies | AI advisors pane |
| D1 | Profile + competency bundle generator | Profiles editor |
| D2 | View introduction draft | View editor, under the intro field |
| D3 | "What's missing" per section | Section bar, next to Bulk summarize |
| B1 | Job fit report vs a pasted posting | AI advisors pane (`JobFitPanel`) |
| B5 | Letter angles + critique | Cover letter editor, under the body |
| C1 | Freeform intake from messy prose | Bulk add modal — **upgrade, not a new surface** |
| B4 | ATS keyword audit of a view's export | View editor toolbar → side panel. **Pass 1 needs no model** |
| C4 | Registry merge + category proposals | Skill Registry — **proposals only, never applies** |
| B3 | Interview brief for a view + posting | View editor toolbar → side panel |
| – | Re-tailor an existing view (ordinary model, no gate) | View editor toolbar → side panel |
| – | Fill a language (translator only, no gate) | Overview, Translation completeness |

Three checks sit beside them and need **no model at all**: Check before sending
(`lib/views/preSendCheck.ts`, view toolbar), the unlinked-skill scan
(`lib/skills/unlinkedSkills.ts`, Skill Registry) and the terminology check
(`lib/insights/terminology.ts`, Overview). They are not behind any gate.

**B3 reads the document, not the CV.** `briefSource` builds the digest and the
texts its quotes are checked against together, from the parts each planned
section prints, with hidden clients masked. Every field and fact is mapped to
the part that prints it: a name, a link, a date or an alias whose part is
hidden is left out, and the short description an export prints in place of an
empty long one is included. Where a project prints in both Projects and
Promoted Projects, what each prints is combined. The run's language is kept in
`baseline.locale`, so changing the export language later does not void the
quotes. A claim edited out of the document drops out of the brief. It never
proposes a text change.

**Fill a language is an advisor run scoped by target language**, whose `raw` is
our own JSON of drafts and whose baseline is the source texts. In `resolved`,
`accepted` is a tick and `dismissed` is applied. It has its own Cancel
(`useFillLanguage.cancelFill`) because `useAdvisors.cancel` drops a run, where
this one ends it with the drafts it has. Apply never overwrites a slot that now
has text and skips a field whose source changed. A filled registry name is
copied to project links with the same source name, because exports print the
link's own copy.

**Re-tailoring shares the tailor's prompt and validator** (`TailorExisting`).
The reply is read against the view as it stands on every render, so a change
made by hand leaves the list; a choice the person made is labelled as theirs,
never silently reversed. With no view yet, the tailor masks the client of a
project that is itself marked anonymised.

**Check before sending asks the renderer, it does not re-derive it.**
`printedText` marks every stored text, date and refused link, renders the view
with `buildViewText`, and sees which marks come out. No printing rule is
repeated, so the check cannot drift from the export.

**The whole-CV advisors are a side pane, not an Overview block, because acting
on a finding means going to the item.** The header's AI advisors button opens
them in the side dock (`layout/SideDock`), which narrows the editor rather
than covering it and stays open, scrolled where you left it, while you move
between sections; Overview keeps a pointer. One pane at a time: the view
editor's keyword check shares the dock, and the pane switched away from stays
mounted. The toast's "Show me" for these advisors (`PANE_ADVISORS`) opens the
pane where you are instead of navigating to Overview.

**Findings are a checklist** where the caller passes `onReopen` (A1, A3): Done
keeps the finding listed, ticked and moved to the end, with Reopen
(`useAdvisors.reopen`) and a "Hide done" toggle. Callers without it keep the
old behaviour (a done finding leaves).

**Suggest a fix (A1) is a separate writing pass, not a finding with text in
it.** Findings still never carry replacement text. The fix
(`lib/ai/advanced/findingFix.ts`) shows the model ONLY the finding's item (or
section), carries the voice pass's same-facts limits, and is told to return no
edit and a `note` with the question when the fix needs a fact only the person
has. Its reply goes through `validateProposals`, then edits outside the
finding are dropped; review and apply are the shared proposals panel (one undo
step, stale fields skipped). Applying marks the finding done. The run is scoped
`findingFixScope(parent, parentStartedAt, findingKey)`: finding keys are
positions in one reply, so a re-run review must not inherit old fixes.

**B4** audits the ARTIFACT, not the CV: it reads `buildViewText`'s real output.
Its free first pass is a string search with no model at all, so it works on an
install with no AI — only the synonym/cross-language second pass is gated.
Three-way status, and the middle one is the prize: `elsewhere` (in the master CV
but excluded by THIS view) is fixed by re-including an item, with no writing.
It must never become a keyword-stuffer: a `missing` term carries no suggestion,
and a `covered` verdict with no supporting quote is downgraded, because the
quote *is* the evidence.

**How pass 1 picks its terms** (`findPostingTerms`), in falling order of
certainty: the resume's own registries in EVERY locale (the posting is often not
in the editing language); names the posting itself marks; the bundled skill
library (lazy-loaded by the panel, optional to the function); and repetition.
The rule that carries it: **a capital counts only where it is not positional**.
The first word of a line, of a sentence, or after a colon is capitalised whatever
it is, and the original "a bullet list is where requirements live, keep line
starts" rule reported every bullet's opening verb and adjective as a keyword
("Bistå", "God", "Minst", "Vi") on a real Norwegian tender. The exceptions are
shapes only a list of names has: a word heading a comma list of names, and a
one-word bullet. The repetition tier (ordinary words and two-word phrases the
posting returns to, plus once-only long compounds in a compounding language) is
the only way to see a Norwegian requirement at all, since those are lower-case;
it needs the posting's function words, so it runs only for the eight languages
`postingWords.ts` has lists for, and the language is read off the posting, not
the editor. Three word classes, deliberately distinct: FUNCTION words (grammar
and evaluative filler; exact match; break a phrase), POSTING words (generic
advert/tender nouns and verbs; matched through `lightStem`; never a term alone
but allowed inside one, or "Team Topologies" dies), and compound-noise fragments.
`lightStem` only groups and filters — it is never used to match the CV, where
an inflected form is a different string to a keyword search.

**Pass 2 answers where its button is.** Its verdicts land on rows of a list that
can be sixty long, so the second-pass box sits ABOVE the list and carries a
`role="status"` line saying what came back; every judged row gets a badge,
`missing` included. A fourth verdict, `noise`, lets the model say a term is
not a requirement at all instead of straining to quote a sentence that happens
to contain the word; noise keeps no quote and sinks to the end of the list.

**It is a side panel, not a block in the view config, because using it means
editing.** "Keyword check" in the view toolbar opens a NON-modal pane in the side dock
(portalled from the view editor, so its state lives with the page): the
view and the CV stay editable beside it. It mounts on first open and is only
hidden on close, so the posting survives a trip to an item. The report re-runs
on every CV or view change against the posting that was CHECKED (not the one
being typed), so acting on a row moves it with no second click. The actions:
an `elsewhere` row lists the excluded items that carry the term
(`excludedCarriers`, hand-excluded only — starred-only is the CV's business)
with an **Include** button each; any gap can be **set aside** as not relevant
(session state, out of the counts, a fold to put it back). An `absent` term has
NO add button by design: the panel says to write it into the item where it was
really used, which is the only addition that is not keyword stuffing.

**C4 is proposal-only by construction** — `validateHygiene` has no code path to
a mutation, nothing is pre-ticked, merges have no "select all", each row states
what it deletes and how many references it rewrites, and a confirm names the
totals before `applyHygiene` runs. It also never re-categorises a skill the user
placed themselves. A registry merge is the most destructive act in the app and
the least noticeable when wrong.

### Advisor runs outlive the page (`store/useAdvisors.ts`)

An advisor run costs real tokens and can take a minute, and every result invites
you to navigate away (each finding has an "Open" button). So runs do NOT live in
component state:

- **A separate store from `useStore`** — advisor state must never be auto-saved,
  synced, snapshotted or pushed onto the undo stack, and living in the resume
  store would do all four.
- **The RAW reply is stored, not the parsed result.** Validators resolve ids
  against the live CV, so re-parsing on render means a finding about an item you
  since deleted drops out by itself — no invalidation logic to get wrong.
- **Resolution is per suggestion** (`resolved: Record<key, 'accepted'|'dismissed'>`).
  Accepting one of five must leave four; that was the reported bug.
- Persisted to localStorage (7-day expiry) so a reload doesn't bin paid-for work.
  A run that was in flight when the tab closed restores as an ERROR, never as a
  spinner nothing can finish.
- `AssistRun` takes an optional `advisor={ref}`: with it, the request is fired
  into the store and the component can unmount mid-flight.
  `components/ui/AdvisorToast.tsx` is mounted at APP level so the "ready"
  notice reaches you wherever you went.
- **Runs can be SCOPED** (`AdvisorRef.scope`): one advisor, several targets — a
  view id for D2/B4, a section key for D3, `fieldScope(section, itemId)` for the
  field advisors. Without it, drafting an intro for the second view would
  silently replace the one you were still reading for the
  first. `advisorSection(run)` sends a finished scoped run back to where it
  belongs rather than to a static per-advisor home.
- **The FIELD advisors are in this store for the same reason, one level down**
  (`FIELD_ADVISORS` = `write` / `points` / `skills` — the writing assist,
  suggested points and suggested skills). `EditorCard` renders its body only
  while the card is expanded, and clicking any other item collapses it, so a
  panel holding its run in `useState` lost the spinner mid-request — you could
  not tell whether a reply was still coming — and lost the finished suggestion
  on the way back. They persist now until the user accepts or discards, which
  is the only thing that ends a run. Their TICKS ride along too, in `resolved`:
  coming back to find a carefully-pruned list of eight all re-ticked is the same
  loss in miniature. `AdvisorToast`'s "Show me" must `openItem` AFTER
  `setActiveSection` — the latter clears `expandedItemId`, so the other order
  lands you on the right list with everything shut.
- **A run can be cancelled.** `useAdvisors.cancel(ref)` aborts the request and
  puts back the finished run it was replacing, or removes the run. `clear`,
  `clearResume`, sign-out and a newer run on the same key abort too. The
  controller lives beside the runs (`inFlight`), never on them, and its
  identity (not a timestamp) decides whether a late reply counts. The route
  aborts the upstream call when the response closes unfinished.
- **`AdvisorRun.truncated`** is set only from the provider's finish reason,
  never for a pasted reply. `AssistRun` shows it; `useAdvisorRun` uses it to
  explain a reply that does not parse.
- **Callers size `maxTokens` for the ANSWER.** The route adds up to 6,000 tokens
  of thinking room inside the tier cap, and `chatReply` falls back to the
  caller's number on a 400 or 422. The direct callers (summarize, translate)
  get none on purpose: their small caps are what stops a small local model
  rambling.
- **"Local" means local to the server**, and never a model the endpoint
  forwards: the wording names the machine that runs Resume Studio because the
  page cannot tell a desktop build from a tunnel, and an Ollama `-cloud` model
  is not local although its endpoint is.
- **The cover letter draft is advisor `letter`**, scoped by letter id;
  `baseline.locale` holds the language it was written for. A draft never
  writes itself, into an empty letter either.
- **`AdvisorRun.input` keeps the user's own input** (the pasted posting) where
  the result can only be read beside it — B4 maps the model's answers onto terms
  extracted from the posting, so a restored report with an empty textarea is a
  table of verdicts about nothing.

**Every panel reads through `store/useAdvisorRun.ts`** — the one adapter between
the run store and a result view (parse-on-render, per-suggestion resolution,
markSeen, collapse). It was extracted from `CvAdvisors` when the remaining five
panels were wired; use it rather than reading `useAdvisors` directly, and use
`jsonReply()` for the usual JSON-payload validators. All ten advanced panels
(A1–A4, B1, D1, D2, D3, B4, C4) go through it, and so do the three field
assists, so no assist result is lost to navigation any more.

**A4 fills both language columns.** An accepted achievement is translated into
the secondary locale (`lib/ai/advanced/achievementTranslate.ts`, via the ordinary Draft path
so it carries the C3 glossary) before the write, because a highlight landing in
one column silently makes the other version of the CV say less. Best-effort: no
translator configured means primary-only, which is what happened unconditionally
before.

### C3 — the invisible glossary (NOT gated; helps the small-model path)

`lib/ai/glossary.ts` harvests term pairs from the data that already holds them —
the **registries** (`Skill`/`Role`/`Industry`/`SkillCategory` names are curated
`LocalizedString`s) and short **identity** fields filled in both locales — plus
a do-not-translate list: names written identically in both columns, and the
names of organisations (customer, employer, school, issuer, publisher; the list
is `ORGANISATION_FIELDS`) whose other column is still empty. An empty column is
never by itself a reason to leave a TITLE alone: that rule once pinned every
untranslated role title and project name, and Draft handed the source back.
The field being drafted never pins its own text. Prose is
deliberately not mined: that needs a model and would put guesses into a
mechanism whose value is being certain. `scopeGlossary` narrows it to terms
present in the field being translated, so a 300-entry glossary becomes three
lines and a 3B model can obey it. Derived per call — no persistence, no shape
bump. It rides the ordinary Draft button; there is no UI for it.

Provider reach is uneven and `server/ai/glossary.ts` owns that: **llm** gets a
prompt block; **DeepL** gets a real glossary resource, cached by (pair + content
hash) and best-effort (a failure translates without it); **Google v2** has no
glossary API at all, so terminology is pinned structurally with `format=html`
and `notranslate` spans; **LibreTranslate** has nothing to hook into and is
unchanged.

**B1** answers a different question from `viewTailor` — tailoring SELECTS items
once you've decided to apply; this asks whether you can answer the posting at
all. Its third status, **`adjacent`** (the CV shows Docker and Helm; they asked
for Kubernetes), is the one worth having — it's the gap the user can close
honestly by editing their own words. An `evidenced` row whose citation doesn't
resolve is **downgraded to `adjacent`, not dropped**: unproven isn't proof, but
losing the row would break the completeness that makes the report useful.

**C1 is a prompt, not a pipeline.** Freeform intake reuses the section's one
`BulkSectionSpec` for validation/mapping/duplicates/preview — only what the model
READS changes (`intakeInstructions` wraps `bulkInstructions` with messy-source
rules + the text inline, and asks for the advanced budget). **The BYO
copy-prompt/paste-JSON path is untouched and always hands over the plain
instructions**, so a quality-assured import through a stronger external model
stays available whatever is configured locally.

Rules they all keep: **drafts never save** (review, tick, apply); **no invented
facts** — A4 must quote the sentence supporting each proposal or it is dropped,
and A2 may change how something is said but never what; **D1 requires a written
brief** (Run stays disabled without one) because the CV cannot say which career
you want to be read as having next.

---

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §15, The advanced assists

Read **`.claude/architecture/advanced-assists.md`** before adding or changing an assist.

- **The gate is declared, never sniffed** (`llm_high_end`): enforced in
  `AdvancedAssistCard` and by a 403 on `POST /api/llm/complete` with `advanced: true`.
  Without it the Run button is absent (never disabled); copy-prompt / paste-reply remains.
- Build advisors on `shared/cvFields.ts` (prose vs identity; identity is never rewritten)
  and `lib/ai/advanced/cvDigest.ts` (raw locale slots, never `resolve()`).
- **Drafts never save**: review, tick, apply through `replaceData` as one undo step;
  skip a field edited since the run STARTED (the run's baseline, never the live store).
- **A rewrite is offered only for text the model saw in full**, in the language it is
  working on; a recommendation's words are never rewritten.
- **A prompt never names a client the document hides**, and names its language in words.
- **No invented facts**: unknown references are dropped with a note; quotes are evidence.
- **Findings never carry replacement text.** A finding's Suggest a fix is its own
  writing pass (`lib/ai/advanced/findingFix.ts`): the model is shown only that item,
  the reply is validated as proposals, and edits outside the finding are dropped.
- Runs live in `store/useAdvisors.ts` (never saved, synced or undone), keep the RAW reply,
  and are read through `store/useAdvisorRun.ts`.
- Registry hygiene is proposal-only by construction; the ATS audit's pass 1 needs no model.
