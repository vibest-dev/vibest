#!/bin/bash
# Real Grok Build and Antigravity against a scripted model; results in walk-out/
export SHELL=/bin/bash
PHASE=${1:-after}
REPO=$PWD
mkdir -p /tmp/out ~/.local/bin ~/Projects ~/tools "$REPO/walk-out"
exec > >(tee /tmp/out/trial.log) 2>&1
finish() { cp ~/.vibest/log/* ~/.vibest/vibestd.log /tmp/out/ 2>/dev/null; rm -f /tmp/out/vibest.db*; cp -R /tmp/out/. "$REPO/walk-out/"; }
trap finish EXIT
echo "phase $PHASE checkout $(git rev-parse HEAD)"
mkdir -p /tmp/kit
cp -R "$REPO/walk/." /tmp/kit/
if [ "$PHASE" = before ]; then
  TARGET=0c0f4ba42a89bef2bd9152a43be197560c731333
else
  TARGET=b81d398155c5272ecb3bea2ceddc60cfae04979e
fi
git fetch --depth=1 origin "$TARGET"
git checkout --force "$TARGET"
echo "testing $TARGET $(git rev-parse HEAD)"
command -v lsof > /dev/null || sudo apt-get install -y -qq lsof
{ pnpm install --frozen-lockfile --prefer-offline && pnpm exec turbo run build --filter=@vibest/cli; } > /tmp/out/build.log 2>&1 || { tail -40 /tmp/out/build.log; exit 1; }
echo "built after $SECONDS s"
NODE=$(dirname "$(command -v node)"); BUN=$(dirname "$(command -v bun)")
unset CI GITHUB_ACTIONS GITHUB_TOKEN XDG_CONFIG_HOME XDG_DATA_HOME
export PATH="$NODE:$BUN:$HOME/.local/bin:$PATH"
( cd ~/tools
  curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar xz && ln -sf ~/tools/herdr-core ~/.local/bin/hc && ln -sf ~/tools/herdr-core ~/.local/bin/herdr-core
  curl -fsSL https://x.ai/cli/unified/agent-host-2.0.25-linux-x86_64.gz | gzip -dc > ~/.local/bin/grok && chmod +x ~/.local/bin/grok
  curl -fsSL https://github.com/google-antigravity/antigravity-cli/releases/download/1.6.4/agy_cli_linux_x64.tar.gz | tar xz && ls && find . -maxdepth 2 -name 'agy*' -type f -perm -u+x | head )
AGY=$(find ~/tools -maxdepth 3 \( -name agy -o -name antigravity \) -type f | head -1); [ -n "$AGY" ] && chmod +x "$AGY" && ln -sf "$AGY" ~/.local/bin/agy
cat > ~/.bash_profile <<END
export PATH="$REPO/packages/cli/dist:$NODE:$BUN:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
export GROK_DISABLE_AUTOUPDATER=1 DISABLE_AUTOUPDATER=1
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
export GEMINI_API_KEY=none GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8931
END
cp ~/.bash_profile ~/.bashrc; . ~/.bash_profile
export XDG_RUNTIME_DIR=/tmp/run; mkdir -p -m 700 /tmp/run
mkdir -p ~/.grok ~/.vibest ~/.gemini/antigravity-cli
printf '[models]\ndefault = "local"\n[model.local]\nmodel = "local"\nname = "Local"\nbase_url = "http://127.0.0.1:8931/v1"\napi_key = "none"\napi_backend = "chat_completions"\n' > ~/.grok/config.toml
echo '{"modelProvider":"gemini"}' > ~/.gemini/antigravity-cli/settings.json
echo '{"defaultVibestHarness":"grok","plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
for h in grok agy; do
  mkdir -p ~/Projects/$h && cp -R /tmp/kit/shop ~/Projects/$h/shop && cp /tmp/kit/logo.png ~/Projects/$h/shop/logo.png
  (cd ~/Projects/$h/shop && git init -q -b main && git config user.name "Sam Fern" && git config user.email sam@fernway.example && git add -A && git commit -qm "Start shop")
done
(cd /tmp && setsid node /tmp/kit/model.mjs > /tmp/out/model.out 2>&1 < /dev/null &)
sleep 1; cat /tmp/out/model.out
for c in grok agy hc vibest; do echo "$c: $($c --version 2>&1 | head -1)"; done
hc server start | head -3; vibest server start
cd ~/Projects/agy/shop
script -qec "vibest harness setup agy" /dev/null <<< $'y\n' | tail -5
vibest doctor
for h in grok agy; do (cd ~/Projects/$h/shop && vibest project add | tail -1); done
echo "ready after $SECONDS s"
WALK_PHASE=$PHASE bun /tmp/kit/play.mjs grok agy
echo "tried after $SECONDS s"
mkdir -p /tmp/out/store-grok /tmp/out/store-agy
cp -R ~/.grok/agent-host/sessions /tmp/out/store-grok/ 2>/dev/null
(cd ~/.gemini/antigravity-cli && find . -name '*.jsonl' | tar cf - -T - | tar xf - -C /tmp/out/store-agy) 2>/dev/null
for f in ~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript*.jsonl; do cp "$f" "/tmp/out/store-agy/$(echo "$f" | cut -d/ -f7)-$(basename "$f")"; done
cp -R ~/.gemini/antigravity-cli/log* /tmp/out/store-agy/ 2>/dev/null
exit 0
