#!/usr/bin/env bash
# phone.sh android|iphone <app>: walks through the phone app against the vibestd that world.sh started, with the flows in
# trial/walk, in their order. Pictures go to $OUT/<system>.
set -uo pipefail
system=$1 app=$2
here=$(cd "$(dirname "$0")" && pwd)
url=$(jq -r .url "$OUT/server.json") port=$(jq -r .port "$OUT/server.json") token=$(jq -r .token "$OUT/server.json")
mkdir -p "$OUT/$system" "$OUT/maestro"

if [ "$system" = android ]; then
  adb install -r "$app"
  adb reverse "tcp:$port" "tcp:$port"
  device=$(adb get-serialno)
else
  device=${DEVICE:?the udid of a booted simulator}
  xcrun simctl install "$device" "$app"
fi
failed=0
maestro --device "$device" test --test-output-dir "$OUT/maestro" -e URL="$url" -e TOKEN="$token" "$here/walk" || failed=1
find "$OUT/maestro" -name '*.png' -exec cp {} "$OUT/$system/" \;
exit $failed
