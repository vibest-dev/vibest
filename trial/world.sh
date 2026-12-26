#!/usr/bin/env bash
# A fresh rented machine becomes the computer of somebody who uses Vibest: the programs in $WHO (Claude Code, Pi, OpenCode,
# Grok Build and Antigravity, which programs.sh installs) without an account, all answered by model.mjs, herdr-core, vibestd
# of the archive in $1, a project "shop" and one agent of each program. Writes the port of vibestd into
# $OUT/server.json. Only for a machine that is thrown away: it writes the settings of these programs in the home folder.
set -euo pipefail
archive=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
here=$(cd "$(dirname "$0")" && pwd)
export OUT=${OUT:-$PWD/walk}
export PROJECT="$HOME/shop"
read -ra who <<< "${WHO:-claude pi opencode grok agy}"
[ "${CI:-}" = true ] || { echo "Only on a machine that is thrown away (CI=true)." >&2; exit 1; }
[ ! -e "$HOME/.vibest" ] || { echo "There is a ~/.vibest already." >&2; exit 1; }

mkdir -p "$OUT" "$HOME/vibest-app" "$HOME/.local/bin" "$PROJECT/src" "$PROJECT/test" "$HOME/.pi/agent" "$HOME/.config/opencode" "$HOME/.claude" "$HOME/.grok" "$HOME/.pi/agent/extensions" "$HOME/.gemini/antigravity-cli"
tar -xzf "$archive" -C "$HOME/vibest-app"
ln -sf "$HOME/vibest-app/bin/vibest" "$HOME/.local/bin/vibest"
export PATH="$HOME/.local/bin:$PATH"

url=http://127.0.0.1:8931
key=sk-ant-e2e-fake-0123456789abcdefghijklmnop
cat > "$HOME/.pi/agent/models.json" <<EOF
{"providers":{"local":{"baseUrl":"$url/v1","apiKey":"none","api":"openai-completions","models":[
{"id":"local","name":"Local","contextWindow":200000,"maxTokens":8000,"reasoning":true,"input":["text","image"]},
{"id":"local-large","name":"Local Large","contextWindow":400000,"maxTokens":8000,"reasoning":true,"input":["text","image"]}]}}}
EOF
echo '{"defaultProvider":"local","defaultModel":"local","quietStartup":true}' > "$HOME/.pi/agent/settings.json"
cat > "$HOME/.pi/agent/extensions/ask.ts" <<'EOF'
import { Type } from "typebox"

export default (pi) =>
  pi.registerTool({
    name: "ask_person",
    label: "Ask",
    description: "Asks the person",
    parameters: Type.Object({}),
    execute: async (_id, _params, _signal, _onUpdate, ctx) => ({
      content: [{ type: "text", text: String(await ctx.ui.select("Where should the delivery day show?", ["In the cart", "At the checkout"])) }],
      details: {},
    }),
  })
EOF
# Enough models that the menu gets its search.
more=$(printf ',"plant-%s":{"name":"Plant %s"}' 1 1 2 2 3 3 4 4 5 5 6 6 7 7 8 8 9 9)
cat > "$HOME/.config/opencode/opencode.json" <<EOF
{"providers":{"local":{"name":"Local","package":"@opencode/ai/providers/openai-compatible","settings":{"baseURL":"$url/v1","apiKey":"none"},"models":{"local":{"name":"Local"},"local-large":{"name":"Local Large"}$more}}},"model":"local/local","permissions":[{"action":"shell","resource":"mkdir *","effect":"ask"}]}
EOF
cat > "$HOME/.claude/settings.json" <<EOF
{"env":{"ANTHROPIC_BASE_URL":"$url","ANTHROPIC_API_KEY":"$key","DISABLE_AUTOUPDATER":"1","CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":"1"},"disableAutoMode":"disable","permissions":{"allow":["Bash(node wait.mjs)","Bash(node test/all.js)"],"ask":["Bash(mkdir *)"],"defaultMode":"default","disableAutoMode":"disable"}}
EOF
# A command of the person's own in each program that has them.
for folder in .claude/commands .pi/agent/prompts .config/opencode/commands; do
  mkdir -p "$HOME/$folder"
  printf -- '---\ndescription: Do one more step\n---\n\nTake one step\n' > "$HOME/$folder/again.md"
