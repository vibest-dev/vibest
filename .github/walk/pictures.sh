set -euo pipefail

before_app="$1"
out="$2"
id=dev.vibest.mobile
mkdir -p "$out/before"

runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.isAvailable and .platform == "iOS")] | sort_by(.version | split(".") | map(tonumber)) | last | .identifier')
type=$(xcrun simctl list runtimes -j | jq -r --arg runtime "$runtime" '[.runtimes[] | select(.identifier == $runtime) | .supportedDeviceTypes[] | select(.name | test("^iPhone 1[5-9]( Pro)?$"))] | last | .identifier')
echo "simulator: $type $runtime"
udid=$(xcrun simctl create "iPhone" "$type" "$runtime")
trap 'xcrun simctl shutdown "$udid" || true' EXIT

xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b
xcrun simctl status_bar "$udid" override --time "9:41" --batteryState charged --batteryLevel 100
xcrun simctl ui "$udid" appearance light
sleep 2

xcrun simctl install "$udid" "$before_app"
prefs="$(xcrun simctl get_app_container "$udid" "$id" data)/Library/Preferences/$id.plist"
xcrun simctl launch "$udid" "$id" -walkState project -walkRun 1
for _ in $(seq 60); do
  [ "$(plutil -extract walkReady raw "$prefs" 2>/dev/null)" = "1" ] && break
  sleep 2
done
echo "before/project: ready $(plutil -extract walkReady raw "$prefs" 2>/dev/null || echo never) of 1"

for _ in $(seq 6); do
  sleep 6
  xcrun simctl io "$udid" screenshot "$out/before/project-light.png"
  bytes=$(stat -f%z "$out/before/project-light.png")
  echo "before/project-light.png: ${bytes} bytes"
  [ "$bytes" -gt 120000 ] && break
done

bytes=$(stat -f%z "$out/before/project-light.png")
test "$bytes" -gt 120000
shasum "$out/before/project-light.png" | tee "$out/sums.txt"
