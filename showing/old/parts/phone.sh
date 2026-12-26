#!/bin/sh
# Opens the phone app of the set in an iPhone simulator that lives in this folder.
set -eu
trial=$(cd "$(dirname "$0")/.." && pwd -P)
devices="$trial/data/simulators"
sim() { xcrun simctl --set "$devices" "$@"; }
mkdir -p "$devices"

device=$(cat "$devices/phone.id" 2>/dev/null || true)
if [ -z "$device" ]; then
  device=$(sim create "Vibest Trial" "iPhone 17" 2> /dev/null)
  echo "$device" > "$devices/phone.id"
fi
echo "Starting an iPhone simulator, up to two minutes the first time ..."
sim boot "$device" 2>/dev/null || true
if ! pgrep -f "Simulator.*$devices" > /dev/null; then
  open -n -a Simulator --args -DeviceSetPath "$devices" -CurrentDeviceUDID "$device"
fi
sim bootstatus "$device" -b > /dev/null
sim listapps "$device" | grep -q dev.vibest.mobile || sim install "$device" "$trial/phone/Vibest.app"
sim launch "$device" dev.vibest.mobile > /dev/null
echo "The phone app is open. This window can be closed. To end it all: Stop.command"
