#!/usr/bin/env bash
# app.sh android|iphone: a Release build of the phone app without Metro, into app/. Prints its sizes.
set -euo pipefail
export CI=1 LANG=en_US.UTF-8
root=$PWD
mkdir -p "$root/app"
cd apps/vibest-mobile
if [ "$1" = android ]; then
  pnpm exec expo prebuild --platform android --no-install
  # A vibestd on the machine itself answers on http://127.0.0.1 (adb reverse): the way without iroh, to compare with.
  sed -i 's/<application /&android:usesCleartextTraffic="true" /' android/app/src/main/AndroidManifest.xml
  (cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures="${ABIS:-x86_64}" --no-daemon --console=plain -q)
  cp android/app/build/outputs/apk/release/app-release.apk "$root/app/vibest.apk"
  ls -l "$root/app/vibest.apk"
  unzip -v "$root/app/vibest.apk" | awk '/iroh|jna|jnidispatch|index.android.bundle/ {print $1, $3, $8}'
  exit 0
fi
pnpm exec expo prebuild --platform ios --no-install
(cd ios && pod install)
workspace=$(find ios -maxdepth 1 -name '*.xcworkspace')
xcodebuild -quiet -workspace "$workspace" -scheme "$(basename "$workspace" .xcworkspace)" -configuration Release \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath build ARCHS="$(uname -m)" \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO
cp -R "$(find build/Build/Products/Release-iphonesimulator -maxdepth 1 -name '*.app')" "$root/app/vibest.app"
du -sk "$root/app/vibest.app"
ls -l "$root"/app/vibest.app/* | sort -k5 -n | tail -5
