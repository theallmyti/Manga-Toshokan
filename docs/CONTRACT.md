# Contract between saving (app/data) and screens (app/ui, app/screens)

Both sides build to this. Changing it needs the orchestrator. Read ARCHITECTURE.md, NEVER-AGAIN.md, MAP.md first. Rules live in `app/core/` and are used, never copied.

## Entry (one series)
`{ id, title, aliases:[], author, genres:[], status, season, url, site, cover, newCover, chapter, sources:[{site, url, chapter, checkedAt}], known:[numbers], check: ''|'failed'|'match'|'missing', private, trashedAt, addedAt, updatedAt, version }`
Derived by the store, read only: `newCount` (core countNew), `highest`, `disagree`.

## Settings
`{ theme:'system'|'dark'|'light', background:'blank'|id, bar:'floating'|'attached', vibration:'off'|'light'|'medium'|'normal'|'strong', coverLimit, quiet:{on,start,end}, icon, blurredSearch:true|false|null, sites:[{name,url}], aiKey }`
Null in blurredSearch means the first-time question is still open. aiKey stays on the phone only and is never sent to our server.

## `app/data/store.js`
`createStore({ account, storage, api, clock, ids })` with everything injected, so tests and the demo need no network. `storage` is `{ get(key), set(key,text), remove(key) }`, all promises. Keys start with the account.
| Call | Result |
|---|---|
| `load()` | reads the saved copy; never waits for the network |
| `get()` | `{ entries, trash, privateEntries, settings, sync:{ online, waiting, error, conflicts }, undo:{ seconds, action } }`. `privateEntries` is empty unless unlocked |
| `subscribe(fn)` | calls fn after each change; returns a function that stops it |
| `plusOne(id)`, `setChapter(id, number)` | change at once, save, queue; resolve after saved on the phone |
| `undo()` | takes back exactly the newest action; resolves to what was undone or null |
| `setStatus(id, status)`, `edit(id, patch)`, `add(data)` | same way; `edit` refuses unknown fields |
| `trash(id)`, `restore(id)`, `deleteForever(id)` | Trash; `trash` can be undone |
| `batch(changes)`, `undoMany(opIds)` | many chapter, status or trash changes in ONE save, all or nothing; `batch` resolves to the IDs that `undoMany` takes back |
| `setPrivate(id, yes)`, `unlock(proof)`, `lockPrivate()` | private section |
| `setSettings(patch)` | refuses unknown keys |
| `search(text)` | core search over all, with the blurred setting |
| `syncNow()` | sends what is waiting and reads changes |
| `answerConflict(entryId, 'mine'|'theirs')` | |
| `exportBackup()`, `readBackup(text)`, `restoreBackup(parsed)` | backup file; `readBackup` only checks |
Saving fails: the promise rejects, memory goes back to what was saved, the screen says so (N05). A private entry's title never appears in `entries`, `undo` text, logs or errors while locked.

## `app/data/api.js` and `app/data/demo.js`
`api` is `{ push(op) -> {ok} | {conflict, entry} | throws when offline, pull(since) -> {changes, cursor} }`. Only `demo.js` exists for now: a fake server in memory with made-up series, which can be told to fail, be slow or lose replies. **No real address, key, fetch or library anywhere in app/.** Every request to a real server is a separate later step.

