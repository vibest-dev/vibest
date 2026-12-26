#!/bin/bash
set -euo pipefail
export MAESTRO_CLI_NO_ANALYTICS=1
out=$PWD/walk-out
mkdir -p "$out/phone"
port=$(jq -r .port "$out/server.json")
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$HOME/.cargo/bin:$PATH" OUT="$out"
. "$HOME/.agents-env"
adb install -r kit/vibest.apk
adb reverse tcp:$port tcp:$port
adb reverse tcp:8931 tcp:8931
play() {
  local step=$1
  local temp=$RUNNER_TEMP/$step
  mkdir -p "$temp"
  date -u +%FT%T.%3NZ >> "$out/clock.txt"
  adb shell screenrecord --bit-rate 2000000 --time-limit 176 /sdcard/$step.mp4 &
  rec=$!
  date -u +%FT%T.%3NZ >> "$out/clock.txt"
  timeout 165 maestro --device "$(adb get-serialno)" test --test-output-dir "$temp" "train/$step.yaml" > "$temp/log" 2>&1 || { grep -E 'FAILED|Unable|not found|Exception|Error' "$temp/log" | cut -c1-130 | tail -6 || true; adb exec-out screencap -p > "$temp/$step-stopped.png"; }
  date -u +%FT%T.%3NZ >> "$out/clock.txt"
  adb shell 'kill -2 $(pidof screenrecord)' || true
  wait "$rec" || true
  adb pull /sdcard/$step.mp4 "$out/$step.mp4" || true
  find "$temp" -name '*.png' ! -name '*failed*' -print0 | while IFS= read -r -d '' f; do
    ffmpeg -y -nostdin -loglevel error -i "$f" -vf scale=405:-2 "$out/phone/$(basename "$f")"
  done
}
play connect
if [ -f "$out/phone/connect-stopped.png" ]; then exit 1; fi
play answer
(cd "$HOME/shop" && timeout 20 script -qec 'vibest automation create "Opening check" --at "in 1 minute" --send-to "$(cat /tmp/shop-lead)" -- "Opening cross-check: read the till and staff wording together."; vibest automation ls' "$out/scheduled.txt")
play reminder
if ! timeout 85 python3 train/desk.py after; then echo 'Desktop walk incomplete'; fi
play return
play agents
(cd "$HOME/shop" && timeout 15 script -qec 'vibest automation ls; vibest issue get 1' "$out/check.txt")
