#!/bin/bash
set -euo pipefail
out=$PWD/walk-out
mkdir -p "$out"
adb install -r kit/vibest.apk
app=dev.vibest.mobile
activity=$(adb shell cmd package resolve-activity --brief "$app" | tail -1 | tr -d '\r')
read -r w h <<< "$(adb shell wm size | awk -F'[: x]+' 'END{print $(NF-1), $NF}' | tr -d '\r')"
echo "$w x $h" > "$out/clock.txt"
start=$(date +%s%3N)
log() { echo "$(($(date +%s%3N)-start)) $*" >> "$out/clock.txt"; }
shot() {
  adb exec-out screencap -p > "$RUNNER_TEMP/$1.png"
  log "$1"
}
tap() { log "tap $1"; adb shell input tap "$((w*$2/405))" "$((h*$3/900))"; }
record() {
  adb shell screenrecord --bit-rate 2000000 --time-limit 110 /sdcard/leave.mp4 &
  rec=$!
}
finish() {
  adb shell 'kill -2 $(pidof screenrecord)' || true
  wait "$rec" || true
  adb pull /sdcard/leave.mp4 "$out/leave.mp4" || true
  for f in "$RUNNER_TEMP"/r9-*.png; do ffmpeg -nostdin -loglevel error -i "$f" -vf scale=405:-2 "$out/$(basename "$f")"; done
}
record
trap finish EXIT
log launch
adb shell am start -W -n "$activity"
sleep 9
shot r9-01-connect
tap demo 193 843
shot r9-02-early
sleep 1
shot r9-03-home
sleep 2
tap projects 253 824
sleep 1
shot r9-04-projects
log close
adb shell am force-stop "$app"
log reopen
adb shell am start -W -n "$activity"
sleep 6
shot r9-05-return
adb shell uiautomator dump /sdcard/visible.xml >/dev/null
if adb exec-out cat /sdcard/visible.xml | grep -q 'Try the demo'; then tap demo 193 843; sleep 3; fi
tap agents 56 824
sleep 1
shot r9-06-agents
tap settings 336 76
sleep 1
shot r9-07-settings
adb shell uiautomator dump /sdcard/settings.xml >/dev/null
adb exec-out cat /sdcard/settings.xml > "$out/settings.xml"
point=$(python3 - "$out/settings.xml" <<'PY'
import re,sys,xml.etree.ElementTree as E
for n in E.parse(sys.argv[1]).iter('node'):
    if re.search(r'(leave|exit|end|stop|close|quit|hide|finish).*demo',n.get('text','')+' '+n.get('content-desc',''),re.I):
        x,y,a,b=map(int,re.findall(r'\d+',n.get('bounds')))
        print((x+a)//2,(y+b)//2); break
PY
)
if [ -n "$point" ]; then
  log "leave $point"
  adb shell input tap $point
  shot r9-08-early
  sleep 2
  shot r9-09-left
fi