done
cat > "$HOME/.claude.json" <<EOF
{"hasCompletedOnboarding":true,"customApiKeyResponses":{"approved":["${key: -20}"],"rejected":[]},"projects":{"$HOME":{"hasTrustDialogAccepted":true},"$PROJECT":{"hasTrustDialogAccepted":true}}}
EOF
cat > "$HOME/.grok/config.toml" <<EOF
[models]
default = "local"
[model.local]
model = "local"
name = "Local"
base_url = "$url/v1"
api_key = "none"
api_backend = "chat_completions"
[model.local-large]
model = "local-large"
name = "Local Large"
base_url = "$url/v1"
api_key = "none"
api_backend = "chat_completions"
EOF
echo '{"modelProvider":"gemini"}' > "$HOME/.gemini/antigravity-cli/settings.json"
cat > "$HOME/.agents-env" <<EOF
export PATH="$HOME/.local/bin:\$PATH"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 GROK_DISABLE_AUTOUPDATER=1 DISABLE_AUTOUPDATER=1 OPENCODE_DISABLE_AUTOUPDATE=1
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
EOF
# Only Antigravity gets this key, the others would offer all models of Google with it.
if [ -L "$HOME/.local/bin/agy" ]; then
  agy=$(readlink "$HOME/.local/bin/agy")
  rm "$HOME/.local/bin/agy"
  printf '#!/bin/sh\nexport GEMINI_API_KEY=none GOOGLE_GEMINI_BASE_URL=%s\nexec "%s" "$@"\n' "$url" "$agy" > "$HOME/.local/bin/agy"
  chmod +x "$HOME/.local/bin/agy"
fi
for file in .profile .bash_profile .bashrc .zshenv; do echo ". \"$HOME/.agents-env\"" >> "$HOME/$file"; done
# shellcheck source=/dev/null
. "$HOME/.agents-env"
unset CI GITHUB_ACTIONS GITHUB_TOKEN

cd "$PROJECT"
printf '# Shop\n\nPlants, a cart and a checkout.\n' > README.md
printf '{ "name": "shop", "type": "module" }\n' > package.json
printf 'export const total = (cart) => cart.reduce((sum, plant) => sum + plant.price, 0)\n' > src/cart.js
printf 'import { total } from "../src/cart.js"\n\nconsole.assert(total([{ price: 2 }, { price: 3 }]) === 5)\n' > test/cart.test.js
printf 'setTimeout(() => console.log("The warehouse answered."), 150000)\n' > wait.mjs
printf 'setTimeout(() => {\n  console.log("2 tests, 1 failed: the total of an empty cart")\n  process.exit(1)\n}, 8500)\n' > test/all.js
node "$here/picture.mjs" > plants.png
for each in 2 3; do cp plants.png "plants-$each.png"; done
git init -q -b main
git -c user.name=Shop -c user.email=shop@example.com add -A
git -c user.name=Shop -c user.email=shop@example.com commit -qm "The shop"

MODEL_LOG="$OUT/model.log" nohup node "$here/model.mjs" > "$OUT/model.txt" 2>&1 &
hc server start
vibest server start
vibest project add || true
if [[ " ${who[*]} " == *" agy "* ]]; then
  # A person sets Antigravity up once: vibest puts its hooks in, and the first start asks for looks and trust.
  if [ "$(uname -s)" = Darwin ]; then yes | script -q /dev/null vibest harness setup agy | tail -5 || true
  else script -qec "vibest harness setup agy" /dev/null <<< y | tail -5 || true; fi
  hc run --bg --keep --name agy0 || true
  hc send agy0 "cd $PROJECT && agy" || true
  for _ in $(seq 14); do
    sleep 3.5
    hc read agy0 > "$OUT/agy-first.txt" 2>&1 || true
    if grep -qi '? for shortcuts' "$OUT/agy-first.txt"; then break; fi
    key=enter
    if grep -qi 'enter Toggle' "$OUT/agy-first.txt"; then key=down; elif grep -Eq '>[[:space:]]+Previous' "$OUT/agy-first.txt"; then key=right; fi
    hc keys agy0 "$key" || true
  done
  hc send --force agy0 /exit || true
fi
vibest harness ls > "$OUT/harnesses.txt" 2>&1 || true

for harness in "${who[@]}"; do
  vibest api session.launch --harness "$harness" --runtime hc --prompt "Read the project" > "$OUT/launch-$harness.json" 2>&1 \
    || echo "$harness did not start: $(cat "$OUT/launch-$harness.json")"
  sleep 3
done
sleep 25
for harness in "${who[@]}"; do
  if vibest ls | jq -e --arg harness "$harness" 'any(.data[]; .harness == $harness)' > /dev/null; then continue; fi
  echo "$harness ended right after its start"
  vibest ls --all > "$OUT/ended-$harness.json" 2>&1 || true
  if [ "$harness" = opencode ]; then find "$HOME/.local/share/opencode" -name '*.log' -exec tail -n 80 {} + > "$OUT/ended-opencode.txt" 2>&1 || true; fi
  vibest api session.launch --harness "$harness" --runtime hc --prompt "Read the project" > "$OUT/launch-$harness.json" 2>&1 || true
  sleep 25
done
vibest ls > "$OUT/sessions.json"
jq '{port: .http.port}' "$HOME/.vibest/vibestd.json" > "$OUT/server.json" || jq 'keys' "$HOME/.vibest/vibestd.json"
hc ls --all || true
