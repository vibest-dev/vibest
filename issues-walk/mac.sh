#!/bin/bash
# Walks through Issues with the program that went into the zip, in a fresh slot with only Pi and its scripted model.
set -euo pipefail
mkdir -p walk-out /tmp/tools
cp -R kit/issues-walk . && cp issues-walk/issues-world.ts acceptance/src/
APP=$PWD/packages/desktop/target/bundle/Vibest.app/Contents
PROGRAM="$APP/MacOS/$(plutil -extract CFBundleExecutable raw "$APP/Info.plist")"
export PROGRAM RECORD=1
test -x "$PROGRAM"
export PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout 2>&1 | tail -10
curl -fsSL -o /tmp/hc.tar.gz https://releases.herdr.dev/core/0.1.22/herdr-core-macos-aarch64.tar.gz
echo '90798daadefa8d126b90ef0bcdbe9c7dda9c6cfbf011a247065ab5da348f350e  /tmp/hc.tar.gz' | shasum -a 256 -c -
tar -xzf /tmp/hc.tar.gz -C /tmp/tools
ln -s /tmp/tools/herdr-core /tmp/tools/hc
npm install --prefix /tmp/tools --no-audit --no-fund @earendil-works/pi-coding-agent@1.8.0
ln -s /tmp/tools/node_modules/.bin/pi /tmp/tools/pi
python3 -m venv /tmp/probe
/tmp/probe/bin/pip install pillow imageio-ffmpeg -q
ln -s "$(/tmp/probe/bin/python3 -c 'import imageio_ffmpeg as ff; print(ff.get_ffmpeg_exe())')" /tmp/tools/ffmpeg
export PATH=/tmp/tools:$PATH
jq '[.programs[] | select(.words[0] == "gh")]' packages/desktop/features/project/scripts/issue-pull.json | sed 's/vibest/market/g' > /tmp/issues-gh.json
(nohup bun acceptance/src/issues-world.ts > walk-out/world.txt 2>&1 < /dev/null &)
for _ in $(seq 900); do grep -q "WORLD DONE\|error:" walk-out/world.txt && break; sleep 0.5; done
cat walk-out/world.txt
grep -q "WORLD DONE" walk-out/world.txt
/tmp/probe/bin/python3 -u issues-walk/walk.py 2>&1 | tee walk-out/walk.txt
cp /tmp/dg/issues/work/shots/*.{png,mp4} walk-out/
cp /tmp/issues-client.log walk-out/client.txt
grep -q "WALK DONE" walk-out/walk.txt && ! grep -qE "^FAIL|Traceback" walk-out/walk.txt
