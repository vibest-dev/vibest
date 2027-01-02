#!/bin/bash
set -u
kit=$(cd "$(dirname "$0")" && pwd)
. "$HOME/.zshenv"
W=${WIDTH:-1240} H=${HEIGHT:-775}
cd "$RUNNER_TEMP"
swiftc -O "$kit/mac.swift" -o mac && clang -fobjc-arc -framework Cocoa "$kit/screen.m" -o screen || exit 1
mac=$PWD/mac
swiftc -O "$kit/words.swift" -o words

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
press() { $mac click $((X + $1)) $((Y + $2)); sleep 1.5; }
key() { $mac key "$1"; sleep 1.2; }
on() { local at; screencapture -x -o -l "$id" at.png; at=$(./words at.png "$1"); echo "on $1: ${at:-not found, so $2 $3}"; press ${at:-$2 $3}; }
on_bottom() { local at; screencapture -x -o -l "$id" at.png; at=$(./words at.png "$1" bottom); echo "on_bottom $1: ${at:-not found, so $2 $3}"; press ${at:-$2 $3}; }
picture() { $mac move $((X + W + 40)) $((Y + H + 20)); sleep 2; screencapture -x -o -l "$id" "$OUT/$1.png"; echo "$1 $(sips -g pixelWidth "$OUT/$1.png" | tail -1 | xargs)"; }

art_dir=$(cd ~/Projects/shop && vibest api project.current | jq -r .artifacts)
project=$(dirname "$art_dir")
mkdir -p "$art_dir/delivery" "$project/memory"
printf '# Delivery prices\n\nCarrier fees for the checkout estimate.\n\n- Berlin and Hamburg: 3.80 EUR, 1-2 days\n- Munich and Frankfurt: 4.20 EUR, 2 days\n- Fallback: 4.90 EUR when the carrier is slow\n' > "$art_dir/delivery/prices.md"
printf '# Notes\n\nThe shop ships from two warehouses.\n\nCheckout asks both for stock at once.\n' > "$project/notes.md"
printf '# Preferences\n\nShort answers.\n' > "$project/preferences.md"
printf '# Release checklist\n' > "$project/memory/release-checklist.md"
printf '# Release checklist for spring\n' > "$art_dir/release-checklist.md"

echo "== the Vibest layout in the Herdr app"
app=Herdr
to=~/.config/herdr-app
mkdir -p "$to"
cp -R "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/"{layouts,mods,themes} "$to/"
cp "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/keys.json" "$to/" 2>/dev/null
echo '{"frame.welcomed":"skipped","layout":"vibest"}' > "$to/shared.json"
look() { echo "{\"updates\":\"off\",\"appearance\":\"$1\",\"theme\":{\"light\":\"vibest-light\",\"dark\":\"vibest-dark\"}}" > "$to/settings.json"; sleep 3; }
look light
open -n --env HERDR_RELEASES_URL=http://127.0.0.1:9 "$HOME/Applications/Herdr.app"; sleep 10; place
herdr-app do layout.switch --name vibest > /dev/null; sleep 4
herdr-app do layout.resize --id right-panel --px 740 > /dev/null
press 1204 $((H - 33))


W=1420 H=800; place; sleep 1.5
herdr-app do layout.resize --id right-panel --px 740 > /dev/null; sleep 2
on "Fast checkout" 100 225; sleep 3
picture 00-open

tool() { screencapture -x -o -l "$id" at.png; ./words at.png "$1"; }
open_tab() {
  local x at
  for x in $((W - 55)) $((W - 90)) $((W - 125)) $((W - 160)); do
    press $x 26; at=$(tool "$1")
    if [ -n "$at" ]; then echo "plus at $x, $1 at $at"; press $at; sleep 3; return; fi
    key 53
  done
  echo "no $1 in the menu"
}
open_tab Library
picture 02-library-list
on "notes.md" 700 450; sleep 3
picture 03-library-doc-light
look dark; picture 03-library-doc-dark; look light

# The list made narrow, as a person drags its edge.
at=$(tool "Name"); echo "Name at: $at"
if [ -n "$at" ]; then
  read -r nx ny <<< "$at"
  $mac drag $((X + nx - 30)) $((Y + 400)) $((X + nx + 60)) $((Y + 400)); sleep 2
fi
picture 04-library-narrow-light
look dark; picture 04-library-narrow-dark; look light

open_tab Files
on "README.md" 1250 200; sleep 3
picture 06-files-light
look dark; picture 06-files-dark

herdr-app ls > "$OUT/layout-ls.txt"
vibest server stop > /dev/null 2>&1 || true
