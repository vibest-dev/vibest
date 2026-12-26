#!/bin/bash
# bash walk/run.sh <act>: one act of the walk from Vibest 0.0.7 to the packed 0.0.8, on a machine that is thrown away: a
# GitHub runner, or a cloud Mac through cloud.sh.
# Real programs, a scripted model, no sign-in, no key. Results in walk-out/<act>/.
set -uo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || [ "${WALK_THROWAWAY:-}" = yes ] || { echo "only on a machine that is thrown away"; exit 1; }
ACT=$1 KIT=$PWD/walk PACK=$PWD/pack
export WALK_OUT=$PWD/walk-out/$ACT MODEL_LOG=$PWD/walk-out/$ACT/model.jsonl
mkdir -p "$WALK_OUT"; : > "$MODEL_LOG"
exec > >(tee "$WALK_OUT/log.txt") 2>&1
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) T=linux-x64 CLAUDE=linux-x64 GROK=linux-x86_64 AGY=linux_x64 ;;
  Darwin-arm64) T=darwin-arm64 CLAUDE=darwin-arm64 GROK=macos-aarch64 AGY=mac_arm64 ;;
  Darwin-x86_64) T=darwin-x64 CLAUDE=darwin-x64 GROK=macos-x86_64 AGY=mac_x64 ;;
esac
# A short home of its own: what a new computer's user has, and nothing of the runner's.
export USER=$(id -un)
if [ "$(uname -s)" = Darwin ]; then export WALK_HOME=/Users/sam; else export WALK_HOME=/home/sam; fi
export WALK_RUN=/tmp/run-sam
sudo mkdir -p "$WALK_HOME" && sudo chown "$USER" "$WALK_HOME" && mkdir -p -m 700 "$WALK_RUN"
H=$WALK_HOME
if [ "$(uname -s)" = Darwin ]; then
  # Homebrew builds tmux from source on an Intel Mac, which takes half an hour; tmux has finished builds of its own.
  B=/tmp/walk-tools; mkdir -p "$B"
  case "$(uname -m)" in arm64) M=arm64 SUM=548ea629c0439c44d8fdae413af509aa26e1ede9fc579fd9bdd731ef7d918aa9 ;; *) M=x86_64 SUM=d672f75b75151c27554ba0bd2ed18077db3d4117546381ec38ae5e669b2a2aba ;; esac
  ( cd "$B" && curl -fsSL --retry 3 -o tmux.tar.gz "https://github.com/tmux/tmux-builds/releases/download/v3.8a/tmux-3.8a-macos-$M.tar.gz" && echo "$SUM  tmux.tar.gz" | shasum -a 256 -c - && tar -xzf tmux.tar.gz )
  export PATH="$B:$PATH"
else sudo apt-get install -y -qq tmux lsof fonts-dejavu-core > /dev/null 2>&1; fi
export TMUX_BIN=$(command -v tmux)
NODE=$(dirname "$(node -p 'require("fs").realpathSync(process.execPath)')")

echo "======== the computer: $(uname -sm), $(date -u +%FT%TZ)"
mkdir -p "$H/.local/bin" "$H/tools" "$H/.pi/agent" "$H/.config/opencode" "$H/.claude" "$H/.grok" "$H/.gemini/antigravity-cli"
( cd "$H/tools" && export HOME=$H
  npm install --silent --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0 @opencode/cli@2.5.1 "@anthropic-ai/claude-code-$CLAUDE@2.1.358"
  chmod +x "node_modules/@anthropic-ai/claude-code-$CLAUDE/claude"
  ln -sf "$H/tools/node_modules/.bin/pi" "$H/tools/node_modules/.bin/opencode" "$H/tools/node_modules/@anthropic-ai/claude-code-$CLAUDE/claude" "$H/.local/bin/"
  curl -fsSL --retry 3 "https://x.ai/cli/unified/agent-host-2.0.25-$GROK.gz" | gzip -dc > "$H/.local/bin/grok" && chmod +x "$H/.local/bin/grok"
  curl -fsSL --retry 3 "https://github.com/google-antigravity/antigravity-cli/releases/download/1.6.4/agy_cli_$AGY.tar.gz" | tar xz
  agy=$(find "$H/tools" -maxdepth 3 \( -name agy -o -name antigravity \) -type f | head -1); chmod +x "$agy"; ln -sf "$agy" "$H/.local/bin/agy" )
