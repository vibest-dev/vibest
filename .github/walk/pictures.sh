set -euo pipefail

before_app="$1"
after_app="$2"
out="$3"
id=dev.vibest.mobile
mkdir -p "$out/before" "$out/after"

runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.isAvailable and .platform == "iOS")] | sort_by(.version | split(".") | map(tonumber)) | last | .identifier')
type=$(xcrun simctl list runtimes -j | jq -r --arg runtime "$runtime" '[.runtimes[] | select(.identifier == $runtime) | .supportedDeviceTypes[] | select(.name | test("^iPhone 1[5-9]( Pro)?$"))] | last | .identifier')
echo "simulator: $type $runtime"
udid=$(xcrun simctl create "iPhone" "$type" "$runtime")
trap 'xcrun simctl shutdown "$udid" || true' EXIT

xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b
xcrun simctl status_bar "$udid" override --time "9:41" --batteryState charged --batteryLevel 100

run=0
take_screen() {
  variant="$1"
  screen="$2"
  run=$((run + 1))
  xcrun simctl terminate "$udid" "$id" 2>/dev/null || true
  xcrun simctl ui "$udid" appearance light
  xcrun simctl launch "$udid" "$id" -walkState "$screen" -walkRun "$run"
  for _ in $(seq 60); do
    [ "$(plutil -extract walkReady raw "$prefs" 2>/dev/null)" = "$run" ] && break
    sleep 2
  done
  echo "$variant/$screen: ready $(plutil -extract walkReady raw "$prefs" 2>/dev/null || echo never) of $run"
  sleep 3
  xcrun simctl io "$udid" screenshot "$out/$variant/$screen-light.png"
  xcrun simctl ui "$udid" appearance dark
  for _ in $(seq 6); do
    sleep 8
    xcrun simctl io "$udid" screenshot "$out/$variant/$screen-dark.png"
    cmp -s "$out/$variant/$screen-light.png" "$out/$variant/$screen-dark.png" || break
  done
}

take_variant() {
  variant="$1"
  app="$2"
  xcrun simctl terminate "$udid" "$id" 2>/dev/null || true
  xcrun simctl uninstall "$udid" "$id" 2>/dev/null || true
  xcrun simctl install "$udid" "$app"
  prefs="$(xcrun simctl get_app_container "$udid" "$id" data)/Library/Preferences/$id.plist"
  take_screen "$variant" projects
  take_screen "$variant" project
  take_screen "$variant" ask
}

take_variant before "$before_app"
take_variant after "$after_app"

shasum "$out"/before/*.png "$out"/after/*.png | sort | tee "$out/sums.txt"
test "$(cut -d' ' -f1 "$out/sums.txt" | sort -u | wc -l)" -eq 12
