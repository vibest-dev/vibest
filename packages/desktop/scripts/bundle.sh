#!/usr/bin/env bash
# Makes Vibest.app and a zip of it in target/bundle: bash scripts/bundle.sh [--published] [target], for example
# aarch64-apple-darwin for Apple silicon from an Intel Mac. With --published the developer tools (--scene, --playground,
# --fixture, --script, --inspect-socket and stories) are left out. "About Vibest" shows the version of vibest and the
# commit. The app has no developer's signature: macOS opens one that came with a browser only after
# xattr -dr com.apple.quarantine.
set -euo pipefail
cd "$(dirname "$0")/.."

published=
target=
while [ $# -gt 0 ]; do
  case "$1" in
    --published) published=1 ;;
    -*) echo "usage: bash scripts/bundle.sh [--published] [target]" >&2; exit 2 ;;
    *)
      [ -z "$target" ] || { echo "usage: bash scripts/bundle.sh [--published] [target]" >&2; exit 2; }
      target=$1
      ;;
  esac
  shift
done
target=${target:-$(rustc -vV | sed -n 's/^host: //p')}
rune=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
cargo install --locked --git https://github.com/anomalyco/rune --rev "$rune" --target-dir target/rune-cli rune-cli
cargo build --locked --release ${published:+--no-default-features} --target "$target" -p vibest-desktop
rune bundle -p vibest-desktop --target "$target" --bin-path "target/$target/release/vibest-desktop" \
  --out-dir target/bundle --version "$(jq -r .version ../cli/package.json)" \
  --build-version "$(git rev-parse --short=9 HEAD)"
