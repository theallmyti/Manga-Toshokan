# Releasing Manga Toshokan (Android APK)

This guide covers setting up release signing, publishing a signed APK via GitHub Actions, and notifying existing Android users through Supabase.

> **Important (First Release Upgrade):**
> Previously distributed APKs were debug-signed. Android does not allow a release-signed APK to install over a debug-signed build (signature mismatch). **Users must uninstall the old debug APK once** before installing the first release-signed APK. All library data is stored in Supabase, so nothing is lost—only the local login session resets, and signing back in restores the library.
>
> Keep your release keystore backed up securely and never lose it; changing the keystore later breaks in-place updates for all future releases. Never commit `.jks`, `.keystore`, or `keystore.properties` files to git.

---

## 1. Create a Release Keystore (One-Time Setup)

Run `keytool` (included with JDK 21) outside the repository or in a gitignored path:

```bash
keytool -genkeypair -v \
  -keystore manga-toshokan-release.jks \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -alias manga-toshokan
```

You will be prompted for a keystore password, key password, and certificate details.

---

## 2. Configure GitHub Actions Secrets (One-Time Setup)

Base64-encode the `.jks` file:

- **Windows (PowerShell):**
  ```powershell
  [Convert]::ToBase64String([IO.File]::ReadAllBytes("manga-toshokan-release.jks")) | Set-Clipboard
  ```
- **Linux / macOS:**
  ```bash
  base64 -w 0 manga-toshokan-release.jks   # Linux
  base64 -i manga-toshokan-release.jks | tr -d '\n'   # macOS
  ```

In your GitHub repository, open **Settings -> Secrets and variables -> Actions -> New repository secret** and add:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Base64-encoded contents of `manga-toshokan-release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | Store password chosen in `keytool` |
| `ANDROID_KEY_ALIAS` | Key alias (e.g., `manga-toshokan`) |
| `ANDROID_KEY_PASSWORD` | Key password chosen in `keytool` |

### Optional: Local Signed Release Builds

For local signed builds, create a gitignored `android/keystore.properties` file:

```properties
storeFile=../manga-toshokan-release.jks
storePassword=YOUR_STORE_PASSWORD
keyAlias=manga-toshokan
keyPassword=YOUR_KEY_PASSWORD
```

Then run `npm run sync` and `./gradlew assembleRelease` inside `android/`. (When neither `android/keystore.properties` nor the `ANDROID_KEYSTORE_*` environment variables are set, debug builds still work normally.)

---

## 3. Bump Version and Tag a Release

`www/version.json` is the single source of truth for both `android/app/build.gradle` (`versionCode` / `versionName`) and the frontend update check.

1. Update `www/version.json` (increment `versionCode` by 1 and set `versionName`):
   ```json
   {
     "versionCode": 2,
     "versionName": "1.1.0"
   }
   ```
   Optionally update `"version"` in `package.json` to match.
2. Validate `www/version.json`:
   ```bash
   npm run version:check
   ```
3. Commit the change, create a `v*` tag, and push both:
   ```bash
   git add www/version.json package.json
   git commit -m "chore: release v1.1.0"
   git tag v1.1.0
   git push origin main --tags
   ```

Pushing a `v*` tag triggers `.github/workflows/android_release.yml`, which syncs Capacitor, builds and signs `Manga-Toshokan-v<versionName>.apk`, and attaches it to the GitHub Release. You can also trigger the workflow manually via **Actions -> Android Release APK -> Run workflow**.

---

## 4. Publish the Update Row in Supabase

After the GitHub Release is live and you have verified the APK asset URL (`https://...`), insert a row into `app_versions` via the Supabase SQL Editor so existing Android installs see the in-app update prompt:

```sql
INSERT INTO app_versions (version_code, version_name, download_url, is_mandatory)
VALUES (
    2,
    '1.1.0',
    'https://github.com/theallmyti/manga-tracker-cloud/releases/download/v1.1.0/Manga-Toshokan-v1.1.0.apk',
    false
);
```

Set `is_mandatory` to `true` only when older builds must be forced to update (this hides the "Later" button in the update modal). Make sure `download_url` uses `https://` and points directly to the uploaded APK or release page.
