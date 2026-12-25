#!/usr/bin/env bash
set -uo pipefail
export PATH="$HOME/.local/bin:$PATH"
OUT=$PWD/walk-out
bad=0
is() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "WRONG $1: expected <$2>, got <$3>"; bad=$((bad + 1)); fi; }
serial=$(adb get-serialno)
flow() {
  local name=$1; shift
  maestro --device "$serial" test --test-output-dir "$OUT/maestro/$name" "$@" "trial/flows/$name.yaml" > "$OUT/$name.txt" 2>&1
  local code=$?
  mkdir -p "$OUT/pictures"; find "$OUT/maestro/$name" -name '*.png' -exec cp {} "$OUT/pictures/" \;
  [ $code = 0 ] || tail -30 "$OUT/$name.txt"
  is "$name" 0 $code
}
new() { (cd "$HOME/shop" && vibest web --no-open 2> /dev/null) | grep -o 'http://[^ ]*'; }
as_part() { jq -rn --arg text "$1" '$text | @uri'; }
devices() { (cd "$HOME/shop" && vibest device ls); }

port=$(jq -r .http.port "$HOME/.vibest/vibestd.json")
id=$(devices | jq -r '.data[0].environmentId // empty'); [ -n "$id" ] || id=$(jq -r '.data[0].environmentId' "$OUT/sessions.json")
adb install -r app/vibest.apk
adb reverse "tcp:$port" "tcp:$port"
adb shell wm size 1080x2400; adb shell wm density 420
flow start
flow camera
link=$(new); flow pair -e "LINK=$(as_part "$link")"
devices | jq -c '.data[] | {name, via}'
flow used -e "LINK=$(as_part "$link")"
flow computer -e "ID=$id"
echo "== put away and taken out again"
(cd "$HOME/shop" && vibest api experimental.server.requests) | head -c 1500; echo
adb shell input keyevent KEYCODE_HOME; sleep 8
(cd "$HOME/shop" && vibest api experimental.server.requests) | head -c 1500; echo
adb shell am start -n "$(adb shell cmd package resolve-activity --brief dev.vibest.mobile | tail -1)" > /dev/null
flow back
echo "== Vibest stops and starts"
(cd "$HOME/shop" && vibest server stop) > /dev/null 2>&1
flow away
(cd "$HOME/shop" && vibest server start) > /dev/null 2>&1
flow back
echo "== removed on the computer"
(cd "$HOME/shop" && vibest device remove "$(devices | jq -r '.data[0].deviceId')"); is "removed" 0 $?
flow removed
link=$(new); flow paste -e "LINK=$link"
devices | jq -c '.data[] | {name, via}'
echo "== an agent begins to need the person"
session=$(jq -r '[.data[] | select(.harness == "claude")][0].sessionId // .data[0].sessionId' "$OUT/sessions.json")
(sleep 35; cd "$HOME/shop" && VIBEST_SESSION_ID="$session" vibest attention open "Which plant goes on the first page?" > "$OUT/attention.txt" 2>&1) &
flow banner
cat "$OUT/attention.txt"
echo "== a new code of the same computer, then the phone forgets it"
flow again -e "LINK=$(as_part "$(new)")"; sleep 2; is "one device, not two" 1 "$(devices | jq '.data | length')"
flow forget -e "ID=$id"; sleep 2; is "signed out on the computer too" 0 "$(devices | jq '.data | length')"
echo "$bad wrong"
[ $bad = 0 ]
