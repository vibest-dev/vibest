set -euo pipefail

app="$1"
out="$2"
id=dev.vibest.mobile
mkdir -p "$out"

runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.isAvailable and .platform == "iOS")] | sort_by(.version | split(".") | map(tonumber)) | last | .identifier')
type=$(xcrun simctl list runtimes -j | jq -r --arg runtime "$runtime" '[.runtimes[] | select(.identifier == $runtime) | .supportedDeviceTypes[] | select(.name | test("^iPhone 1[5-9]( Pro)?$"))] | last | .identifier')
echo "simulator: $type $runtime"
udid=$(xcrun simctl create "iPhone" "$type" "$runtime")
trap 'xcrun simctl shutdown "$udid" || true' EXIT

xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b
xcrun simctl status_bar "$udid" override --time "9:41" --batteryState charged --batteryLevel 100
xcrun simctl install "$udid" "$app"
prefs="$(xcrun simctl get_app_container "$udid" "$id" data)/Library/Preferences/$id.plist"

run=0
take() {
  run=$((run + 1))
  xcrun simctl terminate "$udid" "$id" 2>/dev/null || true
  xcrun simctl ui "$udid" appearance light
  xcrun simctl launch "$udid" "$id" -walkRoute "$2" -walkState "$1" -walkRun "$run"
  for _ in $(seq 60); do
    [ "$(plutil -extract walkReady raw "$prefs" 2>/dev/null)" = "$run" ] && break
    sleep 2
  done
  echo "$1: ready $(plutil -extract walkReady raw "$prefs" 2>/dev/null || echo never) of $run"
  sleep 3
  xcrun simctl io "$udid" screenshot "$out/$1-light.png"
  xcrun simctl ui "$udid" appearance dark
  for _ in $(seq 6); do
    sleep 8
    xcrun simctl io "$udid" screenshot "$out/$1-dark.png"
    cmp -s "$out/$1-light.png" "$out/$1-dark.png" || break
  done
}

take digits-existing /devices
take again /connect
take looking /connect
take refused /devices
take remove /devices
take removed /devices
take only-signed-out /devices
take missed /devices
take delete /devices

shasum "$out"/*.png | sort | tee "$out/sums.txt"
test "$(cut -d' ' -f1 "$out/sums.txt" | sort -u | wc -l)" -eq "$(ls "$out"/*.png | wc -l)"
