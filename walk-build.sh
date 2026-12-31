#!/usr/bin/env bash
set -euo pipefail
phase=${1:-all}
mkdir -p walk-out /tmp/walk-bundles
out=$PWD/walk-out
repo=$PWD
BEFORE_SHA=b362017c152cd5c6f28d82e8d7d131fc696658cb

restore_desktop() {
  cd "$repo"
  git checkout HEAD -- packages/desktop/apps packages/desktop/crates packages/desktop/features >/dev/null 2>&1 || true
}
trap restore_desktop EXIT

bundle_app() {
  local dest=$1
  local rev_short=$2
  rm -rf "$dest"
  mkdir -p "$dest"
  ~/rune-cli/bin/rune bundle -p vibest-desktop \
    --bin-path target/debug/vibest-desktop \
    --out-dir "$dest" \
    --version "$(jq -r .version ../cli/package.json)" \
    --build-version "$rev_short" \
    --format app
  bash scripts/patch-info-plist.sh "$dest/Vibest.app/Contents/Info.plist"
  codesign --force --sign - "$dest/Vibest.app"
  codesign --verify --deep --strict "$dest/Vibest.app"
}

export ZIG_GLOBAL_CACHE_DIR=$repo/packages/desktop/target/zig

if [ "$phase" = "after" ] || [ "$phase" = "all" ]; then
  cd "$repo/packages/desktop"
  rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
  after_rev=$(git rev-parse --short=9 HEAD)
  cargo build --locked -p vibest-desktop
  [ -x ~/rune-cli/bin/rune ] || cargo install --locked --debug --root ~/rune-cli --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
  bundle_app /tmp/walk-bundles/after "$after_rev"
  printf 'after=%s\n' "$after_rev" | tee "$out/revs.txt"
fi

if [ "$phase" = "before" ] || [ "$phase" = "all" ]; then
  cd "$repo"
  before_rev=$(git rev-parse --short=9 "$BEFORE_SHA")
  added=$(git diff --name-only --diff-filter=A "$BEFORE_SHA"..HEAD -- packages/desktop/apps packages/desktop/crates packages/desktop/features)
  if [ -n "$added" ]; then
    echo "$added" | xargs rm -f
  fi
  git checkout "$BEFORE_SHA" -- packages/desktop/apps packages/desktop/crates packages/desktop/features

  cd "$repo/packages/desktop"
  cargo build --locked -p vibest-desktop
  bundle_app /tmp/walk-bundles/before "$before_rev"

  cd "$repo"
  git checkout HEAD -- packages/desktop/apps packages/desktop/crates packages/desktop/features
  printf 'before=%s\n' "$before_rev" | tee -a "$out/revs.txt"
fi
