#!/usr/bin/env bash
# The part that does not wait for the repository: Maestro, and simulators that start while the app is built.
set -euo pipefail
version=2.14.0 sha=8ec4d45b57d8fe1cabac5063fba93fe8badd1b0768a01918be2c192b28b96500
curl -fsSL -o "$RUNNER_TEMP/maestro.zip" "https://github.com/mobile-dev-inc/maestro/releases/download/cli-$version/maestro.zip"
echo "$sha  $RUNNER_TEMP/maestro.zip" | shasum -a 256 -c -
unzip -q "$RUNNER_TEMP/maestro.zip" -d "$RUNNER_TEMP/maestro-cli"
echo "$RUNNER_TEMP/maestro-cli/maestro/bin" >> "$GITHUB_PATH"

if [ "$RUNNER_OS" = Linux ]; then
  echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm.rules
  sudo udevadm control --reload-rules
  sudo udevadm trigger --name-match=kvm
  exit 0
fi

runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform == "iOS" and .isAvailable)] | max_by(.version | split(".") | map(tonumber)) | .identifier')
for device in $(jq -r '.devices[] | select(startswith("ip"))' "$REQUEST"); do
  case "$device" in
    iphone-small) type="iPhone SE (3rd generation)" ;;
    iphone-large) type="iPhone 17 Pro Max" ;;
    ipad-large) type=$(xcrun simctl list devicetypes -j | jq -r '[.devicetypes[].name | select(test("^iPad (Pro|Air) 13"))] | first') ;;
    ipad) type=$(xcrun simctl list devicetypes -j | jq -r '[.devicetypes[].name | select(test("^iPad (Pro|Air) 11"))] | first') ;;
    *) type="iPhone 17" ;;
  esac
  udid=$(xcrun simctl create "$device" "$type" "$runtime")
  # One at a time, shots.sh starts the next: a cloud Mac runs out of processes with three.
  [ -n "${first:-}" ] || xcrun simctl boot "$udid"
  first=$udid
done
xcrun simctl list devices booted