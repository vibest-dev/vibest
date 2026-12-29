#!/bin/bash
# walk: the client to be driven, and the tests of what is new. app: Vibest Prototype.app, without a vibest of its own, so
# that it never offers to update the one on the Mac.
set -euo pipefail
mkdir -p walk-out
out=$PWD/walk-out
cd packages/desktop
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
rune() { [ -x ~/rune-cli/bin/rune ] || cargo install --locked --debug --root ~/rune-cli --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli; }
if [ "$1" = app ]; then
  cargo build --locked --release -p vibest-desktop
  rune
  ~/rune-cli/bin/rune bundle -p vibest-desktop --target aarch64-apple-darwin --bin-path target/release/vibest-desktop \
    --out-dir target/bundle --version "$(jq -r .version ../cli/package.json)" --build-version "$(git rev-parse --short=9 HEAD)"
  ls -la target/bundle
  cp target/bundle/*.zip "$out"/
else
  cargo build --locked -p vibest-desktop
  rune
  cargo test --locked -p vibest-page -p vibest-state -p vibest-client -p vibest-feature-files 2>&1 | tail -40 || echo "tests failed" | tee "$out/tests-failed"
  cargo clippy --locked -p vibest-page -p vibest-state -p vibest-client -p vibest-feature-files --all-targets 2>&1 | tail -80 | tee "$out/clippy.txt" || true
fi
