# Build plan for the new app (DRAFT, waiting for the owner's approval)

No app code is written until the owner approves this file. Screens also wait until the owner has seen and approved the final design.

## Choices
- Plain JavaScript modules, HTML and CSS. No framework: the approved designs are plain, and fewer parts means less to break.
- Tests: `node --test` (already used, 46 tests). Browser checks with the headless Chrome scripts used on the designs. No new test library.
- The login screen stays as it is.
- Capacitor stays on version 7 at first. Upgrading is its own step, after the app works, so two changes are never mixed.
- The new app grows in `app/`. The current app in `www/` keeps working until the owner says to switch.
- This repo is public. Site-reading code, checker jobs and backups live in a separate PRIVATE repo and never here.

## How data flows
1. A tap changes the saved copy on the phone first, and the screen at once.
2. The change waits in an outbox with its own ID. It is sent in order, again if needed, until the server confirms.
3. The server applies an ID once only. Seven taps have seven IDs, so they count as seven; a resend is ignored.
4. Screens read only the saved copy, so they open without the internet.
5. The private checker writes chapter sightings to the database. The app only reads them.

## Files
```
app/
  index.html  start.js            opens the app, picks the first screen
  core/       no screen, no network; all rules, fully tested
    chapters.js  progress.js  undo.js  outbox.js  lockout.js  quiet.js
    updates.js   search.js    sort.js  recommend.js  trash.js  username.js
  data/       saved copy, sending, covers
    store.js  sync.js  session.js  api.js  covers.js  backup.js
  ui/         shared parts: panel.js  card.js  bar.js  menu.js  notice.js  keyboard.js  skeleton.js
  screens/    one file per screen: library, updates, foryou, settings, add, edit, search, trash, private, firstrun, account, stats
  platform/   phone or web: haptics.js  lock.js  secure.js  notify.js  icon.js  files.js  links.js
  styles/     tokens.css  base.css  parts.css  screens.css
android/.../plugins/    own small native parts (see below)
tests/       mirrors app/
database/    numbered migrations, each with its undo
docs/        MAP.md (every file and function), this file, NEVER-AGAIN.md
```
Every file starts with what it does and who uses it; every function says what it does, its inputs, result and what can fail.

## Database (Supabase, new tables; old ones stay until the owner agrees)
| Table | Holds | Who can read |
|---|---|---|
| profiles | name, unique username, 18+ answer | owner |
| settings | theme, bar, vibration, quiet hours, storage, icon | owner |
| series_entries | title, author, genres, cover, status, saved link, private flag, trash dates, version | owner; private ones only after unlock |
| progress | chapter (decimal), version | owner, as its entry |
| operations | one row per tap: ID, what it did, undone or not | server only |
| source_links, sightings | site, its highest chapter, last good check, result | owner, as their entry |
| match_candidates | uncertain matches waiting for the owner | owner |
| discoveries, feedback | new series found, "not enjoying it" | owner |
| private_unlocks | short unlocks, wrong tries, waits | server only |

Rules: every table closed by default; a person sees only their own rows; changes to chapters go through one server function that checks the tap ID. Wrong-try waits are kept on the server so reinstalling does not reset them.

### Moving the 291 existing rows
| Now | Becomes |
|---|---|
| title, url, cover_url, created_at | same fields in series_entries |
| chapter | progress.chapter. Text that is not a number is listed for the owner, never guessed |
| status (8 spellings: ongoing, Ongoing, Completed, Season 1 Ended, Season 2 Ended, Season 2 ended, Season 1 completed, Axed) | Reading, Completed, Season ended, Cancelled; season number kept as a note |
| source, mangadex_id, last_known_chapter, last_checked_at | source_links and sightings |
| chapters (139 rows) | sightings |

Axed becomes Cancelled. "Season 1 completed" becomes Season ended. Counts before and after must match: 291 entries, 139 sightings, or the move is undone.
Order: test project, made-up rows, then a copy of the export, then a tested undo, then a fresh backup, then live with the owner's yes.

## Native parts
Written by us as small Android classes (no dependency): Android lock, block screenshots in the private section, icon switching, background check and notification actions.

| Plugin considered | Version seen 2026-12-01 | Licence | Package size | Use |
|---|---|---|---|---|
| @capacitor/app | 9.0.2 | MIT | 102 KB | Back button, return to app |
| @capacitor/haptics | 9.0.0 | MIT | 67 KB | vibration |
| @capacitor/keyboard | 9.0.0 | MIT | 91 KB | search above the keyboard |
| @capacitor/local-notifications | 8.3.1 | MIT | 495 KB | summaries |
| @capacitor/filesystem | 9.0.0 | MIT | 426 KB | covers, backup file |
| @capacitor/push-notifications | 9.0.2 | MIT | 119 KB | only if push is chosen |

Package size is not APK size. The versions matching Capacitor 7 are checked when each one is added.

## Order of work (each step: code, tests, NEVER-AGAIN list, local commit)
| Step | What | Needs |
|---|---|---|
| 1 | core/: +1, Undo, outbox, lock waits, quiet hours, 24 h Later, trash, search, sort | approval of this file |
| 2 | Database files and tests on a test project | a test project |
| 3 | data/: saved copy, sending, covers, two devices | 1, 2 |
| 4 | ui/ parts and Library, Search, Set, Edit, Add | approved design |
| 5 | Other screens, first run, Trash, private section | 4 |
| 6 | Native parts, emulator, then the owner's phone | 5 |
| 7 | Private repo: checker, autofill, backups and a tested restore | owner creates it |
| 8 | Real data moved, signing key, release | owner's yes to each |

## Decisions the owner must make
Notifications (push or phone check), test project, app ID before any signing key, private entry, icon artwork.
