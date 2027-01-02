#!/bin/bash
# The Mistral Vibe walk: the real program in herdr-core against the scripted model in model.py, used as a person would.
set -u
kit=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
say() { echo; echo "===== $* ($SECONDS s)"; }

say "the programs"
curl -LsSf https://astral.sh/uv/install.sh | sh >/dev/null 2>&1
uv python install 3.12 >/dev/null 2>&1
uv tool install --python 3.12 "mistral-vibe==3.2.10" 2>&1 | tail -1
vibe --version; hc --version; vibest --version
mkdir -p ~/.vibe ~/.vibest
cat > ~/.vibe/config.toml <<END
active_model = "fake"
enable_telemetry = false
enable_model_catalog = false
enable_builtin_models = false
enable_auto_update = false
enable_update_checks = false

[[providers]]
name = "fake"
api_base = "http://127.0.0.1:8931/v1"
api_key_env_var = "VIBE_FAKE_KEY"
api_style = "openai"
backend = "generic"
emits_finish_reason = true

[[models]]
name = "fake-1"
provider = "fake"
alias = "fake"
temperature = 0.0
input_price = 0.0
output_price = 0.0
END
echo 'VIBE_FAKE_KEY=local-fake-key' > ~/.vibe/.env
printf '# my own hook, with its comment\n[[hooks]]\nname = "mine"\ntype = "post_tool"\ncommand = "echo mine >> %s"\n' "$HOME/mine.log" > ~/.vibe/hooks.toml
cp ~/.vibe/hooks.toml "$OUT/hooks-before.toml"
cp ~/.vibe/config.toml "$OUT/config-before.toml"
echo '{"plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
PYTHONPATH=$kit nohup python3 "$kit/model.py" > "$OUT/model.out" 2>&1 < /dev/null &

mkdir -p ~/shop && cd ~/shop
git init -q -b main && git config user.name Sam && git config user.email sam@example.com
echo 'export const stock = 1' > stock.js
echo 'Count the stock twice.' > AGENTS.md
python3 -c "import sys; sys.path.insert(0, '$kit'); import os; os.environ['OUT']='$OUT'; import record_vibe as r; open('dot.png','wb').write(r.PNG)"
git add -A && git commit -qm start

hc server start | head -2
mkdir -p ~/.vibest/plugins && cp "$kit/guard.mjs" ~/.vibest/plugins/walk-guard.mjs
vibest server start
vibest project add | tail -1

say "before the setup"
vibest harness ls | tee "$OUT/harness-ls-before.json" | jq -c '.data[] | select(.harnessId=="vibe")'
vibest run --harness vibe -- "WALK before setup" 2>&1 | head -5
say "setup answered no"
python3 "$kit/answer.py" n vibest harness setup vibe | tee "$OUT/setup-no.txt"
cmp "$OUT/hooks-before.toml" ~/.vibe/hooks.toml && echo "hooks.toml: byte for byte the same"
say "setup answered yes"
python3 "$kit/answer.py" y vibest harness setup vibe | tee "$OUT/setup-yes.txt"
diff "$OUT/hooks-before.toml" ~/.vibe/hooks.toml | tee "$OUT/hooks.diff"
head -c "$(wc -c < "$OUT/hooks-before.toml")" ~/.vibe/hooks.toml | cmp - "$OUT/hooks-before.toml" && echo "what stood there is kept"
vibest harness setup vibe
cp ~/.vibe/hooks.toml "$OUT/hooks-after.toml"
vibest harness ls | tee "$OUT/harness-ls.json" | jq -c '.data[] | select(.harnessId=="vibe")'
vibest harness models vibe; vibest doctor | grep -i -A2 vibe

say "outside a vibest session"
vibe --trust --auto-approve --prompt "WALK outside" --output text 2>&1 | tail -5

row() { vibest ls | jq -c --arg id "$ID" '.data[] | select(.sessionId==$id)'; }
ends() { vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full | jq '[.. | .type? // empty | select(test("^session.execution.(completed|failed|interrupted|unresolved)"))] | length'; }
await_end() { # $1: the number of ended turns to wait for
  for _ in $(seq ${2:-90}); do [ "$(ends)" -ge "$1" ] && break; sleep 1; done
  sleep 2; row | jq -c '{state, needs, outcome: .execution.outcome, summary: .execution.summary, error: .execution.error}'
}
screen() { say "screen: $1"; vibest read "$ID" | tee "$OUT/screen-$1.txt" | grep -v '^ *$' | tail -30; }
chat() { vibest api experimental.session.message.list --session-id "$ID" > "$OUT/chat-$1.json"; say "chat: $1"; jq -c '.. | objects | select(has("role") and has("parts")) | [.role, (.parts[] | if .type=="text" then .text[-90:] elif .type=="dynamic-tool" then "\(.toolName) \(.state) \(.callProviderMetadata.vibest.exitCode // "") \(.callProviderMetadata.vibest.title[0:60])" else "\(.type) \(.data // .mediaType // "" | tostring | .[0:90])" end)]' "$OUT/chat-$1.json"; }

