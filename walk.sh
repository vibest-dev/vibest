#!/bin/bash
set -euo pipefail
mkdir -p walk-out
out=$PWD/walk-out
cd packages/desktop
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
export CARGO_PROFILE_DEV_DEBUG=0
export CARGO_PROFILE_DEV_INCREMENTAL=false
export CARGO_TARGET_DIR=$PWD/target
bash scripts/rune.sh
cargo fmt --check
cargo build --locked --keep-going 2>&1 | tee "$out/build.log"
status=0
cargo test --locked --no-fail-fast -p vibest-state --test panel_places --test logic --test split_layout -p vibest-client --test window 2>&1 | tee "$out/tests.log" || status=1
cargo clippy --locked --all-targets --keep-going --no-deps -- -D warnings 2>&1 | tee "$out/clippy.log" || status=1
bash scripts/play.sh features/project/scripts/*.json features/files/scripts/*.json features/pulls/scripts/*.json apps/desktop/scripts/panel*.json 2>&1 | tee "$out/scripts.log" || status=1
for theme in light dark; do
  target/debug/vibest-desktop --fixture ../state/fixtures/focus.json --scene split-content --theme "$theme" --settle --scale 2 --snap "captures/story-$theme.png" --tree "captures/story-$theme.json" || status=1
done
mv captures "$out/"
rune_src=$(echo ~/.cargo/git/checkouts/rune-*/591bc51)
cargo build --locked --manifest-path "$rune_src/Cargo.toml" -p rune-cli
export PATH=$PWD/target/debug:$PATH
export VIBEST_HOME=$RUNNER_TEMP/home HC_SOCKET=$RUNNER_TEMP/isolated.sock
for theme in light dark; do
  sock=$RUNNER_TEMP/right-$theme.sock
  vibest-desktop --fixture ../state/fixtures/focus.json --inspect-socket "$sock" --size 1500x900 --theme "$theme" > "$out/$theme.log" 2>&1 &
  pid=$!
  trap 'kill "$pid" || true' EXIT
  sleep 3
  inspect() { rune inspect "$1" --socket "$sock" --compact "${@:2}"; }
  see() { inspect tree > "$out/$theme-$1.json"; inspect snap "$out/$theme-$1.png"; }
  step() { inspect input "$1"; sleep 0.5; }
  see start
  step '{"type":"secondary-click","key":"tab-agents"}'
  see menu
  step '{"type":"tap","key":"panel-split-right"}'
  see right
  step '{"type":"drag","key":"tab-issues","to":"tab-agents","dur":0.3}'
  see moved
  step '{"type":"secondary-click","key":"tab-issues"}'
  step '{"type":"tap","key":"panel-split-down"}'
  see below
  step '{"type":"drag","key":"panel-grip-2","to":"panel-place-0","dur":0.3}'
  see swapped
  step '{"type":"tap","key":"panel-zoom-2"}'
  see zoom
  step '{"type":"tap","key":"panel-zoom-2"}'
  see restored
  kill "$pid"; wait "$pid" || :; trap - EXIT
done
exit "$status"
