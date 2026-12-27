# Viewer

A Reddit media client built with React, Vite, and Express, with a Windows desktop build (via Bun) and Android support through Capacitor.

## Development

```bash
npm install
npm run dev
```

## Tests

```bash
npm test
```

## Windows Build

Requires [Bun](https://bun.sh):

```bash
npm run build:windows
```

## Android Build

Requires Java 21 and the Android SDK:

```bash
npm ci
VITE_NATIVE_ANDROID=true npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

GitHub Actions runs the same steps when `src/` changes and keeps the APK as an artifact.

That APK is signed with a debug key, so Android will not install it over an app signed with the
release key. To make an update for an installed app, `scripts/repack-android-apk.mjs` needs three
things that are deliberately not in this repository: `release/Viewer-Android.apk`,
`release/viewer-release.keystore` and the `VIEWER_KEYSTORE_PASS` environment variable. Never commit
the keystore or its password.
