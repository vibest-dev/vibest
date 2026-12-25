# shellcheck shell=bash
# The functions of the other scripts here.
. /tmp/speed/where
[ -f /tmp/speed/ids ] && . /tmp/speed/ids
K=/tmp/speed WORK=/tmp/dg/op/work SHOTS=/tmp/speed/shots SOCK=/tmp/desktop.sock
VIBEST=${VIBEST:-$REPO/packages/desktop/target/bundle/Vibest.app} HERDR=$HOME/Applications/Herdr.app
X=20 Y=40 WD=1400 HT=840
mkdir -p $SHOTS $K/lines
speed() { $K/speed "$@"; }
key() { speed keys "$@"; }
ask() { perl -e 'alarm 25; exec @ARGV' osascript -e "$1"; }
slot() { ( cd "$REPO" && bun acceptance/src/main.ts exec op "$@" ); }
awake() { caffeinate -d -i -u -t 5400 > /dev/null 2>&1 & AWAKE=$!; trap 'kill $AWAKE' EXIT; }
# two: the screen of two pixels a point. It goes away when the shell call ends that started it.
two() { local i; for i in 1 2 3; do speed access | grep -q "pixels 2880 x 1800" && { echo "two pixels a point"; return; }
  (nohup $K/hidpi 1440 900 > $K/hidpi.log 2>&1 < /dev/null &); sleep 10; done; echo "NOT two pixels a point"; cat $K/hidpi.log; speed access; }
# An app is vibest, herdr, or a name that build.sh was given in OTHERS: Vibest at another commit.
of() { case $1 in herdr) pgrep -f "Herdr.app/Contents/MacOS/|bin/herdr-app";; *) pgrep -f "Vibest.app/Contents/MacOS/";; esac | head -n 1; }
front() { ask "tell application \"System Events\" to set visible of (first process whose unix id is $1) to true" > /dev/null
  ask "tell application \"System Events\" to set frontmost of (first process whose unix id is $1) to true"; sleep 1; }
shut() { local a p i; for a in vibest herdr; do p=$(of $a); [ -n "$p" ] || continue; front "$p"; key cmd+12
  for i in $(seq 20); do kill -0 "$p" 2> /dev/null || break; sleep 0.25; done; kill "$p" 2> /dev/null; done; sleep 1; }
app_of() { case $1 in herdr) echo "$HERDR";; vibest) echo "$VIBEST";; *) echo "/tmp/speed/app/$1/Vibest.app";; esac; }
# launch <vibest|herdr> [arguments]: opens it at its place and sets pid.
launch() { local name=$1 e=() l i; shift; while IFS= read -r l; do e+=(--env "$l"); done < $K/env
  open -n -a "$(app_of $name)" "${e[@]}" --stdout $K/$name.log --stderr $K/$name.log --args "$@"
  for i in $(seq 100); do pid=$(of $name); [ -n "$pid" ] && speed window "$pid" > /dev/null && break; sleep 0.1; done
  sleep 3; front "$pid"; [ "$(speed window "$pid")" = "$X $Y $WD $HT" ] || { speed place "$pid" $X $Y $WD $HT; sleep 1; }
  echo "$name is $pid, $(ps -o comm= -p "$pid"), its window at $(speed window "$pid")"; }
