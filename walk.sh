#!/bin/bash
# What the desktop job of ci.yml checks, every part even when one before it failed.
set -uo pipefail
out=$PWD/walk-out
mkdir -p "$out"
cd packages/desktop
bash scripts/rune.sh || exit 1
failed=0
part() { local name=$1; shift; "$@" >"$out/$name.log" 2>&1 || { failed=1; echo "== $name"; tail -40 "$out/$name.log"; }; }
part fmt cargo fmt --check
part clippy cargo clippy --locked --all-targets --keep-going --no-deps --message-format short -- -D warnings
part logic cargo test --locked --no-fail-fast -p vibest-state -p vibest-client -p vibest-ui
part test cargo test --locked --no-fail-fast
part play bash scripts/play.sh
cp -R captures "$out/" 2>/dev/null
exit $failed
