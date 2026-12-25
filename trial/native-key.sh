#!/usr/bin/env bash
# native-key.sh iphone|android: what the built app depends on besides its JavaScript.
set -euo pipefail
cd "$(dirname "$0")/../apps/vibest-mobile"
platform=$1
[ "$platform" = iphone ] && platform=ios
native=$(node -e '
  const cli = require.resolve("@expo/cli", { paths: [require.resolve("expo/package.json")] })
  require(require.resolve("@expo/fingerprint", { paths: [require.resolve("expo/package.json"), cli] }))
    .createFingerprintAsync(process.cwd(), { platforms: [process.argv[1]], silent: true })
    .then((made) => console.log(made.hash))
' "$platform")
rest=$(git ls-files -s package.json assets '*.png' '*.jpg' '*.ttf' '*.svg' | shasum | cut -c1-12)
echo "$native-$rest"
