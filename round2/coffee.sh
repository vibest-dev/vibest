#!/bin/bash
set -euo pipefail
export MAESTRO_CLI_NO_ANALYTICS=1
out=$PWD/walk-out
mkdir -p "$out/phone"
adb install -r kit/vibest.apk
adb reverse tcp:$(jq -r .port "$out/server.json") tcp:$(jq -r .port "$out/server.json")
adb shell screenrecord --bit-rate 2000000 --time-limit 160 /sdcard/coffee.mp4 &
rec=$!
end() {
  adb shell 'kill -2 $(pidof screenrecord)' || true
  wait "$rec" || true
  adb pull /sdcard/coffee.mp4 "$out/coffee.mp4" || true
  find "$RUNNER_TEMP/maestro-round" -name '*.png' ! -name 'connect*' -exec cp {} "$out/phone/" \;
  for shot in "$out/phone/"*.png; do
    ffmpeg -hide_banner -loglevel error -i "$shot" -vf scale=360:-2 "${shot%.png}.jpg"
  done
}
trap end EXIT
maestro --device "$(adb get-serialno)" test --test-output-dir "$RUNNER_TEMP/maestro-round" -e CHAT="$(cat "$RUNNER_TEMP/chat")" round2/coffee.yaml > "$RUNNER_TEMP/coffee.log" 2>&1 || { grep -E 'FAILED|Unable|not found|Exception' "$RUNNER_TEMP/coffee.log" | cut -c1-110; exit 1; }