cat > "$H/.bash_profile" <<END
export PATH="$H/.local/bin:$NODE:/usr/local/bin:\$PATH"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 GROK_DISABLE_AUTOUPDATER=1 DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 OPENCODE_DISABLE_AUTOUPDATE=1
export GEMINI_API_KEY=none GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8931
END
cp "$H/.bash_profile" "$H/.zprofile"; touch "$H/.zshrc"
echo '{"providers":{"local":{"baseUrl":"http://127.0.0.1:8931/v1","apiKey":"none","api":"openai-completions","models":[{"id":"local","contextWindow":200000,"maxTokens":8000,"input":["text","image"],"reasoning":true}]}}}' > "$H/.pi/agent/models.json"
echo '{"defaultProvider":"local","defaultModel":"local","quietStartup":true}' > "$H/.pi/agent/settings.json"
echo '{"providers":{"local":{"name":"Local","package":"@opencode/ai/providers/openai-compatible","settings":{"baseURL":"http://127.0.0.1:8931/v1","apiKey":"none"},"models":{"local":{"name":"Local"}}}},"model":"local/local"}' > "$H/.config/opencode/opencode.json"
echo '{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8931","ANTHROPIC_API_KEY":"sk-ant-e2e-fake-0123456789abcdefghijklmnop"},"disableAutoMode":"disable","permissions":{"allow":["Bash","Read","Edit","Write"],"defaultMode":"default","disableAutoMode":"disable"}}' > "$H/.claude/settings.json"
echo '{"hasCompletedOnboarding":true,"customApiKeyResponses":{"approved":["6789abcdefghijklmnop"],"rejected":[]}}' > "$H/.claude.json"
printf '[models]\ndefault = "local"\n[model.local]\nmodel = "local"\nname = "Local"\nbase_url = "http://127.0.0.1:8931/v1"\napi_key = "none"\napi_backend = "chat_completions"\n[model.spare]\nmodel = "spare"\nname = "Spare"\nbase_url = "http://127.0.0.1:8931/v1"\napi_key = "none"\napi_backend = "chat_completions"\n' > "$H/.grok/config.toml"
echo '{"modelProvider":"gemini"}' > "$H/.gemini/antigravity-cli/settings.json"
printf '[user]\n\tname = Sam Fern\n\temail = sam@fernway.example\n[init]\n\tdefaultBranch = main\n' > "$H/.gitconfig"

export PROJECT=$H/shop
mkdir -p "$PROJECT/src"
printf '# Shop\n\nPlants, a cart and a checkout.\n' > "$PROJECT/README.md"
printf 'export const total = (cart) => cart.reduce((sum, plant) => sum + plant.price, 0)\n' > "$PROJECT/src/cart.js"
node "$KIT/picture.mjs" "$PROJECT/garden.png" 1500 900
echo '*.log' > "$PROJECT/.gitignore"
( cd "$PROJECT" && export HOME=$H && git init -q && git add -A && git commit -qm "The shop" )

# The packed 0.0.8 as GitHub would offer it, from this computer; beside it one whose vibestd quits at its start.
W=/tmp/walk-www; R=$W/releases B=$W/broken
for d in "$R" "$B"; do mkdir -p "$d/latest/download" "$d/download/v0.0.8"; echo 0.0.8 | tee "$d/latest/download/version" > "$d/download/v0.0.8/version"; done
cp "$PACK/vibest-$T.tar.gz" "$PACK/install.sh" "$R/download/v0.0.8/"; cp "$PACK/install.sh" "$R/latest/download/"
mkdir /tmp/unpacked && tar -xzf "$PACK/vibest-$T.tar.gz" -C /tmp/unpacked
printf '%s\n' '#!/bin/sh' 'if [ "$#" -gt 0 ]; then echo "vibestd takes no arguments; start it with vibest server start" >&2; exit 2; fi' 'echo "vibestd: this build cannot start" >&2' 'exit 1' > /tmp/unpacked/libexec/vibestd
tar -czf "$B/download/v0.0.8/vibest-$T.tar.gz" -C /tmp/unpacked bin libexec
for d in "$R" "$B"; do ( cd "$d/download/v0.0.8" && shasum -a 256 "vibest-$T.tar.gz" > SHA256SUMS ); done
( cd "$W" && exec python3 -I -m http.server 8765 --bind 127.0.0.1 > "$WALK_OUT/http.log" 2>&1 ) & HTTP=$!
node "$KIT/model.mjs" > "$WALK_OUT/model.out" 2>&1 & MODEL=$!
for n in $(seq 60); do curl -fs -o /dev/null http://127.0.0.1:8765/releases/latest/download/version && curl -fs -o /dev/null http://127.0.0.1:8931/v1/models && break; sleep 1; done
echo "packed build: $(cat "$PACK/built.txt"); $(cat "$R/download/v0.0.8/SHA256SUMS")"
for c in claude pi opencode grok agy; do echo "$c: $(env -i HOME="$H" PATH="$H/.local/bin:$NODE:/usr/bin:/bin" "$c" --version 2>&1 | head -1)"; done

( cd "$KIT" && npm install --no-audit --no-fund --no-package-lock 2>&1 | tail -2 )
if [ -e "$KIT/$ACT.sh" ]; then bash "$KIT/$ACT.sh"; else node "$KIT/$ACT.mjs"; fi
CODE=$?
kill $HTTP $MODEL
cp "$H/.vibest/vibestd.log" "$WALK_OUT/" 2> /dev/null
( cd "$KIT" && node pictures.mjs "$WALK_OUT" )
"$TMUX_BIN" -L walk kill-server 2> /dev/null
echo "======== $ACT done, exit $CODE"
sleep 1
exit $CODE
