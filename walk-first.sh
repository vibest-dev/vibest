#!/usr/bin/env bash
# What the owner did: a folder of a set with an installed Vibest of the same version beside it, the app opened before
# anything else, then Start.command. First with the scripts of the first set, which are then mended, then with the new ones.
set -uo pipefail
export OUT=$PWD/walk-out ROOT=$PWD SOCKET=/tmp/desktop.sock
mkdir -p "$OUT"
bash trial/world.sh released/vibest-darwin-arm64.tar.gz > "$OUT/world.txt" 2>&1 || { tail -40 "$OUT/world.txt"; exit 1; }
export PATH="$HOME/.local/bin:$HOME/rune-cli/bin:$PATH"
installed=$(jq -r .pid "$HOME/.vibest/vibestd.json")
echo "installed: $(readlink "$HOME/.local/bin/vibest") $(vibest --version), its server is $installed"
launchctl setenv SHELL /bin/zsh
wrong=0
fail() { echo "  WRONG: $*"; wrong=1; }
# An app through the Finder, for the environment a double-click gives it. The Finder of a GitHub Mac opens only one .command.
# The owner's shell is zsh, that of a GitHub Mac is bash: with zsh the new app gets here what it got on the owner's Mac.
double_click() {
  case $1 in *parts/*.app) env -i HOME="$HOME" USER="$USER" /usr/bin/open --env SHELL=/bin/zsh "$1" ;; *.app) osascript -e "tell application \"Finder\" to open (POSIX file \"$1\" as alias)" > /dev/null ;; *) env -i HOME="$HOME" USER="$USER" /usr/bin/open "$1" ;; esac
}
# "Start vibest" in the line over the empty window, in points of the screen.
press_start() {
  sleep 8
  osascript -l JavaScript -e 'ObjC.import("CoreGraphics"); ObjC.import("AppKit"); const wide = $.NSScreen.mainScreen.frame.size.width; const at = { x: wide * 0.943, y: wide * 0.0605 }; for (const kind of [5, 1, 2]) { $.CGEventPost(0, $.CGEventCreateMouseEvent(null, kind, at, 0)); delay(0.2) }; JSON.stringify(at)'
}
served() { plutil -extract command.0 raw -o - "$folder/data/vibest/vibestd.json" 2>&1; }
pid() { plutil -extract pid raw -o - "$folder/data/vibest/vibestd.json" 2>&1; }
clients() { pgrep -f "^$folder/.*Vibest Trial.app/Contents/MacOS/vibest-desktop"; }
arrived() { ps eww -o command= -p "$1" | tr ' ' '\n' | grep -E '^(PATH|TMPDIR|SHELL|ZDOTDIR|VIBEST_HOME|HC_SESSION)=' | sed 's/^/    /'; }
in_trial() { (cd "$folder/shop" && /bin/sh -c '. "${0%/*}/env.sh"; "$@"' "$folder/parts/x" "$@"); }
agent() {
  in_trial /usr/bin/env "PATH=/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:$HOME/.local/bin" "$HOME/.local/bin/hc" server start > /dev/null
  in_trial vibest project add > /dev/null 2>&1
  in_trial vibest api session.launch --harness grok --runtime hc --prompt "Read the project" > "$OUT/launch.json" 2>&1 || { cat "$OUT/launch.json"; return 1; }
  sleep 40
  jq -r '.sessionId // .data.sessionId' "$OUT/launch.json"
}
chat() {
  in_trial vibest api experimental.session.chat --session-id "$1" > "$OUT/chat-$2.json" 2>&1 && echo "  the chat is there: $(head -c 160 "$OUT/chat-$2.json" | tr '\n' ' ')" || { echo "  NO CHAT: $(head -c 300 "$OUT/chat-$2.json" | tr '\n' ' ')"; return 1; }
}
said() {
  in_trial vibest api experimental.session.transcript --session-id "$1" > "$OUT/said-$2.json" 2>&1
  if grep -q "It is a small shop" "$OUT/said-$2.json"; then echo "  its answer is in the chat"; else echo "  NO ANSWER IN THE CHAT: $(head -c 300 "$OUT/said-$2.json" | tr '\n' ' ')"; return 1; fi
}
shot() { screencapture -x "$OUT/$1.png"; }
own() { if [ "$(served)" = "$folder/app/bin/vibest" ]; then echo "  served by its own vibest"; else fail "served by $(served)"; fi; }
started() { for _ in $(seq 60); do [ -f "$folder/data/vibest/vibestd.json" ] && break; sleep 1; done; sleep 8; }

echo "===== the folder of the first set, the app opened first"
export folder=$HOME/Vibest-old
mkdir old-files && cp files/*.zip files/*.tar.gz old-files/ && cp -R showing/old/. old-files/
sh old-files/place.sh "$folder" old-files > "$OUT/place-old.txt" 2>&1 || cat "$OUT/place-old.txt"
double_click "$folder/Vibest Trial.app"
press_start
started
echo "  served by $(served)"
echo "  what the client got:"; arrived "$(clients | head -1)"
shot 01-old-app-first
mkdir -p "$folder/shop" && git -C "$folder/shop" init -q
old=$(agent | tail -1); echo "  agent $old"
chat "$old" old-wrong-server
said "$old" old-wrong-server
echo "===== its scripts mended while it runs"
before="$(pid) $(clients | tr '\n' ' ')"
sh showing/new/place.sh "$folder" showing/new > "$OUT/place-mend.txt" 2>&1 || cat "$OUT/place-mend.txt"
[ "$before" = "$(pid) $(clients | tr '\n' ' ')" ] && echo "  what ran goes on" || fail "something ended: $before / $(pid) $(clients)"
ls "$folder" "$folder/parts" | sed 's/^/    /'
double_click "$folder/Start.command"
sleep 25
own
chat "$old" old-after-start || wrong=1
said "$old" old-after-start || wrong=1
shot 02-mended-start
double_click "$folder/Stop.command"
sleep 10
[ -z "$(clients)" ] || fail "the client is still open"
shot 03-stopped

echo "===== a new folder, the app opened first"
export folder=$HOME/Vibest-trial
mkdir new-files && cp files/*.zip files/*.tar.gz new-files/ && cp -R showing/new/. new-files/
sh new-files/place.sh "$folder" new-files > "$OUT/place-new.txt" 2>&1 || cat "$OUT/place-new.txt"
tail -40 "$OUT/place-new.txt"
double_click "$folder/parts/Vibest Trial.app"
press_start
started
own
echo "  what the client got:"; arrived "$(clients | head -1)"
shot 04-new-app-first
echo "===== then Start.command"
first=$(pid)
double_click "$folder/Start.command"
sleep 20
own
[ "$first" = "$(pid)" ] && echo "  the same server goes on" || echo "  another server: $first, $(pid)"
[ "$(clients | wc -l | tr -d ' ')" = 1 ] && echo "  one client" || fail "clients: $(clients)"
shot 05-new-start
new=$(agent | tail -1); echo "  agent $new"
chat "$new" new || wrong=1
said "$new" new || wrong=1
in_trial vibest ls > "$OUT/sessions.json"
echo "===== its chat in the client, with the socket for clicks"
kill $(clients); sleep 3
rm -f "$SOCKET"
(cd "$OUT" && nohup /bin/sh -c '. "${0%/*}/env.sh"; exec "$client/Contents/MacOS/vibest-desktop" --inspect-socket "$SOCKET" --size 1400x900 --theme light' "$folder/parts/x" >> "$OUT/desktop.log" 2>&1 < /dev/null &)
for _ in $(seq 100); do rune inspect wait --socket "$SOCKET" --idle --timeout 10 --compact > /dev/null 2>&1 && break; sleep 0.3; done
node first.mjs || wrong=1
double_click "$folder/Stop.command"
sleep 10
[ "$installed" = "$(jq -r .pid "$HOME/.vibest/vibestd.json")" ] && kill -0 "$installed" && echo "===== the installed Vibest was not touched" || fail "the installed Vibest has another server"
for name in Vibest-old Vibest-trial; do cp "$HOME/$name/data/vibest/vibestd.log" "$OUT/$name.log" 2> /dev/null; done
exit $wrong
