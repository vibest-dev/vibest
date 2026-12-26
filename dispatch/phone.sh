set -euo pipefail
export MAESTRO_CLI_NO_ANALYTICS=1
out=$PWD/walk-out
port=$(jq -r .port "$out/server.json")
mkdir -p "$out/phone"
adb install -r kit/vibest.apk
adb reverse tcp:$port tcp:$port
adb shell screenrecord --bit-rate 2500000 --time-limit 176 /sdcard/pocket.mp4 &
rec=$!
finish(){
  adb shell 'kill -2 $(pidof screenrecord)' || true
  wait "$rec" || true
  adb pull /sdcard/pocket.mp4 "$out/phone/pocket.mp4" || true
  for f in "$out/phone/"*.png; do ffmpeg -nostdin -loglevel error -i "$f" -vf scale=405:-2 "${f%.png}.jpg"; done
}
trap finish EXIT
mark(){ printf '%s %s\n' "$(date +%s.%3N)" "$*" >> "$out/phone/clock.txt"; }
shot(){ adb exec-out screencap -p > "$out/phone/$1.png"; mark "$1"; }
start(){
  mark "$1-launch"
  adb shell am start -W -n dev.vibest.mobile/.MainActivity >> "$out/phone/clock.txt" &
  launch=$!
  sleep .45;shot "$1-a";sleep .55;shot "$1-b"; sleep 1;shot "$1-c";sleep 2;shot "$1-d";sleep 5;shot "$1-e";wait "$launch"
}
start clean
sleep 15
shot fresh
adb shell am force-stop dev.vibest.mobile
timeout 85 maestro --device "$(adb get-serialno)" test --test-output-dir "$RUNNER_TEMP/connect" dispatch/connect.yaml > "$RUNNER_TEMP/connect-log" 2>&1 || { shot failed;exit 1; }
shot connected
adb shell am force-stop dev.vibest.mobile
sleep 1
start pair
url=$(jq -r '.data[0] | "vibest://agent/\(.environmentId)/\(.projectId)/\(.sessionId)"' "$out/sessions.json")
mark chat-open
adb shell am start -a android.intent.action.VIEW -d "$url" >/dev/null
shot chat-a; sleep .45;shot chat-b; sleep .85;shot chat-c;sleep 2;shot chat-d;sleep 3;shot chat-e
adb shell input keyevent KEYCODE_BACK
sleep 1;shot list
adb shell am force-stop dev.vibest.mobile
