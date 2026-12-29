#!/bin/bash
# walk: the client to be driven, and the tests of what is new. app: Vibest Prototype.app, without a vibest of its own, so
# that it never offers to update the one on the Mac.
set -euo pipefail
mkdir -p walk-out
out=$PWD/walk-out
cd packages/desktop
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
if [ "$1" = app ]; then
  target=aarch64-apple-darwin
  cargo install --locked --git https://github.com/anomalyco/rune --rev "$rev" --target-dir target/rune-cli rune-cli
  cargo build --locked --release --target "$target" -p vibest-desktop
  rune bundle -p vibest-desktop --target "$target" --bin-path "target/$target/release/vibest-desktop" \
    --out-dir target/bundle --version "$(jq -r .version ../cli/package.json)" --build-version "$(git rev-parse --short=9 HEAD)"
  ls -la target/bundle
  plutil -p target/bundle/*.app/Contents/Info.plist
  codesign -dv target/bundle/*.app
  file target/bundle/*.app/Contents/MacOS/*
  cp target/bundle/*.zip "$out"/
else
  cargo build --locked -p vibest-desktop
  [ -x ~/rune-cli/bin/rune ] || cargo install --locked --debug --root ~/rune-cli --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
  cargo clippy --locked -p vibest-page --all-targets 2>&1 | tail -40 | tee "$out/clippy.txt" || true
fi
