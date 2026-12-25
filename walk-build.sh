#!/bin/bash
set -euo pipefail
cd packages/desktop
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
bash scripts/rune.sh
cargo build --locked -p vibest-desktop
rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
[ -x ~/rune-cli/bin/rune ] || cargo install --locked --debug --root ~/rune-cli --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
