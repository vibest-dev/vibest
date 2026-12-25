#!/usr/bin/env bash
# app/vibest.app, a Release build for the simulator without Metro. With the app of an earlier run that has the same
# native part, only the JavaScript is made again.
set -euo pipefail
app="$PWD/app/vibest.app"
export LANG=en_US.UTF-8 CI=1
cd apps/vibest-mobile
if [ -d "$app" ]; then
  rm "$app/main.jsbundle"
  pnpm exec expo export:embed --platform ios --dev false --eager --bytecode --bundle-output "$app/main.jsbundle" --assets-dest "$app"
  codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$app"
  exit 0
fi
pnpm exec expo prebuild --platform ios --no-install
(cd ios && pod install)
workspace=$(find ios -maxdepth 1 -name '*.xcworkspace')
xcodebuild -quiet -workspace "$workspace" -scheme "$(basename "$workspace" .xcworkspace)" -configuration Release \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath build ARCHS="$(uname -m)" \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO
mkdir -p "$(dirname "$app")"
cp -R "$(find build/Build/Products/Release-iphonesimulator -maxdepth 1 -name '*.app')" "$app"
