#!/usr/bin/env bash
# app/vibest.apk, a Release build for the emulator without Metro. With the app of an earlier run that has the same
# native part, only the JavaScript is made again.
set -euo pipefail
app="$PWD/app/vibest.apk"
export CI=1
cd apps/vibest-mobile
if [ -f "$app" ]; then
  work=$(mktemp -d)
  mkdir -p "$work/assets"
  pnpm exec expo export:embed --platform android --dev false --eager --bytecode \
    --bundle-output "$work/assets/index.android.bundle" --assets-dest "$work/res"
  (cd "$work" && zip -q -0 "$app" assets/index.android.bundle)
  tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 | sort -V | tail -1)
  "$tools/zipalign" -f -p 4 "$app" "$work/aligned.apk"
  keytool -genkeypair -keystore "$work/key" -storepass throwaway -alias key -keyalg RSA -validity 30 -dname CN=trial
  "$tools/apksigner" sign --ks "$work/key" --ks-pass pass:throwaway --out "$app" "$work/aligned.apk"
  exit 0
fi
pnpm exec expo prebuild --platform android --no-install
# A vibestd on the machine itself answers on http://127.0.0.1 (adb reverse).
sed -i 's/<application /&android:usesCleartextTraffic="true" /' android/app/src/main/AndroidManifest.xml
(cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=x86_64 --no-daemon --console=plain -q)
mkdir -p "$(dirname "$app")"
cp android/app/build/outputs/apk/release/app-release.apk "$app"
