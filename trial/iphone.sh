#!/usr/bin/env bash
# iphone.sh <way>...: builds vibest and the phone app on a rented Mac, makes the world of world.sh there and proves each
# way (proof.mjs) in a new simulator. Everything goes to walk-out/. Needs node, pnpm, go, bun, CocoaPods, Xcode, sudo.
set -uo pipefail
export CI=true REQUEST=/dev/null RUNNER_OS=macOS RUNNER_TEMP=/tmp/trial GITHUB_PATH=/tmp/trial/path
export OUT=$PWD/walk-out WHO="claude"
mkdir -p "$RUNNER_TEMP" "$OUT" .kit
step() { echo "== $(date -u +%T) $1"; }

step "Maestro"
git archive origin/trial/pictures | tar -x -C .kit
echo '{"devices":["iphone"]}' > "$RUNNER_TEMP/request.json"
command -v java > /dev/null && java -version > /dev/null 2>&1 || brew install --quiet openjdk@17
[ -d /opt/homebrew/opt/openjdk@17 ] && export JAVA_HOME=/opt/homebrew/opt/openjdk@17
REQUEST=$RUNNER_TEMP/request.json bash .kit/prepare.sh
export PATH="$HOME/.local/bin:$(tr '\n' ':' < "$GITHUB_PATH")$PATH"
export DEVICE=$(xcrun simctl list devices -j | jq -r '[.devices[][] | select(.name == "iphone")][-1].udid')

step "vibest"
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target darwin-arm64 --no-wrapper --archives dist/github || exit 1
step "app"
[ -d app/vibest.app ] || bash trial/app.sh iphone || exit 1
step "world"
bash trial/programs.sh && bash trial/world.sh packages/cli/dist/github/vibest-darwin-arm64.tar.gz || exit 1

xcrun simctl bootstatus "$DEVICE" -b
xcrun simctl spawn "$DEVICE" defaults write com.apple.launchservices.schemeapproval \
  'com.apple.CoreSimulator.CoreSimulatorBridge-->vibest' dev.vibest.mobile
xcrun simctl install "$DEVICE" app/vibest.app
for way in "$@"; do
  step "$way"
  node trial/proof.mjs iphone "$way" || echo "failed: $way"
done
step "done"
