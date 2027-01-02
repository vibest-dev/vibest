#!/usr/bin/env bash
set -euo pipefail
mkdir -p walk-out /tmp/walk-bundles
out=$PWD/walk-out
repo=$PWD

cd "$repo/packages/desktop"
export ZIG_GLOBAL_CACHE_DIR=$repo/packages/desktop/target/zig
rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
head_rev=$(git rev-parse --short=9 HEAD)

# The client of main first, for the pictures before.
git worktree add /tmp/walk-main "$(git merge-base HEAD origin/main)"
git -C /tmp/walk-main submodule update --init --recursive
mkdir -p /tmp/walk-bundles/main
(cd /tmp/walk-main/packages/desktop && CARGO_TARGET_DIR=$repo/packages/desktop/target cargo build --locked -p vibest-desktop)
cp target/debug/vibest-desktop /tmp/walk-bundles/main/

cargo build --locked -p vibest-desktop
[ -x ~/rune-cli/bin/rune ] || cargo install --locked --debug --root ~/rune-cli --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli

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
