#!/bin/bash
set -euo pipefail
export MAESTRO_CLI_NO_ANALYTICS=1
out=$PWD/walk-out
mkdir -p "$out/phone"
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$HOME/.cargo/bin:$PATH" OUT="$out"
adb install -r kit/vibest.apk
play() {
  local step=$1
  local temp=$RUNNER_TEMP/$step
  mkdir -p "$temp"
  date -u +%FT%T.%3NZ >> "$out/clock.txt"
  adb shell screenrecord --bit-rate 2000000 --time-limit 176 /sdcard/$step.mp4 &
  rec=$!
  date -u +%FT%T.%3NZ >> "$out/clock.txt"
  timeout 165 maestro --device "$(adb get-serialno)" test --test-output-dir "$temp" "bookshop/$step.yaml" > "$temp/log" 2>&1 || { grep -E 'FAILED|Unable|not found|Exception|Error' "$temp/log" | cut -c1-130 | tail -6 || true; adb exec-out screencap -p > "$temp/$step-stopped.png"; }
  date -u +%FT%T.%3NZ >> "$out/clock.txt"
  adb shell 'kill -2 $(pidof screenrecord)' || true
  find "$temp" -name 'commands*.json' -exec jq -c '.[]|[.metadata.timestamp,.metadata.duration,.metadata.status,(.command|keys)]' {} \; > "$out/phone/timing.txt" || true
  wait "$rec" || true
  adb pull /sdcard/$step.mp4 "$out/$step.mp4" || true
  find "$temp" -name '*.png' ! -name '*failed*' -print0 | while IFS= read -r -d '' f; do
    ffmpeg -y -nostdin -loglevel error -i "$f" -vf scale=405:-2 "$out/phone/$(basename "$f")"
  done
}
play connect
