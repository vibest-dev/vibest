#!/bin/bash
# Asks a person with the real Antigravity 1.6.4 under vibest against a scripted model; results in walk-out/
export SHELL=/bin/bash
REPO=$PWD
mkdir -p /tmp/out ~/.local/bin ~/Projects/agy ~/tools "$REPO/walk-out"
exec > >(tee /tmp/out/trial.log) 2>&1
finish() { cp ~/.vibest/log/* ~/.vibest/vibestd.log /tmp/out/ 2>/dev/null; cp -R /tmp/out/. "$REPO/walk-out/"; exit 0; }
trap finish EXIT
command -v lsof > /dev/null || sudo apt-get install -y -qq lsof
{ pnpm exec turbo run build --filter=@vibest/cli; } > /tmp/out/build.log 2>&1 || { tail -40 /tmp/out/build.log; exit 1; }
echo "built after $SECONDS s"
NODE=$(dirname "$(command -v node)"); BUN=$(dirname "$(command -v bun)")
unset CI GITHUB_ACTIONS GITHUB_TOKEN XDG_CONFIG_HOME XDG_DATA_HOME
export PATH="$NODE:$BUN:$HOME/.local/bin:$PATH"
( cd ~/tools
  curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar xz && ln -sf ~/tools/herdr-core ~/.local/bin/hc && ln -sf ~/tools/herdr-core ~/.local/bin/herdr-core
  curl -fsSL https://github.com/google-antigravity/antigravity-cli/releases/download/1.6.4/agy_cli_linux_x64.tar.gz | tar xz )
AGY=$(find ~/tools -maxdepth 3 \( -name agy -o -name antigravity \) -type f | head -1); chmod +x "$AGY"; ln -sf "$AGY" ~/.local/bin/agy
cat > ~/.bash_profile <<END
export PATH="$REPO/packages/cli/dist:$NODE:$BUN:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
export GEMINI_API_KEY=none GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8931
END
cp ~/.bash_profile ~/.bashrc; . ~/.bash_profile
export XDG_RUNTIME_DIR=/tmp/run; mkdir -p -m 700 /tmp/run
mkdir -p ~/.vibest ~/.gemini/antigravity-cli
echo '{"modelProvider":"gemini","permissions":{"ask":["command(git tag)"]}}' > ~/.gemini/antigravity-cli/settings.json
echo '{"defaultVibestHarness":"agy","plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
mkdir -p ~/Projects/agy/shop && cd ~/Projects/agy/shop && echo "# Shop" > README.md && git init -q -b main && git config user.name "Sam Fern" && git config user.email sam@fernway.example && git add -A && git commit -qm "Start shop"
(cd /tmp && setsid node "$REPO/walk/model.mjs" > /tmp/out/model.out 2>&1 < /dev/null &)
sleep 1; cat /tmp/out/model.out
for c in agy hc vibest; do echo "$c: $($c --version 2>&1 | head -1)"; done
hc server start | head -3; vibest server start
bun "$REPO/walk/ask.mjs" before
script -qec "vibest harness setup agy" /dev/null <<< $'y\n' | tail -2
vibest project add | tail -1
echo "ready after $SECONDS s"
bun "$REPO/walk/ask.mjs" after
bun "$REPO/walk/ask.mjs" session
echo "tried after $SECONDS s"
cp ~/.gemini/antigravity-cli/settings.json /tmp/out/agy/
exit 0
