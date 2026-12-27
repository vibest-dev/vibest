#!/usr/bin/env bash
# Opens the display and walks: bash walk/walk.sh "python3 walk.py", or "bun real.ts", with the zip of Vibest.app in app/.
set -euo pipefail
sw_vers; uname -m
ditto -x -k app/*.zip app/out
xattr -dr com.apple.quarantine app/out 2> /dev/null || true
[ ! -d earlier ] || for one in 19507fed5 cae2ac41f; do ditto -x -k earlier/$one/*.zip earlier/out/$one; done
cd walk
mkdir -p out
# The film of macOS 15 is made of pictures.
[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 26 ] || command -v ffmpeg > /dev/null || brew install --quiet ffmpeg > /dev/null
clang -fobjc-arc -framework AppKit display.m -o display
swiftc -O -swift-version 5 hand.swift -o hand
./hand rights
./display 2 > out/display.txt 2>&1 &
display=$!
trap 'kill $display' EXIT
for _ in $(seq 30); do grep -q ready out/display.txt && break; sleep 1; done
cat out/display.txt
$1 "$PWD/../app/out/Vibest.app"
