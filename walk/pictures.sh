#!/bin/bash
# Opens the Herdr app on the world of world.sh and captures light and dark pictures of the layout's dialogs.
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
press() { $mac click $((X + $1)) $((Y + $2)); sleep 1.5; }
rightpress() { $mac rightclick $((X + $1)) $((Y + $2)); sleep 1.5; }
key() { $mac key "$1"; sleep 1; }
on() { local at; screencapture -x -o -l "$id" at.png; at=$(./words at.png "$1"); echo "on $1: ${at:-not found, so $2 $3}"; press ${at:-$2 $3}; }
righton() { local at; screencapture -x -o -l "$id" at.png; at=$(./words at.png "$1"); echo "righton $1: ${at:-not found, so $2 $3}"; rightpress ${at:-$2 $3}; }
picture() { $mac move $((X + W + 40)) $((Y + H + 20)); sleep 2; screencapture -x -o -l "$id" "$OUT/$1.png"; echo "$1 $(sips -g pixelWidth "$OUT/$1.png" | tail -1 | xargs)"; }

echo "== extra computers for Add project menu"
bin=$HOME/.local/bin
boxes=$HOME/boxes
mkdir -p "$boxes"
cat > "$bin/ssh" <<'SSH_WRAP'
#!/bin/bash
if [ "$1" = -G ]; then
  target="${!#}"
  host="${target#*@}"
  echo "hostname $host"
  exit 0
fi
host=
while [ $# -gt 0 ]; do
  case "$1" in
    -O) exit 0;;
    -[bcDEeFIiJLlmopQRSWw]) shift 2;;
    --) shift; [ -z "$host" ] && { host=$1; shift; }; break;;
    -*) shift;;
    *) [ -n "$host" ] && break; host=$1; shift;;
  esac
done
host="${host#*@}"
if [ -f "$HOME/boxes/.offline-$host" ]; then
  echo "ssh: connect to host $host port 22: Connection refused" >&2
  exit 255
fi
if [ "$host" = "linux-box" ]; then
  dir="$HOME/linux-box"
else
  dir="$HOME/boxes/$host"
fi
cd "$dir"
exec env HOME="$dir" VIBEST_HOME="$dir/.vibest" HC_SOCKET="$dir/hc.sock" XDG_RUNTIME_DIR="$dir/r" XDG_STATE_HOME="$dir/s" TMPDIR="$dir/tmp" PI_CODING_AGENT_DIR="$dir/.pi/agent" ZDOTDIR="$dir" PATH="$PATH" bash -c "$*"
SSH_WRAP
chmod +x "$bin/ssh"

box_env() {
  local dir="$boxes/$1"
  shift
  env HOME="$dir" VIBEST_HOME="$dir/.vibest" HC_SOCKET="$dir/hc.sock" XDG_RUNTIME_DIR="$dir/r" XDG_STATE_HOME="$dir/s" TMPDIR="$dir/tmp" PI_CODING_AGENT_DIR="$dir/.pi/agent" ZDOTDIR="$dir" PATH="$PATH" "$@"
}

for name in alpha-vm beta-mac mini-lab workstation-studio-mac-pro-long ant6 cloud-dev west-gpu zebra-box; do
  dir="$boxes/$name"
  mkdir -p "$dir/.vibest" "$dir/.pi/agent" "$dir/r" "$dir/s" "$dir/tmp" "$dir/Projects/$name-repo"
  echo '{"defaultVibestHarness":"claude","plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > "$dir/.vibest/vibest.json"
  cp "$HOME/.zshenv" "$dir/.zshenv"
  box_env "$name" vibest server start > /dev/null 2>&1
  vibest environment add "$name" --ssh "me@$name" < /dev/null > /dev/null 2>&1 || true
done

for name in ant6 cloud-dev west-gpu zebra-box; do
  touch "$boxes/.offline-$name"
  box_env "$name" vibest server stop > /dev/null 2>&1 || true
done
sleep 4
vibest environment ls | tee "$OUT/environments.json"

echo "== the Vibest layout in the Herdr app"
app=Herdr
to=~/.config/herdr-app
mkdir -p "$to"
cp -R "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/"{layouts,mods,themes} "$to/"
cp "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/keys.json" "$to/" 2>/dev/null
cat > "$to/shared.json" <<'JSON'
{"frame.welcomed":"skipped","layout":"vibest","vibest.environment.panels":"{\"open\":[\"overview\",\"agents\",\"issues\"],\"active\":\"issues\",\"files\":[]}"}
JSON
look() { echo "{\"updates\":\"off\",\"appearance\":\"$1\",\"theme\":{\"light\":\"vibest-light\",\"dark\":\"vibest-dark\"}}" > "$to/settings.json"; sleep 3; }
look light
open -n --env HERDR_RELEASES_URL=http://127.0.0.1:9 "$HOME/Applications/Herdr.app"; sleep 10; place
herdr-app do layout.switch --name vibest > /dev/null; sleep 4
herdr-app do layout.resize --id right-panel --px 440 > /dev/null
# Close any update toast, then open shop / Fast checkout.
press 1204 $((H - 33))
on "Fast checkout" 100 225

echo "== 1. Add project and computer menu"
herdr-app do vibest-sidebar.add-project > /dev/null; sleep 2
picture add-project-light
on "This Mac" 850 98; sleep 1
picture add-project-menu-light
look dark
picture add-project-menu-dark
# Escape closes only the menu, leaving Add project open.
key 53; sleep 1
picture add-project-dark
# Test keyboard selection in the menu to a long-named computer.
on "This Mac" 850 98; sleep 1
key 125; key 125; key 125; key 125; key 125; key 36; sleep 2
look light
picture add-project-long-name-light
herdr-app do overlay.close > /dev/null; sleep 1

echo "== 2. New issue dialog"
look light
on "api" 100 320; sleep 1.5
on "Issues" 960 26; sleep 1.5
on "New issue" 1020 420; sleep 1.5
picture new-issue-light
look dark
picture new-issue-dark
herdr-app do overlay.close > /dev/null; sleep 1

echo "== 3. Hand off dialog"
look light
on "shop" 100 180; sleep 1
righton "Fast checkout" 100 225; sleep 1
on "Hand off" 160 280; sleep 2
picture handoff-light
look dark
picture handoff-dark
herdr-app do overlay.close > /dev/null; sleep 1

echo "== 4. Update dialog"
look light
herdr-app do vibest-sidebar.open-update > /dev/null; sleep 2
picture update-light
look dark
picture update-dark
herdr-app do overlay.close > /dev/null; sleep 1

echo "== 5. First-start dialog"
osascript -e 'tell application "Herdr" to quit' || kill "$pid"
sleep 2
empty_vibest="$RUNNER_TEMP/empty-vibest"
mkdir -p "$empty_vibest"
echo '{"defaultVibestHarness":"claude","plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > "$empty_vibest/vibest.json"
env VIBEST_HOME="$empty_vibest" vibest server start > /dev/null 2>&1
sleep 2
echo '{"frame.welcomed":"skipped","layout":"vibest"}' > "$to/shared.json"
look light
open -n --env HERDR_RELEASES_URL=http://127.0.0.1:9 --env VIBEST_HOME="$empty_vibest" "$HOME/Applications/Herdr.app"; sleep 10; place
herdr-app do layout.switch --name vibest > /dev/null; sleep 4
picture first-start-light
look dark
picture first-start-dark
herdr-app ls > "$OUT/layout-ls.txt"
env VIBEST_HOME="$empty_vibest" vibest server stop > /dev/null 2>&1 || true
