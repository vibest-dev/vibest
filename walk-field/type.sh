set -uo pipefail
out=$PWD/out
mkdir -p "$out"
cp -R apps/vibest-mobile/shots/common walk-field/flows/common
phone=$(xcrun simctl list devices -j | jq -r '[.devices[][] | select(.name == "iphone")][0].udid')
xcrun simctl bootstatus "$phone" -b | tail -1
xcrun simctl spawn "$phone" defaults write com.apple.launchservices.schemeapproval 'com.apple.CoreSimulator.CoreSimulatorBridge-->vibest' dev.vibest.mobile
flow() {
  maestro --device "$phone" test --test-output-dir "$out/$1" "walk-field/flows/$2.yaml" > "$out/$1.txt" 2>&1
  echo "$1: $?"
  grep -nE "Assert that .*(WARNED|FAILED|COMPLETED)|FAILED" "$out/$1.txt" | cut -c1-200
  data=$(xcrun simctl get_app_container "$phone" dev.vibest.mobile data)
  cat "$data/Documents/typing.txt" >> "$out/typing.jsonl" 2>/dev/null && echo >> "$out/typing.jsonl"
}
use() { xcrun simctl terminate "$phone" dev.vibest.mobile 2>/dev/null; xcrun simctl install "$phone" "$(ls -d app/$1/*.app)"; }
use new
flow warm-up fields
flow busy busy
pids=()
for n in 1 2 3 4 5 6; do yes > /dev/null & pids+=($!); done
flow idle-loaded idle-loaded
flow busy-loaded busy-loaded
kill "${pids[@]}"
jq -rs 'group_by([.kind,.busy,.step])[] | "\(.[0].kind) busy=\(.[0].busy) \(.[0].step): \(map(select(.ok)) | length) of \(length)"' "$out/typing.jsonl"
jq -r 'select(.ok | not) | "\(.kind) \(.busy) \(.step): \(.text)"' "$out/typing.jsonl"
rm -rf "$out"/*/*/xctest_runner*
exit 0
