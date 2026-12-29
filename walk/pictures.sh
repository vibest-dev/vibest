#!/bin/bash
# Opens the desktop client and the Herdr app on the world of world.sh and takes the four pictures.
set -u
kit=$(cd "$(dirname "$0")" && pwd)
. "$HOME/.zshenv"
W=${WIDTH:-1240} H=${HEIGHT:-775}
cd "$RUNNER_TEMP"
swiftc -O "$kit/mac.swift" -o mac && clang -fobjc-arc -framework Cocoa "$kit/screen.m" -o screen || exit 1
mac=$PWD/mac

# A screen of two pixels to the point, which a hosted Mac does not have.
nohup ./screen > screen.txt 2>&1 < /dev/null &
sleep 3; cat screen.txt
display=$(sed -n 's/^display \([0-9]*\).*/\1/p' screen.txt)
number=$($mac displays | awk -v d="$display" '$1 == "mode" && $2 == d && $4 == "1440x900" && $5 == "2880x1800" { print $3; exit }')
$mac mode "$display" "$number"; sleep 2
$mac displays | grep ^display
read -r _ _ X Y _ < <($mac displays | grep "^display $display ")
X=$((X + 60)) Y=$((Y + 40))

app=
window() { read -r id pid x y w h < <($mac window "$app"); }
place() { window; $mac place "$pid" $X $Y $W $H; sleep 1; window; echo "$app: window $id at $x $y, $w x $h"; }
press() { $mac press "$pid" "$1"; sleep 1.5; }
# The pointer stands outside the window.
picture() { $mac move $((X + W + 40)) $((Y + H + 20)); sleep 2; screencapture -x -o -l "$id" "$OUT/$1.png"; sips -g pixelWidth -g pixelHeight "$OUT/$1.png" | tail -2 | xargs; }
names() { $mac names "$pid" > "$OUT/$1.txt"; }

echo "== the desktop client"
app=Vibest
mkdir -p ~/.vibest/desktop
for look in light dark; do
  echo "{\"colorMode\":\"$look\",\"sounds\":false}" > ~/.vibest/desktop/settings.json
  [ $look = light ] && { open -n "$HOME/Applications/Vibest.app"; sleep 12; place; picture desktop-0; names desktop-0; press "Fast checkout"; sleep 2; names desktop-1; }
  sleep 3
  picture desktop-$look
done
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
for look in light dark; do
  echo "{\"updates\":\"off\",\"appearance\":\"$look\",\"theme\":{\"light\":\"vibest-light\",\"dark\":\"vibest-dark\"}}" > $to/settings.json
  [ $look = light ] && {
    open -n --env HERDR_RELEASES_URL=http://127.0.0.1:9 "$HOME/Applications/Herdr.app"; sleep 10; place; picture layout-0; names layout-0
    herdr-app do layout.switch --name vibest; sleep 4; herdr-app status | head -12
    picture layout-1; names layout-1; press "Fast checkout"; sleep 2; names layout-2; herdr-app ls > "$OUT/layout-ls.txt"
  }
  sleep 3
  picture layout-$look
done
screencapture -x "$OUT/whole.png"
