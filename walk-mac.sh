#!/usr/bin/env bash
# The packed files of a set, used on a Mac that is thrown away. walk-mac.sh client | phone; the files stand in files/.
set -uo pipefail
export OUT=$PWD/walk-out ROOT=$PWD SOCKET=/tmp/desktop.sock
mkdir -p "$OUT"
(cd files && for sums in SHA256SUMS-*; do shasum -a 256 -c "$sums"; done; shasum -a 256 *.zip) | tee "$OUT/sums.txt"
bash trial/world.sh files/vibest-darwin-arm64.tar.gz > "$OUT/world.txt" 2>&1 || { tail -40 "$OUT/world.txt"; exit 1; }
export PATH="$HOME/.local/bin:$HOME/rune-cli/bin:$PATH"
vibest --version
# The models of OpenCode's own configuration were missing from vibest's list once.
models() {
  echo "== $1 $(date -u +%T)"
  (cd "$HOME/shop" && opencode models --standalone | sort | head -40; echo "-- vibest"; vibest api harness.models --harness opencode | jq -c '[(.data | length), [.data[] | [.provider, .modelId]][0:14]]')
} >> "$OUT/opencode-models.txt" 2>&1
models "after the start"

if [ "$1" = phone ]; then
  # Only now: with a simulator that starts, vibestd does not come up in time.
  echo '{ "devices": ["iphone"] }' > request.json
  REQUEST=request.json bash .kit/prepare.sh
  export PATH="$RUNNER_TEMP/maestro-cli/maestro/bin:$PATH"
  export DEVICE=$(xcrun simctl list devices -j | jq -r '[.devices[][] | select(.name == "iphone")][0].udid')
  xcrun simctl bootstatus "$DEVICE" -b
  xcrun simctl spawn "$DEVICE" defaults write com.apple.launchservices.schemeapproval 'com.apple.CoreSimulator.CoreSimulatorBridge-->vibest' dev.vibest.mobile
  mkdir app && ditto -x -k files/vibest-simulator.zip app
  export EMPTY=$(cd "$HOME/shop" && vibest api session.launch --harness pi --runtime hc | jq -r --arg environment "$(jq -r '.data[0].environmentId' "$OUT/sessions.json")" '"vibest://agent/\($environment)/\(.projectId)/\(.sessionId)"')
  echo "without a task: $EMPTY"
  # Maestro gave up after five minutes on this step once, and the simulator took no command after it.
  for _ in 1 2 3; do perl -e 'alarm 300; exec @ARGV' xcrun simctl addmedia "$DEVICE" apps/vibest-mobile/assets/icon.png && break; done
  date -u +"the photo is there %T"
  perl -0pi -e 's/- addMedia:\n    - plant.png\n//' trial/walk/newphoto.yaml
  sleep 10
  bash trial/phone.sh iphone app/*.app
  exit
fi

cp apps/vibest-web/public/icon-192.png "$OUT/plant.png"
mkdir -p "$HOME/.vibest/agents"
printf -- '---\ndescription: looks after the plants\nharness: pi\nprovider: local\nmodel: local-large\n---\n\nYou look after the plants of the shop.\n' > "$HOME/.vibest/agents/gardener.md"
ditto -x -k files/vibest-desktop-macos-aarch64.app.zip /Applications
codesign -dv /Applications/Vibest.app 2>&1 | grep -E 'Identifier|Signature'
defaults read /Applications/Vibest.app/Contents/Info CFBundleVersion
system_profiler SPDisplaysDataType | grep Resolution
# First as a person opens it, by its icon; then with the socket that takes the clicks and the pictures.
open /Applications/Vibest.app
sleep 15
screencapture -x "$OUT/00-opened-by-its-icon.png"
osascript -e 'tell application "Vibest" to quit' || pkill -f /Applications/Vibest.app
sleep 3
export CLIENT='rm -f $SOCKET; (cd "$OUT" && nohup /Applications/Vibest.app/Contents/MacOS/vibest-desktop --inspect-socket $SOCKET --size 1800x1000 --theme light >> "$OUT/desktop.log" 2>&1 < /dev/null &)
for _ in $(seq 100); do rune inspect wait --socket $SOCKET --idle --timeout 10 --compact > /dev/null 2>&1 && break; sleep 0.3; done'
eval "$CLIENT"
screencapture -x "$OUT/00-screen.png"
node walk.mjs 2>&1 | tee "$OUT/walk.txt"
code=${PIPESTATUS[0]}
models "after the walk"
screencapture -x "$OUT/99-screen.png"
tail -20 "$OUT/desktop.log"
exit $code
