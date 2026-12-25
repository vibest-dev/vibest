#!/bin/bash
set -euo pipefail
mkdir -p walk-out /tmp/earlier/bin
export PATH="/tmp/earlier/bin:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$PATH"
cd packages/desktop
bash scripts/rune.sh
cargo fmt --check
cargo build --locked -p vibest-desktop
packages=(-p vibest-api -p vibest-state -p vibest-client -p vibest-feature-finder -p vibest-feature-project -p vibest-feature-chat -p vibest-feature-panes -p vibest-desktop)
cargo test --locked "${packages[@]}" >../../walk-out/test.log 2>&1 || tail -50 ../../walk-out/test.log
cargo clippy --locked --all-targets --no-deps "${packages[@]}" -- -D warnings >../../walk-out/clippy.log 2>&1 || tail -50 ../../walk-out/clippy.log
bash scripts/play.sh features/project/scripts/agent-ended*.json features/finder/scripts/go-to*.json features/chat/scripts/*.json >../../walk-out/play.log 2>&1 || tail -30 ../../walk-out/play.log
cp captures/*.png captures/*.tree.json ../../walk-out/ || true
rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
cargo install --locked --debug --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
cd ../..
pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout
curl -fsSL -o /tmp/earlier/core.tgz https://releases.herdr.dev/core/0.1.22/herdr-core-macos-aarch64.tar.gz
echo '90798daadefa8d126b90ef0bcdbe9c7dda9c6cfbf011a247065ab5da348f350e  /tmp/earlier/core.tgz' | shasum -a 256 -c -
tar -xzf /tmp/earlier/core.tgz -C /tmp/earlier/bin
ln -s /tmp/earlier/bin/herdr-core /tmp/earlier/bin/hc
npm install --no-audit --no-fund --prefix /tmp/earlier @earendil-works/pi-coding-agent@1.8.0
export PATH="/tmp/earlier/node_modules/.bin:$HOME/.cargo/bin:$PATH"
if ! bun walk.ts; then echo fail > walk-out/error.txt; fi
if [ -d walk-out/frames ]; then
  if ! command -v ffmpeg; then npm install --no-audit --no-fund --prefix /tmp/earlier @ffmpeg-installer/darwin-arm64; export PATH="/tmp/earlier/node_modules/@ffmpeg-installer/darwin-arm64:$PATH"; fi
  ffmpeg -loglevel error -framerate 2 -pattern_type glob -i 'walk-out/frames/*.png' -vf 'scale=trunc(iw/2)*2:trunc(ih/2)*2' -pix_fmt yuv420p -c:v libx264 -crf 18 -movflags faststart walk-out/walk.mp4
fi
