#!/bin/bash
# Opens the desktop client and the Herdr app on the world of world.sh and takes the four pictures.
set -u
kit=$(cd "$(dirname "$0")" && pwd)
. "$HOME/.zshenv"
W=${WIDTH:-1240} H=${HEIGHT:-775}
cd "$RUNNER_TEMP"
swiftc -O "$kit/mac.swift" -o mac && clang -fobjc-arc -framework Cocoa "$kit/screen.m" -o screen || exit 1
mac=$PWD/mac
swiftc -O "$kit/words.swift" -o words

# A screen of two pixels to the point, which a hosted Mac does not have.
nohup ./screen > screen.txt 2>&1 < /dev/null &
sleep 3; cat screen.txt
display=$(sed -n 's/^display \([0-9]*\).*/\1/p' screen.txt)
number=$($mac displays | awk -v d="$display" '$1 == "mode" && $2 == d && $4 == "1440x900" && $5 == "2880x1800" { print $3; exit }')
$mac mode "$display" "$number"; sleep 2
$mac displays | grep ^display
read -r _ _ X Y _ < <($mac displays | grep "^display $display ")
X=$((X + 60)) Y=$((Y + 32))

app=
window() { read -r id pid x y w h < <($mac window "$app"); }
place() { window; $mac place "$pid" $X $Y $W $H; sleep 1; window; echo "$app: window $id at $x $y, $w x $h"; }
# Clicks a point of the window, counted from its upper left corner.
press() { $mac click $((X + $1)) $((Y + $2)); sleep 1.5; }
# Clicks on words, wherever they stand now; on the given point where they are not found.
on() { local at; screencapture -x -o -l "$id" at.png; at=$(./words at.png "$1"); echo "on $1: ${at:-not found, so $2 $3}"; press ${at:-$2 $3}; }
# The pointer stands outside the window.
picture() { $mac move $((X + W + 40)) $((Y + H + 20)); sleep 2; screencapture -x -o -l "$id" "$OUT/$1.png"; echo "$1 $(sips -g pixelWidth "$OUT/$1.png" | tail -1 | xargs)"; }

echo "== the desktop client"
app=Vibest
mkdir -p ~/.vibest/desktop
look() { echo "{\"colorMode\":\"$1\",\"sounds\":false}" > ~/.vibest/desktop/settings.json; sleep 3; }
look light
open -n "$HOME/Applications/Vibest.app"; sleep 12; place
picture desktop-0
on "Fast checkout" 100 227; picture desktop-terminal
# The conversation as a chat, not as Claude Code's own terminal.
press 728 26; sleep 2; picture desktop-folded
# The steps of the first answer: the six agents it started. Then the question of Delivery day, in Overview.
on "6 steps" 367 146; picture desktop-asks
on "Where should the delivery" 900 262
# Vibest's own notice about that question waits for the conversation. Taken out, as a person can do, all fits without a scrollbar.
lead=$(jq -r .sessionId "$OUT/lead.json")
for i in $(vibest api experimental.session.inbox.list --session-id "$lead" | jq -r '.data[].id'); do vibest api experimental.session.inbox.cancel --session-id "$lead" --inbox-id "$i" > /dev/null; done
picture desktop-light; look dark; picture desktop-dark
cp ~/.vibest/desktop/state.json "$OUT/desktop-state.json"
osascript -e 'tell application "Vibest" to quit' || kill "$pid"
sleep 2

echo "== the Vibest layout in the Herdr app"
app=Herdr
to=~/.config/herdr-app
mkdir -p $to
cp -R "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/"{layouts,mods,themes} $to/
cp "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/keys.json" $to/ 2>/dev/null
echo '{"frame.welcomed":"skipped","layout":"vibest"}' > $to/shared.json
look() { echo "{\"updates\":\"off\",\"appearance\":\"$1\",\"theme\":{\"light\":\"vibest-light\",\"dark\":\"vibest-dark\"}}" > $to/settings.json; sleep 3; }
look light
open -n --env HERDR_RELEASES_URL=http://127.0.0.1:9 "$HOME/Applications/Herdr.app"; sleep 10; place
herdr-app do layout.switch --name vibest > /dev/null; sleep 4
herdr-app do layout.resize --id right-panel --px 440 > /dev/null
# "Updated to ..." and its x; then the conversation and the tab Agents. The projects are open by themselves.
press 1204 $((H - 33)); picture layout-0
on "Fast checkout" 100 225; picture layout-1
on "Agents" 912 26; picture layout-light
look dark; picture layout-dark
herdr-app ls > "$OUT/layout-ls.txt"
