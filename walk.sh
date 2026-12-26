#!/bin/bash
# Starts the real programs with vibest against a scripted model and reads their conversations; results in walk-out/
export SHELL=/bin/bash
REPO=$PWD
mkdir -p /tmp/out ~/.local/bin ~/Projects ~/tools "$REPO/walk-out"
exec > >(tee /tmp/out/trial.log) 2>&1
finish() { cp ~/.vibest/log/* ~/.vibest/vibestd.log /tmp/out/ 2>/dev/null; rm -f /tmp/out/vibest.db*; cp -R /tmp/out/. "$REPO/walk-out/"; exit 0; }
trap finish EXIT
ln -sfn "$REPO/walk" /tmp/kit
cp -R /tmp/kit/shop /tmp/shop
command -v lsof > /dev/null || sudo apt-get install -y -qq lsof
CHECK=""
HARNESSES="claude pi opencode grok agy" TRIAL=fails; export PROMPT="Fail with a wrong key, please."

{ pnpm exec turbo run build --filter=@vibest/cli; } > /tmp/out/build.log 2>&1 || { tail -40 /tmp/out/build.log; exit 1; }
echo "built after $SECONDS s"
[ -n "${TESTS:-}" ] && { (cd "$REPO" && pnpm exec turbo run typecheck test --filter=@vibest/core --filter=@vibest/plugin-harnesses) > /tmp/out/tests.log 2>&1; echo "TESTS exit $? after $SECONDS s"; grep -E "Tests |Test Files |FAIL|error TS|Failed:|Tasks:" /tmp/out/tests.log | tail -20; }
NODE=$(dirname "$(command -v node)"); BUN=$(dirname "$(command -v bun)")
unset CI GITHUB_ACTIONS GITHUB_TOKEN XDG_CONFIG_HOME XDG_DATA_HOME
export PATH="$NODE:$BUN:$HOME/.local/bin:$PATH"
( cd ~/tools
  npm install --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0 @opencode/cli@2.5.1 @anthropic-ai/claude-code-linux-x64@2.1.358 2>&1 | tail -3
  chmod +x node_modules/@anthropic-ai/claude-code-linux-x64/claude
  ln -sf ~/tools/node_modules/.bin/pi ~/tools/node_modules/.bin/opencode ~/tools/node_modules/@anthropic-ai/claude-code-linux-x64/claude ~/.local/bin/
  curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar xz && ln -sf ~/tools/herdr-core ~/.local/bin/hc && ln -sf ~/tools/herdr-core ~/.local/bin/herdr-core
  curl -fsSL https://x.ai/cli/unified/agent-host-2.0.25-linux-x86_64.gz | gzip -dc > ~/.local/bin/grok && chmod +x ~/.local/bin/grok
  curl -fsSL https://github.com/google-antigravity/antigravity-cli/releases/download/1.6.4/agy_cli_linux_x64.tar.gz | tar xz && ls && find . -maxdepth 2 -name 'agy*' -type f -perm -u+x | head )
AGY=$(find ~/tools -maxdepth 3 \( -name agy -o -name antigravity \) -type f | head -1); [ -n "$AGY" ] && chmod +x "$AGY" && ln -sf "$AGY" ~/.local/bin/agy
cat > ~/.bash_profile <<END
export PATH="$REPO/packages/cli/dist:$NODE:$BUN:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 GROK_DISABLE_AUTOUPDATER=1 DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 OPENCODE_DISABLE_AUTOUPDATE=1
export CLAUDE_CODE_MAX_RETRIES=2 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
export GEMINI_API_KEY=none GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8931
END
cp ~/.bash_profile ~/.bashrc; . ~/.bash_profile
export XDG_RUNTIME_DIR=/tmp/run; mkdir -p -m 700 /tmp/run
mkdir -p ~/.pi/agent ~/.config/opencode ~/.claude ~/.grok ~/.vibest ~/.gemini/antigravity-cli
echo '{"providers":{"local":{"baseUrl":"http://127.0.0.1:8931/v1","apiKey":"none","api":"openai-completions","models":[{"id":"local","contextWindow":200000,"maxTokens":8000,"input":["text","image"],"reasoning":true}]}}}' > ~/.pi/agent/models.json
echo '{"defaultProvider":"local","defaultModel":"local","quietStartup":true,"compaction":{"enabled":true,"reserveTokens":16384,"keepRecentTokens":20000}}' > ~/.pi/agent/settings.json
echo '{"providers":{"local":{"name":"Local","package":"@opencode/ai/providers/openai-compatible","settings":{"baseURL":"http://127.0.0.1:8931/v1","apiKey":"none"},"models":{"local":{"name":"Local"}}}},"model":"local/local"}' > ~/.config/opencode/opencode.json
echo '{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8931","ANTHROPIC_API_KEY":"sk-ant-e2e-fake-0123456789abcdefghijklmnop"},"disableAutoMode":"disable","permissions":{"allow":["Bash","Read","Edit","Write"],"defaultMode":"default","disableAutoMode":"disable"}}' > ~/.claude/settings.json
printf '[models]\ndefault = "local"\n[model.local]\nmodel = "local"\nname = "Local"\nbase_url = "http://127.0.0.1:8931/v1"\napi_key = "none"\napi_backend = "chat_completions"\n' > ~/.grok/config.toml
echo '{"modelProvider":"gemini"}' > ~/.gemini/antigravity-cli/settings.json
echo '{"defaultVibestHarness":"pi","plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
PROJECTS=""
for h in $HARNESSES; do
  mkdir -p ~/Projects/$h && cp -R /tmp/shop ~/Projects/$h/shop && (cd ~/Projects/$h/shop && cp /tmp/kit/logo.png . && git init -q -b main && git config user.name "Sam Fern" && git config user.email sam@fernway.example && git add -A && git commit -qm "Start shop")
  PROJECTS="$PROJECTS,\"$HOME/Projects/$h/shop\":{\"hasTrustDialogAccepted\":true}"
done
echo "{\"hasCompletedOnboarding\":true,\"customApiKeyResponses\":{\"approved\":[\"6789abcdefghijklmnop\"],\"rejected\":[]},\"projects\":{${PROJECTS#,}}}" > ~/.claude.json
(cd /tmp && setsid node /tmp/kit/model.mjs > /tmp/out/model.out 2>&1 < /dev/null &)
sleep 1; cat /tmp/out/model.out
for c in pi opencode claude grok agy hc vibest; do echo "$c: $($c --version 2>&1 | head -1)"; done
hc server start | head -3; vibest server start
cd ~/Projects/pi/shop 2>/dev/null || cd ~/Projects/*/shop
script -qec "vibest harness setup agy" /dev/null <<< $'y\n' | tail -5
vibest doctor
hc keys --help 2>&1 | head -30; hc send --help 2>&1 | head -30
for h in $HARNESSES; do (cd ~/Projects/$h/shop && vibest project add | tail -1); done
echo "ready after $SECONDS s"
bun /tmp/kit/$TRIAL.mjs $HARNESSES
echo "tried after $SECONDS s"
cp -R ~/.pi/agent/sessions /tmp/out/store-pi 2>/dev/null
mkdir -p /tmp/out/store-opencode /tmp/out/store-grok /tmp/out/store-agy /tmp/out/store-claude
cp ~/.local/share/opencode/opencode.db* /tmp/out/store-opencode/ 2>/dev/null
cp -R ~/.grok/agent-host/sessions /tmp/out/store-grok/ 2>/dev/null
(cd ~/.gemini/antigravity-cli && find . -name '*.jsonl' | tar cf - -T - | tar xf - -C /tmp/out/store-agy) 2>/dev/null
cp -R ~/.claude/projects /tmp/out/store-claude/ 2>/dev/null
find ~/.gemini -type f | grep -v node_modules | head -300 > /tmp/out/gemini-files.txt
for f in ~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript*.jsonl; do cp "$f" "/tmp/out/store-agy/$(echo "$f" | cut -d/ -f7)-$(basename "$f")"; done; cp -R ~/.gemini/antigravity-cli/log* /tmp/out/store-agy/ 2>/dev/null
ls ~/.vibest
exit 0
