# Manga-Toshokan
A lightweight manga tracking and library web app with an Android APK version, built using vanilla JavaScript, Supabase, and Capacitor.

## Features
- Track manga reading progress (`+1`, `Set`, `Done`, edit, and custom status tags)
- User accounts and cloud library sync via Supabase
- Automated MangaDex chapter update checks and cover lookups via GitHub Actions
- Works as a Web App and as a native Android APK (Android 6+ / `minSdk 23`)
- Fast, minimal mobile-friendly UI

## Tech Stack
- HTML, CSS, Vanilla JavaScript (`www/`)
- Supabase (Auth + Postgres with RLS)
- Capacitor 7 (`android/`) for the Android APK
- Python + GitHub Actions (`scripts/`, `.github/workflows/`)

## Android APK

### Download
Download the latest signed APK from the GitHub **Releases** section (or build it yourself below).
- Requires **Android 6.0 or higher** (`minSdk 23`).
- Enable **Install from unknown sources** if prompted by Android.
- If you are upgrading from an older debug-signed APK to a release-signed APK, uninstall the old APK once first (your library data stays safe in Supabase).

### Build from Source
From a fresh clone:

```bash
npm install
npx cap sync android
npx cap open android
```

Then build the APK inside Android Studio (or run `./gradlew assembleDebug` inside `android/`).

You can also use the npm helper scripts:
- `npm run sync` — runs `npx cap sync android`
- `npm run open` — runs `npx cap open android`
- `npm run version:check` — validates `www/version.json`

## Releasing
See [docs/RELEASING.md](docs/RELEASING.md) for keystore setup, GitHub Actions release signing, version bumping, and updating `app_versions` in Supabase.

## Author
Developed by Aditya Prasad.

## License
This project is open-source and free to use for learning and personal projects.
