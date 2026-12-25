# Map of app/

Made by `node tools/map.mjs`. Do not edit by hand.

## app/config.js
Build-time mode configuration. Defaults to 'demo'; a build script replaces this with { mode: 'live', url, key }.


## app/core/addresses.js
Normalizes moved reading-site addresses and validates public HTTPS links for the in-app browser.

- `currentAddress`: Gives the address a saved link or site name should use now.
- `parsePublicHttpsUrl`: Validates an https URL pointing to a public hostname (no IPs, localhost, private suffixes, or credentials).

## app/core/ai.js
Works out which AI company a pasted key belongs to, writes the question for For You, and reads the answer.

- `detectProvider`: Recognises a key by how it starts.
- `providerFor`: The provider to use: what the key says, otherwise what the person chose, otherwise ''.
- `pickModel`: Picks a model from the company's own list.
- `pickPrompt`: The question for For You.
- `readPicks`: Reads the answer.

## app/core/alerts-help.js
"Why no alerts?" helper: turns what the phone reports into plain lines and the one action that helps.

- `ago`: Plain age of a time: "just now", "20 minutes ago", "5 hours ago", "3 days ago".
- `describeAlerts`: Describes the state.

## app/core/browser-chapters.js
Extracts chapter numbers and verification state from a loaded web page or HTML fixture.

