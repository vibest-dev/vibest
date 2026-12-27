# herdr-core and Pi as vibest installs them, on any computer: bash walk/tools.sh
set -euo pipefail
case "$(uname -sm)" in
  "Darwin arm64") core=macos-aarch64 sum=90798daadefa8d126b90ef0bcdbe9c7dda9c6cfbf011a247065ab5da348f350e vibest=darwin-arm64;;
  "Darwin x86_64") core=macos-x86_64 sum=35144041969e870ddb4edcd2fd08fd26dfe5cee7d18e6b48adb276f90a48aa19 vibest=darwin-x64;;
  *) core=linux-x86_64 sum=3054ec3992ce80c5715d721caa9dcefa6056721d15dc113f4750afce763ba5df vibest=linux-x64;;
esac
bin="$HOME/.local/bin"
tools="$RUNNER_TEMP/tools"
mkdir -p "$bin" "$tools"
curl -fsSL -o "$tools/hc.tar.gz" "https://releases.herdr.dev/core/0.1.22/herdr-core-$core.tar.gz"
echo "$sum  $tools/hc.tar.gz" | shasum -a 256 -c -
tar -xzf "$tools/hc.tar.gz" -C "$tools"
npm install --prefix "$tools/npm" --no-audit --no-fund @earendil-works/pi-coding-agent@1.8.0
ln -sf "$tools/herdr-core" "$bin/hc"
ln -sf "$tools/herdr-core" "$bin/herdr-core"
ln -sf "$tools/npm/node_modules/.bin/pi" "$bin/pi"
ln -sf "$(command -v node)" "$bin/node"
echo "$bin" >> "$GITHUB_PATH"
# The vibest of a release, as people have it, where the slot looks for one that was built here.
gh release download "$(cat walk/vibest)" -p "vibest-$vibest.tar.gz" -D "$tools"
tar -xzf "$tools/vibest-$vibest.tar.gz" -C packages/cli
rm -rf packages/cli/dist && ln -s bin packages/cli/dist
packages/cli/dist/vibest --version; "$bin/hc" --version; "$bin/pi" --version
pnpm exec turbo run build --filter=vibest-herdr-app-layout
# The hosted Macs ask for less motion and transparency; a person's Mac does not.
if [ "$(uname -s)" = Darwin ]; then
  for one in reduceMotion reduceTransparency; do defaults write com.apple.universalaccess $one -bool false || sudo defaults write com.apple.universalaccess $one -bool false; done
  defaults write com.apple.Accessibility ReduceMotionEnabled -bool false
  killall cfprefsd || true
  defaults read com.apple.universalaccess | grep -i reduce || true
fi
