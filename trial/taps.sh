#!/usr/bin/env bash
# taps.sh <out>: how often the first tap does nothing, in the app and in the Settings of the simulator, on a busy Mac. The
# links are made up.
set -uo pipefail
out=$1; mkdir -p "$out"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DRIVER_STARTUP_TIMEOUT=600000
device=$(xcrun simctl list devices -j | jq -r '[.devices[][] | select(.name == "iphone")][-1].udid')
xcrun simctl bootstatus "$device" -b
xcrun simctl spawn "$device" defaults write com.apple.launchservices.schemeapproval \
  'com.apple.CoreSimulator.CoreSimulatorBridge-->vibest' dev.vibest.mobile
xcrun simctl install "$device" app/vibest.app
for _ in 1 2; do yes > /dev/null & done
flow() {
  local name=$1; shift
  maestro --device "$device" test --test-output-dir "$out" "$@" "trial/walk/$name.yaml" > "$out/last.txt" 2>&1 ||
    { echo "$name $* broke"; tail -12 "$out/last.txt"; }
}
lost() { echo "$(date -u +%T) $1: $(find "$out" -name "lost-$1-*.png" | wc -l | tr -d ' ') of $2 first taps lost, $(find "$out" -name "twice-$1-*.png" | wc -l | tr -d ' ') second ones"; }
flow tap-loop
lost idle 15; lost back 15
for n in $(seq 8); do flow tap-new -e "N=session-$n"; done; lost session 8
for n in $(seq 8); do flow tap-settings -e "N=settings-$n"; done; lost settings 8
for n in $(seq 8); do
  key=$(printf '%s' "key $n" | shasum -a 256 | cut -c1-64) secret=$(printf '%s' "secret $n" | shasum -a 256 | cut -c1-32)
  xcrun simctl openurl "$device" "vibest://connect?link=$key.$secret.https%3A%2F%2Fuse1-1.relay.n0.iroh.link.%2F"
  flow tap-connect -e "N=connect-$n"
done
lost connect 8
find "$out" -name 'lost-*.png' -o -name 'twice-*.png' | sort
