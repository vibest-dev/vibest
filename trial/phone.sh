#!/usr/bin/env bash
# phone.sh android|iphone <app>: walks through the phone app against the vibestd that world.sh started: signs in with a
# link, then does with the agent of each program in $WHO what a person does ($ACTS, the flows in trial/walk). Pictures go to
# $OUT/<system>, what Maestro kept of it to $OUT/maestro. An act that fails does not stop the next; without a sign-in there
# is no walk.
set -uo pipefail
system=$1 app=$2
here=$(cd "$(dirname "$0")" && pwd)
port=$(jq -r .port "$OUT/server.json")
flows="$(mktemp -d)/walk"
mkdir -p "$OUT/$system" "$OUT/maestro"
cp -R "$here/walk" "$flows"
cp "$here/../apps/vibest-mobile/assets/icon.png" "$flows/plant.png"
read -ra who <<< "${WHO:-claude pi opencode grok agy}"

# Counts what the app and vibestd send each other.
node "$here/count.mjs" 8932 "$port" "$OUT/line.jsonl" > "$OUT/line.txt" 2>&1 &
line=$!

if [ "$system" = android ]; then
  adb install -r "$app"
  adb reverse tcp:8932 tcp:8932
  device=$(adb get-serialno)
  # The first start on a machine that is still busy takes longer than Android waits ("Vibest isn't responding").
  adb shell am start -W -n dev.vibest.mobile/.MainActivity
  sleep 30
  adb shell am force-stop dev.vibest.mobile
  printf '# Delivery\n\nOn Tuesdays, before noon.\n' > "$flows/delivery.md"
  adb push "$flows/delivery.md" /sdcard/Download/delivery.md
  adb shell content call --uri content://media/ --method scan_volume --arg external_primary
else
  device=${DEVICE:?the udid of a booted simulator}
  xcrun simctl install "$device" "$app"
fi

acts_of() {
  case $1 in
    claude) echo read look work thought everything news stop queue steer photo model commands edit permission question newphoto plan ;;
    pi) echo read look work thought everything news stop queue steer photo model commands edit question form new newphoto ;;
    # vibest starts all but Claude Code and Pi with their automatic approval, and Pi has none: only Claude Code asks.
    opencode) echo read look work thought everything news stop queue steer photo model commands edit question ;;
    # These two tell vibest neither their models nor their commands: the chat has no list of either.
    agy) echo read look work thought everything news stop queue steer photo edit question ;;
    grok) echo read look work thought everything news stop queue steer photo helper question ;;
  esac
}
names() { case $1 in claude) echo "Claude Code" ;; pi) echo Pi ;; opencode) echo OpenCode ;; grok) echo "Grok Build" ;; agy) echo Antigravity ;; esac; }
order=()
for each in "${who[@]}"; do
  chat=$(jq -r --arg harness "$each" '[.data[] | select(.harness == $harness)][0] | "vibest://agent/\(.environmentId)/\(.projectId)/\(.sessionId)"' "$OUT/sessions.json")
  model=".*[Ll]ocal[ -][Ll]arge"
  if [ "$each" = claude ]; then model=".*Sonnet.*"; fi
  for act in ${ACTS:-$(acts_of "$each")}; do
    [ "$act" != empty ] || chat=$EMPTY
    printf 'appId: dev.vibest.mobile\n---\n- runFlow:\n    file: %s.yaml\n    env:\n      WHO: %s\n      NAME: %s\n      CHAT: %s\n      MODEL: "%s"\n' \
      "$act" "$each" "$(names "$each")" "$chat" "$model" > "$flows/$each-$act.yaml"
    order+=("$each-$act")
  done
done
order+=(pages)
{
  printf 'flows:\n'
  printf -- '  - %s.yaml\n' "${order[@]}"
  printf 'executionOrder:\n  continueOnFailure: true\n  flowsOrder:\n'
  printf -- '    - %s\n' "${order[@]}"
} > "$flows/config.yaml"

# What the programs show in their terminals meanwhile, with the state vibest gives them.
( cd "${PROJECT:-$HOME/shop}" && while sleep 20; do
    date -u +"== %T"
    vibest ls | jq -c '.data[] | [.harness, .state, .needs, .execution.outcome]'
    vibest ls | jq -r '.data[].sessionId' | while read -r id; do vibest read "$id" | tail -30; done
  done ) > "$OUT/terminals.txt" 2>&1 &
watch=$!
trap 'kill "$watch" "$line"' EXIT

failed=0
walk() { maestro --device "$device" test --test-output-dir "$OUT/maestro" "$1" || failed=1; }
# A Mac of GitHub takes minutes until Maestro's own app runs in the simulator, and the first walks may fail with it.
export MAESTRO_DRIVER_STARTUP_TIMEOUT=600000
for _ in 1 2 3; do
  failed=0
  walk "$flows/connect.yaml"
  [ $failed = 1 ] || break
done
[ $failed = 1 ] || walk "$flows"
find "$OUT/maestro" -name '*.png' | while read -r picture; do
  name=$(basename "$picture")
  case $name in step-*) name="failed-$(basename "$(dirname "$(dirname "$picture")")")-$name" ;; esac
  cp "$picture" "$OUT/$system/$name"
done
find "$PWD" "$flows" "$OUT/maestro" -name '*-film.mp4' -exec cp {} "$OUT/$system/" \; 2> /dev/null
exit $failed
