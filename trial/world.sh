#!/usr/bin/env bash
# A fresh rented machine becomes the computer of somebody who uses Vibest: Claude Code, Pi, OpenCode and Grok Build
# without an account, all answered by model.mjs, herdr-core, vibestd of the archive in $1, a project "shop" and one agent
# of each program. Writes the address and the token of vibestd into $OUT/server.json. Only for a machine that is thrown
# away: it writes the settings of these programs in the home folder.
set -euo pipefail
archive=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
here=$(cd "$(dirname "$0")" && pwd)
export OUT=${OUT:-$PWD/walk}
export PROJECT="$HOME/shop"
[ "${CI:-}" = true ] || { echo "Only on a machine that is thrown away (CI=true)." >&2; exit 1; }
[ ! -e "$HOME/.vibest" ] || { echo "There is a ~/.vibest already." >&2; exit 1; }

mkdir -p "$OUT" "$HOME/vibest-app" "$HOME/.local/bin" "$PROJECT/src" "$PROJECT/test" "$HOME/.pi/agent" "$HOME/.config/opencode" "$HOME/.claude" "$HOME/.grok"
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
cat > "$HOME/.config/opencode/opencode.json" <<EOF
{"providers":{"local":{"name":"Local","package":"@opencode/ai/providers/openai-compatible","settings":{"baseURL":"$url/v1","apiKey":"none"},"models":{"local":{"name":"Local"},"local-large":{"name":"Local Large"}}}},"model":"local/local"}
EOF
cat > "$HOME/.claude/settings.json" <<EOF
{"env":{"ANTHROPIC_BASE_URL":"$url","ANTHROPIC_API_KEY":"$key","DISABLE_AUTOUPDATER":"1","CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":"1"},"disableAutoMode":"disable","permissions":{"defaultMode":"default","disableAutoMode":"disable"}}
EOF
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
EOF
for name in PI_SKIP_VERSION_CHECK PI_OFFLINE GROK_DISABLE_AUTOUPDATER DISABLE_AUTOUPDATER; do
  export "$name=1"
  for file in "$HOME/.profile" "$HOME/.bash_profile" "$HOME/.zshenv"; do
    if [ -e "$file" ] || [ "$file" = "$HOME/.zshenv" ]; then echo "export $name=1" >> "$file"; fi
  done
done

cd "$PROJECT"
printf '# Shop\n\nPlants, a cart and a checkout.\n' > README.md
printf '{ "name": "shop", "type": "module" }\n' > package.json
printf 'export const total = (cart) => cart.reduce((sum, plant) => sum + plant.price, 0)\n' > src/cart.js
printf 'import { total } from "../src/cart.js"\n\nconsole.assert(total([{ price: 2 }, { price: 3 }]) === 5)\n' > test/cart.test.js
git init -q -b main
git -c user.name=Shop -c user.email=shop@example.com add -A
git -c user.name=Shop -c user.email=shop@example.com commit -qm "The shop"

MODEL_LOG="$OUT/model.log" nohup node "$here/model.mjs" > "$OUT/model.txt" 2>&1 &
hc server start
vibest server start
vibest project add || true
vibest harness ls > "$OUT/harnesses.txt" 2>&1 || true

for harness in claude pi opencode grok; do
  vibest api session.launch --harness "$harness" --runtime hc --prompt "Read the project" > "$OUT/launch-$harness.json" 2>&1 \
    || echo "$harness did not start: $(cat "$OUT/launch-$harness.json")"
  sleep 3
done
sleep 25
vibest ls > "$OUT/sessions.json"
jq '{port: .http.port, url: "http://127.0.0.1:\(.http.port)", token: .http.token}' "$HOME/.vibest/vibestd.json" > "$OUT/server.json" || jq 'keys' "$HOME/.vibest/vibestd.json"
hc ls --all || true
