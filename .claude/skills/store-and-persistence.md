---
name: store-and-persistence
description: How Resume Studio's Zustand store and persistence layer actually work, and the invariants you must preserve. Use before changing anything in src/store/ (useStore, useResumePersistence, useUndoRedo), src/lib/sync/localCache.ts, or the auto-save / boot / undo flow — or when adding a store action. Encodes the loadStore-vs-replaceData split and the mutationCount contract whose silent breakage has caused real bugs (merge not undoable, burst undo).
---

# Store & persistence

This is the highest-risk architectural area: the contracts here break
*silently* — no type error, no crash, just "undo doesn't see it" or "it never
saved." Read this before touching `src/store/**`, `src/lib/sync/localCache.ts`, or
`src/lib/sync/api/`. Pairs with CLAUDE.md §7 (store) and §8 (persistence).

## 1. The one rule that matters: how data gets replaced

There are **two** whole-store replacement actions and they are NOT
interchangeable:

| Action | Semantics | `mutationCount` | Use for |
|---|---|---|---|
| `loadStore(store, locales?)` | **I/O** — start a fresh editing session | **reset to 0** | server load, file open, cache restore |
| `replaceData(store)` | **in-app rewrite** — a computed mutation | **bumped** | undo/redo, registry merge, any "I computed a new store" |

**The failure mode:** call `loadStore` for an in-app rewrite and the change
silently (a) never enters the undo stack and (b) may never auto-save —
`mutationCount` was reset, so the save effect thinks nothing changed. This is
exactly the bug that made registry merges non-undoable until they were switched
to `replaceData`.

`loadStore` also runs the data-shape migration chain (`shared/migrate.ts →
migrateStore()` — the single choke point for data entering from outside; the
snapshot-restore site calls it manually before `replaceData`) and seeds
primary/secondary locale (from the caller's `locales` arg, else from
`supported_locales`). `replaceData` never migrates — in-app computed data is
current by construction. The same chain runs on the server at its read
boundary (`db.getResume`), so the GET, the 409's `current` and every MCP read
hand out the current shape; the stored row only changes on the next real save.
`migrateStore` is TOTAL: it repairs the document's structure first
(`shared/documentShape.ts` — missing collections seeded, non-object rows
dropped) and skips a step that still throws, so a malformed document still
loads into the editor where History can recover it. The server refuses a
structurally malformed document on PUT/POST with 422.

Other loads (also reset `mutationCount`): `startFresh`, `unloadStore`. (The
old `loadFromCVPartner` action is gone — CVpartner import goes through
ImportScreen → `importFromCVPartner()` → `api.createResume`, like every other
import format.)

## 2. The `mutationCount` + `mutate()` contract

`mutationCount` is a monotonic counter: **+1 on every user-initiated data
mutation, reset to 0 on every load.** The persistence hook compares it to a
"last saved" ref to decide whether to auto-save; `useUndoRedo` subscribes to it
to know when to snapshot.

**Every mutating action funnels through the private `mutate()` helper** in
`useStore.ts`, which bumps the counter for you. When you add an action:

- Use `mutate((st) => patch)`. **Do not call `set()` directly** for a data
  change — auto-save, undo, and the local cache all key off `mutationCount`, so
  a raw `set` is invisible to all three.
- **Return `null` for a no-op** (unknown id, move-to-same-index, locale already
  set, nothing actually changed). This leaves state untouched AND skips the
  counter bump, so the save effect doesn't fire for an unobservable "change."
  `updateItem`/`removeItem`/`moveItem`/`detectAndSetLocales`/the locale setters
  all do this — match the pattern.

Note the locale setters (`setPrimaryLocale`/`setSecondaryLocale`) go through
`mutate()` too — the chosen locales are persisted server-side per resume and
ride along on the next PUT.

## 3. Multi-resume lifecycle

The app is now multi-resume (router-driven, `/r/:id`):

- `currentResumeId` tracks the loaded resume. `useResumePersistence(resumeId)`
  is parameterised by the id from the URL.
- **Mount loads, unmount ejects.** The boot effect keys on `resumeId`; its
  cleanup aborts any in-flight save and calls `unloadStore()` so a fast switch
  never flashes the old resume's data under the new id.
