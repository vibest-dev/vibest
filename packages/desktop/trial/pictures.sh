#!/usr/bin/env bash
# Opens the client of clients/before and clients/after on a display of 1x and one of 2x, light and dark, and takes the
# screen; then has each draw the same page without a window. The pictures go to shots/.
set -uo pipefail
cd "$(dirname "$0")"
sw_vers; uname -m
clang -fobjc-arc -framework AppKit display.m -o display
mkdir -p shots
socket=/tmp/trial.sock
for scale in 1 2; do
  ./display $scale > shots/display-$scale.txt 2>&1 &
  display=$!
  for _ in $(seq 20); do grep -q ready shots/display-$scale.txt && break; sleep 1; done
  for which in before after; do
    client=clients/$which/vibest-desktop
    rune=clients/$which/rune
    for theme in light dark; do
      name=$which-$theme-${scale}x
      rm -f $socket
      $client --fixture text-$theme.json --inspect-socket $socket > "shots/$name.txt" 2>&1 &
      window=$!
      for _ in $(seq 60); do $rune inspect wait --socket $socket --idle --timeout 5 --compact > /dev/null 2>&1 && break; sleep 0.5; done
      for one in 0 1; do
        $rune inspect input --socket $socket --compact "$(jq -c "[.events[$one] | del(.t)]" open.json)" || echo "$name: no input"
        sleep 1
      done
      sleep 3
      screencapture -x "shots/window-$name.png" || echo "$name: no picture"
      $rune inspect tree --socket $socket > "shots/$name.tree.json"
      kill $window; wait $window 2> /dev/null
      $client --fixture text-$theme.json --script open.json --settle --scale $scale --snap "shots/drawn-$name.png" >> "shots/$name.txt" 2>&1 \
        || echo "$name: not drawn"
    done
  done
  kill $display; wait $display 2> /dev/null
  sleep 3
done
ls -l shots
