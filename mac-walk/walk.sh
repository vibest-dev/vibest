#!/bin/bash
# An isolated desktop with three projects. Only the test window is recorded.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
: "${REPO:?the checkout}" "${PROGRAM:?the built vibest-desktop}"
WORK=/tmp/dg/split/work PID=/tmp/split-client.pid MODEL=/tmp/split-model.pid
export SOCK=/tmp/split.sock SHOTS=${SHOTS:-$HERE/pictures}
export PYTHONDONTWRITEBYTECODE=1
slot() { bun "$REPO/acceptance/src/main.ts" exec split "$@"; }
project() { slot "repos/$1" vibest project ls | jq -r --arg name "$1" '.data[] | select(.directory | endswith("/" + $name)) | .projectId'; }
terminal() { slot "repos/$1" hc run --bg --keep --no-parent --no-notify --label vibest.runtime=hc --label "vibest.project=$2" --label "herdr.space=vibest-$2" -- /bin/zsh -i | jq -r .address; }
gone() { [ -f "$1" ] || return 0; kill "$(cat "$1")" 2> /dev/null; for _ in $(seq 40); do kill -0 "$(cat "$1")" 2> /dev/null || break; sleep 0.25; done; rm -f "$1"; }
# client <dark|light> [keep]: closes the client and opens it again, with the layout it had or as if it were new.
client() {
  gone $PID; rm -f $SOCK; mkdir -p "$SHOTS"
  python3 - "$WORK/vibest/desktop" "$@" << 'P'
import json, os, sys
folder, colour, keep = sys.argv[1], sys.argv[2], sys.argv[3:]
os.makedirs(folder, exist_ok=True)
json.dump({"colorMode": colour}, open(folder + "/settings.json", "w"))
state = folder + "/state.json"
if not keep and os.path.exists(state):
    os.remove(state)
P
  local more=(--realtime --scale 2)
  (nohup bun "$REPO/acceptance/src/main.ts" exec split . /bin/sh -c 'echo $$ > '$PID'; exec "$0" "$@"' "$PROGRAM" \
    --inspect-socket $SOCK --size 1400x840 ${more[@]+"${more[@]}"} > /tmp/split-client.log 2>&1 < /dev/null &)
  for _ in $(seq 100); do rune inspect wait --socket $SOCK --idle --timeout 10 --compact > /dev/null 2>&1 && break; sleep 0.2; done
  sleep 2; kill -0 "$(cat $PID)" || { cat /tmp/split-client.log; exit 1; }
}
SHOTS=$WORK/shots
record() {
  python3 - "$SOCK" "$1" "$SHOTS/$2.mp4" <<'PY'
import json,socket,sys
path,cmd,name=sys.argv[1:]
with socket.socket(socket.AF_UNIX) as s:
    s.settimeout(25)
    s.connect(path)
    params={'path':name,'fps':8,'maxDuration':300} if cmd=='record.start' else {}
    s.sendall((json.dumps(dict(jsonrpc='2.0',id=1,method=cmd,params=params))+'\n').encode())
    r=json.loads(s.makefile().readline()); print(str(r)[:350]); sys.exit('error' in r)
PY
}
walk() {
  local title="$1"; shift
  record record.start "$title" || echo "FAIL recording $title"
  python3 "$@" || echo "FAIL $title"
  record record.stop "$title" || echo "FAIL recording $title"
}
case ${1:-} in
  world)
    cd "$REPO" && gone $MODEL && bun acceptance/src/main.ts seed split || exit 1
    (nohup bun -e 'import { Slot } from "./acceptance/src/slot.ts"
const slot = new Slot("split")
await slot.fixtureRepository("market", "# market\n")
await slot.liveModel()
await slot.start()
require("node:fs").writeFileSync("/tmp/split-model.pid", String(process.pid))
console.log("ready")
setInterval(() => {}, 1e9)' > /tmp/split-model.log 2>&1 < /dev/null &)
    for _ in $(seq 100); do grep -q ready /tmp/split-model.log && break; sleep 0.3; done; cat /tmp/split-model.log
    echo "PS1='%1~ %# '" >> $WORK/home/.zshrc
    slot repos/market vibest project add || exit 1
    for name in market docs; do echo "$name $(terminal $name "$(project $name)")"; done
    echo "WORLD DONE"
    ;;
  groups)
    client light; walk groups "$HERE/groups.py"
    cp "$WORK/vibest/desktop/state.json" "$SHOTS/before.json"
    client dark keep; walk restarted "$HERE/groups.py" again
    ;;
  away) gone $PID; gone $MODEL; bun "$REPO/acceptance/src/main.ts" remove split; rm -f $SOCK /tmp/split-*.log /tmp/split-*.json ;;
  *) exit 2 ;;
esac