- `extractBrowserPage`: Self-contained DOM extractor injected into WebView or run on parsed HTML fixtures.
- `decodeEntities` (inside): Decodes common HTML entities in fixture text and attributes.
- `parseAttrs` (inside): Parses an HTML tag's attribute string into a lowercase map.
- `matchesSimpleSelector` (inside): Checks whether a node matches one compound selector (tag, #id, .class, [attr]).
- `matchesSelectorList` (inside): Checks whether a node matches any comma-separated simple selector.
- `parseHtmlFixture` (inside): Builds a minimal DOM-like tree from an HTML string for pure Node testing.
- `extractChaptersFromHtml`: Extracts chapters and verification state from a raw HTML string and page URL.

## app/core/browser-queue.js
Selects and rotates public series links for the foreground browser checker.

- `browserTarget`: Selects one usable public link, preferring the reader's link over the highest known source.
- `browserQueue`: Lists due candidates in least recently attempted order, optionally restricted to one series.
- `nextBrowserCheck`: Finds the next eligible queue index, leaving same-host candidates in place for a later turn.

## app/core/chapters.js
Chapter numbers: reading them from text and counting what is new.

- `parseChapter`: Turns what a person or a site wrote into a chapter number.
- `tidy`: Removes floating point dust, so 10.1 + 1 is 11.1 and not 11.1000001.
- `countNew`: Counts chapters above the one read.
- `newLabel`: The owner's wording for cards: "" when none, "1 new chapter", "12 new chapters".
- `compareSites`: Highest chapter among sites that disagree, with each site's number kept for the list the owner can open.
- `checkState`: Gives Library and Updates the last chapter-bearing check, attempt time and reported reason.

## app/core/covers.js
Cover cache limits and retry scheduling, used by data/covers.js and ui/covers.js.

- `coverLimit`: Keeps a chosen limit inside what is allowed.
- `coversToRemove`: What to remove.
- `coverIsGone`: Identifies a missing or removed cover when the loader can read the HTTP status.
- `createCoverRetries`: Tracks retries by cover address for this session, with injected timers and a way to find mounted covers.

## app/core/duplicates.js
Finds a series already in the library (or in Trash) before the same one is added again.

- `mdId` (inside): The MangaDex ID inside a link, or ''.
- `linkKey`: A link made comparable: no scheme, "www.", query, fragment or trailing slash; lower case.
- `linksOf` (inside): Every saved link of an entry or candidate: its own link and each source's link.
- `namesOf` (inside): Every name of an entry or candidate: title and aliases.
- `reason` (inside): Why two series are the same: 'link', 'mangadex' or 'name'; '' when they are not clearly the same.
- `findDuplicate`: Looks for the candidate among saved series.

## app/core/find-link.js
Finds a Comix or Aqua Manga link for a series that has none: which pages to open, and which page the person landed on to save.

- `hostOf` (inside): Lowercase host of a link, or '' when it is not a readable web link.
- `searchText` (inside): Title shortened to MAX_SEARCH_TITLE characters, trimmed; '' when there is nothing to search for.
- `comixSearchUrls`: Comix search pages for a title, one per official domain, best first ([] for an empty title).
- `aquaSearchUrl`: The Aqua Manga search page for a title, or '' for an empty title.
- `isSearchPage`: True for a Comix search page (these are never remembered as the last page).
- `openOrder`: Pages to open for a tracked series, best first, without repeats.
- `seriesPageOf`: Recognises a Comix or Aqua series page, or a chapter page of one, and gives the series page address.
- `linkToSave`: Decides whether the page the person is on should be saved as a link of the series.

## app/core/flags.js
Build switches. A flag is false in every normal and release build and true only where the build says so.


## app/core/lockout.js
Wrong tries on the private section's lock: 3 tries, 5 min, 1 try, 15 min, 1 try, 30 min, 1 try, 1 day.

- `freshLock`: A fresh state: three tries, no wait.
- `allowed` (inside): Tries allowed before the next wait: 3 at first, then 1.
- `lockStatus`: What to show.
- `wrongTry`: Records a wrong try.
- `rightTry`: Records a right try.
- `recovered`: Recovery by account password or emailed code: always starts fresh.

## app/core/outbox.js
The outbox: changes waiting to be sent, so everything works without the internet.

- `emptyOutbox`: An empty outbox for one account.
- `enqueue`: Adds an operation at the end.
- `ready`: What may be sent now: the oldest waiting operation of each series, if it is due and the series is not paused.
- `confirmed`: The server confirmed an operation: it leaves the outbox.
- `failed`: Sending failed for now (no internet, server busy).
- `conflicted`: The server refused because another device changed the series.
- `resolved`: The person chose: the series may be sent again.
- `tryNow`: The internet is back or Check now was tapped: everything is due at once, the order stays.
- `saveOutbox`: Text to keep on the phone.
- `loadOutbox`: Reads a kept outbox.

## app/core/pace.js
Reading pace: chapters a week over the last 4 weeks and the busiest weekday, from reading operations that carry a time.

- `chapterGains`: Turns one series' operations into read events.
- `readingPace`: Works out the pace.
- `paceLines`: The words for the Statistics screen: two plain lines, or an empty list when the pace is hidden.

## app/core/pagemeta.js
Reads a series' name and cover from a pasted link and its page, and decides whether two names are the same series.

- `nameKey`: A name made comparable: "&" is "and", then the same rules as search.
- `sameName`: True when any of the other names is the same series name as title.
- `unescapeHtml` (inside): Turns the few HTML escapes that appear in titles back into characters.
- `meta` (inside): One meta tag's content, whichever order its attributes are written in.
- `cleanTitle`: Removes site names and words like "Read ...
- `titleFromUrl`: A name guessed from the last part of a link: ".../keeper-of-embers/" gives "Keeper Of Embers".
- `words` (inside): Words of a name that identify it, without filler.
- `agrees`: True when a page title and a link clearly talk about the same series (most words shared).
- `isSiteArt`: True for a picture that is the website's own artwork rather than a series cover.
- `readPage`: What a series page says about itself.

## app/core/profile.js
Profile identity, genre counts and favourite slots shared by the screen and local settings.

- `profileIdentity`: Returns clean display fields, keeping the account email placeholder out of the profile and share text.
- `monogram`: Returns one Unicode character for an avatar, with a fallback when the name is empty.
- `profileShareText`: Builds the entire outgoing text from two explicit identity fields.
- `profileGenres`: Counts each normalized tag once per series and keeps its visible entries for the detail sheet.
- `favouriteIds`: Restores four unique IDs from stored data, preserving empty positions and ignoring malformed values.
- `favouriteEntries`: Resolves pins only against the visible library, leaving absent entries as empty slots.
- `changeFavourite`: Updates one position, refusing invalid positions or a duplicate elsewhere on the shelf.

## app/core/progress.js
Reading progress as a list of operations (one per tap), so nothing is lost or counted twice.

- `newId`: Makes a new operation ID.
- `makeOperation`: Makes one operation.
- `same` (inside): True when two operations with one ID say the same thing.
- `addOperation`: Adds an operation to a list.
- `chapterAfter`: Works out the chapter.

## app/core/quiet.js
When notifications may be shown: quiet hours and one summary about every 5 to 6 hours.

- `isQuiet`: True during quiet hours.
- `showSummary`: Should a summary be shown now? Input: { now, minute, lastShown, waiting, quiet }.

## app/core/reader-tracking.js
Guesses the chapter number of the page open in the reader and remembers the last page per series.

- `strictNum` (inside): Parses a strict non-negative chapter number with up to 3 decimals, or returns null.
- `guessChapter`: Guesses the chapter shown by a page from its address first, then its title.
- `suggestChapter`: Decides whether to offer "Mark as read": only when a guessed chapter is above the saved chapter.
- `readerSeries`: Builds the series details sent to the native reader sheet.
- `nextChapter`: The saved chapter plus one, which the sheet's "+1" button marks as read.
- `parseLastPages`: Reads the saved map (entry id to page address) from text, dropping anything malformed or unsafe.
- `trimPages` (inside): Keeps only the newest MAX_LAST_PAGES entries; object key order is oldest first.
- `rememberPage`: Returns a new map with this series moved to the newest place; the oldest fall off beyond the cap.

## app/core/reading-links.js
Chooses which saved link to open when a series is tapped: Comix first, then Aqua Manga, then MangaDex, then the series' own link.

- `hostOf` (inside): Returns the lowercase host of a link, or '' when it is not a readable web link.
- `comixMirrors`: Returns a Comix link on each official domain (same path), best first, ending with the original if it is not one of them.
- `readingLinks`: Lists the links to try, best first, without repeats.

## app/core/recommend.js
For You recommendation formula: decayed taste profile, skip cooldowns, cold start, MMR diversity, and seeded exploration.

- `keyOf` (inside): Returns a safe normalized lookup key for a genre, author, site, or title.
- `isPublicActive` (inside): True when an entry is public and not in Trash, so private or deleted items never leak into recommendations.
- `cleanUrl` (inside): Normalizes a URL for comparison while keeping query values and paths that identify different series.
- `recencyDecay`: Computes exponential recency decay (0..1]; defaults to 1 when clock or signal timestamp is absent.
- `signalTimestamp` (inside): Returns the best interaction timestamp on a library entry or swipe feedback record.
- `entryEngagement` (inside): Computes how strongly one public library entry shapes the user's taste profile, with chapter diminishing returns and decay.
- `swipeActionOf` (inside): Classifies a swipe history record into 'add', 'skip', or '' when unrecognized or private.
- `addPositiveSignals` (inside): Adds positive taste weight for genres, author, and site from one library entry or positive swipe.
- `addNegativeSignals` (inside): Applies mild negative taste penalties for a skipped or disliked series, decayed by recency.
- `buildTasteProfile`: Builds a decayed genre, author, and site taste profile from public library entries, swipes, and negative feedback.
- `freshnessInfo` (inside): Checks freshness signals for a candidate: recent launch (<= 14 days) and early chapter run (<= 10 chapters).
- `buildWhy` (inside): Formats a concise, accurate explanation from the signals that drove a pick.
- `scoreSuggestion`: Scores one discovery candidate against a taste profile.
- `activeDislikes`: Keeps skips within the cooldown and legacy skips with no timestamp to expire from.
- `buildSkippedSet` (inside): Collects active dislike and skip exclusions together with added swipe IDs.
- `candidateSimilarity` (inside): Computes content similarity (0..1) between two candidates using genre Jaccard (0.75) and author match (0.25).
- `hashSeed` (inside): Hashes a string or number seed to an unsigned 32-bit integer for deterministic PRNG initialization.
- `createRng` (inside): Returns a deterministic pseudo-random generator yielding floats in [0, 1).
- `pickWildcard` (inside): Selects one deterministic exploration wildcard (unseen genre or fresh launch) from remaining candidates.
- `diversifyBatch` (inside): Re-ranks scored candidates using MMR (0.7 relevance / 0.3 diversity, wider in cold start) and 1-in-5 seeded wildcards.
- `eligibleSuggestions`: Filters owned and duplicate picks by ID, names or page, preserving the supplied candidate order.
- `rankSuggestions`: Ranks discovery suggestions not in library, trash, or skip cooldown, using MMR diversity and seeded exploration.
- `rankPickBackUp`: Ranks public library series left behind or on break that the user might want to pick back up.
- `recommendForYou`: Computes the full For You screen payload: ranked suggestions, featured pick, newly launched, and pick-back-up series.

## app/core/search.js
Search in the saved library: every series, drawn or not, without the internet.

- `plain`: Text made easy to compare: lower case, no accents, no punctuation, single spaces.
- `fit` (inside): How well one title fits.
- `searchChips`: The most common genres and kinds across entries, for the chips under the search field.
- `search`: Finds series.

## app/core/select.js
Library select mode: which series are picked, and what "Mark read to latest" would do. Pure, no screen.

- `toggled`: Returns a new set with the id added, or removed when it was already there.
- `kept`: Keeps only the ids that still belong to a listed series (a series can leave while others are picked).
- `selectedText`: The words for the top bar: "0 selected", "1 selected", "12 selected".
- `latestKnown`: The newest chapter known for a series, or null when no source has reported one.
- `latestPlan`: Plans "Mark read to latest": { moves: [{ id, chapter }], skipped }.
- `skippedText`: Says how many were left alone: "" for none, "1 skipped, no newer chapter known".
- `seriesCount`: Names a count of series without a title: "1 series", "5 series".

## app/core/sort.js
Filter and sort for the Library. The first four sorts are the ones shown before the panel is dragged up.

- `libraryList`: The Library list.

## app/core/stalled.js
Finds Reading series with no new chapter for about 90 days, so Updates can offer "On break". Suggests only, never changes a status.

- `readNotes`: The note kept on this phone: { seen: { id: { highest, at } }, snooze: { id: until } }.
- `trackHighest`: Records when each series' newest known chapter was first seen on this phone.
- `stalledSeries`: Reading, public, not trashed series whose newest chapter was first seen 90 or more days ago and not snoozed.
- `snoozeSeries`: Hides a series for 60 days.
- `stalledLine`: The line under a row: "Last new chapter about 4 months ago".

## app/core/status.js
Status of a series: one spelling everywhere, so checks and filters never depend on how it was typed.

- `readStatus`: Reads any old spelling.
- `checkEveryHours`: How often a series is checked, in hours: 12 for completed and season ended, otherwise 3.

## app/core/tour.js
The guided tour as plain data and logic: lessons and steps, the step engine, per-lesson progress,

- `planLesson`: Reads the lesson list for the current user, dropping steps whose `when` is not true.
- `planQueue`: Turns lesson ids into the lessons to run now; an unknown id is ignored and an empty list falls back to all.
- `createProgress`: Per-lesson progress kept in one small local value.
- `createTour`: The step engine.
- `createSample`: The sample series for the tour.
- `routeClick`: What a click does while the tour is on.
- `placeCallout`: Where the callout card goes.
- `holeFor`: The padded, rounded highlight for a target box, kept inside the screen.

## app/core/trash.js
Trash: a deleted series stays 30 days and can come back exactly as it was.

- `toTrash`: Puts a series in Trash.
- `fromTrash`: Takes it out again.
- `clearsAt`: When it will be cleared, in milliseconds, or null when it is not in Trash.
- `daysLeft`: Whole days left, at least 0.
- `toClear`: Series whose 30 days are over.

## app/core/undo.js
The Undo button: remembers recent actions, newest first. One press takes back exactly one.

- `emptyUndo`: An empty stack.
- `remember`: Remembers an action.
- `takeBack`: Takes the newest action.
- `secondsLeft`: Seconds to show next to Undo, 0 when it should be hidden.

## app/core/updates.js
Rules for app update prompts, safe downloads and release-check failures.

- `isNewer`: True when the available version is newer.
- `showUpdate`: Should the popup open? Input: { current, available, laterAt, now, manual }.
- `safeDownload`: A download address is accepted only over https and without a name or password in it.
- `retryMinutes` (inside): Gets the wait in minutes from GitHub's Retry-After or rate-limit reset header, measured against the supplied clock.
- `classifyUpdateFailure`: Maps a release-check failure to a reason, a next step and whether one automatic retry is worthwhile.

## app/core/usage-rules.js
The one fixed list of what anonymous usage sharing may ever send, and the pure rules around it.

- `validInstallId`: True when the text is a random version-4 UUID, the only shape an install id may have.
- `dayOf`: The UTC calendar day of a time, like 2026-12-17.
- `daysBetween`: Whole days between two day texts.
- `libraryBucket`: The library size as a coarse bucket, never the number.
- `screenBucket`: The window width as a coarse bucket.
- `errorCode`: Maps a browser error to a fixed code by its type name only.
- `percentile`: The p-th percentile (0-100) of whole numbers, as a whole number.
- `blocksOf`: Folds the 24 local hours of each weekday into the six four-hour blocks that may leave the phone.
- `deltaMap`: What was counted since the last upload.
- `deltaGrid`: The same as deltaMap for the 7x24 grid; the result is the 7x24 difference.
- `batchProblem`: Why a batch is refused, or '' when it is fine.
- `rateProblem`: Decides whether an install may send now.
- `dailyEntries`: Every counted fact of a batch as `key -> count`, ready to be added into (or taken out of) the daily totals.
- `mergeFeel`: Adds two feel summaries for one screen: counts and jank add up, the median is averaged by count, the slow end keeps the worse one.
- `unmergeFeel`: Takes one batch's feel summary back out of a merged one.

## app/core/usage-summary.js
Pure maths for the "What I use most" section: top screens, top actions and the day x time heat grid.

- `byLabel` (inside): Adds up counts under a shared label so several Settings screens read as one row.
- `topScreens`: Returns up to five {label, count, percent} rows; percent is the share of all counted screen taps.
- `topActions`: Returns up to five {label, count, percent} rows for known actions; percent is the share of the shown actions.
- `gridTotal`: Total taps counted in the heat grid.
- `heatGrid`: Folds 24 hours into six four-hour blocks, Monday first.
- `busiest`: Names the busiest cell, for example "Most active: Sat evening".

## app/core/username.js
Username rules. The database makes the final decision that a name is free, because two people can ask at once.

- `usernameKey`: The form used to compare names: lower case, no spaces around.
- `usernameProblem`: Checks a name.

## app/data/accounts.js
Create account, send the confirmation again, and set a new password with an emailed code.

- `sentence` (inside): One sentence for a failed answer, without saying whether an account exists.
- `accountCalls`: Builds the account calls.

## app/data/aipicks.js
Asks the person's own AI service to choose from the new series. Used by start.js.

- `problem` (inside): An error with a sentence the person can act on.
- `call` (inside): Sends one request and returns the parsed answer.
- `modelFor`: Finds the model to use for this key.
- `ask` (inside): Puts one question and returns the answer text.
- `aiPicks`: The whole job.

## app/data/api.js
Transport contract shared by the demo, read-only legacy library and new server adapter.


## app/data/auth.js
Email/password sessions for the live library using injected HTTPS, storage and time.

- `checkSession` (inside): Validates the persisted session or a normalized response.
- `createAuth`: Creates the live auth adapter.

## app/data/backup.js
Versioned backup files for the store. Validation has no storage or transport effects.

- `writeBackup`: Creates backup text from entries the caller is allowed to export.
- `readBackup`: Checks backup text and returns detached entries and settings.
- `validateBackup`: Revalidates parsed backup data before any restore.

## app/data/browser-checker.js
Runs public chapter checks while the app is visible and saves them through the library store.

- `delay` (inside): Resolves after a delay without blocking taps or app lifecycle events.
- `firstBlocked` (inside): Finds the first still-public series with a saved verification request.
- `resultPatch` (inside): Turns a browser response into a store patch while retaining all other sites and the saved reading link.
- `createBrowserChecker`: Opens a device-local preference and throttle for this store.

## app/data/convex.js
The Convex backend: sign-in, the library and the profile, over plain HTTPS with an injected fetch.

- `problem` (inside): An error carrying a short code the app can act on, with a sentence for the person.
- `originOf` (inside): The server's HTTPS origin from the build settings.
- `caller` (inside): One call to a server function.
- `expiry` (inside): When an access token stops working, in milliseconds.
- `createConvexAuth`: Sign-in for the Convex backend.
- `createConvexApi`: The library and profile of one signed-in account.

## app/data/covers.js
Account-local cover cache for platform adapters. The cache never makes requests.

- `createCoverCache`: Creates a cover cache using a per-account, promise-based adapter.

## app/data/delete-account.js
Deleting the signed-in account for good: the typed-name check, the server request and the wipe of this phone.

- `accountKeys`: Every key kept for one account on this phone: the saved library (live and demo copy) and the profile and helpers.
- `deleteConfirmed`: True when the typed text is the account's username (spaces around it and letter case do not matter).
- `requestDelete`: Asks the server to delete the account.
- `runDelete`: The confirm sheet's decision for one tap: blocked while the name does not match or a delete is running, otherwise it asks the server and, only when that worked, runs finish() (the local wipe and the return to log in).
- `wipeLocalAccount`: Wipes what this phone keeps for the deleted account: its keys, the covers saved for it, the device-wide leftovers.

## app/data/demo.js
An account-scoped demo server with optional persistence for tests and app restarts.

- `demoProof` (inside): Accepts the web stand-in's demo proof markers.
- `demoAccount` (inside): Opens and serializes access to one demo account.
- `createDemoServer`: Creates a shared fake server with optional seed, private proof verifier and text storage.
- `createDemoApi`: Creates a standalone demo transport.

## app/data/discover.js
New series for For You: learns the genres of the library from MangaDex, then reads recently started series there.

- `mangadexId`: The MangaDex ID inside a saved link, or ''.
- `kindOf`: The kind of comic from its original language: Manga, Manhwa, Manhua, or '' for others.
- `genresOf` (inside): Kind (first, so taste learns whether manga, manhwa or manhua is read), then genre and theme names of one record.
- `records` (inside): Fetches a list of records.
- `libraryGenres`: Genres for the public library entries that link to MangaDex.
- `suggestion` (inside): One suggestion in the shape the For You screen and core/recommend.js use.
- `newSeries`: Recently started series that are not already in the library (by link or by any of their names).

## app/data/live-http.js
Shared trust checks for injected live authentication and library requests.

- `liveConfig`: Validates the configured HTTPS origin and public key.
- `validAccount`: Checks an account identifier before it is used as a key or a query operand.
- `validToken`: Checks a token before putting it in a request header or saving the session.
- `liveRequest`: Sends an injected request with redirect following disabled.

## app/data/live.js
Read-only transport for the signed-in account's legacy manga table.

- `legacyId` (inside): Normalizes the legacy primary key.
- `follows` (inside): Tests the increasing primary-key order supplied by the table.
- `link` (inside): Reads an optional absolute link with the specified allowed protocols.
- `date` (inside): Reads a legacy timestamp or returns null for an absent or invalid value.
- `legacyChapter` (inside): Reads a scalar chapter using the core rule.
- `mapRow` (inside): Maps a legacy row using the core rules and reports any invalid field without including row content.
- `privateAccess` (inside): Private series of the read-only library live only on this phone, so nothing is asked of the server: the phone's own lock opens them, and after too many wrong tries the account password does.
- `createLiveApi`: Creates a live API.

## app/data/liveprofile.js
The signed-in person's profile (name, username, 18+) for the real library: kept in the database, with a copy on this phone.

- `createLiveProfile`: Wraps the database profile calls (remote, may be null) with the phone's copy (local: { read, write }).

## app/data/lookup.js
Autofill: from a pasted link, finds the series' name, cover, author and genres. The owner always reviews before saving.

- `json` (inside): Fetches and parses JSON.
- `mdNames` (inside): All names MangaDex knows for one record.
- `mdFound` (inside): Turns a MangaDex record into the common shape.
- `fromCatalogues` (inside): Searches the three catalogues in turn and returns the first record whose name is the same.
- `siteName` (inside): The reading-site name for a link: the owner's own name for that site, else its host.
- `answer` (inside): Builds the answer the form understands.
- `lookUp`: Looks a pasted link up.

## app/data/model.js
Entry and settings validation shared by the store, backup and demo server.

- `isRecord`: Whether a value is a plain data object, including objects parsed from JSON.
- `checkKeys` (inside): Checks an object's keys against a schema.
- `text` (inside): Returns text or throws a generic validation error.
- `texts` (inside): Returns a new list of validated text or throws for invalid input.
- `choice` (inside): Returns an allowed choice or throws without exposing the input.
- `chapterNumber`: Parses chapter input with the core rule and throws if it is invalid.
- `timestamp` (inside): Returns a valid time or null.
- `address` (inside): Validates a web URL or cover reference without making a request.
- `diagnosticList` (inside): Copies up to the requested number of usable diagnostic records, skipping malformed items.
- `matchCandidate` (inside): Keeps the fields needed to confirm a match, rejecting malformed links and non-HTTPS addresses.
- `triedSite` (inside): Keeps only the site and status of a check attempt, both as non-empty strings.
- `entryPatch`: Validates and copies user-editable fields.
- `makeEntry`: Builds a complete entry from user fields, an ID and a clock time.
- `readEntry`: Validates a complete stored or backup entry, removing inherited references.
- `derive`: Computes card fields without changing the saved copy.
- `settingsPatch`: Validates a partial settings update and merges quiet hours with the existing values.

## app/data/move.js
Finds the library this phone saved from the old server, so it can be copied to a new account.

- `oldLibrary`: Result: { account, entries, settings } or null.
- `moveLibrary`: Carries the old library, preferences and this phone's own answers over to the new account.

## app/data/photosync.js
The profile picture follows the account: a change made here is sent up, otherwise the server's picture is taken.

- `syncPhoto`: Brings this phone and the server to one picture.

## app/data/privatepin.js
A second lock for Private: a PIN of its own, asked after the phone's lock. Kept on this phone only,

- `scramble` (inside): Slow on purpose, so trying every PIN takes a long time.
- `createPrivatePin`: The Private PIN of one account.
- `proveOwner`: Decides who is opening Private: the phone's lock first, the Private PIN when that fails or is cancelled.

## app/data/profile-settings.js
Device-only Profile settings for start.js and the Profile screen.

- `normalize` (inside): Validates a settings snapshot read from the device or produced by a pending update.
- `openProfileSettings`: Opens one account's settings without involving the synced store, export or backup.

## app/data/replica.js
Shared row and operation projection for the local store and in-memory server.

- `initialRow`: A row with its chapter baseline and ordered progress operations.
- `readRow`: Validates a row from storage or transport.
- `applyOperation`: Projects one operation on a row.
- `project`: Returns the currently projected rows, including local work and conflict drafts.

## app/data/server-wire.js
Validates the new library's JSON boundary for the account-bound server adapter.

- `isCapability`: Checks an opaque UUID before it is used as a proof or grant.
- `isUint`: Accepts a JSON integer that can be saved and sent back without losing precision.
- `fields` (inside): Checks a JSON object against an exact allowlist so extra credentials cannot reach the wire.
- `preferences` (inside): Validates settings while keeping the AI key local.
- `checkEntryPatch` (inside): Checks dates and entry fields without rewriting a queued operation that may already have a receipt.
- `omitEmptyDiagnostics` (inside): Keeps the legacy SQL create payload compatible when the shared entry has no checker results.
- `validReading` (inside): Checks reading operation fields so only numeric progress or a target ID can be sent.
- `operationBody`: Validates an operation and returns a detached JSON payload.
- `pushResult`: Validates a single RPC acknowledgement or visible conflict.
- `pullResult`: Checks a pull before any cursor or receipt can be used to discard local work.
- `profileResult`: Returns only profile fields.

## app/data/server.js
Account-bound transport for the new library, private access and profile. App startup does not use it yet.

- `withinDeadline` (inside): Bounds the entire request, including body decoding.
- `capability` (inside): Converts a nullable grant to a wire UUID.
- `createServerApi`: Creates the DataApi for one account.

## app/data/session.js
Coordinates account changes for the app and disposes the old store before exposing another one.

- `createSession`: Creates a session for the app.

## app/data/store.js
Local-first account store used by the screens. Storage, clock, IDs and transport are injected.

- `content` (inside): The parts of a series a person can see or change: everything but the bookkeeping version and time stamps.
- `sameOutcome` (inside): True when applying this device's pending operations to the conflict base gives the same series the server already has (or both sides deleted it).
- `fresh` (inside): Builds an empty durable record for an account.
- `preferences` (inside): Returns effective settings with this device's AI key and optimistic unsent preferences.
- `libraryKey`: Returns the account partition for this mode.
- `createStore`: Makes an account store.

## app/data/sync.js
Sends pending operations and reads changes without holding the store's local write queue.

- `readPull` (inside): Validates a pull before the cursor or any confirmations can be committed.
- `syncPass`: Runs one sync pass.
- `recordFailure`: Updates retry timing for a failed operation that remains pending after reconciliation.

## app/data/usage-server.js
What the server does with a usage batch, written against a tiny database interface so convex/usage.ts stays thin

- `bumpDaily` (inside): Adds `sign n` to one daily total.
- `bumpFeel` (inside): Adds (or takes out) one screen's speed summary for a day and version.
- `feelRows` (inside): The speed rows a batch holds, plus one "all" row carrying its error total.
- `ingestBatch`: Checks, rate-limits and stores one batch.
- `deleteInstall`: Removes an install and takes its kept batches back out of the totals.
- `cleanupPage`: Deletes one page of expired rows.
- `claimCleanup`: True once a day at most: records the time and says whether a cleanup should be scheduled now.

## app/data/usage-share.js
Opt-in, anonymous usage sharing (dev builds only, behind core/flags.js). Builds one small batch a day from the local

- `uuid` (inside): A random version-4 UUID from the platform's secure generator.
- `fresh` (inside): A fresh saved state: no choice made yet and nothing kept.
- `sanitize` (inside): Rebuilds saved text into a trusted state.
- `createUsageShare`: Creates the sharing module.
- `startCollectors`: Installs the speed and error collectors on the page.
- `wireUsageShare`: Turns the pieces on at app start: the collectors when sharing is on, and one daily upload check.
- `describeBatch`: Plain-language lines for the preview screen, built from the batch itself so nothing shown differs from what is sent.

## app/data/usage.js
Local-only tap counters behind "What I use most". Wired once from start.js; read by screens/profile-usage.js.

- `empty` (inside): A fresh, empty counter set.
- `isCount` (inside): True for a safe whole-number count.
- `cleanMap` (inside): Keeps at most `cap` entries with valid keys and counts, dropping the lowest counts first.
- `sanitize` (inside): Rebuilds saved text into a trusted shape; anything odd resets that part to zero.
- `bump` (inside): Adds one to a counter, evicting the lowest-count key (oldest first on ties) when a new key would pass the cap.
- `createUsage`: Creates a recorder.
- `wireUsage`: Installs the capture-phase click counter and the save-on-leave hooks.

## app/platform/ai.js
Sends a request to the person's own AI service. Only the Android app can; the native side allows only known AI hosts.

- `canAskAI`: True when this device can talk to an AI service.
- `sendAI`: One request.

## app/platform/android.js
Selects the Android Capacitor bridge for platform wrappers.

- `isAndroid`: Returns whether this page is running in the Android app.
- `androidPlugin`: Looks up a registered Android plugin.

## app/platform/browser.js
In-app browser verification and chapter checks on Android. No-op with { available: false } on web/demo.

- `sanitiseChapters` (inside): Filters and bounds extracted chapters to finite numbers, public https URLs, and at most 300 unique chapters.
- `sanitiseReason` (inside): Normalises a machine-readable reason code from native.
- `sanitiseTitle` (inside): Normalises a page title returned by native.
- `canCheckInBrowser`: True when the native MangaBrowser plugin is available on this device.
- `checkInBrowser`: Loads one public https series page in Android's in-app WebView and extracts chapter links.
- `openVerification`: Opens the visible in-app verification sheet so the user can pass a browser check themselves.

## app/platform/covers.js
Kept covers: on Android the native part downloads and stores them; elsewhere the web address is used as it is.

- `canKeepCovers`: True when covers can be kept on this device.
- `keptCoverMissing`: True once the Android loader reports that a cover was missing or removed during this session.
- `keptCover`: Gives a local address for a kept https cover, saving it first when needed.
- `keepAll`: Warms covers a few at a time and checks shouldKeep before starting each address.
- `forgetCovers`: Removes every kept cover.

## app/platform/files.js
Saves, shares and picks files for Backup, Account export and Background.

- `canShareText`: Indicates whether the page has a system text share route.
- `sharePlainText`: Opens the system chooser for plain text and resolves quietly if the user cancels.
- `saveTextFile`: Saves text through Android's picker or downloads it on web.
- `shareBackupFile`: Opens a JSON share sheet.
- `pickTextFile`: Opens the system file picker and resolves to { name, text } or null if cancelled.
- `pickImageFile`: Opens an image picker and resolves to { name, dataUrl } or null if cancelled or unreadable.

## app/platform/haptics.js
Triggers tactile feedback from Library, Set, Settings and Private.

- `buzz`: Triggers a short haptic tap for the chosen strength ('off' | 'light' | 'medium' | 'normal' | 'strong').

## app/platform/icon.js
Applies the launcher icon chosen in Settings or previews it in a browser.

- `getAvailableIcons`: Returns allowed icon keys; the 'bold' option is included only for 18+ accounts.
- `setAppIcon`: Applies the icon key and resolves with { ok, icon } or a failure if Android cannot switch.

## app/platform/insets.js
Native Safe-Area Insets (Pre-paint): reads AppSystemBars.getSafeAreaInsets() before first paint and sets --safe-area-inset-*.


## app/platform/keyboard.js
Keyboard inset adapter (web version): measures virtual keyboard overlap and supports &kb=1 mock keyboard.

- `getKeyboardHeight`: Returns the current measured keyboard height in pixels.
- `getVisualHeight`: Returns the available visual viewport height above any virtual keyboard.
- `ensureMock` (inside): Ensures the &kb=1 stand-in keyboard element exists when requested.
- `measureKeyboard`: Measures what the keyboard covers, sets --kb and --vt CSS vars, and returns { size, push }.

## app/platform/links.js
Validates and opens external links from Library, Updates, For You and Add/Edit.

- `parseLink` (inside): Parses absolute web links consistently for both the WebView and Android.
- `isSafeUrl`: Returns true for an absolute HTTP(S) link without user credentials.
- `safeHref`: Returns a safe href string ('#' when unsafe so javascript: links can never run).
- `openExternal`: Opens an external site safely in a new tab/window; returns { opened, reason }.

## app/platform/lock.js
Device authentication for the Private screen and its browser demo.

- `isDemoLock`: Returns whether this lock implementation is a web stand-in (DEMO).
- `verifyDeviceLock`: Verifies an unlock or recovery attempt in web DEMO mode.

## app/platform/notify.js
Wraps local Android notifications and a browser notification stand-in for screens.

- `quietMinutes` (inside): Encodes the core quiet-hours rule as a day of local minutes for the offline Android job.
- `canNotify`: Returns whether Android or the browser exposes a notification API.
- `requestNotifyPermission`: Requests notification permission and resolves to the platform's permission status.
- `showNotification`: Posts an ordinary alert when granted.
- `showReadPrompt`: Queues an Android Yes/No prompt identified by the caller's opaque ID and account.
- `takeOpenRequest`: Series ID the last "Open" button on a notification asked for (once), or ''.
- `takeNotificationAnswers`: Takes stored Yes/No answers for this account, or returns an empty list in the browser.
- `updateBackgroundCheck`: Sends public series IDs and an unread count for summaries and prompt revocation.
- `checkSavedLibrary`: Runs the local notification check now.
- `alertsHealth`: Reads what decides whether alerts arrive: { permission, battery: 'on'|'off'|'unknown', lastCheck: ms or null }.
- `openBatterySettings`: Opens the Android page where battery saving is changed for this app.

## app/platform/pages.js
Reading public pages for autofill. Only the Android app can do it; web pages are blocked by most sites.

- `canReadPages`: True when this device can read other websites for autofill.
- `readPageText`: Gives the text of an https page or catalogue answer (body makes it a question).

## app/platform/reader.js
Full-screen in-app reader on Android: a full-bleed WebView with floating controls and a series bottom sheet, opened through the MangaBrowser plugin.

- `cleanUrl` (inside): Returns a page address only when it is a safe http(s) link, else ''.
- `cleanTitle` (inside): Returns a page title trimmed to a sane length.
- `canReadInApp`: True when the Android shell has the MangaBrowser plugin that provides the reader.
- `openReader`: Opens one web page in the reader and resolves when the user closes it.
- `cleanSeries` (inside): Keeps only the text and numbers the sheet needs; null when there is nothing to show.
- `setReaderSeries`: Updates the open reader's sheet: saved chapter, status and the newer chapter found on the page (0 for none).

## app/platform/secure.js
Controls screenshot protection when Private is visible.

- `setPrivateScreenProtected`: Sets protection and resolves once Android applied it; rejects if the Android bridge fails.
- `isSecureFlagSupported`: Returns whether this app can ask Android to block screenshots.

## app/platform/storage.js
Strict IndexedDB storage for the account store and demo, with lazy migration from localStorage.

- `openDatabase` (inside): Opens the database and creates its object store.
- `transact` (inside): Runs one strict transaction and settles only on completion or abort.
- `createStorage`: Creates promise-based text storage.

## app/platform/update.js
Wrapper for the MangaUpdate Android plugin: install a newer release of this app. Not available on the web.

- `canUpdateSelf`: True when this build can install updates itself (Android shell with the plugin).
- `installsAllowed`: Whether Android has been told to let this app install updates.
- `allowInstalls`: Opens Android's Install unknown apps switch for this app.
- `installRelease`: Downloads and installs a release.
- `attempt` (inside): One download and install try.

## app/platform/version.js
Supplies the installed package version to the app update screen.

- `getAppVersion`: Returns Android versionCode and versionName, or null on web or if unavailable.

## app/screens/account.js
Profile screen, identity and account sheets. The reading sections come from profile-library.js.

- `avatarHTML`: Draws the cached photo or monogram at the requested intrinsic size.
- `whoBigHTML` (inside): Renders the photo sheet with its current picture and available actions.
- `syncIdentity` (inside): Updates the identity in place so the scroll anchors and panel openers stay mounted during edits.
- `heroAvatarHTML` (inside): Renders the accessible hero avatar art and its decorative camera badge.
- `accountHTML`: Draws the profile from the visible library snapshot and the account's device settings.
- `editProfilePanel` (inside): Opens the existing name and username fields with a separate optional device-only bio field.
- `photoPanel` (inside): The photo editor: drag the picture inside the round frame, pinch or slide to zoom.
- `reframe` (inside): Applies one drag, pinch or slider change and shows it.
- `redraw` (inside): Draws the kept square.
- `keep` (inside): Keeps the profile on this device and says so if it could not.
- `registerAccount`: Registers the Profile screen and actions.

## app/screens/add.js
Add series panel: link-first partial view, full manual entry when expanded.

- `addPanel`: Opens the Add a series panel; starts with link field and expands to all fields on demand.
- `registerAdd`: Registers Add panel actions.

## app/screens/copying.js
The full screen shown while the library saved on this phone is copied into a new account.

- `copyingHTML`: The screen's markup.
- `openCopying`: Opens the screen over the app.

## app/screens/delete-account.js
The Delete account sheet: says plainly what goes, asks for the username, shows progress, then returns to log in.

- `showError` (inside): Shows or clears the red message above the buttons.
- `openSheet` (inside): Opens the sheet.
- `registerDeleteAccount`: Registers the two actions and the typing check.

## app/screens/duplicate.js
The "Already in your library" panel shown before a series is added twice. Never blocks and never merges.

- `duplicateOf`: Looks for a candidate series in the library and Trash.
- `duplicateText`: Shows what was found: the title and where it is.
- `openExisting` (inside): Takes the person to the existing series: its card in the Library, or the Trash screen.
- `duplicatePanel`: Asks before adding a series that is already saved.

## app/screens/edit.js
Edit series panel and shared Add/Edit form, validation (core/chapters.js + links.js), link autofill and unsaved guard.

- `heroHTML`: Builds the cover hero block with ambient background art, cover preview and action pills.
- `sourceText`: Summarizes source chapter sightings or current check/last-checked state via core checkState.
- `formHTML`: Builds the Add/Edit form HTML.
- `formState`: Captures current form input values as a comparable string for dirty-checking.
- `isFormDirty`: True when an open Add or Edit form has unsaved user edits.
- `askFirst`: Prevents closing a dirty Add/Edit form directly, opening the Save/Discard confirmation first.
- `leavePanel`: Opens the unsaved-changes confirmation dialog before leaving Add or Edit.
- `editPanel`: Opens the Edit panel for one series from store.
- `saveForm`: Validates and saves the Add/Edit form via store.edit() or store.add().
- `fillFromLink`: Fills form fields from the pasted reading link without saving; user always confirms.
- `registerEdit`: Registers Edit actions and form submit/paste listeners.

## app/screens/firstrun.js
First-run setup wizard (name, username via core/username.js, age, sites, bar) and 5-step Tutorial.

- `resetFirstRun`: Resets the First Run wizard state from an existing profile or blank defaults.
- `firstHTML`: Draws the active step of the First Run wizard.
- `firstNext`: Validates the current first-run step and advances or saves into store.
- `tipsList` (inside): Returns the tutorial cards; the 5th tip is only shown to 18+ accounts.
- `tipPanel`: Shows a tutorial step, updating the existing dialog in place on Previous/Next.
- `registerFirstRun`: Registers First Run screen and tutorial actions.

## app/screens/foryou.js
For You screen: featured discovery deck, Library match or AI picks, New series and Pick back up.

- `forYouSkeletonBlock` (inside): Builds the For You skeleton markup for the active loading mode ('ai' or 'suggestions').
- `clearSkelState` (inside): Cancels any pending skeleton reveal timer and clears tracked loading state.
- `scheduleForYouSkeleton`: Reveals the delayed For You skeleton if the current loading state outlasts FOR_YOU_SKELETON_DELAY_MS.
- `recTiles` (inside): Builds the two action tiles under a suggestion or pick-back-up card.
- `recHTML` (inside): Renders one suggestion or pick-back-up card.
- `decisionStamps` (inside): Gives a dragged deck card or list suggestion the same neutral decision cues.
- `availableSuggestions` (inside): Returns suggestions ranked by core/recommend.js, excluding owned or dismissed items.
- `historyFor` (inside): Keeps deck order and Undo scoped to the account and recommendation source.
- `suggestionsView` (inside): Reads current ranking and eligibility while preserving the order already shown in this queue.
- `featureHTML` (inside): Draws one sheet.
- `guideHTML` (inside): Shows the deck's visible queue position, with the full phrase available to screen readers.
- `cardsHTML` (inside): Renders up to three sheets or the empty state in the same deck footprint.
- `deckHTML` (inside): Keeps the current featured slot and action rail together.
- `feedHTML` (inside): Preserves the existing New series and Pick back up lists below the featured deck.
- `forYouHTML`: Draws For You: source switch, AI key prompt if missing, featured pick, pick back up and newly launched.
- `saveAdded` (inside): Saves an Add through the library store and keeps the created entry's Undo callback.
- `saveSkipped` (inside): Dismisses this item and keeps its exact feedback, rolling back if local storage fails.
- `restoreSkipped` (inside): Removes just the recorded feedback and restores it at its former position if saving fails.
- `refreshSuggestions` (inside): Updates the mounted deck and lists in place so the rail keeps keyboard focus.
- `announceDecision` (inside): Includes the next active card and its queue position in the app's polite announcement.
- `recordDecision` (inside): Uses the same saved Add or Skip for the deck, the secondary list and Pick back up.
- `restoreDecision` (inside): Reverses only this save or feedback item.
- `undoFromSnack` (inside): Older snackbar actions remain individually reversible while only the last deck action animates back in.
- `swipeHaptic` (inside): Maps the deck's crossing and confirmation cues onto the selected app vibration strength.
- `mountForYou` (inside): Binds the featured slot when mounted and gives the async loading state its usual delay.
- `registerForYou`: Registers For You screen and actions.

## app/screens/library-select-html.js
The two bars of Library select mode: the top bar (count, Cancel, All, None) and the bottom action bar.

- `selectHeadHTML`: Top bar: "N selected" with Cancel, All and None.
- `selectBarHTML`: Bottom bar: Mark read to latest, Change status, Delete.

## app/screens/library-select.js
Library select mode: long-press or "Select series" picks cards, then Mark read to latest, Change status or Delete

- `selecting`: True while Library select mode is on.
- `enterSelect`: Turns select mode on (optionally with one series picked) and redraws Library, keeping the scroll place.
- `leaveSelect`: Turns select mode off and redraws Library.
- `paint` (inside): Brings the cards, the count and the bottom buttons in line with ui.select without redrawing.
- `toggleSelect`: Picks or un-picks one series.
- `picked` (inside): The picked series that still exist in Library, in list order.
- `undoBatch` (inside): Takes back a whole batch, and only it, in one save.
- `runBatch` (inside): Applies the changes in one save, leaves select mode and shows the one Undo snack.
- `markLatest` (inside): Sets each picked series to its latest known chapter; says how many had none and were skipped.
- `changeStatusAll` (inside): Opens the existing status menu next to the button and applies the choice to every picked series.
- `confirmDelete` (inside): Asks once, with a count and no titles, before the picked series move to Trash.
- `deleteAll` (inside): Moves every picked series to Trash, then shows one Undo for all of them.
- `wireCards` (inside): Long-press on a card starts select mode; while selecting, any tap on a card picks or un-picks it.
- `registerSelect`: Registers the select-mode actions and the card gestures.

## app/screens/library.js
Library screen, Filter & Sort panel, Set chapter stepper, Check/Sources/Conflict panels, and +1/Undo flow.

- `libCard` (inside): Builds one card, marked picked when Library select mode has it chosen.
- `nowMs` (inside): High-resolution timestamp in milliseconds for frame time-budgeting.
- `estCardPx` (inside): Estimated card block height including list gap, matching CSS layout modes.
- `firstScreenCount`: Number of series cards needed to fill the initial screenful synchronously.
- `hitText`: Formats a search hit summary line for a series.
- `visibleEntries`: Returns the filtered and sorted Library list using core/sort.js.
- `filterName` (inside): Returns the readable name of the active filter.
- `stopChunks` (inside): Stops any queued background card-chunk append pass.
- `cardSig`: What a card was built from: the part that needs a new node (title, link, cover) then the whole entry.
- `stampMounted` (inside): Records the entry each mounted card was built from, so a later diff can tell what changed.
- `appendSlice` (inside): Appends cards up to index `upto` into #list without disturbing existing card elements.
- `appendBudget` (inside): Appends as many pending series cards as fit within the per-frame time budget (always at least one).
- `mountThrough` (inside): Synchronously mounts cards up to `targetCount` for scroll restoration or card focus.
- `ensureCard`: Ensures a series card is mounted in #list so returning focus finds its DOM node.
- `scheduleListChunks`: Streams remaining cards after the first screenful using a per-frame time budget.
- `matchesActiveFilter`: True when an entry belongs in the currently selected Library filter.
- `listHTML`: Renders the initial screenful of series cards synchronously or the matching empty-state card.
- `refreshList`: Redraws only the #list container in place and schedules remaining chunks.
- `makeCard` (inside): Builds one card element for the diff pass.
- `patchLibrary`: Brings the mounted Library up to date with the store by series id instead of rebuilding the screen.
- `toCard`: Moves focus back to a series card title link after an action or dialog.
- `libraryTopHTML` (inside): The header and notices above the list (count, offline, sync error, conflicts, active filter).
- `stopLibrarySkeleton` (inside): Forgets the pending or shown Library skeleton.
- `scheduleLibrarySkeleton` (inside): Fills the blank list with the skeleton when loading outlasts LIBRARY_SKELETON_DELAY_MS.
- `libraryHTML`: Draws the Library screen including header, offline/filter/conflict notices and cards.
- `runCheckNow` (inside): Requests a server check, then checks due public links on the phone and reports the saved results.
- `plusOne`: Handles +1 chapter tap: persists through store, updates card in place, buzzes and shows Undo +1.
- `rollInput` (inside): Rolls the digits of the Set stepper over its input (the input keeps the real value and is only hidden while it rolls).
- `setRead`: Sets chapter directly via store.setChapter and offers Undo.
- `askRead`: Asks in the notice tray whether a newly opened chapter was read.
- `openSource`: Opens a reading source URL safely (own site directly, other sites after confirming).
- `askMarkChapter` (inside): Asks in the notice tray, once, whether to save the chapter that was open when the reader closed.
- `saveFoundLink` (inside): Adds the Comix or Aqua Manga page the person landed on to the series' sources and offers Undo (which removes just that link).
- `openSeries`: Opens a series in the in-app reader when it is on and available; else its Comix page, then MangaDex, then its own link in the phone browser.
- `openNews`: Handles tapping the new-chapters line: opens directly or lists disagreeing sites.
- `setChapterError`: Explains invalid Set chapter input, identifying numbers above the accepted limit.
- `setPanel`: Opens the Set Chapter panel with +/- repeat stepper and decimal input.
- `filterPanel`: Opens the Filter and Sort panel (first 4 sorts in partial, full adds status/added and Show filters).
- `sourcesPanel`: Lists sites that disagree on the newest chapter so the user can pick.
- `otherSitePanel`: Asks before opening a chapter on a site different from the user's saved site.
- `lookedPanel`: Explains where the checker looked when a series could not be found.
- `checkPanel`: Explains a series check issue ('missing' | 'failed' | 'match') and offers the next action.
- `conflictPanel`: Lets the user resolve a sync conflict between local and remote versions via store.answerConflict.
- `confirmRemove`: Asks before a series is moved to Trash; the delete itself still has its Undo.
- `removeSeries`: Moves a series to Trash.
- `changeStatus` (inside): Changes status of a Library series through store.setStatus, offering Undo.
- `countText`: How many series are saved, for the line under the Library title.
- `registerLibrary`: Registers the Library screen and the actions of its cards and panels.

## app/screens/login.js
C1 login screen ported from www/: look, copy, validation, keyboard scrolling, and system bar polarity.

- `syncVisualViewport` (inside): Syncs --vv-height and --vv-top from visualViewport for the C1 login column.
- `syncLoginSystemBars`: Updates Android status/nav bar icon polarity for the C1 yellow hero vs scrolled/light states.
- `syncScrollChrome` (inside): Updates .auth-scrolled based on window scroll offset and refreshes system bar polarity.
- `ensureLoginControlVisible` (inside): Scrolls the focused login input and the Log in submit button cleanly above the virtual keyboard.
- `createAuthPresenter` (inside): Builds the accessible error presenter matching www/app.js createAuthPresenter.
- `hideLogin`: Hides the login stage and restores normal app shell chrome.
- `showLogin`: Renders the C1 Log in stage into #auth and connects sign-in with the provided auth adapter.

## app/screens/private.js
Private section: DEMO device lock stand-in, lockout schedule via core/lockout.js, recovery and private list.

- `formatWait` (inside): Formats remaining lockout milliseconds as e.g.
- `lockHTML`: Renders the device lock or DEMO lock prompt, or active lockout countdown from core/lockout.js.
- `lockPanel`: Opens the Lock dialog.
- `watchLock`: Ticks the lockout countdown every second while waiting.
- `handleWrongTry` (inside): Records a failed lock attempt using core/lockout.js.
- `askPin` (inside): Asks for the Private PIN in a panel, creating it the first time.
- `finishPin` (inside): Answers the waiting askPin once.
- `submitPin` (inside): Checks or saves the typed PIN.
- `whoIsIt` (inside): The phone's lock, with the Private PIN behind it.
- `unlockNow` (inside): Opens Private once the phone's lock or the Private PIN says it is the owner.
- `performUnlock` (inside): Completes unlocking via platform/lock.js and store.unlock(), enabling screenshot protection before drawing Private.
- `releaseProtection` (inside): Turns screenshot protection off, but never while the Private screen is still the one drawn.
- `withPrivateAccess`: Runs work(store) with Private unlocked just for that, then relocks (backup and restore of private series).
- `recoverField` (inside): Builds the recovery input field for either account password or 6-digit email code.
- `recoverPanel`: Opens the lock recovery panel.
- `privateHTML`: Draws the Private section (only when unlocked and 18+; otherwise locked view or Library).
- `moveInPanel`: Opens the dialog to choose a library series to move into Private.
- `movePrivacy` (inside): Moves a series between Library and Private via store.setPrivate, with Undo.
- `refreshHidden` (inside): Updates one unlocked Private card in place after +1 or Undo.
- `hiddenSnack` (inside): Shows Undo +1 for the Private section without displaying the private title.
- `registerPrivate`: Registers Private screen, lock/recovery panels and actions.
- `lockPrivateView`: Resets private lock state and clears private snacks when leaving Private.

## app/screens/profile-library.js
Profile reading summaries, favourite shelf, and their visible-library sheets.

- `profileStatsHTML`: Renders the profile's three stats or the first-run invitation.
- `savedSlots` (inside): Returns the four saved positions resolved against the current visible library.
- `favouriteShelfHTML`: Draws the four-position shelf and uses the shared cache and fallback for cover images.
- `profileGenresHTML`: Renders the top three genres with the visible library as the denominator, or shows a first-run hint.
- `visibleSeries` (inside): Looks up a visible series again when an open sheet is acted on after a library change.
- `progressHTML` (inside): Supplies the chapter subtitle used by chapter summaries and series details.
- `byTitle` (inside): Sorts a copy by title for predictable picker and summary lists.
- `seriesPanel` (inside): Opens one series summary and links to the app's existing reading and edit actions.
- `paintSeriesList` (inside): Fills only one page of a sheet's results so large libraries never mount hundreds of controls at once.
- `summaryPanel` (inside): Opens a breakdown with up to 24 rows and a button to reveal successive pages.
- `manageRows` (inside): Draws the picker positions by slot so removing a favourite never shifts the others.
- `paintPicker` (inside): Filters picker results in place and excludes IDs already assigned to another position.
- `saveFavourite` (inside): Saves a visible selection (or clears a slot), then updates the shelf and restores focus.
- `registerProfileLibrary`: Registers the Profile library actions and search input using the app's shared dispatcher.

## app/screens/profile-usage.js
"What I use most" on the Profile page, plus the Settings switch and Clear row that control it.

- `barsHTML` (inside): One calm bar list.
- `gridHTML` (inside): The Mon-Sun by four-hour grid.
- `profileUsageHTML`: The whole section, or a plain message while there is too little to show.
- `usageSettingsHTML`: The Privacy screen block: the switch and the clear row.
- `registerUsageActions`: Registers the switch and the confirmed clear.

## app/screens/reader.js
Reading flow for the in-app reader: which page to open, the sheet's "Mark as read" button and the snackbar after closing.

- `validSetChapter`: True for a chapter number the Set chapter dialog may save: finite, not negative, at most MAX_SET_CHAPTER.
- `createReaderFlow`: Builds the reader flow.

## app/screens/search.js
Search overlay: results sit right above the keyboard, best match closest to the thumb.

- `showChips`: Draws the chips under the field: the library's most common kinds and genres.
- `stopSearchSkeleton` (inside): Cancels any pending delayed search skeleton timer.
- `hitRowHTML` (inside): Formats one public search hit article.
- `showBest`: Keeps the best search result, closest to the input field, scrolled into view.
- `blurPopup`: First time a blurred private title appears in Search, asks whether to keep or hide blurred results.
- `showHits`: Renders search results using store.search(query) when typing, or unread-first library entries when empty.
- `startSearch`: Opens the Search layer and focuses the input inside the same user gesture so the keyboard opens immediately.
- `endSearch`: Closes Search, restoring scroll offset and returning focus to the Search button.
- `registerSearch`: Connects Search listeners and actions.

## app/screens/settings.js
Settings sheet (design B), detail screens (Appearance, Bar & vibration, Notifications, Reading sites, Suggestions, Cover storage), and Background/Icon/Backup/Privacy screens.

- `savePreference` (inside): Saves a preference and leaves the mounted controls intact on storage errors.
- `replacementCount` (inside): Counts replacement covers among visible library entries.
- `cachedBgCssUrl` (inside): Returns and caches a safe CSS url() string for a built-in background key.
- `fillBackground` (inside): Fills the Background card preview and cached swatches after the choices can paint.
- `fillIndexSummaries` (inside): Fills the mounted index's library-derived values while preserving row identity and focus.
- `fillReplacementCovers` (inside): Resolves the optional replacement-cover section after the storage controls can paint.
- `formatTime` (inside): Formats minutes after midnight as local HH:MM.
- `quietSummary` (inside): Summarizes Quiet hours for the top-level Settings row without inferring OS permission.
- `formatLimitMB` (inside): Formats a cover storage limit in MB.
- `rowHTML` (inside): Renders one navigation or action row on Settings and Appearance.
- `isDarkNow` (inside): True when the screen is showing the dark theme right now (after System is resolved).
- `syncMoonSun` (inside): Morphs every moon/sun glyph to match the theme that is showing.
- `syncThemeCheck` (inside): Updates the check icon on the Appearance theme cards in place without losing focus.
- `showCheck` (inside): Updates an SVG's hidden attribute so the same icon can be reused across selections.
- `fillAlertsHelp` (inside): Fills the "Why no alerts?" block with what the phone reports now.
- `notifyStatusText` (inside): Maps a notification permission response to readable guidance.
- `aiStatusHTML`: What the app knows about the pasted AI key: the company found from it, or a choice to make.
- `aiKeyKind` (inside): Identifies the status content that a key needs, with a shared company picker for ambiguous keys.
- `syncAIStatus` (inside): Updates detection and selection text while preserving the provider choices for the same key kind.
- `saveAIKey` (inside): Saves edits in input order and updates provider detection when the saved key changes.
- `siteRowHTML` (inside): Renders one configured reading site row.
- `siteRows` (inside): Renders the list of configured reading sites with remove actions.
- `syncSiteRows` (inside): Reconciles site additions and removals by URL, leaving existing rows mounted.
- `quietHTML` (inside): Renders Quiet Hours From/To steppers when quiet hours are enabled (times stored as minutes after midnight).
- `syncQuiet` (inside): Reflects the saved Quiet hours settings without replacing the switch or stepper controls.
- `settingsPanel`: Opens the Settings sheet: Profile and Preferences in partial, Library and Storage & app on expand.
- `appearanceHTML`: Draws the Appearance screen with Theme mini-previews, Background and Surfaces.
- `barVibrationHTML`: Draws the Bar & vibration screen with Bottom bar placement and Vibration strength choices.
- `notificationsHTML`: Draws the Notifications screen with Chapter alerts permission and Quiet hours schedule.
- `sitesHTML`: Draws the Reading sites screen for adding and removing reading websites.
- `openInHTML`: Draws the Open series in screen: the in-app reader or the phone browser.
- `suggestionsHTML`: Draws the Suggestions screen with Library match / AI picks and optional phone-only AI key.
- `coverStorageHTML`: Draws the Cover storage screen with limit presets, pending replacements and cache clearing.
- `cardPreview` (inside): Preview card shown on the Background chooser screen.
- `backgroundHTML`: Draws the Background choice screen with live full-page preview.
- `backupHTML`: Draws the Backup File screen.
- `fillBackupSummary` (inside): Summarizes the parsed backup once the confirmation panel can paint.
- `restorePanel`: Opens a restore confirmation immediately and fills in file counts before enabling Restore.
- `privacyHTML`: Draws the Privacy screen explaining what is stored where and what this build actually checks.
- `settleSignOutConfirm` (inside): Resolves any active sign-out confirmation panel once.
- `signOutPanel`: Asks before signing out and explicitly reports how many unsent changes will be lost.
- `confirmSignOut`: Prompts in a normal panel when changes are waiting; signs out immediately when none are waiting.
- `registerSettings`: Registers Settings, its detail screens, sheet restoration and actions.

## app/screens/stats.js
Statistics screen: counts total series, chapters read, waiting chapters, statuses and genres.

- `statsRowsHTML` (inside): Formats label-value definition rows.
- `computeStats`: Computes library, status, and genre totals in a single pass over entries.
- `fillPace` (inside): Shows the reading pace block when there is enough data; otherwise it stays hidden.
- `fillStats` (inside): Fills the Statistics screen blocks in place using the provided entries snapshot.
- `statsHTML`: Draws the Statistics screen shell with size-reserving placeholders; numbers fill in after first paint.
- `registerStats`: Registers Statistics screen and post-paint computation hooks.

## app/screens/trash.js
Trash screen: 30-day retention countdown via core/trash.js, Restore with Undo, and Delete forever.

- `clearDateText` (inside): Formats a clear timestamp as e.g.
- `trashCardHTML` (inside): Renders one Trash series card.
- `stopTrashChunks` (inside): Stops any queued background Trash card-chunk append pass.
- `appendTrashBudget` (inside): Appends as many pending Trash cards as fit within the per-frame time budget.
- `showEmptyTrash` (inside): Keeps the empty state within the mounted Trash screen when there are no cards to show.
- `scheduleTrashChunks` (inside): Streams Trash after its loading shell can paint, preserving room for an existing scroll offset.
- `removeTrashCard` (inside): Removes one Trash card in place without redrawing remaining cards or losing scroll position.
- `trashHTML`: Draws the Trash shell with one card-sized placeholder and a reusable empty state.
- `foreverPanel`: Opens the Delete forever confirmation dialog naming the series (N26).
- `registerTrash`: Registers Trash screen and actions.

## app/screens/updates.js
Updates panel, New Covers chooser, App Update popup (N31) and phone notification preview.

- `releaseVersionCode` (inside): Extracts an integer version code from a GitHub release object or tag/body metadata.
- `releaseSha256` (inside): The published sha256 of the APK: the asset's digest, or a "sha256: <64 hex>" line in the release text.
- `parseGitHubRelease`: Parses a GitHub release JSON object or release list into { versionCode, versionName, notes, downloadUrl }.
- `fetchReleaseOnce` (inside): Reads one GitHub response and its body within a deadline.
- `fetchGitHubRelease`: Checks an HTTPS release feed, with one backed-off retry for transient failures.
- `updatesLeadHTML` (inside): Summarizes current results and the last known attempt, including series without a fresh result.
- `stalledHTML` (inside): The calm "No new chapter in a while" section: up to 5 rows (all with Show all), each with one tap to On break.
- `updatesContent` (inside): Builds both sections of Updates from the same public snapshot, with optional fresh manual results.
- `updatesPanel`: Opens Updates with three new chapter rows in the partial panel and all rows in the full panel.
- `coversPanel`: Opens the New Covers comparison panel so the user can Keep or Update cover art one by one.
- `coverDone` (inside): Finalizes a cover decision in the UI after saving via store.
- `appUpdatePanel`: Opens the App Update popup (Later hides 24h via core/updates.js; Settings can always check).
- `progressHTML` (inside): The update popup body: a real progress bar, the percent, and one line saying what is happening.
- `showProgress` (inside): Moves the bar.
- `installShowingSteps` (inside): Installs a release in a popup that shows where it has got to, and the reason and a retry if it fails.
- `checkForAppUpdate`: Checks the GitHub feed.
- `notifyHTML`: Draws the phone notification preview screen (summary + Yes/No quick-read prompt).
- `registerUpdates`: Registers Updates, New Covers, App Update and Notify screen actions.

## app/screens/usage-share-ui.js
Everything the person sees for anonymous usage sharing: the one-time question, the Settings > Privacy rows, the preview

- `usageShareSettingsHTML`: The Privacy screen block for sharing.
- `previewBody` (inside): The preview panel body: plain lines, then the exact data as it would be sent.
- `askUsageConsent`: The one-time question, shown after the app has loaded.
- `registerUsageShareActions`: Registers the actions.

## app/start.js
App entry point: connects durable IndexedDB storage, config (demo vs live), auth/live or demo store, platform, UI and screens.

- `makeWebStorage`: Creates a localStorage adapter whose failures reject directly so store rolls back and alerts the user (N05).
- `handleAndroidBack`: Handles the Android hardware/gesture Back press, returning true when one step was closed.
- `renderLoadError`: Shows a plain error screen when the saved library cannot be opened, without deleting anything, with Try again.
- `initShell` (inside): Registers all screen modules, navigation tabs, and global browser listeners once.
- `readJsonKey` (inside): Reads JSON safely from promise storage, returning fallback on missing or corrupt text.
- `startApp`: Boots the application in live mode (auth + read-only real library) or demo mode based on config.js.

## app/ui/bar.js
Bottom navigation islands, side rail on wide screens, look tokens, and scroll header melt.

- `resolvePic`: Returns a cached data URI for built-in backgrounds so SVG strings are not regenerated on every render.
- `renderBar`: Updates active tab state and solo bar visibility for the current screen.
- `applyLook`: Applies theme ('system'|'dark'|'light'), background ('blank'|id|uri), bar ('floating'|'attached'), and solid surface mode.
- `applyWidth`: Sets .wide (>= 720px or &wide=1) and .roomy (>= 1040px) layout classes.
- `fitTabs`: Large text: when any bottom-bar label would be cut off, shows icons only.
- `melt`: Masks content as soon as it scrolls underneath the sticky header.

## app/ui/card.js
Shared UI building blocks: series cards, headers, segmented choices, form fields, lists and animations.

- `formatCheckedAt`: Formats a real source check timestamp as "Not checked yet" or "Last checked 18 Nov".
- `formatAttemptAt`: Formats an attempt in local time, including attempts that did not return chapters.
- `checkReasonText`: Describes a saved reason using only the sites recorded by the checker.
- `entryMetrics`: Computes display chapter metrics and core checkState from a store entry.
- `formatSourceSummary`: Formats source summary copy for Edit and check-feedback lines using core checkState.
- `topSite`: Returns the site with the highest chapter; the user's saved site wins ties.
- `newsHTML`: Draws the chapter status line of a card using core checkState: new, failed/match/missing, up to date, or unchecked.
- `statusHTML`: Renders the inside of a status label pill.
- `cardHTML`: Renders one series card: cover with unread leaves, title link, progress, status and 4 tiles.
- `refreshCard`: Updates one card on the Library screen in place without losing focus or scroll position.
- `replaceCard`: Replaces a single rendered Library card in place when fields like title or cover change.
- `tickChapter`: Animates the chapter number roll on +1 or Undo.
- `leaveCard`: Fades a deleted card out and removes it if still gone, preserving nearby focus.
- `segHTML`: Renders a segmented choice group.
- `press`: Updates aria-pressed on a segmented group without redrawing so focus stays intact.
- `headHTML`: Renders the shared sticky screen header.
- `lineHTML`: Renders a list action line with bold title, optional subtitle, and trailing arrow.
- `fieldHTML`: Renders one labelled text field with an inline alert error container.
- `fieldError`: Shows or clears an inline validation message under a form field.
- `blockHTML`: Renders one quiet content section block on secondary screens.
- `btn`: Renders a large primary (.solid) or secondary (.part) button.

## app/ui/covers.js
Drawn placeholder covers, unread page-edge leaves, and test background artwork from final-1.

- `draw` (inside): Wraps drawn SVG shapes into a 2:3 data URI picture.
- `wide` (inside): Wraps a phone-shaped SVG background into a data URI.
- `streetPicture`: Draws a loud, high-contrast street background for readability testing over a picture.
- `hillsPicture`: Draws calm hills at dusk.
- `rememberCustomPicture`: Stores a user-picked picture data URI under an ID and returns that ID.
- `nightPicture`: Draws a night sky with a moon and stars.
- `blossomPicture`: Draws blossom petals falling past a dusk sky.
- `wavesPicture`: Draws rows of waves.
- `inkPicture`: Draws loose ink strokes on dark paper.
- `dunesPicture`: Draws layered sand dunes.
- `tonePicture`: Draws manga screentone dots fading across the page.
- `sunnyPicture`: Draws giant offset circles on a sunny field.
- `slantPicture`: Draws wide slanted bands with two big discs.
- `zoomPicture`: Draws manga speed lines bursting out of a sunny middle.
- `fizzPicture`: Draws big soda bubbles and a splash of pop blobs.
- `groovePicture`: Draws fat seventies stripes that swing round in two big bends.
- `confettiPicture`: Draws party confetti: squiggles, triangles, rings and dashes.
- `checkerPicture`: Draws a checkerboard that wobbles like a flag.
- `noodlePicture`: Draws memphis squiggles, rings, triangles and confetti.
- `stepsPicture`: Draws broad stair blocks climbing across the screen.
- `driftPicture`: Draws soft dusk ribbons drifting under a low moon.
- `pictureUrl`: Resolves a background setting ('blank' | 'street' | 'hills' | custom id | data/blob URI) to a safe image URI or ''.
- `coverSrc`: Resolves a cover value (key in COVERS or safe data/blob/local URI) to an img src or ''.
- `coverFailed`: Returns whether an address should stay with the cover retry queue instead of fetching on every render or refresh.
- `fallbackContent` (inside): Draws the existing neutral placeholder, with no caption for the mini covers or decorative artwork.
- `coverHTML`: Draws an async no-referrer cover or a stand-in, optionally eager for the next deck layers.
- `replaceBrokenCover`: Replaces a broken cover with its placeholder.
- `imageIsGone` (inside): Reads a missing-cover status if Resource Timing exposed the most recent image load's response.
- `coverError` (inside): Records the original HTTPS address and preserves a placeholder that the retry queue can find after redraws.
- `loadRetryImage` (inside): Decodes one image offscreen with the cover's normal referrer policy and releases the retry slot on timeout.
- `wireCoverErrors`: Wires cover placeholders and session retries, and returns a retry-now function for pull-to-refresh.
- `viewDistance`: Computes vertical distance in px between an IntersectionObserverEntry and the viewport (0 when visible).
- `wireKeptCovers`: Gives pictures marked data-kept their kept copy when they come near the screen, loading visible covers first.
- `leaves`: How many page edges peek out behind the cover: 0, 1, 2 or 3.
- `bookHTML`: Cover with its unread page edges behind it.

## app/ui/demo-preview.js
Demo seed data, demo discovery suggestions, and URL ?state= preview runner for the demo build.

- `demoSeedEntries`: Creates the demo seed entries matching final-1 in canonical ENTRY_FIELDS format (or N generated entries for ?many=N).
- `demoSuggestions`: Creates the demo For You discovery suggestions list.
- `createDemoSetup`: Creates the demo transport and isolated preview storage when ?state= or ?many= is requested.
- `ensureDemoSites`: Seeds default demo reading sites if none are configured yet.
- `findByKey` (inside): Finds an entry by ID, cover key or partial URL slug so preview states work with generated IDs.
- `openStateFromQuery`: Applies URL preview state flags from final-1/states.js for screenshot/regression checks.

## app/ui/dom.js
Small DOM, escaping, icon and formatting helpers used across ui/ and screens/.

- `esc`: Escapes user or database text so it is never interpreted as HTML (N03).
- `cssUrl`: Makes a URL safe inside url('...') in a double-quoted style attribute (N03).
- `icon`: Returns SVG markup for one icon from the shared symbol family.
- `statusIcon`: Maps a canonical status key from core/status.js to its SVG symbol name.
- `calm`: Returns true when the user prefers reduced motion.
- `afterPaint`: Gives the browser a rendering opportunity before running work.
- `short`: Shortens a long title for one-line messages.
- `times`: Repeats a builder function n times and joins the strings.
- `safeImgSrc`: Allows only safe https, data:image, blob, or relative local image URLs matching CSP and live cover rules.

## app/ui/glass.js
Glass lens: the bottom dock bends what is behind its edges, like looking through a thick pane of glass.

- `lensWanted`: True when this web view can draw the lens: a Chromium engine of a version that has reference filters in backdrop-filter.
- `bendStops`: The colour stops of one axis: neutral grey (128) in the middle, bending harder toward each edge.
- `gradientImage` (inside): One gradient picture as a data address: channel 'r' bends sideways (left to right), 'g' bends up and down.
- `lensFilter`: The filter for an element of w x h px: two gradient pictures joined into one displacement map.
- `wireLens`: Makes the filters for the dock islands and keeps them the size of their islands.

## app/ui/keyboard.js
Keyboard coordination: updates --kb/--vt insets, resizes open panels and scrolls search hits.

- `setKeyboardSearchHook`: Registers a callback run when keyboard visibility changes (e.g.
- `updateKb`: Measures the keyboard and adjusts open panels and search results above it.
- `wireKeyboard`: Connects focus, resize, visualViewport and mousedown listeners so fields stay above the keyboard (N19).

## app/ui/keyed-list.js
Keyed list reconciler: updates a container's child nodes to match a list of items without rebuilding it.

- `stamp`: Remembers what a node was built from, so a later pass can tell if the item changed.
- `stampOf`: Reads the signature stored by stamp(), or undefined when the node was never stamped.
- `focusPath` (inside): Describes the focused element inside `node` so it can be found again after the node is replaced.
- `longestIncreasing` (inside): Indices of one longest strictly increasing run in `values`; -1 entries (new nodes) never join it.
- `reconcileKeyed`: Makes `container`'s element children match `items` in order, touching only what differs.
- `patchRun`: Positional patch for a short fixed list of nodes (headers, notices): replaces only children whose markup differs from `html`, so unchanged buttons keep focus.

## app/ui/limits.js
The new database's size and link limits, with the plain messages forms show before saving.

- `linkProblem`: Input: a link.
- `savedCover`: Keeps a cover only if it can be saved: an https link or a built-in drawing.
- `textProblems`: Input: any of { title, author, genres, saved }.
- `siteProblem`: Checks one more reading site against the list.

## app/ui/menu.js
Status menu anchored next to its label, using canonical statuses from core/status.js.

- `setMenuHook`: Registers a callback run after the menu opens (e.g.
- `getMenuOwner`: Returns the button that currently owns the open menu, or null.
- `placeMenu` (inside): Puts the menu under its button, or above it when there is no room below, inside the screen.
- `repositionMenu`: Moves an open menu back to its button after the page shifted under it.
- `openMenu`: Opens the status menu next to its trigger button and invokes `pick(statusKey)` on selection.
- `closeMenu`: Closes the status menu and optionally returns focus to its trigger button.

## app/ui/micro.js
Small shared kit of springy micro-interactions: pop, digit roll, label morph, rings, bell, lock, moon/sun, download, spin, pills.

- `end` (inside): Ends the effect on an element now: cancels its timer and runs its cleanup.
- `start` (inside): Starts an effect on an element, replacing a running one.
- `later` (inside): Runs `run` after `ms` unless stopMicro() ran first.
- `replay` (inside): Restarts a CSS animation class on an element so repeated taps replay it.
- `stopMicro`: Stops every running micro-interaction and leaves all elements in their final state.
- `microPending`: Counts effects still holding a timer (used by tests to prove nothing is left running).
- `popPlus`: Thumbs-up style +1: a "+1" lifts from the button and fades while the button squashes to .95 and springs back.
- `pop`: Generic spring pop for an icon or small control (heart, star, check).
- `rollNumber`: Writes `to` into `el`, rolling the digits that changed like a slot counter (up when the number grows).
- `drawCheck`: The drawn check mark (stroke-dashoffset).
- `morphLabel`: Swaps a button label to `text` with a drawn check, then back to the original label after `ms`.
- `ringHTML`: Markup for a ring loader: kind 'dash' (arc that breathes) or 'dot' (eight dots that fade in turn).
- `busyRing`: Puts a ring in front of a button's label while work runs.
- `ring`: One bell swing (call it when notifications are switched on).
- `lockHTML`: Markup for the lock glyph.
- `setLock`: Opens or closes a lock glyph made by lockHTML (the CSS transition does the motion).
- `moonSunHTML`: Markup for the moon / sun glyph.
- `setMoonSun`: Morphs a moonSunHTML glyph to the moon (dark) or the sun (light).
- `downloadHTML`: Markup for the download glyph: an arrow that drops into a tray, then a check.
- `playDownload`: Plays the arrow-into-tray animation on a downloadHTML glyph, ending on the check for a moment.
- `spinOnce`: Refresh arrow: one spin that overshoots and settles.
- `syncPill`: Slides the pill of a segmented control (.seg with aria-pressed buttons) under the pressed button.
- `syncPills`: Places every sliding pill inside `root`.
- `submitState`: Submit button state: 'busy' shows a ring, 'done' a drawn check, 'idle' restores `label`.
- `wirePills`: Keeps every segmented control's pill in place as screens and sheets draw.

## app/ui/notice.js
Snackbar / message area with Undo, visible countdowns, hold-to-pause, post-close tap guard, and live announcements.

- `setNoticeHooks`: Registers callbacks from panel/search layers (e.g.
- `announce`: Announces a non-repeated polite status message to screen readers.
- `hasSnack`: True when a snackbar with the given key is currently visible.
- `snackEl`: Returns the DOM element for a visible snackbar, if present.
- `isNoticeScroll`: True when the page stands where the tray's own scroll has just put it, so no person scrolled.
- `trackTray` (inside): Reserves the tray's visible height on the page so notices have their own space above the header.
- `guardClosedArea` (inside): Shields the area where a notice just closed for CLOSE_GUARD_MS so late taps cannot hit controls behind it.
- `snack`: Shows a small message.
- `swipeAway` (inside): Lets the person slide a notice left or right to remove it, like phone notifications.
- `dropSnack`: Removes a message by key and guards its old screen area for 500 ms.
- `dropChapterSnacks`: Removes chapter messages for a series that a newer action replaced or removed.
- `clearAllSnacks`: Removes all active snacks (used e.g.
- `opening`: Shows the calm stand-in message for opening a reading site.

## app/ui/panel.js
The one panel component: partial/full sizing, critically damped spring, drag, focus, and Back history.

- `setPanelHooks`: Connects panel navigation, search and dirty-form hooks from router/start.
- `topPanel`: Returns the top-most open panel, if any.
- `panelBy`: Finds an open panel by its key.
- `say`: Reads a non-repeated polite status message out to screen readers within the active layer.
- `lockPage`: Keeps the background page still while a panel or search is open.
- `openPanels`: Returns all open panels (read-only snapshot for keyboard resizing).
- `getHistoryState`: Returns current history base and depth counters.
- `setHistoryState`: Updates history base and depth counters when navigating screens.
- `openPanel`: Opens a panel with content, focus, sizing, detent and dismissal options.
- `wirePanel` (inside): Connects drag, keys, scrim click and content resize changes of one panel.
- `fit`: Works out the partial and full heights for the space above the keyboard.
- `sizePanel` (inside): Sets the real height and resting scrim after measuring the available viewport.
- `goal` (inside): Returns the target resting height for the panel's current stage.
- `place`: Draws one frame at visible height h using only translation and opacity.
- `startMoving` (inside): Freezes a layout for the gesture.
- `detentParts` (inside): Collects the sections shown at only one detent, including its footer.
- `stopSpring` (inside): Cancels scheduled spring work before retargeting, finishing or removing a panel.
- `settled` (inside): Commits the target detent, releasing the motion layout and returning focus from hidden sections.
- `settle`: Moves softly via critically damped spring to target stage ('partial' | 'full' | 'closed').
- `beginDrag` (inside): Begins dragging a panel at pointer Y coordinate.
- `dragTo` (inside): Tracks drag distance and velocity, applying resistance above the top detent.
- `releaseDrag` (inside): Clears the active pointer gesture and suppresses its synthetic handle click after movement.
- `cancelDrag` (inside): Returns a canceled pointer gesture to its last committed detent, with no fling.
- `endDrag` (inside): Releases drag and snaps to nearest stop or flick direction.
- `closePanel`: Closes a panel and returns focus to its opener while fading or sliding away.
- `finishPanel` (inside): Removes a finished panel element and disconnects its observer.
- `giveFocus` (inside): Returns focus to the button that opened the panel, or to its replacement copy after redraw.
- `closeAll`: Closes all open panels (confirming dirty forms if needed) and then runs `next`.
- `layers`: Counts how many overlay steps Back can step through on the current screen.
- `syncHistory`: Pushes missing history entries so browser Back steps cleanly through open layers.
- `stepBack`: Steps back one layer: menu -> full-to-partial -> closed -> search.
- `onPop`: Handles browser/Android popstate events across panels, search and screens.

## app/ui/photo.js
Cropping a chosen profile photo: which square of the picture to keep, and drawing it small.

- `cropRect`: The square of the original picture to keep.
- `loadImage`: Loads a data URL as an image.
- `drawCrop`: Draws the kept square onto a canvas.
- `moveCrop`: The crop after a gesture, so the picture follows the finger.
- `wireCropGestures`: Lets one finger drag the picture and two fingers zoom it.

## app/ui/profile-motion.js
Scroll handoff between the Profile hero and sticky toolbar, with a reduced-motion swap.

- `profileCollapse`: Returns interpolation and focus state for a scroll offset, including reduced-motion hysteresis.
- `wireProfileCollapse`: Wires one mounted Profile's anchors and returns cleanup for screen replacement or navigation.

## app/ui/profile-panel.js
Shared detents, feedback, rows and number formatting for the Profile screen and its sheets.

- `profileNumber`: Formats a count using the reader's locale and keeps its digits together at narrow widths.
- `profileTap`: Plays a short Profile tap at the reader's configured strength when feedback is enabled.
- `profilePanel`: Opens a Profile sheet (only long lists pass an expand label) using the shared panel stack and its reduced-motion spring.
- `profileRow`: Draws one app row with trusted label markup, an optional leading icon and a chevron.

## app/ui/pull.js
Pull down at the top of a screen to refresh it. Used by start.js for Library, For You and the other screens.

- `pullState`: How far the indicator has come for a finger distance.
- `wirePull`: Watches for a downward pull at the very top.

## app/ui/router.js
Shared screen registry, action dispatcher, store connector and navigation state.

- `animateScreen` (inside): Runs an interruptible Settings detail slide/fade using the screen's motion tokens when available.
- `setStore`: Attaches the data store implementation and initializes firstBase.
- `getStore`: Returns the active store instance.
- `state`: Returns the current store snapshot safely.
- `preferenceState`: Reads settings and the pending sync count without materializing library entries when supported.
- `settingsNeedRefresh`: Allows store notifications to leave preference controls mounted when their displayed values agree.
- `registerScreens`: Registers screen renderers and marks any solo (bar-less) screens.
- `registerActions`: Registers action handlers keyed by data-act.
- `onLeaveScreen`: Registers a callback invoked when navigating away from a screen.
- `onRenderScreen`: Registers a callback invoked right after a screen renders into #screen.
- `onRestoreSettings`: Registers the Settings sheet restoration callback used when stepping back to its origin screen.
- `dispatchAction`: Dispatches a registered action if present.
- `findSeries`: Looks up a series in unlocked entries, private entries or suggestions by ID.
- `byId`: Looks up a series in the main unlocked library entries by ID.
- `trySave`: Runs a store mutation safely, alerting the user cleanly if saving fails (N05).
- `isLocalSaving`: True while a UI-initiated store mutation is running so subscribe avoids redundant full re-renders.
- `syncUndoSnack`: Shows the Undo snackbar reflecting store.get().undo, or drops it when empty.
- `render`: Draws the current screen and updates the navigation dock.
- `showScreen`: Shows a screen without adding a history entry (used by Back), restoring its scroll offset.
- `go`: Navigates to a screen from its top, closing panels and search first.
- `markFirstBase`: Sets the initial history base on startup and disables browser auto-scroll fighting showScreen.
- `goBackScreen`: Steps back cleanly when Back button inside a secondary screen is pressed.
- `syncErrorBanner`: Escapes and builds a status error banner for sync errors if present.

## app/ui/scroll-state.js
Tracks page scrolling so the dock can skip SVG displacement until idle. Wired by start.js.

- `wireScrollState`: Adds the scroll marker at most once per frame.

## app/ui/scrub.js
Tab bar scrub: drag across the bottom bar or side rail and a glass pill pulls magnetically toward the nearest tab.

- `nearestIndex`: Which item the point is over, or nearest to.
- `springStep`: Advances a 1D spring by dt seconds toward target without mutating input state.
- `pullTarget`: Computes the magnetic spring target centre: tab centre plus a small fraction of finger offset.
- `scrubTarget`: Computes clamped pill target coordinates { index, x, y, center, span } for a tab index and finger point.
- `stepIndex`: Chooses the next tab index during a drag: slow drags step one tab at a time; fast flicks may skip.
- `releaseIndex`: Chooses the final tab index on release, projecting fast flicks while never landing between tabs.
- `wireScrub`: Adds the magnetic pill and the scrub gesture to the bar.

## app/ui/skeleton.js
Loading skeletons shaped like real Library, For You and Search cards while data loads.

- `skeletonHTML`: Renders 3 placeholder cards matching the real Library card grid and an accessible status announcement.
- `forYouSkeletonHTML`: Renders the static three-sheet stack and inactive rail in the same space as the For You deck.
- `searchSkeletonHTML`: Renders 3 placeholder rows matching Search hit cards while an async search takes over 150 ms.

## app/ui/swipe-history.js
Keeps the presented suggestion order and one reversible decision per For You source.

- `createSwipeHistory`: Starts a new queue and its single Undo slot.

## app/ui/swipe-motion.js
Gesture thresholds, stack interpolation and trajectories shared by the For You deck and its tests.

- `samplePointer`: Adds a timestamped point, retaining one sample before the start of the rolling window.
- `releaseVelocity`: Returns recent pointer velocity in px/s, interpolating the window boundary and incorporating pauses.
- `alignedPull`: Checks horizontal intent and requires the pull to push the card toward its current side.
- `swipeResult`: Returns -1 for Skip, 1 for Add, or 0 when neither release gate is met.
- `stackLayers`: Returns backing sheet scale, visible bottom offset and opacity at the current promotion.
- `stackReveal`: Reveals artwork early and readable text only once the outgoing text has cleared it.
- `springAxis`: Solves one underdamped spring axis from its initial pose and velocity, with time in seconds.
- `throwPath`: Plans an exit that starts at the bounded release velocity and meets its offscreen endpoint.
- `swipeMotion`: Chooses how a decision swaps cards based on input and the current motion preference.

## app/ui/swipe.js
Pointer input and compositor motion for the featured For You deck. The screen owns decisions and persistence.

- `wireSwipe`: Binds one mounted deck and rail.

## app/ui/tap-feedback.js
Delegates haptic ticks for navigation, Settings and sheet dismissal. Wired by start.js.

- `controlAt` (inside): Finds a supported control.
- `wireTapFeedback`: Buzzes at the current strength on a trusted activation that was a tap or came from keyboard/assistive input.

## app/ui/tour.js
The guided tour on screen: dim layer with a rounded spotlight, callout card, progress bar, Skip and Back,

- `configureTour`: Gives the tour the phone's storage.
- `tourActive`: True while the tour is on screen.
- `clearTourData`: Sign-out: the tour closes without touching the screen behind it and its saved progress is removed (N10).
- `findTarget` (inside): Reads a target safely: it must exist, be shown, and have a size.
- `safeInsets` (inside): The safe-area insets in pixels, read through a probe because they are CSS variables with env().
- `mountSample` (inside): Draws the sample card above the real list.
- `unmountSample` (inside): Removes the sample card from the page.
- `slideHole` (inside): Glides the spotlight from where it was drawn to its new box with transform only (translate + scale), so no layout runs per frame.
- `layout` (inside): Moves the spotlight, the blockers and the callout to the current target.
- `scheduleLayout` (inside): Asks for one layout pass on the next frame, so scroll and resize never pile up work.
- `cardText` (inside): The words for the current step; a missing target says so instead of pretending.
- `paintCard` (inside): Fills the callout for the current step (or the final card, or the Leave question).
- `announce` (inside): Says the step out loud for screen readers, once.
- `show` (inside): Shows the current step: opens its screen, puts the sample card there when asked, finds the real control (a few short tries while the screen draws) and falls back to a centred card when it is not there.
- `endTour`: Closes the tour.
- `tick` (inside): Success feedback for a finished step: a tick on the haptic motor, honouring the vibration setting.
- `done` (inside): The user did what the step wanted.
- `sampleTap` (inside): A tap inside the SAMPLE card: it changes the sample only and never reaches the store or the real action.
- `onClick` (inside): Every click while the tour is on goes through here first, so nothing real can happen by accident.
- `tourButton` (inside): Back, Next, Skip, Leave, Keep going and Finish.
- `onKey` (inside): Escape asks to leave; arrow keys stand in for the swipe so keyboard and switch users can finish the step.
- `requestLeave`: Android Back and Escape: leave straight away at the very start, otherwise ask first.
- `announceLeave` (inside): Reads the question out.
- `wireCatcher` (inside): Reads a horizontal drag on the highlighted card as the swipe.
- `buildRoot` (inside): Builds the tour layer once per run.
- `startTour`: Starts the tour: all lessons, or the listed lesson ids.
- `tourPanel`: The lesson list: pick one lesson, or run them all.
- `offerTour`: Shows “Take a 2-minute tour?” once, after setup.
- `registerTour`: Registers the actions the offer, the lesson list and the Settings rows use.
