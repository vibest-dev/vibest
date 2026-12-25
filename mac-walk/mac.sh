#!/bin/bash
# mac.sh <world|typing|projects|looks>: a step of walk.sh on a new cloud Mac which the kit of the branch desktop/rune-speed-kit
# has set up in /tmp/speed (build.sh). typing: the steps trial and one, and after each how soon a typed letter is seen.
. /tmp/speed/lib.sh
HERE=$(cd "$(dirname "$0")" && pwd)
awake; two
export SHOTS CLOUD=1 PLACE="$K/speed place"
PROGRAM=$(find "$REPO/packages/desktop/target/bundle/Vibest.app/Contents/MacOS" -type f | head -n 1); export PROGRAM
slot() { ( cd "$REPO" && bun acceptance/src/main.ts exec split "$@" ); }
step() { bash "$HERE/walk.sh" "$1"; }
letters() {
  pid=$(cat /tmp/split-client.pid)
  local to
  to=$(rune inspect tree --socket /tmp/split.sock --compact | python3 -I -c 'import json, sys
def walk(node, pane=None):
    key = node.get("key") or ""
    if key.startswith("pane-terminal:"): pane = key.split("/")[-1]
    if node.get("role") == "terminal" and "focused" in (node.get("states") or []): print(pane)
    for child in node.get("children") or []: walk(child, pane)
walk(json.load(sys.stdin)["tree"]["accessibility"])')
  [ "$to" = "${had:-}" ] || slot . hc send "$to" "exec python3 -I $K/echo.py" > /dev/null
  had=$to; sleep 6; front "$pid"; shot "typing-$2"
  for n in 1 2 3; do echo "== $1 ($to), round $n"; seen 60 1000; done
}
killall NotificationCenter 2> /dev/null; sleep 2
case $1 in
  world) step world || { sleep 20; step away; step world; } ;;
  typing) step trial; letters "five terminals, two projects, three places" five; step one; letters "one terminal" one ;;
  *) step "$1" ;;
esac
echo "DONE $1"
