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

forms() { vibest api experimental.session.form.list --session-id "$ID"; }


vibest api session.launch --harness copilot --runtime hc --title Queue > "$OUT/run.json"
ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
T=$(jq -r .terminal.address "$OUT/run.json" | head -1)
sleep 10; hc keys $T enter; sleep 3
vibest send "$ID" -- "WALK first"; await_end 1

say "a second message queued with Ctrl+Q by hand"
BASE=$(ends); vibest send "$ID" -- "WALK_SLOW one"; sleep 6
for c in W A L K space q u e u e d; do hc keys $T $c; done 2>&1 | tail -3
screen typed; hc keys $T ctrl+q; sleep 2; screen queued
await_end $((BASE+2)); screen answered; chat queued
log | jq -c '.. | objects | select((.type? // "") | test("^session.execution.(started|input|completed|interrupted|failed)")) | [.type, .data.executionId, .data.typed, .data.reply]' | tail -8

say "a picture from the chat, after a refresh"
BASE=$(ends); vibest send "$ID" -- "WALK look at @pic.png"; await_end $((BASE+1))
vibest api experimental.session.message.list --session-id "$ID" > "$OUT/list-first.json"
vibest api experimental.session.message.list --session-id "$ID" > "$OUT/list-again.json"
vibest api experimental.session.message.get --help
jq -r '.. | objects | select(has("role") and has("parts")) | . as $m | .parts[] | select(.type=="file") | [$m.id, $m.role, .callProviderMetadata.vibest.ref] | @tsv' "$OUT/list-again.json" | while IFS=$'\t' read -r MID ROLE REF; do
  echo "$ROLE $MID $REF"
  vibest api experimental.session.message.get --session-id "$ID" --message-id "$MID" --part "$REF" | tee "$OUT/picture-$ROLE.json" | jq -c '.. | objects | select(.type?=="file") | [.mediaType, .filename, (.url | length), .url[0:60]]'
  vibest api experimental.session.message.get --session-id "$ID" --message-id "$MID" | jq -c '.. | objects | select(.type?=="file") | [.mediaType, (.url | length)]'
done

say "vibestd restarted during a turn that ends after it is back"
BASE=$(ends); vibest send "$ID" -- "WALK_SLOW restart"; sleep 5; vibest server stop; sleep 3; vibest server start; await_end $((BASE+1))
vibest send "$ID" -- "WALK after the restart"; await_end $((BASE+2)); screen restarted

say "vibestd away while a turn ends"
BASE=$(ends); vibest send "$ID" -- "WALK_SLOW away"; sleep 5; vibest server stop; sleep 40; vibest server start; sleep 5; echo "ended: $(ends)"; row | jq -c '{state, needs, outcome: .execution.outcome}'
vibest send "$ID" -- "WALK after being away"; sleep 20; echo "ended: $(ends)"; screen away; row | jq -c '{state, needs, outcome: .execution.outcome, summary: .execution.summary}'

log > "$OUT/session-log.json"
cp -R ~/.copilot/session-state "$OUT/session-state"; cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
