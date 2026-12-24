#!/usr/bin/env bash
# Takes whole-screen pictures of Vibest.app over a striped wallpaper, in light and in dark, with and without the system's
# material.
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
    try NSWorkspace.shared.setDesktopImageURL(URL(fileURLWithPath: "/tmp/wall.png"), for: screen, options: [:])
}
E
swift /tmp/wall.swift
sleep 5
screencapture -x shots/wall.png
fixtures=$PWD/packages/state/fixtures
shoot() {
  local name=$1 mode=$2 material=$3
  jq --arg mode "$mode" '.settings = { colorMode: $mode }' "$fixtures/focus.json" > "$fixtures/probe-$mode.json"
  open -n "$bundle" --env RUNE_SYSTEM_MATERIAL="$material" --stderr "$PWD/shots/$name.log" --args --fixture "$fixtures/probe-$mode.json"
  sleep 12
  screencapture -x "shots/$name.png"
  pkill -x "$(basename "$(ls "$bundle/Contents/MacOS" | head -1)")"
  sleep 3
}
shoot light light ""
shoot dark dark ""
shoot light-bare light off
shoot dark-bare dark off
ls -l shots
