#!/usr/bin/env bash
# Makes Vibest.app and a zip of it in target/bundle: bash scripts/bundle.sh [--published] [--vibest <dir>] [target], for
# example aarch64-apple-darwin for Apple silicon from an Intel Mac. With --published the developer tools (--scene,
# --playground, --fixture, --script, --inspect-socket and stories) are left out, and the bundled CLI must match this
# commit's version in packages/cli/package.json (no fallback to releases/latest and no foreign version from --vibest).
# Bundles the matching CLI release (vibest-darwin-arm64.tar.gz, SHA256SUMS, install.sh of this commit and version)
# inside Contents/Resources/vibest: taken from --vibest <dir> when given, else downloaded from GitHub release
# v<version> (trial builds without --published fall back to releases/latest while v<version> is not yet published).
# "About Vibest" shows the version of vibest and the commit. The app has no developer's signature: macOS opens one that
# came with a browser only after xattr -dr com.apple.quarantine.
set -euo pipefail

published=
vibest_dir=
target=
while [ $# -gt 0 ]; do
  case "$1" in
    --published) published=1 ;;
    --vibest)
      [ $# -ge 2 ] || { echo "usage: bash scripts/bundle.sh [--published] [--vibest <dir>] [target]" >&2; exit 2; }
      vibest_dir=$2
      shift
      ;;
    -*) echo "usage: bash scripts/bundle.sh [--published] [--vibest <dir>] [target]" >&2; exit 2 ;;
    *)
      [ -z "$target" ] || { echo "usage: bash scripts/bundle.sh [--published] [--vibest <dir>] [target]" >&2; exit 2; }
      target=$1
      ;;
  esac
  shift
done
if [ -n "$vibest_dir" ]; then
  vibest_dir=$(cd "$vibest_dir" && pwd)
fi

cd "$(dirname "$0")/.."
target=${target:-$(rustc -vV | sed -n 's/^host: //p')}
version=$(jq -r .version ../cli/package.json)

case "$target" in
  aarch64-apple-darwin) archive=vibest-darwin-arm64.tar.gz ;;
  x86_64-apple-darwin) archive=vibest-darwin-x64.tar.gz ;;
  *) archive= ;;
esac

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{ print tolower($1) }'
  else
    shasum -a 256 "$1" | awk '{ print tolower($1) }'
  fi
}

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
resource_args=()

if [ -n "$archive" ]; then
  mkdir -p "$stage/vibest"
  bundled_version=$version
  if [ -n "$vibest_dir" ]; then
    cp "$vibest_dir/$archive" "$stage/vibest/$archive"
    actual=$(sha256_of "$stage/vibest/$archive")
    if [ -f "$vibest_dir/SHA256SUMS" ]; then
      expected=$(awk -v f="$archive" '$2 == f || $2 == "*" f { print tolower($1); exit }' "$vibest_dir/SHA256SUMS")
      [ -n "$expected" ] || { echo "bundle.sh: $vibest_dir/SHA256SUMS lists no SHA-256 for $archive" >&2; exit 1; }
      [ "$actual" = "$expected" ] || { echo "bundle.sh: checksum mismatch for $archive" >&2; exit 1; }
    fi
    printf '%s  %s\n' "$actual" "$archive" > "$stage/vibest/SHA256SUMS"
    if [ -f "$vibest_dir/version" ]; then
      bundled_version=$(tr -d '[:space:]' < "$vibest_dir/version")
      if [ -n "$published" ] && [ "$bundled_version" != "$version" ]; then
        echo "bundle.sh: --published requires bundled CLI version $version (commit version), got $bundled_version" >&2
        exit 1
      fi
    elif [ -n "$published" ]; then
      echo "bundle.sh: --published with --vibest requires $vibest_dir/version matching commit version $version" >&2
      exit 1
    fi
  else
    release_url="https://github.com/vibest-dev/vibest/releases/download/v$version"
    if ! curl -fsSL "$release_url/SHA256SUMS" -o "$stage/SHA256SUMS.all" 2>/dev/null; then
      if [ -n "$published" ]; then
        echo "bundle.sh: --published requires published CLI release v$version ($release_url/SHA256SUMS was not found)" >&2
        exit 1
      fi
      bundled_version=$(curl -fsSL "https://github.com/vibest-dev/vibest/releases/latest/download/version" | tr -d '[:space:]')
      [ -n "$bundled_version" ] || { echo "bundle.sh: neither v$version nor releases/latest has a published CLI release" >&2; exit 1; }
      echo "bundle.sh: v$version is not published yet; bundling latest CLI release v$bundled_version" >&2
      release_url="https://github.com/vibest-dev/vibest/releases/download/v$bundled_version"
      curl -fsSL "$release_url/SHA256SUMS" -o "$stage/SHA256SUMS.all"
    fi
    expected=$(awk -v f="$archive" '$2 == f || $2 == "*" f { print tolower($1); exit }' "$stage/SHA256SUMS.all")
    [ -n "$expected" ] || { echo "bundle.sh: $release_url/SHA256SUMS lists no SHA-256 for $archive" >&2; exit 1; }
    curl -fsSL "$release_url/$archive" -o "$stage/vibest/$archive"
    actual=$(sha256_of "$stage/vibest/$archive")
    [ "$actual" = "$expected" ] || { echo "bundle.sh: checksum mismatch for $archive" >&2; exit 1; }
    printf '%s  %s\n' "$actual" "$archive" > "$stage/vibest/SHA256SUMS"
  fi
  cp ../cli/install.sh "$stage/vibest/install.sh"
  printf '%s\n' "$bundled_version" > "$stage/vibest/version"
  resource_args=(--resource "$stage/vibest:vibest")
fi

rune=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
cargo install --locked --git https://github.com/anomalyco/rune --rev "$rune" --target-dir target/rune-cli rune-cli
cargo build --locked --release ${published:+--no-default-features} --target "$target" -p vibest-desktop
rune bundle -p vibest-desktop --target "$target" --bin-path "target/$target/release/vibest-desktop" \
  --out-dir target/bundle --version "$version" \
  --build-version "$(git rev-parse --short=9 HEAD)" \
  --format app \
  ${resource_args[@]+"${resource_args[@]}"}

bash scripts/patch-info-plist.sh target/bundle/Vibest.app/Contents/Info.plist
codesign --force --sign - target/bundle/Vibest.app
codesign --verify --deep --strict target/bundle/Vibest.app

case "$target" in
  aarch64-apple-darwin) arch=arm64 ;;
  x86_64-apple-darwin) arch=x64 ;;
  *) arch=$(uname -m) ;;
esac
rm -f target/bundle/*.zip
ditto -c -k --sequesterRsrc --keepParent target/bundle/Vibest.app "target/bundle/vibest-macos-${arch}.app.zip"
