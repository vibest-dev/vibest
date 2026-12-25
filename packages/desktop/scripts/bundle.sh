#!/usr/bin/env bash
# Makes Vibest.app and a zip of it in target/bundle: bash scripts/bundle.sh, or bash scripts/bundle.sh aarch64-apple-darwin
# for Apple silicon from an Intel Mac. "About Vibest" shows the version of vibest and the commit. The app has no developer's
# signature: macOS opens one that came with a browser only after xattr -dr com.apple.quarantine.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/rune.sh

target=${1:-$(rustc -vV | sed -n 's/^host: //p')}
rune=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
cargo install --locked --git https://github.com/anomalyco/rune --rev "$rune" --target-dir target/rune-cli rune-cli
cargo build --locked --profile release-quick --target "$target" -p vibest-desktop
rune bundle -p vibest-desktop --target "$target" --bin-path "target/$target/release-quick/vibest-desktop" \
  --out-dir target/bundle --version "$(jq -r .version ../cli/package.json)" \
  --build-version "$(git rev-parse --short=9 HEAD)"
