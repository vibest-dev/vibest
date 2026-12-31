#!/usr/bin/env bash
set -euo pipefail
mkdir -p walk-out
out=$PWD/walk-out
cd packages/desktop
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)

cargo clippy --locked -p vibest-desktop --all-targets -- -D warnings 2>&1 | tee "$out/clippy-desktop-mac.txt"
cargo clippy --locked -p vibest-desktop --no-default-features --all-targets -- -D warnings 2>&1 | tee "$out/clippy-desktop-mac-nodefault.txt"
cargo test --locked -p vibest-desktop 2>&1 | tee "$out/test-desktop-mac.txt"
cargo build --locked -p vibest-desktop
[ -x ~/rune-cli/bin/rune ] || cargo install --locked --debug --root ~/rune-cli --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli

rm -rf target/bundle
~/rune-cli/bin/rune bundle -p vibest-desktop \
  --bin-path target/debug/vibest-desktop \
  --out-dir target/bundle \
  --version "$(jq -r .version ../cli/package.json)" \
  --build-version "$(git rev-parse --short=9 HEAD)" \
  --format app

bash scripts/patch-info-plist.sh target/bundle/Vibest.app/Contents/Info.plist
codesign --force --sign - target/bundle/Vibest.app
codesign --verify --deep --strict target/bundle/Vibest.app
plutil -p target/bundle/Vibest.app/Contents/Info.plist | tee "$out/info-plist.txt"
codesign -dv target/bundle/Vibest.app 2>&1 | tee "$out/codesign.txt"
ls -la target/bundle/Vibest.app/Contents/MacOS/ | tee -a "$out/codesign.txt"
