#!/usr/bin/env bash
set -euo pipefail
export PATH="$PWD/packages/cli/dist:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$PATH"
export OUT="$PWD/walk-out"
export APK_MAIN=$(find "$PWD/kit/main" -name '*.apk' | head -n 1)
export APK_PREV=$(find "$PWD/kit/prev" -name '*.apk' | head -n 1)
export APK_AFTER=$(find "$PWD/kit/after" -name '*.apk' | head -n 1)
ls -lh "$APK_MAIN" "$APK_PREV" "$APK_AFTER"
adb shell settings put system show_touches 1
node walk51/walk-projects-two.mjs
