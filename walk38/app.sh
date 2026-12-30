#!/usr/bin/env bash
set -euo pipefail
export CI=1 LANG=en_US.UTF-8
export PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$PATH"
root=$PWD
mkdir -p "$root/app"
cd apps/vibest-mobile
pnpm exec expo prebuild --platform android --no-install
build() { (cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures="${ABIS:-x86_64}" --no-daemon --console=plain -q); }
build || { sleep 60 && build; }
cp android/app/build/outputs/apk/release/app-release.apk "$root/app/vibest.apk"
ls -lh "$root/app/vibest.apk"
