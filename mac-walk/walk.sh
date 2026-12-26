#!/bin/bash
# walk.sh <step>: world, trial, one, projects, looks or away, in this order. README.md has what must be seen.
# REPO is the checkout with packages/cli and the Herdr layout built; PROGRAM the built vibest-desktop. rune, bun, hc, pi,
# python3 and jq are on PATH. Everything lives in the acceptance slot "split" (/tmp/dg/split) with a home of its own.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
: "${REPO:?the checkout}" "${PROGRAM:?the built vibest-desktop}"
WORK=/tmp/dg/split/work PID=/tmp/split-client.pid MODEL=/tmp/split-model.pid
export SOCK=/tmp/split.sock SHOTS=${SHOTS:-$HERE/pictures} MOUSE=/tmp/split-hand TWO="market small"
export PYTHONDONTWRITEBYTECODE=1
mac() { [ "$(uname)" = Darwin ]; }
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
    now = json.load(open(state)); now.update(splits={}, arrangements=[], panels={}, panelMode="split"); json.dump(now, open(state, "w"))
P
  local more=(); mac || more=(--realtime --scale 2)
  (nohup bun "$REPO/acceptance/src/main.ts" exec split . /bin/sh -c 'echo $$ > '$PID'; exec "$0" "$@"' "$PROGRAM" \
    --inspect-socket $SOCK --size 1400x840 ${more[@]+"${more[@]}"} > /tmp/split-client.log 2>&1 < /dev/null &)
  for _ in $(seq 100); do rune inspect wait --socket $SOCK --idle --timeout 10 --compact > /dev/null 2>&1 && break; sleep 0.2; done
  sleep 2; kill -0 "$(cat $PID)" || { cat /tmp/split-client.log; exit 1; }
  mac || return 0
  osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is $(cat $PID)) to true"; sleep 1
  local x y w h
  read -r x y w h WINDOW < <($MOUSE window "$(cat $PID)"); export WINDOW HAND="$x $y"
  echo "the window: $x $y $w $h, number $WINDOW"
}
# Without a window of the system, rune takes the pictures: it writes only where the client runs.
mac || SHOTS=$WORK/shots
if mac && [ ! -x $MOUSE ]; then swiftc -O -swift-version 5 -o $MOUSE "$HERE/hand.swift" 2> /tmp/split-hand.log || { cat /tmp/split-hand.log; exit 1; }; fi

record() {
  python3 - "$SOCK" "$1" "$SHOTS/$2.mp4" <<'PY'
import json,socket,sys
path,cmd,name=sys.argv[1:]
with socket.socket(socket.AF_UNIX) as s:
    s.settimeout(25)
    s.connect(path)
    params={'path':name,'fps':8,'maxDuration':180} if cmd=='record.start' else {}
    s.sendall((json.dumps(dict(jsonrpc='2.0',id=1,method=cmd,params=params))+'\n').encode())
    r=json.loads(s.makefile().readline()); print(str(r)[:350]); sys.exit('error' in r)
PY
}
walk() {
  local title="$1"; shift
  record record.start "$title"
  python3 "$@"
  record record.stop "$title"
}
case ${1:-} in
  world)
    cd "$REPO" && gone $MODEL && bun acceptance/src/main.ts seed split || exit 1
    (nohup bun -e 'import { Slot } from "./acceptance/src/slot.ts"
const slot = new Slot("split")
await slot.fixtureRepository("market", "# market\n")
await slot.fixtureRepository("small", "# small\n")
await slot.liveModel()
await slot.start()
require("node:fs").writeFileSync("/tmp/split-model.pid", String(process.pid))
console.log("ready")
setInterval(() => {}, 1e9)' > /tmp/split-model.log 2>&1 < /dev/null &)
    for _ in $(seq 100); do grep -q ready /tmp/split-model.log && break; sleep 0.3; done; cat /tmp/split-model.log
    mkdir -p $WORK/repos/market/src; echo "export const one = 1" > $WORK/repos/market/src/one.ts; echo "A shop of shops." >> $WORK/repos/market/README.md
    echo "PS1='%1~ %# '" >> $WORK/home/.zshrc
    for name in market small; do slot repos/$name vibest project add > /dev/null; done
    for name in market market market small small shop docs; do echo "$name $(terminal $name "$(project $name)")"; done
    echo "WORLD DONE"
    ;;
  trial)
    export LEFT=/tmp/split-trial.json
    client dark; walk "$1-dark" "$HERE/trial.py"; client light keep; walk "$1-light" "$HERE/trial.py" again $LEFT
    ;;
  one) client light ;;
  looks)
    asks=$(slot repos/shop vibest --harness pi --runtime hc --detach | grep -o 'ses_[0-9A-Za-z]*' | head -1); echo "asks: $asks"
    slot repos/shop env "VIBEST_SESSION_ID=$asks" vibest attention open "Which plan for the orders table?" --ui "$HERE/choice.a2ui" > /dev/null
    client dark; walk "$1-dark" "$HERE/trial.py" looks
    ;;
  projects)
    export LEFT=/tmp/split-projects.json
    client dark; walk "$1-dark" "$HERE/projects.py" shop,docs,market,small; client light keep; walk "$1-light" "$HERE/projects.py" again $LEFT
    ;;
  away) gone $PID; gone $MODEL; bun "$REPO/acceptance/src/main.ts" remove split; rm -f $SOCK $MOUSE /tmp/split-*.log /tmp/split-*.json ;;
  *) sed -n 2,4p "$0"; exit 2 ;;
esac
