#!/bin/bash
# Exercise the same binary that went into the zip, in a fresh slot with only Pi and its scripted model.
set -euo pipefail
mkdir -p walk-out /tmp/tools
cp -R kit/mac-walk .
export REPO=$PWD PROGRAM="$PWD/packages/desktop/target/bundle/Vibest.app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw packages/desktop/target/bundle/Vibest.app/Contents/Info.plist)"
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
export PATH=/tmp/probe/bin:/tmp/tools:$PATH
ffmpeg -version
cp mac-walk/blink.py /tmp/blink.py
set +e
for step in world trial agents projects looks old; do
  echo "== $step"
  bash mac-walk/walk.sh $step
  cp /tmp/split-client.log walk-out/client-$step.log 2> /dev/null
  cp /tmp/dg/split/work/vibest/desktop/state.json walk-out/state-$step.json 2> /dev/null
done 2>&1 | tee walk-out/walk.txt
rune inspect tree --socket /tmp/split.sock --compact > walk-out/tree-at-the-end.json
cp /tmp/dg/split/work/shots/*.{png,mp4,json} walk-out/
bash mac-walk/walk.sh away
! grep -qE "^FAIL|^rune input|Traceback|[1-9][0-9]* failed" walk-out/walk.txt && [ "$(grep -c "DONE" walk-out/walk.txt)" = 8 ]
