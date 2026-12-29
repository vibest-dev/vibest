#!/usr/bin/env bash
# For the disposable Linux render worker only. Run from the repository root.
set -euo pipefail
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]]
test -f film/index.html
test ! -e flip.mp4
root=$PWD
tools=$(mktemp -d)
export HYPERFRAMES_NO_TELEMETRY=1 DO_NOT_TRACK=1 PUPPETEER_SKIP_DOWNLOAD=true PRODUCER_FFMPEG_THREADS=3
export npm_config_audit=false npm_config_fund=false
cd "$tools"
npm install --no-save node@24 hyperframes@0.10.56 @sparticuz/chromium@141 @ffprobe-installer/linux-x64
export PATH="$tools/node_modules/.bin:$tools:$PATH"
node --version
if ! command -v ffmpeg >/dev/null; then
  python3 -m pip install --target "$tools/codec" imageio-ffmpeg==0.6.0
  ln -s "$tools"/codec/imageio_ffmpeg/binaries/ffmpeg-linux-x86_64-* "$tools/ffmpeg"
fi
if ! command -v ffprobe >/dev/null; then ln -s "$tools/node_modules/@ffprobe-installer/linux-x64/ffprobe" "$tools/ffprobe"; fi
if command -v google-chrome >/dev/null; then
  PUPPETEER_EXECUTABLE_PATH=$(command -v google-chrome)
else
  PUPPETEER_EXECUTABLE_PATH=$(node --input-type=module -e 'import chromium from "@sparticuz/chromium";console.log(await chromium.executablePath())')
fi
export PUPPETEER_EXECUTABLE_PATH
cd "$root"
hyperframes check film --json > "$tools/check.json" || { tail -c 2600 "$tools/check.json"; exit 1; }
hyperframes render film --output "$root/flip.mp4" --fps 60 --workers 2 --quality delivery > "$tools/render.log" 2>&1 || { tail -c 3500 "$tools/render.log"; exit 1; }
tail -c 800 "$tools/render.log"
ffprobe -v error -show_entries stream=codec_name,pix_fmt,width,height,nb_frames,r_frame_rate,duration -of json flip.mp4
ffmpeg -v error -xerror -i flip.mp4 -f null -
ffmpeg -v error -i flip.mp4 -vf "select='eq(n,0)+eq(n,30)+eq(n,96)+eq(n,120)+eq(n,180)+eq(n,300)+eq(n,387)+eq(n,390)+eq(n,420)+eq(n,540)+eq(n,597)+eq(n,660)',scale=360:360,tile=4x3:padding=4:color=0xaaa9a1" -frames:v 1 "$root/contact-sheet.png"
sha256sum flip.mp4