- The local cache is **per-id** (`resumestudio:store-cache:v1:<id>`), so two
  resumes never fight over one slot. `clearAllCaches()` on logout,
  `dropLegacyCache()` once on boot for the pre-multi-resume key.

## 4. The server API (all auth-gated, under `/api/resumes`)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/resumes` | Metadata list, newest first. `{resumes: []}` (never 404) — empty = fresh install. Reads every readable document (json_extract for the email): the picker's call, never a poll. |
| `POST` | `/api/resumes` | `{name, data?, primary_locale?, secondary_locale?}` → 201 `{resume}`. |
| `GET` | `/api/resumes/:id` | `{data, meta, section_sort}` (incl. `version`) or 404. `ETag: "<version>"`. |
| `GET` | `/api/resumes/:id/version` | `{version}` only, or 404. What the open editor polls (§7). |
| `PUT` | `/api/resumes/:id` | `{data, primary_locale?, secondary_locale?, base_version?}` — locales in pairs (400 if only one). 404 unknown; **409** `{error, current}` if `base_version` stale; **413** over the body limit; else `{ok, saved_at, version}`. |
| `PUT` | `/api/resumes/:id/sort` | One section's editor sort mode. Bumps neither `version` nor `saved_at`, so it can never 409 a save. |
| `PATCH` | `/api/resumes/:id` | Rename only (`{name}`). |
| `DELETE` | `/api/resumes/:id` | Hard delete; snapshots cascade. |
| `GET` | `/api/resumes/:id/snapshots[/:sid]` | Snapshot metadata list / one snapshot's data (raw: a snapshot is never migrated server-side, or two old ones would mint different ids and the History diff would show changes nobody made). |
| `POST` | `/api/resumes/:id/snapshots/keep` | Keep the current state before a History restore replaces it. |
| `GET` | `/api/resumes/storage` | Per-resume payload weights and the database size, scoped to the viewer (the picker's weight warnings). |
| `POST` | `/api/resumes/:id/visibility` | `{visibility: 'private' \| 'instance'}`: who else may READ it. Follows the write rule; 404 when the viewer may not reshare. |
| `POST` | `/api/resumes/:id/owner` | `{owner_id: string \| null}`, owner only: the one way ownership moves. 404 for anyone else. |

**Snapshot retention** (`server/persistence/db.ts`): one snapshot per author
per source per `SNAPSHOT_COALESCE_MS` window measured from its first save
(later saves update it in place), capped at `MAX_SNAPSHOTS` (agents:
`MAX_AGENT_SNAPSHOTS`). A state something replaces wholesale is marked `kept`
and pruned only under `MAX_REPLACED_SNAPSHOTS`: the other writer's state when
a save 409s (a merge or "keep mine" follows), the local state a sync merge
overwrites, and the state a History restore replaces. A merged-in state is
recorded sealed, so the next local edit opens its own snapshot.

The `resumes` row carries a **`version`** column — an optimistic-concurrency
token. Every save sends the client's `base_version`; a stale one gets a 409
with the server's current state (nothing written).

**Body limit.** The resume routes parse JSON AFTER auth with
`shared/payloadLimits.ts → RESUME_BODY_LIMIT_BYTES` (10 MB); every other route
keeps the 2 MB pre-auth parser. The number is shared with the editor's weight
readout (`lib/sync/storage.ts`: large 1 MB, offline-quota risk 2.5 MB, `over` at
the limit) so the warnings always fire before the server refuses. A 413 has its
own message, and the client never retries it.

## 5. Boot sequence (server-first; dirty queue wins)

In `useResumePersistence` (pure decisions in `lib/sync/syncEngine.ts → decideBoot`):
1. `api.loadResume(id)` succeeds → seed base `version` + locales. **If a dirty
   `PendingRecord` also exists, trust IT over the server copy**: load the local
   data and flush it with its stored `base_version` (clean push syncs; stale
   base raises the non-blocking conflict). Otherwise `loadStore` the server
   copy and drop any clean local record.
2. Server reachable but **no such id** → `not-found`. **Do NOT fall back to
   cache here** — that would resurrect ghost data for a deleted/foreign id.
3. Server **unreachable** → restore `loadPending(id)` (+ its `base_version`)
   if present (`offline`), else `not-found`; kick a connectivity recheck.
4. `401` → `auth`. `404` mid-session (deleted under us) → `navigate('/')`.

## 6. Save sequence (per mutation)

- **Durable queue:** 250 ms debounce → `savePending(id, {…, dirty:true})` — a
  localStorage copy carrying the current `base_version`. A dirty record is both
  the offline fallback and the reconnect outbox. `savePending` returns
  `false` on a quota error; the hook then reports `localBackupFailed` (the
  SaveStatus pill says "no local backup") instead of setting `cacheSavedAt`.
- **The first 250 ms:** `beforeunload`, `pagehide` and a hidden tab write the
  queue synchronously when memory is ahead of it (`mutationCount !==
  lastSavedMutation`), and the leave guard warns on that in-memory state as
  well as on `listDirty()`.
- **Server:** 1 s debounce → `PUT` with `{data, locales, base_version}`
  together (locale-only changes ride along because the locale setters go
  through `mutate()`). **One save in flight at a time.** A debounce that elapses
  mid-flight sets `resaveWanted`, and the edit goes out the moment the running
  save answers. A newer edit never aborts the running PUT: an aborted request
  can still land on the server, unacknowledged, and the next save then 409s
  against our own write. `AbortController` remains only for leaving the
  resume (unmount/switch), with a `generation` counter so a late answer never
  touches the next resume's refs.
- **On success:** advance `version` and `baseData` to what was sent. Clear the
  queue **only if nothing changed since the send**; otherwise re-queue the live
  document on the new version (or drop the record if that write fails — the
  server already holds its content). Clearing unconditionally once left an
  edit in memory only, with the leave guard silent.
- **Failure routing:** 404 → clear the queue, redirect `/`. 401 → auth modal.
  409 → §7. 5xx / 429 → `error` + automatic retry with backoff
  (`syncEngine.retryDelayMs`: 2 s doubling to 60 s). 413 and other 4xx → `error`
  with `saveError.retryable: false`, no retry, and App hides the Retry button.
  Network failure → `offline` (connectivity down) or `queued` (nominally
  online) + the same backoff retry, which defers to the reconnect drain while
  offline. Without it a 5xx, or a network error while `/api/health` still
  answered, sat until the next keystroke: the drain fires only on an
  offline→online transition.

`flushToServer` reads `data`/`mutationCount`/locales from `getState()` at call
time, so the callback isn't rebuilt on every keystroke. Keep it that way.

## 7. Offline, reconnect drain, conflicts and the remote-update poll

- **Connectivity** (`lib/sync/connectivity.ts`): `navigator.onLine` + events, but
  recovery is confirmed by polling `api.health()` (NIC up ≠ server answering).
- **Reconnect drain**: on a real offline→online transition (and online boot)
  the active resume re-flushes via `flushToServer`; **every other dirty
  resume** drains via `backgroundFlush` (`selectDrainTargets`); a 409 there is
  left dirty so the conflict surfaces when that resume is next opened.
- **A 409 is routed by the pure `syncEngine.decideConflict`**, with `mine` =
  the store **as it is now** (text typed while the PUT was in flight is part of
  it — merging the send-time snapshot replaced those characters):
  1. **own-write** — the server copy deep-equals a document we sent whose answer
     never came (`unacknowledged`). Take the version, base on it, re-save
     only what was typed since. Exact equality is the only safe test: using an
     unacknowledged write as the base when it did NOT land would read its edits
     as reverted by the other side.
  2. **merged** — three-way merge (`lib/sync/threeWayMerge.ts`) of `baseData` /
     mine / theirs with no contested value → `replaceData(merged)` at the
     server's version, silently. The merge also sweeps references to a registry
     entry (skill/role/industry, competency, skill category) that one side
     deleted and the other linked, as an editor delete would.
  3. **ask** — a value both changed differently, or no `baseData` (offline
     edits from a previous session, a reload mid-conflict) → pause auto-save,
     keep `conflictBase`, raise `ConflictModal`.
- **Resolving** (`syncEngine.resolveConflictDocument`), against the live store:
  with a base, **keep mine / discard mine decide only the contested values** —
  `mergeStores(…, prefer)` — and every uncontested edit from both sides
  survives. (The modal always said "everything else was merged"; both buttons
  used to act on the whole document, so keep deleted their uncontested work and
  discard dropped all of ours.) The result goes in with `replaceData` (undoable,
  saved at the server's version); if it equals the server copy exactly, it is
  adopted with `adoptServerCopy` and nothing is sent. Without a base, keep
  overwrites with the whole local document and discard takes the server copy.
- **Remote-update poll**: every 20 s, while clean (no unsaved memory, no dirty
  record, no save in flight, no conflict, online), `api.getResumeVersion(id)`
  → `RemoteUpdateNotice` when it moved past `baseVersion`. It once polled the
  full list, i.e. every readable document per tab per poll.
- **Guards**: the leave guard (§6); logout confirms before wiping unsynced work;
  a mid-session 401 clears plaintext caches only when nothing is unsynced.

## 8. Undo / redo

`useUndoRedo` subscribes to `mutationCount`, debounces 500 ms, and pushes the
**pre-mutation** snapshot to a pure `UndoHistory` (`src/lib/core/undoHistory.ts`).
Apply happens via `replaceData` (so the undone state saves), with a one-shot
`suppressNext` flag so the resulting bump isn't re-recorded. Burst capture (one
undo step per typing burst) lives in `UndoHistory` and is unit-tested — if you
touch undo, change `UndoHistory` and its tests, not the timing glue.

**The stack is cleared whenever `mutationCount` goes backwards** — a
`loadStore`/`unloadStore`: Reload on the remote-update notice, a whole-document
discard, a resume switch. Every snapshot then predates the document on screen,
and one Ctrl+Z wrote it back at the NEW version, silently erasing the other
machine's work (`tests/useUndoRedo.test.tsx`).

**A rebase clears it too.** A clean three-way merge after a 409 and a resolved
conflict go in with `replaceData(doc, { rebase: true })`: a mutation like any
other (it saves), but it bumps `undoBarrier`, and `useUndoRedo` clears its stack
when that moves. Every earlier snapshot lacks the other side's merged-in changes,
so undoing past the merge would save it over them at the new version. A plain
`replaceData` (a registry merge, a History restore, an applied assist) stays
undoable (`tests/useResumePersistence.test.tsx`, "undo after the other side's
changes were merged in").

## 9. When you touch this — checklist

1. New data action? Route it through `mutate()`; return `null` for no-ops.
2. Computing a new whole store in-app? `replaceData`, never `loadStore`.
3. Added a field that should persist? Confirm it's inside `data` (or the locale
   pair) so the PUT carries it; check the boot path restores it.
4. Touched the save/boot effects? Re-verify the cache-vs-server debounce, the
   not-found-vs-offline distinction (§5), and the dirty-queue-wins boot rule —
   these are easy to invert. The boot/drain/409/resolve/retry decisions are
   unit-tested in `tests/lib/sync/syncEngine.test.ts`; change the pure
   functions, not the glue. The hook itself is covered branch by branch in
   `tests/useResumePersistence.test.tsx` (boot, the serialised save, own-write,
   retry/413, the queue guards, both modal buttons, the poll, the drain) —
   add a case there for any new window.
5. Run `npm test` — `tests/store.test.ts` is the contract net:
   - every mutator bumps exactly once,
   - **no-ops do NOT bump** (the assertion that catches over-eager mutation),
   - `loadStore` resets to 0, `replaceData` bumps.
   Add a case for your action, including its no-op.

## 10. Live verification

Auto-save is verifiable inside the Claude preview tool: `npm run dev` routes the
API through `scripts/dev-server.mjs`, which pins it to `RESUME_SERVER_PORT ??
3001` before starting Express, so the `PORT=5173` the preview injects moves the
CLIENT only and Vite's `/api` proxy still finds the server.

Which means a save 500 there is a real finding, not the harness. Move the API
with `RESUME_SERVER_PORT`, never `PORT` — `PORT` is the client's.

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §7, The store

> Before changing `src/store/**`, `lib/sync/localCache.ts`, or the auto-save / boot /
> undo flow, read `.claude/skills/store-and-persistence.md`.

- **Use the generic CRUD actions**, never a custom mutation per section: `addItem`,
  `updateItem` (shallow merge), `removeItem` (no-op on an unknown id), `moveItem`,
  `reorderItem`. They are typed per section.
- `addItem` puts the new item at the top of custom order and opens its card; pass
  `{ open: false }` for a registry entry created from inside another editor.
- **`loadStore(store, locales?)` is I/O** (server/file load): resets `mutationCount`,
  runs `migrateStore()`. **`replaceData(store)` is an in-app rewrite** (undo, merges,
  restores, bulk add): bumps `mutationCount`, never migrates. Using `loadStore` for an
  in-app rewrite silently skips undo and may never save.
- **Every mutating action goes through the private `mutate()` helper**; auto-save and
  undo key off `mutationCount`, so a raw `set()` is invisible to both. Return `null`
  from the updater for a no-op. **The undo stack clears whenever `mutationCount` goes
  backwards** (a load) **or a document merges in another side's changes**
  (`replaceData(doc, { rebase: true })`), so undo never writes their work away.
- **The editor's sort mode is a display preference that persists**: never in `data`
  (no save, snapshot, version bump or undo), stored per resume with the server row as
  authority and localStorage as cache. A save writes ONE section, never the tab's whole
  map, or it erases sorts chosen in other tabs.
- **A reorder that cannot move anything changes nothing** (no rewrite, no mode flip, no
  `mutationCount` bump).
- **A reorder index is a position in the list the user is LOOKING at** (sorted, filtered,
  expanded card pinned): pass `visibleIds` to `moveItem`/`reorderItem`, so a hidden item
  keeps its absolute position.

**Detail:** the store skill above; `.claude/architecture/editor-sort-and-reorder.md`.

#### Adding a new section
1. Add the array to `ResumeStore` in `shared/types/store.ts`.
2. Add the empty array to `emptyStore()` and `freshStore()` in `lib/core/freshStore.ts`,
   and its empty item to `shared/itemTemplates.ts`: every new item is built with
   `newItem(section, id)`, never an inline literal.
3. Add an entry to `SECTIONS` in `lib/core/sections.ts` (sidebar groups follow
   `GROUP_ORDER`; SECTIONS order is the view editor's default). If it is edited on
   another section's page, extend `canonicalSectionKey()`.
4. Add its icon to `Sidebar.tsx`'s `ICON_MAP`.
5. Create the editor and wire it into `App.tsx`'s `EditorRoute` switch. New `lib/`,
   `store/`, `server/` or `scripts/` modules also need their map bullet (§3).
6. Sortable by `sort_order`: wrap the cards in `<SortableList section="…" ids={…}>`;
   otherwise pass `sortable={false}` to each `EditorCard`.
7. Exportable: add **one descriptor** to `lib/views/sectionCatalog.ts`. Descriptors
   return **data only** and never know which adapter renders them; adapters escape
   (`shared/plainText.ts → escapeHtml`). Optional facts are per view, in
   `lib/views/sectionExtras.ts`. What a section prints is decided once
   (`lib/views/sectionBody.ts`); each adapter serialises it with an exhaustive switch.
   A synthetic section is declared once in `lib/views/viewSectionPlan.ts`, never as a
   `key === '…'` check in a renderer. Read the export-pipeline and security skills.
8. A configurable style/header field on a view is untrusted-import surface: sanitise it
   at the render boundary (`viewStyle.ts → deriveTokens`, `viewHeader.ts →
   withHeaderDefaults`) and add a breakout regression test.
9. Sortable by something other than `sort_order`: wire it into `lib/editor/sectionSort.ts`.

#### Exports: one set of facts, one set of looks
Optional facts are chosen per VIEW, never per target; a style control reaches every
target that can express it; an item is a list of PARTS whose defaults derive from the
older settings; page breaks and the spill fit measure on the real PDF layout.
**Detail:** `.claude/architecture/views-and-exports.md` (read it before changing a renderer).

### CLAUDE.md §13, Working in this repo

- **Read the file before editing it.** `shared/types/` is the answer to "what fields exist".
- `knowledge.yaml` is a KCP manifest of every doc (intent, triggers, dependencies). It
  has no hand-kept dates or versions; `check:arch` verifies every unit path and that
  every agent doc is declared. Add a unit when you add a doc.
- **Don't reach for `loadStore` to apply an in-app computed store**; use `replaceData`.
- `useSortable` is a no-op outside a `<SortableContext>`, but `<EditorCard>` still shows
  a drag handle: pass `sortable={false}` for cards that cannot be reordered.
- A large or many-file request: propose a plan first.
