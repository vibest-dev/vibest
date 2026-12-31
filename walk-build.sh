#!/usr/bin/env bash
set -euo pipefail
mkdir -p walk-out /tmp/walk-bundles
out=$PWD/walk-out
repo=$PWD
BEFORE_SHA=b362017c152cd5c6f28d82e8d7d131fc696658cb

restore_desktop() {
  cd "$repo"
  git checkout HEAD -- packages/desktop >/dev/null 2>&1 || true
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

cd "$repo/packages/desktop"
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)

# Build AFTER (current origin/main + walk branch).
after_rev=$(git rev-parse --short=9 HEAD)
cargo build --locked -p vibest-desktop
[ -x ~/rune-cli/bin/rune ] || cargo install --locked --debug --root ~/rune-cli --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
bundle_app /tmp/walk-bundles/after "$after_rev"

# Build BEFORE (commit b362017c1, reusing packages/desktop/target and vendor/ghostty).
cd "$repo"
before_rev=$(git rev-parse --short=9 "$BEFORE_SHA")
added=$(git diff --name-only --diff-filter=A "$BEFORE_SHA"..HEAD -- packages/desktop)
if [ -n "$added" ]; then
  echo "$added" | xargs rm -f
fi
git checkout "$BEFORE_SHA" -- packages/desktop

cd "$repo/packages/desktop"
cargo build --locked -p vibest-desktop
bundle_app /tmp/walk-bundles/before "$before_rev"

cd "$repo"
git checkout HEAD -- packages/desktop

printf 'after=%s\nbefore=%s\n' "$after_rev" "$before_rev" | tee "$out/revs.txt"
