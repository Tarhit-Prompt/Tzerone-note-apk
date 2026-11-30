# T•Zerone Notes — Android (Kotlin)

Native Android app that runs your web app **unchanged** (`index.html`, `styles.css`,
`script.js` are byte-for-byte copies in `app/src/main/assets/`), so UI, gestures,
animations, Firebase sync, Find & Replace, labels, PDF/TXT export behave identically.

Kotlin provides the native shell:
- `MainActivity.kt` – full-screen WebView served from `https://appassets.androidplatform.net`
  (secure origin → Firebase Auth/Firestore, localStorage, IndexedDB, clipboard all work),
  system-bar/keyboard insets, hardware Back wired to the app's own
  "press back again to exit" logic.
- `NativeBridge.kt` + `DownloadShim.kt` – saves exported PDF/TXT notes into the phone's Downloads folder
  (WebView cannot do blob downloads by itself).
- `CdnCache.kt` – caches Firebase + jsPDF scripts on first load so the app also starts and exports offline.
- Adaptive launcher icon built from your brand mark, dark theme `#0D0E11`.

## Build the APK
**Android Studio:** File ▸ Open this folder ▸ wait for sync ▸ Build ▸ Build APK(s).
Output: `app/build/outputs/apk/debug/app-debug.apk`

**Command line** (JDK 17 + Android SDK, Gradle 8.9): `gradle assembleDebug`

**No local setup:** push to GitHub; Actions ▸ "Build APK" produces the APK artifact.

## Fonts
The reference zip did not contain the Inter `.ttf` files that `styles.css` loads.
Put them in `app/src/main/assets/assets/font_assets/` (see the note file there) for pixel-exact typography.

Min Android 10 (API 29). Package: `com.tzerone.notes`.
