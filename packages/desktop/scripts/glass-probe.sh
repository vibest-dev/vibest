#!/usr/bin/env bash
# Takes whole-screen pictures of Vibest.app over stripes and over a wallpaper of macOS, in light and in dark, with two
# covers of the frame.
set -uxo pipefail
mkdir -p shots
sw_vers; uname -m
system_profiler SPDisplaysDataType | head -30
find app
ditto -x -k app/*.zip app/out || true
bundle=$(find app -name 'Vibest.app' -type d | head -1)
xattr -dr com.apple.quarantine "$bundle"
python3 - <<'E'
import struct, zlib
def png(path, w, h, colour):
    raw = b"".join(b"\0" + b"".join(bytes(colour(x / w, y / h)) for x in range(w)) for y in range(h))
    c = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    open(path, "wb").write(b"\x89PNG\r\n\x1a\n" + c(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + c(b"IDAT", zlib.compress(raw)) + c(b"IEND", b""))
stripes = [(230, 40, 40), (250, 200, 30), (40, 180, 80), (40, 110, 240), (200, 60, 220)]
png("/tmp/wall.png", 1600, 1000, lambda x, y: stripes[int((x + y) * 5) % 5])
E
cat > /tmp/wall.swift <<'E'
import AppKit
for screen in NSScreen.screens {
    try NSWorkspace.shared.setDesktopImageURL(URL(fileURLWithPath: CommandLine.arguments[1]), for: screen, options: [:])
}
E
find "/System/Library/Desktop Pictures" -maxdepth 2 | head -80 | tee shots/wallpapers.txt
photo=$(find "/System/Library/Desktop Pictures" -maxdepth 1 \( -name '*.heic' -o -name '*.jpg' -o -name '*.madesktop' \) | sort |
  grep -iE 'tahoe|sequoia|sonoma|ventura|monterey|big sur|catalina|mojave' | grep -v madesktop | head -1)
photo=${photo:-$(find "/System/Library/Desktop Pictures" -maxdepth 1 \( -name '*.heic' -o -name '*.jpg' \) | sort | head -1)}
echo "photo: $photo" | tee -a shots/wallpapers.txt
fixtures=$PWD/packages/state/fixtures
program=$(basename "$(find "$bundle/Contents/MacOS" -type f | head -1)")
for wall in stripes photo; do
  case $wall in stripes) swift /tmp/wall.swift /tmp/wall.png ;; photo) swift /tmp/wall.swift "$photo" ;; esac
  sleep 6
  screencapture -x "shots/$wall-alone.png"
  for cover in 0.93 0.82; do
    for mode in light dark; do
      jq --arg mode "$mode" '.settings = { colorMode: $mode }' "$fixtures/focus.json" > "$fixtures/probe-$mode.json"
      open -n "$bundle" --env GLASS_COVER="$cover" --stderr "$PWD/shots/$wall-$cover-$mode.log" --args --fixture "$fixtures/probe-$mode.json"
      sleep 12
      screencapture -x "shots/$wall-$cover-$mode.png"
      pkill -x "$program"
      sleep 3
    done
  done
done
ls -l shots
