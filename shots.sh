#!/usr/bin/env bash
# shots.sh iphone|android: every page of the request on every device, light and dark, into pictures/<device>-<theme>/.
set -uo pipefail
kit=$(cd "$(dirname "$0")" && pwd)
list() { jq -r ".$1[]" "$REQUEST"; }

flows=$RUNNER_TEMP/flows
own=apps/vibest-mobile/shots
[ -d "$own" ] || own=$kit/flows
cp -R "$own" "$flows"
jq -r '.flows // {} | keys[]' "$REQUEST" | while read -r name; do
  jq -r --arg name "$name" '.flows[$name]' "$REQUEST" > "$flows/$(basename "$name")"
done
files=()
for page in $(list pages); do files+=("$flows/$page.yaml"); done
if [ ${#files[@]} -eq 0 ]; then
  while read -r file; do files+=("$file"); done < <(find "$flows" -maxdepth 1 -name '*.yaml' | sort)
fi

# "text": "large" in the request: the reader has set larger text in the phone.
large=$(jq -r '.text // empty' "$REQUEST")
failed=0
shoot() {
  local id=$1 where=$2-$3
  mkdir -p "pictures/$where" "maestro/$where"
  maestro --device "$id" test --test-output-dir "maestro/$where" "${files[@]}" || failed=1
  find "maestro/$where" -name '*.png' -exec cp {} "pictures/$where/" \;
}

if [ "$1" = iphone ]; then
  for device in $(list devices | grep '^iphone'); do
    id=$(xcrun simctl list devices -j | jq -r --arg name "$device" '[.devices[][] | select(.name == $name)][0].udid')
    xcrun simctl bootstatus "$id" -b
    xcrun simctl status_bar "$id" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4
    xcrun simctl spawn "$id" defaults write com.apple.launchservices.schemeapproval \
      'com.apple.CoreSimulator.CoreSimulatorBridge-->vibest' dev.vibest.mobile
    xcrun simctl install "$id" app/vibest.app
    [ -z "$large" ] || xcrun simctl ui "$id" content_size extra-extra-extra-large
    for theme in $(list themes); do
      xcrun simctl ui "$id" appearance "$theme"
      shoot "$id" "$device" "$theme"
    done
    xcrun simctl shutdown "$id"
  done
else
  adb install -r app/vibest.apk
  adb shell settings put global sysui_demo_allowed 1
  [ -z "$large" ] || adb shell settings put system font_scale 1.3
  for device in $(list devices | grep '^android'); do
    case "$device" in
      android-small) adb shell wm size 720x1280; adb shell wm density 320 ;;
      *) adb shell wm size 1080x2400; adb shell wm density 420 ;;
    esac
    for theme in $(list themes); do
      adb shell cmd uimode night "$([ "$theme" = dark ] && echo yes || echo no)"
      adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0941 > /dev/null
      shoot "$(adb get-serialno)" "$device" "$theme"
    done
  done
fi
find pictures -name '*.png' | sort
exit $failed
