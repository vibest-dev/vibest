#!/usr/bin/env bash
# Starts the 1440x900@2x virtual display, walks the new Vibest.app window, then runs the 3-round speed comparison.
set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"
mkdir -p walk/out /tmp/speed/lines

caffeinate -d -i -u -t 7200 >/dev/null 2>&1 &
AWAKE=$!
./walk/display 2 > walk/out/display.txt 2>&1 &
DISPLAY_PID=$!
trap 'kill $DISPLAY_PID $AWAKE 2>/dev/null || true' EXIT

for _ in $(seq 30); do
  grep -q "^ready$" walk/out/display.txt && break
  sleep 1
done
cat walk/out/display.txt
./walk/speed access

walk_rc=0
echo "=== PART 1: REAL-WINDOW WALK (new: cce1a4789) ==="
bun walk/real-walk.ts "$PWD/apps/new/out/Vibest.app" || walk_rc=$?

speed_rc=0
echo "=== PART 2: 3-ROUND INTERLEAVED SPEED COMPARISON (old vs new) ==="
bun walk/run-speed.ts "$PWD/apps/old/out/Vibest.app" "$PWD/apps/new/out/Vibest.app" || speed_rc=$?

echo "=== SUMMARY ==="
[ -f walk/out/walk/results.txt ] && cat walk/out/walk/results.txt
[ -f walk/out/speed-summary.md ] && cat walk/out/speed-summary.md

if [ "$walk_rc" -ne 0 ] || [ "$speed_rc" -ne 0 ]; then
  echo "walk_rc=$walk_rc speed_rc=$speed_rc"
  exit 1
fi
