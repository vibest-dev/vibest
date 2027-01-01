#!/usr/bin/env bash
set -euo pipefail
mkdir -p walk-out /tmp/walk-bundles
out=$PWD/walk-out
repo=$PWD

pnpm --filter @vibest/ui test 2>&1 | tee "$out/ui-test.txt"

cd "$repo/packages/desktop"
export ZIG_GLOBAL_CACHE_DIR=$repo/packages/desktop/target/zig
export CARGO_NET_RETRY=10
rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
head_rev=$(git rev-parse --short=9 HEAD)

cargo build --locked -p vibest-desktop
if [ ! -x ~/rune-cli/bin/rune ] || [ "$(cat ~/rune-cli/.rev 2>/dev/null || true)" != "$rev" ]; then
  cargo install --locked --debug --root ~/rune-cli --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
  printf '%s\n' "$rev" > ~/rune-cli/.rev
fi

dest=/tmp/walk-bundles/vibest
rm -rf "$dest"
mkdir -p "$dest"
~/rune-cli/bin/rune bundle -p vibest-desktop \
  --bin-path target/debug/vibest-desktop \
  --out-dir "$dest" \
  --version "$(jq -r .version ../cli/package.json)" \
  --build-version "$head_rev" \
  --format app
bash scripts/patch-info-plist.sh "$dest/Vibest.app/Contents/Info.plist"
codesign --force --sign - "$dest/Vibest.app"
codesign --verify --deep --strict "$dest/Vibest.app"
printf 'rev=%s\n' "$head_rev" | tee "$out/rev.txt"
