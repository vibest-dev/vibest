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
command -v ffmpeg || HOMEBREW_NO_AUTO_UPDATE=1 brew install ffmpeg
mkdir -p walk-window
finish() {
  record stop || :
  kill "$pid" || :
  wait "$pid" || :
  cp -R walk-window "$out/"
}
record() {
  python3 - "$sock" "$1" "$theme" <<'PY'
import json, socket, sys
sock, action, theme = sys.argv[1:]
with socket.socket(socket.AF_UNIX) as s:
    s.settimeout(20)
    s.connect(sock)
    params = {'path': 'walk-window/'+theme+'.mp4', 'fps': 12} if action == 'start' else {}
    s.sendall((json.dumps(dict(jsonrpc='2.0',id=1,method='record.'+action,params=params))+'\n').encode())
    reply=json.loads(s.makefile().readline()); print(reply)
    if 'error' in reply: sys.exit(1)
PY
}
for theme in light dark; do
  sock=/tmp/right-$GITHUB_RUN_ID-$theme.sock
  vibest-desktop --fixture ../state/fixtures/focus.json --inspect-socket "$sock" --size 1500x900 --theme "$theme" > "$out/$theme.log" 2>&1 &
  pid=$!
  trap finish EXIT
  sleep 4
  record start || status=1
  inspect() { rune inspect "$1" --socket "$sock" --compact "${@:2}"; }
  see() { inspect tree > "$out/$theme-$1.json"; inspect snap "walk-window/$theme-$1.png" || status=1; }
  step() { inspect input "[$1]" || status=1; sleep 0.6; }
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
  step '{"type":"drag","key":"panel-divider-0","dx":35,"dur":0.3}'
  see resized
  step '{"type":"drag","key":"tab-agents","to":"panel-place-0","dur":0.3}'
  see joined
  for edge in left right up down; do
    inspect tree > "$out/$theme-$edge-before.json"
    if event=$(jq -ce --arg edge "$edge" '
      def box($k): first(.tree.elements[] | select(.key == $k) | .rect);
      box("tab-agents") as [$x,$y,$w,$h] | box("panel-place-0") as [$a,$b,$c,$d] |
      ({left:[0.08,0.5],right:[0.92,0.5],up:[0.5,0.14],down:[0.5,0.9]}[$edge]) as [$u,$v] |
      {type:"drag",key:"tab-agents",dx:($a+$u*$c-$x-$w/2),dy:($b+$v*$d-$y-$h/2),dur:0.3}' "$out/$theme-$edge-before.json"); then
      step "$event"
      see "$edge-edge"
      step '{"type":"drag","key":"tab-agents","to":"panel-place-0","dur":0.3}'
    else status=1; fi
  done
  see end
  finish; trap - EXIT
done
exit "$status"
