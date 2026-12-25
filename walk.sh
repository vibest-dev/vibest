#!/bin/bash
# Counts how often the hooks of Vibest's plugin are missing in a session of the real agy 1.6.4; results in walk-out/
export SHELL=/bin/bash
REPO=$PWD
mkdir -p /tmp/out ~/.local/bin ~/tools "$REPO/walk-out"
exec > >(tee /tmp/out/trial.log) 2>&1
finish() { cp ~/.vibest/vibestd.log /tmp/out/ 2>/dev/null; cp -R /tmp/out/. "$REPO/walk-out/"; exit 0; }
trap finish EXIT
command -v lsof strace tmux > /dev/null || { sudo apt-get update -qq; sudo apt-get install -y -qq lsof strace tmux; }
pnpm exec turbo run build --filter=@vibest/cli > /tmp/out/build.log 2>&1 || { tail -40 /tmp/out/build.log; exit 1; }
echo "built after $SECONDS s"
NODE=$(dirname "$(command -v node)"); BUN=$(dirname "$(command -v bun)")
unset CI GITHUB_ACTIONS GITHUB_TOKEN XDG_CONFIG_HOME XDG_DATA_HOME
export PATH="$NODE:$BUN:$HOME/.local/bin:$PATH"
( cd ~/tools
  curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar xz && ln -sf ~/tools/herdr-core ~/.local/bin/hc && ln -sf ~/tools/herdr-core ~/.local/bin/herdr-core
  curl -fsSL https://github.com/google-antigravity/antigravity-cli/releases/download/1.6.4/agy_cli_linux_x64.tar.gz | tar xz )
AGY=$(find ~/tools -maxdepth 3 \( -name agy -o -name antigravity \) -type f | head -1); chmod +x "$AGY"
export AGY_REAL=$AGY
# /tmp/slow holds the arguments of strace that make the disk slow for one file, or nothing.
printf '#!/bin/sh\nif [ -s /tmp/slow ]; then exec strace $(cat /tmp/slow) "%s" "$@"; fi\nexec "%s" "$@"\n' "$AGY" "$AGY" > ~/.local/bin/agy; chmod +x ~/.local/bin/agy
cat > ~/.bash_profile <<END
export PATH="$REPO/packages/cli/dist:$NODE:$BUN:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
export GEMINI_API_KEY=none GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8931
END
cp ~/.bash_profile ~/.bashrc; . ~/.bash_profile
export XDG_RUNTIME_DIR=/tmp/run; mkdir -p -m 700 /tmp/run
mkdir -p ~/.vibest ~/.gemini/antigravity-cli ~/shop/src
echo '{"modelProvider":"gemini"}' > ~/.gemini/antigravity-cli/settings.json
echo '{"defaultVibestHarness":"agy","plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
cd ~/shop
printf '# Shop\n' > README.md; echo '{ "name": "shop", "type": "module" }' > package.json; echo 'export const total = 1' > src/cart.js; mkdir test; echo '1' > test/cart.test.js
git init -q -b main; git config --global user.name "Sam Fern"; git config --global user.email sam@fernway.example; git add -A; git commit -qm "Start shop"
(cd /tmp && PROJECT=$HOME/shop MODEL_LOG=/tmp/out/model.log setsid node "$REPO/walk/model.mjs" > /tmp/out/model.out 2>&1 < /dev/null &)
sleep 1
for c in agy hc vibest strace; do echo "$c: $($c --version 2>&1 | head -1)"; done
hc server start | head -c 300; vibest server start
script -qec "vibest harness setup agy" /dev/null <<< $'y\n' | tail -3
HOOK=$(readlink -f ~/.vibest/harnesses/agy/vibest/hook.sh)
sed -i '2i echo "$(date +%s%3N) \${1:-} \${VIBEST_SESSION_ID:-none} $PPID" >>/tmp/out/hooks.log' "$HOOK"; head -4 "$HOOK"
vibest project add | tail -1
vibest run --help | head -40
nproc; echo "ready after $SECONDS s"
timeout 3300 bun "$REPO/walk/hooks.mjs"
echo "tried after $SECONDS s"
for name in hooks plugins json_configs; do cp ~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/$name.md /tmp/out/ 2>/dev/null; done
find ~/.gemini -type f | grep -v /builtin/ | grep -v /brain/ | head -200 > /tmp/out/gemini-files.txt
cp ~/.gemini/antigravity-cli/settings.json /tmp/out/agy-settings.json
exit 0
