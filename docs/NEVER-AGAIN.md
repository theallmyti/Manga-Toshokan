# Never again: checks the new app must always pass

Run the whole list after every major change and before every release. Add a line for every new bug. Never delete a line.
Result per run: `[x]` pass with proof, `[ ]` fail or not checked. No proof means not checked.

## Data and security
- [ ] N01 A stranger with the public key reads 0 rows and cannot add, change or delete any
- [ ] N02 One user can never see or change another user's series, hidden series or settings
- [ ] N03 Text from the database or a website is never run as code; `javascript:` links are refused
- [ ] N04 No password, code or key in logs, screenshots, the APK, the repo or the URL
- [ ] N05 Every save that fails says so and loses nothing
- [ ] N06 N quick taps on +1 add exactly N, online, offline, after restart and after retries
- [ ] N07 Undo reverses exactly the tap it belongs to
- [ ] N08 The database can be rebuilt from the repo's files; migrations are tested on a copy first
- [ ] N09 A backup exists, is encrypted, and a restore has been tested
- [ ] N10 Switching accounts or logging out shows nothing from the last user
- [ ] N11 Tests never send requests to the live database

## Chapters and covers
- [ ] N12 Never says "up to date" when it could not check
- [ ] N13 Never saves an uncertain match without asking
- [ ] N14 Status spelling never changes what is checked or filtered
- [ ] N15 Never overwrites the user's own link
- [ ] N16 Covers are fetched honestly (no fake browser name); dead covers are offered a replacement
- [ ] N17 The checker alerts when it stops running

## Screens
- [ ] N18 Clear of the clock and gesture bar on 8 of 8 cold starts, Android 13 and 15
- [ ] N19 The keyboard never covers the field or its save button
- [ ] N20 Every text and control visible in dark and light, and over black and white pictures
- [ ] N21 Edges aligned within 0.5 px; text insets equal; dialogs on whole pixels
- [ ] N22 Touch targets 48dp with 8dp gaps; nothing steals another button's tap
- [ ] N23 No default Android or browser dropdowns and dialogs
- [ ] N24 Inner and outer curves match
- [ ] N25 Menu and Add are visible and discoverable; empty screens say what to do
- [ ] N26 Delete names the series, and Trash restores it
- [ ] N27 Messages never cover the buttons needed next
- [ ] N28 Works at 320px, large text, landscape, tablet, desktop, keyboard only and TalkBack
- [ ] N29 A fresh reviewer who has not seen the prompts checks screenshots

## Release
- [ ] N30 Installs over the previous version with the same signing key
- [ ] N31 Update popup: Later hides it 24 hours; Settings can always check
- [ ] N32 The app version equals the code in the repo
- [ ] N33 Art, fonts and icons have permission for public use

## For You and update checks
- [ ] N34 For You Add Undo restores the same suggestion and leaves Trash as it was after the notice expires (BUG-15)
- [ ] N35 A timestamped skip expires exactly 90 days after it was made (BUG-16)
- [ ] N36 Recent skips and legacy dislikes apply on the first direct For You render (BUG-17)
- [ ] N37 More than 300 active skips survive a restart and timestamped records are evicted by age (BUG-18)
- [ ] N38 Owned pages and duplicate candidates are excluded when URLs differ only by tracking parameters or series names match by alias (BUG-19)
- [ ] N39 A late release check leaves the newer dialog and its download selection intact (BUG-20)
- [ ] N40 At 320px and 200% text, the full suggestion title and action rail are reachable by scrolling (BUG-21)
