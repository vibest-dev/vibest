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
say "harness ls, models, doctor"
vibest harness ls | tee "$OUT/harness-ls.json" | jq -c '.data[] | select(.harnessId=="copilot")'
vibest harness models copilot | head -c 600; echo
vibest doctor 2>&1 | grep -i copilot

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

forms() { vibest api experimental.session.form.list --session-id "$ID"; }

say "an empty start, then a first message"
vibest api session.launch --harness copilot --runtime hc --title Empty | tee "$OUT/empty.json"
ID=$(jq -r .sessionId "$OUT/empty.json" | head -1)
sleep 10; screen empty; row
hc keys "$(jq -r .terminal.address "$OUT/empty.json" | head -1)" enter; sleep 3
vibest send "$ID" -- "WALK first message"; sleep 5; await_end 1; screen empty-sent

PARENT=$ID
say "start with a task"
VIBEST_SESSION_ID=$PARENT vibest run --harness copilot --runtime hc --title Walk -- "WALK_TOOLS look at the note" | tee "$OUT/run.json"
ID=$(grep -o 'ses_[A-Za-z0-9]*' "$OUT/run.json" | head -1)
await_end 1; screen start; chat start; cat note.txt
say "a second message"
vibest send "$ID" -- "WALK second message"; await_end 2; chat second
say "send while it works"
vibest send "$ID" -- "WALK_SLOW one"; sleep 6; vibest send "$ID" -- "WALK queued behind it"; screen queued; await_end 4; chat queued
say "steer"
screen before-two; vibest send "$ID" -- "WALK_SLOW two"; sleep 3; screen two-sent; sleep 3; vibest send --steer "$ID" -- "WALK steered in"; await_end 6; screen steer; chat steer
say "stop"
vibest send "$ID" -- "WALK_SLOW three"; sleep 6; vibest interrupt "$ID"; await_end 7
vibest send "$ID" -- "WALK_PARTIAL four"; sleep 7; vibest interrupt "$ID"; await_end 9; screen stop
say "stop during a tool"
vibest send "$ID" -- "WALK_SLEEP now"; sleep 7; vibest interrupt "$ID"; screen stop-tool; echo "ended: $(ends)"
say "send after the stop"
BASE=$(ends); vibest send "$ID" -- "WALK after the stop"; await_end $((BASE+1)); chat stop
say "a question, answered through the api"
vibest send "$ID" -- "WALK_ASK color"; sleep 10; row | jq -c '{state, needs}'; screen asked; forms | tee "$OUT/forms.json"
FORM=$(jq -r '.data[0] | .id // .formId' "$OUT/forms.json")
vibest api experimental.session.form.reply --session-id "$ID" --form-id "$FORM" --data '{"answer":{"q0":"Blue"}}' ; true
sleep 30; screen answered; chat answered; echo "ended: $(ends)"; forms; row | jq -c '{state, needs, summary: .execution.summary}'
BASE=$(ends)
say "a picture"
vibest send "$ID" -- "WALK look at @pic.png"; await_end $((BASE+1)); chat picture
say "a model error"
vibest send "$ID" -- "WALK_ERROR please"; await_end $((BASE+2)); screen error; row
say "after the error"
vibest send "$ID" -- "WALK after the error"; await_end $((BASE+3)); screen after-error
say "close and resume"
vibest stop "$ID"; sleep 3; vibest send "$ID" -- "WALK after closing"; await_end $((BASE+4)); screen resume; chat resume
say "a usage limit"
vibest send "$ID" -- "WALK_LIMIT please"; await_end $((BASE+5)); screen limit; row
say "the tool guard without vibestd"
vibest send "$ID" -- "WALK_GUARD please"; sleep 8; vibest server stop; sleep 25; screen guard
ls ran-without-vibestd 2>&1
vibest server start; sleep 10; screen guard-after

say "what was kept"
vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full > "$OUT/session-log.json"
jq -c '.. | objects | select((.type? // "") | test("^session.execution.(completed|failed|interrupted|unresolved)")) | [.type, .data]' "$OUT/session-log.json" | cut -c1-400

cp -R ~/.copilot/session-state "$OUT/session-state"
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
