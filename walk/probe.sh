#!/bin/bash
# The Copilot CLI walk: the real program in herdr-core against the scripted model in model.mjs, used as a person would.
set -u
kit=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
say() { echo; echo "===== $* ($SECONDS s)"; }

say "the programs"
npm install -g --no-audit --no-fund @github/copilot@1.0.129 | tail -1
ln -sf "$(command -v copilot)" ~/.local/bin/copilot
copilot --version; hc --version; vibest --version
export SHOP=$HOME/shop
export COPILOT_PROVIDER_BASE_URL=http://127.0.0.1:8931/v1 COPILOT_PROVIDER_TYPE=openai COPILOT_PROVIDER_API_KEY=walk-no-key COPILOT_MODEL=m COPILOT_AUTO_UPDATE=false
mkdir -p ~/.vibest
echo '{"plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
MODEL_LOG=$OUT/model.log nohup node "$kit/model.mjs" > "$OUT/model.out" 2>&1 < /dev/null &

mkdir -p ~/shop && cd ~/shop
git init -q -b main && git config user.name Sam && git config user.email sam@example.com
echo 'original line' > note.txt
echo iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg== | base64 -d > pic.png
git add -A && git commit -qm start

hc server start | head -2
vibest server start
vibest project add | tail -1
row() { vibest ls | jq -c --arg id "$ID" '.data[] | select(.sessionId==$id)'; }
log() { vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full; }
ends() { log | jq '[.. | .type? // empty | select(test("^session.execution.(completed|failed|interrupted|unresolved)"))] | length'; }
await_end() { # $1: the number of ended turns to wait for
  for _ in $(seq 60); do [ "$(ends)" -ge "$1" ] && break; sleep 1; done
  sleep 2; echo "ended: $(ends)"; row | jq -c '{state, needs, outcome: .execution.outcome, summary: .execution.summary, error: .execution.error}'
}
screen() { say "screen: $1"; vibest read "$ID" | tee "$OUT/screen-$1.txt" | grep -v '^ *$' | tail -30; }
chat() { vibest api experimental.session.message.list --session-id "$ID" > "$OUT/chat-$1.json"; say "chat: $1"; jq -c '.. | objects | select(has("role") and has("parts")) | [.role, (.parts[] | if .type=="text" then .text[0:90] elif .type=="dynamic-tool" then "\(.toolName) \(.state) \(.callProviderMetadata.vibest.kind) \(.callProviderMetadata.vibest.title // "" | .[0:50]) \(.callProviderMetadata.vibest.exitCode // "")" else "\(.type) \(.data // .mediaType // "" | tostring | .[0:90])" end)]' "$OUT/chat-$1.json" | tail -14; }
next() { echo $(($(ends) + 1)); }

say start
vibest api session.launch --harness copilot --runtime hc --title Probe --prompt "WALK first" | tee "$OUT/run.json"
ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
sleep 8; hc keys t1 down enter; await_end 1
events() { ls ~/.copilot/session-state/*/events.jsonl | head -1; }
look() { say "$1"; F=$(events); ls -li "$F" | awk '{print "inode="$1" size="$6}'; tail -n 7 "$F" | jq -rc '[.type, .data.hookType // .data.reason // "", (.data.content // .data.input.prompt // "" | tostring | .[-25:])] | @tsv'; cp "$F" "$OUT/$1.jsonl"; hc read t1 | grep -v '^ *$' | grep -v '[▀▄]' | tail -6 | cut -c1-150; }
n=0
for keys in "ctrl+c" "esc esc esc"; do
  n=$((n+1))
  vibest send "$ID" -- "WALK_ASK $n"; sleep 8; look ask$n-open
  hc keys t1 $keys; sleep 6; look ask$n-closed
  row | jq -c '{state, needs, outcome: .execution.outcome}'
  vibest send "$ID" -- "WALK after $n"; sleep 8; look ask$n-next
  row | jq -c '{state, needs, summary: .execution.summary}'
done
cp -R ~/.copilot/session-state "$OUT/session-state"