## `app/ui` and `app/screens`
Port `E:\Projects\Manga-Design\final-1` as it looks and moves now; do not redesign. Split it by ARCHITECTURE.md. Screens read `store.get()` and call the functions above, and hold no series data of their own. Text from data is always escaped or set as text. No inline script, so a strict content policy works: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:`.
`app/platform/*.js`: one small file each with a web version now: haptics, keyboard, lock (stand-in, marked DEMO), secure, notify, icon, files, links. On Android, Back uses the browser history as final-1 does.
The login screen is not part of this step.

## Who writes where
| Agent | May write |
|---|---|
| Codex | `app/data/`, `tests/data/` |
| Antigravity | `app/ui/`, `app/screens/`, `app/platform/`, `app/styles/`, `app/index.html`, `app/start.js`, `tests/ui/` |
Nobody else's files, `core/`, `www/`, `android/`, `docs/` or git. No installs, no network, no secrets. Comments as in CODING RULES: each file starts with `// what it is`, each function has `/** ... */`. `node --test tests/` must pass.

## Android rules found on the emulator (2026-12-01)
- Safe areas: CSS env() is 0 on some cold starts. `app/platform/insets.js` must work like `www/insets.js`: read `AppSystemBars.getSafeAreaInsets()` before first paint (a script in the head), provide `window.__applySafeAreaInsets`, and set `--safe-area-inset-*`. All edges use `max(env(...), var(...))`. The bottom bar and panels stay above the gesture line; the header stays below the clock.
- Clock and icons: call `AppSystemBars.setStyle(lightBackground, lightBackground)` whenever the theme in use changes.
- Back: provide `window.__onAndroidBack()`; return true after closing one step (full panel, partial panel, menu, search, inner screen), false at the Library. Closing search must not leave the app.
- The keyboard shrinks the page on Android 15 through padding on the container; the search field uses the visual viewport and must sit right above it in both cases.

## Durable saving (found on the emulator, 2026-12-01)
localStorage is written to disk late: a +1 shown on screen was lost when the app was killed 200 to 500 ms later, and kept from 1000 ms. `app/platform/storage.js` provides the storage of this contract on IndexedDB with `durability: 'strict'`; `set` and `remove` resolve only after the transaction completes, reject on failure, and keep the order of calls. Old localStorage copies are read once, moved, and removed only after the move is confirmed. The screen may show the change at once, and the store still rolls back when saving fails.

## Real library, reading only (owner asked 2026-12-01)
The owner signs in and sees the real library. Nothing is written to the old tables: they have no operation IDs, so a resent +1 could count twice.
- `app/config.js` exports `{ mode: 'demo' }`. A build script replaces it with `{ mode: 'live', url, key }` (public key). Never put a real address or key in this repo's `app/`, tests or docs.
- `app/data/auth.js` (Codex): email and password sign-in, refresh, sign-out against the Supabase auth REST API with injected fetch, storage and clock. https only, exactly the configured host, no redirects to other hosts. Password never stored or logged; tokens never logged or put in a URL. One refresh at a time. Sign-out removes tokens and this account's saved copy only after telling how many changes are waiting.
- `app/data/live.js` (Codex): `createLiveApi({ config, auth, fetch })`. `pull` reads the signed-in person's rows from `manga` with GET in pages, checks every row and maps it with core (status, chapter, site, cover, last known chapter); a row that cannot be read is reported, never guessed or dropped silently. `push` and settings throw a clear read-only error, and the API says `readOnly: true`. The only HTTP calls allowed in the whole file are GET on that table; a test proves no other method or path can be sent. Deleted rows become tombstones only after a complete, successful read.
- The store keeps changes in the outbox when `readOnly`; `get().sync.readOnly` tells the screen. Switching account never shows or sends the other account's data.
- `app/screens/login.js`, `app/styles/login.css` (Antigravity): the approved C1 login exactly as `www/` draws it (look, words, keyboard behavior), only Log in working for now; the other two links say they are not ready yet. No Bootstrap, web fonts or outside scripts: copy what is needed. Art file copied to `app/art/`.
- `app/start.js` (Antigravity): demo unless config says live; live shows login, then the Library. A quiet line says "Real library. Changes stay on this phone for now." Settings shows the account and Sign out. No demo data is ever mixed into live.
- Covers: https images only, `referrerpolicy="no-referrer"`, lazy, drawn placeholder on failure. Content policy in live: connect-src is only the configured host; img-src adds https:.
- Opening a series link uses the platform's safe link opener, http(s) only.
Codex writes `app/data/`, `tests/data/`; Antigravity writes its usual files plus `app/config.js`, `app/art/`. Nobody makes network requests, reads `.env` or signs in: tests use fakes.

## Found with the real library (2026-12-01)
- N12: "Up to date" was shown for 257 series although nothing had been checked for months (171 never had a site number). Core rule `checkState(entry, now)` in `app/core/chapters.js` (Codex, with tests): 'new' when newCount > 0; 'failed', 'match', 'missing' as stored; 'uptodate' only when a source has a chapter AND was checked within 24 hours (12-hour series: 36 hours); otherwise 'unchecked', with the last real check time when a source number exists, else none. A check time without a site number is not a check (the old table fills it by default). Every screen uses it; the words are "Not checked yet" or "Last checked 18 Nov" (Antigravity), also in Updates and its "Every series is up to date" message.
- Scrolling 291 cards is slow on the emulator: about 11,400 elements and 88% slow frames (an emulator is slower than a phone; measure before and after). Antigravity: draw rows in chunks of 16 and keep off-screen cards cheap (content-visibility with a real intrinsic size, or mount only what is near), no blur behind every card when the background is blank, no full list redraw on one tap. Search, scroll position, focus, TalkBack order and returning to the same card keep working. The demo gets `?many=300` made-up series for measuring.

## Database (new tables, tested only on PGlite, 2026-12-01)
Codex writes `database/` and `tests/database/`. PGlite (`@electric-sql/pglite`, dev only) is installed. Nobody connects to a real server. Read ARCHITECTURE.md (Database), app/data/api.js (what push and pull promise), `supabase_schema.sql`, and the old `migrations/` file.
- `database/001_*.sql` and on: numbered, each with its own undo file. A small `database/test-supabase.sql` imitates only what Supabase provides for tests (roles anon, authenticated, service_role; auth.uid(); auth.users). It is never run on the real server.
- Tables and rules as in ARCHITECTURE.md. Row security on and forced on every table; anon has nothing; authenticated reads only its own rows; changes only through narrow functions with a fixed empty search_path, revoked from public. Private entries are unreadable without a valid unlock. Unlock proof comes from fresh account sign-in or a verified emailed code on the server; the phone's own lock result is never trusted by the server. Wrong tries and waits are counted on the server with core's ladder.
- `apply_operation` in one transaction: lock the entry, check owner and unlock, insert the receipt, change progress only when the receipt is new; same ID with other content is refused; undo reverses exactly its target; Set and edits check the version and report a conflict.
- Usernames unique without regard to case, also when two people ask at once. Trash cleared after 30 days by a service-only function. Deleting an account removes everything of it. Limits on text length, list size and rows per account so nobody can fill the database.
- `move_old_library`: copies the old `manga` and `chapters` rows into the new tables without changing the old ones, in one transaction, safe to run twice, with the status and chapter rules of core; unreadable rows are listed and stop the move. Counts must match. Its undo removes only what it created.
- Tests: every rule above as anon, owner, another user and service; direct table writes; every function with another person's IDs; 7 taps with lost replies; two devices; two usernames at once where PGlite allows (say what it cannot prove); migrate, undo, migrate again; move 291 made-up rows with the 8 status spellings and dates without time zone; hostile text. Show that removing a policy makes a test fail.

## Next (2026-12-01)
- Codex: tests that fail when a private proof's expiry check is removed or its two-minute life is changed (mutation run: both went unnoticed), also for private grants; fix what they find. Then connect `app/data/covers.js` to the app's storage through a small documented interface (cover bytes kept on the phone, 100 MB default, owner's limit, core rules, clear button, never blocking the list), with tests.
- Antigravity: accessibility. Text size 200% and Android font scale 1.3 and 2.0 without cut or overlapping text; TalkBack names, roles, order, live messages (not repeated), panels announced and focus kept inside; keyboard only; reduced motion; `prefers-contrast`; a solid-surface setting without blur; landscape; 320 px. Tests for each, and a list of what only a person with TalkBack can judge. Keep the look.
