#!/usr/bin/env bash
set -euo pipefail

echo "==> Building Viewer web assets for native Android..."
VITE_NATIVE_ANDROID=true npm run build

if [ ! -d "android" ]; then
  echo "==> Initializing native Android project (com.viewer.reddit)..."
  npx cap add android
fi

echo "==> Syncing bundle into Android project..."
npx cap sync android

echo ""
echo "Done! Next steps:"
echo "  • Build APK directly: cd android && ./gradlew assembleDebug"
echo "  • Output APK: android/app/build/outputs/apk/debug/app-debug.apk"
