set -euo pipefail
mkdir walk-out
export WALK=$(mktemp -d /tmp/vb-upgrade.XXXXXX)
archive=vibest-$TARGET.tar.gz
mkdir -p "$WALK/old" "$WALK/broken" "$WALK/new" "$HOME/.local/bin"
case "$RUNNER_OS-$RUNNER_ARCH" in
  Linux-X64) platform=linux-x86_64; sum=3054ec3992ce80c5715d721caa9dcefa6056721d15dc113f4750afce763ba5df ;;
  macOS-ARM64) platform=macos-aarch64; sum=90798daadefa8d126b90ef0bcdbe9c7dda9c6cfbf011a247065ab5da348f350e ;;
  macOS-X64) platform=macos-x86_64; sum=35144041969e870ddb4edcd2fd08fd26dfe5cee7d18e6b48adb276f90a48aa19 ;;
  *) exit 1;;
esac
# Only the two programs used in the walk. A new home on a disposable runner, no provider login.
curl --retry 3 -fsSL "https://releases.herdr.dev/core/0.1.22/herdr-core-$platform.tar.gz" -o "$WALK/runtime.tgz"
echo "$sum  $WALK/runtime.tgz" | shasum -a 256 -c -
tar -xzf "$WALK/runtime.tgz" -C "$WALK"
npm install --no-audit --no-fund --prefix "$WALK/pi" @earendil-works/pi-coding-agent@1.8.0
bin="$HOME/.local/bin"
ln -s "$WALK/herdr-core" "$bin/hc"
ln -s "$WALK/herdr-core" "$bin/herdr-core"
ln -s "$WALK/pi/node_modules/.bin/pi" "$bin/pi"
ln -s "$(command -v node)" "$bin/node"
ln -s "$(command -v npm)" "$bin/npm"
export PATH="$bin:$PATH"
export SHELL=/bin/bash
printf '
export PATH="$HOME/.local/bin:$PATH"
' >> "$HOME/.bash_profile"
for f in install.sh SHA256SUMS "$archive"; do
  curl --retry 3 -fsSL "https://github.com/vibest-dev/vibest/releases/download/v0.0.6/$f" -o "$WALK/old/$f"
done
# Like the upgrade checks, label the unpublished build on the runner only.
for name in cli plugin schema; do
  manifest=packages/$name/package.json
  jq '.version="0.0.7"' "$manifest" > "$WALK/manifest" && mv "$WALK/manifest" "$manifest"
done
TURBO_FORCE=true pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target "$TARGET" --no-wrapper --archives dist/github
cp "packages/cli/dist/github/$archive" "$WALK/new/"
# U16: this replacement quits before opening the database. Its CLI still passes the staged version check.
mkdir "$WALK/unpacked"
tar -xzf "$WALK/new/$archive" -C "$WALK/unpacked"
printf '%s\n' '#!/bin/sh' 'if [ "$#" -gt 0 ]; then echo "vibestd takes no arguments" >&2; exit 2; fi' 'echo "vibestd: startup failed in walk" >&2' 'exit 1' > "$WALK/unpacked/libexec/vibestd"
tar -czf "$WALK/broken/$archive" -C "$WALK/unpacked" bin libexec
# Install the published version, pinned to its original archive and checksums.
export VIBEST_E2E_INSTALL="$HOME/.local" VIBEST_E2E_METHOD=curl
curl -fsSL "file://$WALK/old/install.sh" | sh -s -- --from "$WALK/old"
sh "$WALK/old/install.sh" --from "$WALK/old" --root "$WALK/peer"
bun walk.ts | tee walk-out/results.txt
# The fresh install prints the last line; the upgrade itself does not.
(cd "$WALK/new" && shasum -a 256 "$archive" > SHA256SUMS)
mkdir "$WALK/fresh"
HOME="$WALK/fresh" sh packages/cli/install.sh --from "$WALK/new" | tee walk-out/fresh-install.txt
