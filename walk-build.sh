#!/bin/bash
# Builds the desktop client and rune-cli for the page-comments walk on macOS, and checks vibest-page.
set -euo pipefail
mkdir -p walk-out
out=$PWD/walk-out
cd packages/desktop
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
cargo build --locked -p vibest-desktop
[ -x ~/rune-cli/bin/rune ] || cargo install --locked --debug --root ~/rune-cli --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
cargo clippy --locked -p vibest-page --all-targets -- -D warnings 2>&1 | tail -60 | tee "$out/clippy.txt" || true
cargo test --locked -p vibest-page 2>&1 | tail -60 | tee "$out/page-tests.txt" || true
