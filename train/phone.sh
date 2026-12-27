#!/bin/bash
set -euo pipefail
export MAESTRO_CLI_NO_ANALYTICS=1
out=$PWD/walk-out
mkdir -p "$out/phone"
port=$(jq -r .port "$out/server.json")
mkdir -p "$out/delay"
python3 train/network.py "$port" > "$out/clock.txt" 2> "$RUNNER_TEMP/network.log" < /dev/null &
network=$!
trap 'kill "$network" || true' EXIT
adb install -r kit/vibest.apk
adb reverse tcp:$port tcp:18932
adb reverse tcp:8931 tcp:8931
ffmpeg -loglevel error -f lavfi -i color=ivory:s=640x360 -vf "drawtext=text='CAFE PICKUP':fontsize=56:x=80:y=80,drawtext=text='Gate 7     6 PM':fontsize=54:x=80:y=195" -frames:v 1 train/sign.png
play() {
  local step=$1
  local temp=$RUNNER_TEMP/$step
  mkdir -p "$temp"
  curl -fsS http://127.0.0.1:18933/on
  adb shell screenrecord --bit-rate 2000000 --time-limit 176 /sdcard/$step.mp4 &
  rec=$!
  curl -fsS http://127.0.0.1:18933/$step
  timeout 165 maestro --device "$(adb get-serialno)" test --test-output-dir "$temp" "train/$step.yaml" > "$temp/log" 2>&1 || { grep -E 'FAILED|Unable|not found|Exception|Error' "$temp/log" | cut -c1-130 | tail -6 || true; adb exec-out screencap -p > "$temp/$step-stopped.png"; }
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
play picture
play issue