say "start with a task"
vibest api session.launch --harness vibe --runtime hc --title Walk --prompt "WALK_TOOLS look at the stock" | tee "$OUT/run.json"
ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
await_end 1; screen start; chat start; cat stock.js notes.md; cat ~/mine.log
say "a second message"
vibest send "$ID" -- "WALK second message"; await_end 2; chat second
say "send while it works"
vibest send "$ID" -- "WALK_SLOW one"; sleep 6; chat working; vibest send "$ID" -- "WALK queued behind it"; screen queued; await_end 4; chat queued
say "steer"
vibest send "$ID" -- "WALK_SLOW two"; sleep 6; vibest send --steer "$ID" -- "WALK steered in"; await_end 6; screen steer; chat steer
say "stop a running tool, and send straight after"
vibest send "$ID" -- "WALK_SLOW three"; sleep 6; vibest interrupt "$ID"; vibest send "$ID" -- "WALK right after the stop"; await_end 8; screen stop; chat stop
say "stop before any answer"
vibest send "$ID" -- "WALK_HOLD four"; sleep 5; vibest interrupt "$ID"; sleep 2; screen taken-back; vibest send "$ID" -- "WALK after the take-back"; await_end 10; screen after-take-back; chat take-back
say "a model error"
vibest send "$ID" -- "WALK_ERROR please"; await_end 11; screen error
say "after the error"
vibest send "$ID" -- "WALK after the error"; await_end 12
say "a refused tool call"
vibest send "$ID" -- "WALK_REFUSE please"; await_end 13; screen refused; chat refused
say "a refused call inside run_typescript"
vibest send "$ID" -- "WALK_INNER please"; await_end 14; screen inner; chat inner; ls
say "a question"
vibest send "$ID" -- "WALK_ASK please"; sleep 10; screen question; chat question; row | jq -c '{state, needs}'
vibest interrupt "$ID"; sleep 3
say "a command the person typed"
vibest send "$ID" -- '!echo typed-by-the-person'; sleep 8; screen bang; chat bang; row | jq -c '{state, outcome: .execution.outcome}'
say "close and resume"
vibest stop "$ID"; sleep 3; vibest send "$ID" -- "WALK after closing"; sleep 20; screen resume; chat resume; row
key() { python3 "$kit/key.py" "$1" hc attach "$(row | jq -r .terminal.target.address)"; }
next_end() { N=$(ends); vibest send "$ID" -- "$1"; await_end $((N+${2:-1})); }
say "Esc by hand, then a send from outside"
N=$(ends); vibest send "$ID" -- "WALK_SLOW four"; sleep 6; key $'\e'; sleep 3; screen own-esc; row | jq -c '{state, outcome: .execution.outcome}'
vibest send "$ID" -- "WALK after my own Esc"; await_end $((N+2)); screen after-own-esc; chat own-esc
say "a question answered from outside"
vibest send "$ID" -- "WALK_ASK again"; sleep 10; row | jq -c '{state, needs}'
vibest api experimental.session.form.list --session-id "$ID" | tee "$OUT/forms.json"
FORM=$(jq -r '[.. | .id? // empty | select(startswith("req_"))][0]' "$OUT/forms.json")
N=$(ends); vibest api experimental.session.form.reply --session-id "$ID" --form-id "$FORM" --data '{"answer":{"q0":"B"}}'; await_end $((N+2)) 60; screen answered; chat answered
say "an interrupt while a question stands"
vibest send "$ID" -- "WALK_ASK once more"; sleep 10; N=$(ends); vibest interrupt "$ID"; sleep 15; screen ask-interrupt; row | jq -c '{state, needs, outcome: .execution.outcome}'
say "a shell that exits with 1"
next_end "WALK_EXIT please"; screen exit; chat exit
say "a file written over"
next_end "WALK_OVER please"; chat over
say "a picture pasted"
N=$(ends); key $'\e[200~'"$HOME/shop/dot.png"$'\e[201~'; sleep 1; screen pasted; key $' WALK pasted\r'; await_end $((N+1)) 60; screen pasted-sent; chat pasted
say "a picture mentioned inside a message"
next_end "WALK look at @dot.png please"; screen mention; chat mention
say "a message that ends in a mention, with another queued behind it"
N=$(ends); vibest send "$ID" -- "WALK what is on @dot.png"; vibest send "$ID" -- "WALK behind the mention"; await_end $((N+2)) 60; screen mention-end; chat mention-end; row | jq -c '{state, outcome: .execution.outcome}'
ps -eo pid,args | grep '[v]ibest.sh watch' || echo "no watcher left"
say "a usage limit"
N=$(ends); vibest send "$ID" -- "WALK_LIMIT please"; await_end $((N+1)) 420; screen limit; vibest harness ls | jq -c '.. | objects | select(has("limit")) | {harnessId, limit}'

grep 'walk-guard asked' ~/.vibest/vibestd.log | cut -c1-300
vibest api experimental.session.message.list --session-id "$ID" --limit 100 > "$OUT/chat-all.json"
jq -c '[.. | objects | select(.type=="file") | {mediaType, filename, size: .providerMetadata.vibest.size}]' "$OUT/chat-all.json"
jq -c '[.. | objects | select(.type=="dynamic-tool") | [.toolName, (.callProviderMetadata.vibest | .endedAt - .startedAt)]]' "$OUT/chat-all.json"
vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full > "$OUT/session-log.json"
cp -R ~/.vibe/logs/session/unified "$OUT/store"
cat ~/.vibe/trusted_folders.toml
cmp "$OUT/hooks-after.toml" ~/.vibe/hooks.toml && echo "hooks.toml: unchanged by the session"
diff "$OUT/config-before.toml" ~/.vibe/config.toml | head -20
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
pip install --quiet pillow 2>/dev/null; python3 "$kit/pictures.py"
