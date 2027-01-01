#!/usr/bin/env bash
# Sets up hc 0.1.22, Pi 1.8.0, vibest CLI, unpacked old/new Vibest.app bundles, and native macOS walk/speed tools.
set -euo pipefail
sw_vers
uname -m

bin="$HOME/.local/bin"
tools="${RUNNER_TEMP:-/tmp}/tools"
mkdir -p "$bin" "$tools" walk/out /tmp/speed/lines

curl -fsSL --retry 8 --retry-all-errors -o "$tools/hc.tar.gz" \
  "https://releases.herdr.dev/core/0.1.22/herdr-core-macos-x86_64.tar.gz"
echo "35144041969e870ddb4edcd2fd08fd26dfe5cee7d18e6b48adb276f90a48aa19  $tools/hc.tar.gz" | shasum -a 256 -c -
tar -xzf "$tools/hc.tar.gz" -C "$tools"
npm install --prefix "$tools/npm" --no-audit --no-fund @earendil-works/pi-coding-agent@1.8.0

ln -sf "$tools/herdr-core" "$bin/hc"
ln -sf "$tools/herdr-core" "$bin/herdr-core"
ln -sf "$tools/npm/node_modules/.bin/pi" "$bin/pi"
ln -sf "$(command -v node)" "$bin/node"
ln -sf "$(command -v bun)" "$bin/bun"
export PATH="$bin:$(dirname "$(command -v node)"):$(dirname "$(command -v bun)"):$PATH"
[ -n "${GITHUB_PATH:-}" ] && echo "$bin" >> "$GITHUB_PATH"

git config --global user.name "Walk Runner"
git config --global user.email "walk@example.com"

# Match a person's Mac rather than the hosted runner's accessibility defaults.
for key in reduceMotion reduceTransparency; do
  defaults write com.apple.universalaccess "$key" -bool false || sudo defaults write com.apple.universalaccess "$key" -bool false || true
done
defaults write com.apple.Accessibility ReduceMotionEnabled -bool false || true
killall cfprefsd || true

pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout
packages/cli/dist/vibest --version
"$bin/hc" --version
"$bin/pi" --version

for which in old new; do
  [ -d "apps/$which" ] || continue
  rm -rf "apps/$which/out"
  mkdir -p "apps/$which/out"
  ditto -x -k "apps/$which"/*.zip "apps/$which/out"
  xattr -dr com.apple.quarantine "apps/$which/out" 2>/dev/null || true
  cp "apps/$which/size-$which.json" "walk/out/size-$which.json"
done

clang -fobjc-arc -framework AppKit walk/display.m -o walk/display
swiftc -O -swift-version 5 walk/hand.swift -o walk/hand
swiftc -O -swift-version 5 walk/speed.swift -o walk/speed
./walk/hand rights