shot() { screencapture -x -R"$X,$Y,$WD,$HT" "$SHOTS/$1.png"; }
use() { python3 -I $K/use.py "$1" "$2" "$pid"; }
seen() { : > $K/heard.txt; speed seen "$pid" "$1" "$2"; }
herdr() { slot . herdr-app do "$@"; }
said() { python3 -I -c 'import json, sys
print(json.load(sys.stdin)[sys.argv[1]])' "$1"; }
# digit <n>: the code of a key 1 to 9. nth <project>: its place in the sidebar.
digit() { set -- $1 18 19 20 21 23 22 26 28 25; shift $1; echo $1; }
nth() { slot repos/shop vibest project ls | python3 -I -c 'import json, sys
print([p["directory"].split("/")[-1] for p in json.load(sys.stdin)["data"]].index(sys.argv[1]) + 1)' "$1"; }
project() { key "ctrl+$(digit "$(nth "$1")")"; sleep 1.5; }
# plain: the terminals without a session. clean: ends them.
plain() { slot . hc ls --json | python3 -I -c 'import json, sys
all = json.load(sys.stdin)
for one in all["terminals"] if isinstance(all, dict) else all:
    if one["address"] not in sys.argv[1:]: print(one["address"])' $SESSIONS; }
clean() { local a; for a in $(plain); do slot . hc kill "$a" > /dev/null 2>&1 & done; wait_all; }
wait_all() { local j; for j in $(jobs -p); do [ "$j" = "$AWAKE" ] || wait "$j" 2> /dev/null; done; }
# mine <command…>: a terminal of the project market, as Vibest makes them. It says its address.
mine() { slot repos/market hc run --bg --keep --no-parent --no-notify --label vibest.runtime=hc --label "vibest.project=$MARKET" --label "herdr.space=vibest-$MARKET" -- "$@" | said address; }
lines() { cat $K/lines/* 2> /dev/null | awk '{ n += $1 } END { print n + 0 }'; }
preset() { python3 -I $K/preset.py "$@"; }
# typing <vibest|herdr>: opens the app with the terminal of echo.py alone, and the panel away.
typing() { alone "$1" python3 -I $K/echo.py; sleep 4; }
# alone <vibest|herdr> <command…>: opens the app with one terminal of this command and nothing else beside the sidebar.
alone() { local a=$1 run; shift; preset market hidden
  if [ "$a" != herdr ]; then echo_at=$(mine "$@"); launch $a; project market; key cmd+18
  else launch herdr; project shop; run=$(python3 -I -c 'import json, sys
print(json.dumps(sys.argv[1:]))' "$@"); echo_at=$(herdr space.new --name alone --folder $WORK/repos/market --argv "$run" | said terminal); fi; sleep 2; }
# eight <vibest|herdr>: beside it eight that print, in two columns of four.
eight() { local a b c d e; if [ "$1" != herdr ]; then
    for a in cmd+2 cmd+2 cmd+shift+2 cmd+shift+2 up up cmd+shift+2 left cmd+shift+2 cmd+shift+2 up up cmd+shift+2 left; do
      case $a in up) key cmd+opt+126;; left) key cmd+opt+123;; *) key $a; sleep 1.8;; esac; done
    for a in $(plain); do [ "$a" = "$echo_at" ] || slot . hc send "$a" "exec python3 -I $K/printer.py" > /dev/null 2>&1 & done; wait_all
  else
    local run='["python3","-I","/tmp/speed/printer.py"]'
    a=$(herdr pane.split --direction right --argv "$run" | said pane); b=$(herdr pane.split --direction right --pane "$a" --argv "$run" | said pane)
    for c in "$a" "$b"; do d=$(herdr pane.split --direction down --pane "$c" --argv "$run" | said pane); herdr pane.split --direction down --pane "$d" --argv "$run" > /dev/null
      herdr pane.split --direction down --pane "$c" --argv "$run" > /dev/null; done
    herdr pane.focus --terminal "$echo_at" > /dev/null
  fi; sleep 5; echo "terminals without a session: $(plain | wc -l | tr -d ' ')"; }
# look: names and places of what the app shows, in points of its window; only an app opened with --inspect-socket $SOCK.
look() { rune inspect tree --socket $SOCK --compact | jq -r '.tree.accessibility | recurse(.children[]?) | [.role, .key, .name, (.bounds | map(round) | join(","))] | map(. // "") | @tsv'; }
hide() { front "$pid"; key cmd+4; sleep 3; }
rate() { local a b; a=$(lines); sleep 5; b=$(lines); echo "  the others print $(( (b - a) / 5 )) lines a second in all"; }
# thinks <vibest|herdr>: an agent that works and prints nothing, beside a shell: only two or more have the line that says Working.
thinks() { alone "$1" python3 -I $K/thinks.py
  if [ "$1" != herdr ]; then key cmd+2; else herdr pane.split --direction right --argv '["/bin/zsh","-i"]' > /dev/null; fi; sleep 3; }
