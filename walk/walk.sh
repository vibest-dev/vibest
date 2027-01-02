#!/bin/bash
# The Qwen Code walk: the real program in herdr-core against the scripted model in model.mjs, used as a person would.
set -u
kit=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
say() { echo; echo "===== $* ($SECONDS s)"; }

say "the programs"
npm install -g --no-audit --no-fund @qwen-code/qwen-code@0.36.0 | tail -1
ln -sf "$(command -v qwen)" ~/.local/bin/qwen
bun --version; qwen --version; hc --version; vibest --version
mkdir -p ~/.qwen ~/.vibest
cat > ~/.qwen/settings.json <<END
{
  "$(printf '\044')version": 4,
  "security": { "auth": { "selectedType": "openai" } },
  "env": { "OPENAI_API_KEY": "walk-no-key" },
  "model": { "name": "fake-model", "generationConfig": { "maxRetries": 0 } },
  "modelProviders": { "openai": [ { "id": "fake-model", "name": "fake-model", "baseUrl": "http://127.0.0.1:8931/v1", "envKey": "OPENAI_API_KEY", "generationConfig": { "maxRetries": 0, "modalities": { "image": true } } } ] },
  "general": { "enableAutoUpdate": false },
  "tools": { "todoWrite": { "enabled": true } },
  "ui": { "enableFollowupSuggestions": false },
  "memory": { "enableManagedAutoMemory": false, "enableManagedAutoDream": false },
  "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "date >> ~/own-hook.log" } ] } ] }
}
END
cp ~/.qwen/settings.json "$OUT/config-before.json"
echo '{"plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
mkdir -p ~/shop && cd ~/shop
SHOP=$PWD MODEL_LOG=$OUT/model.log nohup node "$kit/model.mjs" > "$OUT/model.out" 2>&1 < /dev/null &
git init -q -b main && git config user.name Sam && git config user.email sam@example.com
echo 'export const stock = 1' > stock.js
node -e 'const z=require("zlib"),fs=require("fs"),c=require("crypto");const W=48;const raw=Buffer.concat(Array.from({length:W},()=>Buffer.concat([Buffer.from([0]),c.randomBytes(W*3)])));const chunk=(t,d)=>{const b=Buffer.concat([Buffer.from(t),d]);const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const k=Buffer.alloc(4);k.writeUInt32BE(z.crc32(b));return Buffer.concat([l,b,k])};const h=Buffer.alloc(13);h.writeUInt32BE(W,0);h.writeUInt32BE(W,4);h[8]=8;h[9]=2;fs.writeFileSync("noise.png",Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",h),chunk("IDAT",z.deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]))'
git add -A && git commit -qm start

hc server start | head -2
vibest server start
vibest project add | tail -1
say "harness ls, models, doctor"
vibest harness ls | tee "$OUT/harness-ls.json" | jq -c '.data[] | select(.harnessId=="qwen")'
vibest harness models qwen | tee "$OUT/models.json" | head -c 900; echo
vibest doctor 2>&1 | grep -i qwen

row() { vibest ls | jq -c --arg id "$ID" '.data[] | select(.sessionId==$id)'; }
log() { vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full; }
ends() { log | jq '[.. | .type? // empty | select(test("^session.execution.(completed|failed|interrupted|unresolved)"))] | length'; }
await_end() { # $1: the number of ended turns to wait for
  for _ in $(seq 120); do [ "$(ends)" -ge "$1" ] && break; sleep 1; done
  sleep 2; echo "ended: $(ends)"; row | jq -c '{state, needs, outcome: .execution.outcome, summary: .execution.summary, error: .execution.error}'
}
screen() { say "screen: $1"; vibest read "$ID" | tee "$OUT/screen-$1.txt" | grep -v '^ *$' | tail -30; }
chat() { vibest api experimental.session.message.list --session-id "$ID" > "$OUT/chat-$1.json"; say "chat: $1"; jq -c '.. | objects | select(has("role") and has("parts")) | [.role, (.parts[] | if .type=="text" then .text[0:90] elif .type=="dynamic-tool" then "\(.toolName) \(.state) \(.callProviderMetadata.vibest.kind) \(.callProviderMetadata.vibest.title // "" | .[0:50]) \(.callProviderMetadata.vibest.exitCode // "")" else "\(.type) \(.data // .mediaType // "" | tostring | .[0:90])" end)]' "$OUT/chat-$1.json" | tail -14; }
next() { echo $(($(ends) + 1)); }

say "start with a task"
vibest api session.launch --harness qwen --runtime hc --title Walk --prompt "WALK_TOOLS look at the stock" | tee "$OUT/run.json"
ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
[ -n "$ID" ] && [ "$ID" != null ] || exit 1
await_end 1; screen start; chat start
say "a second message"
n=$(next); vibest send "$ID" -- "WALK second message"; await_end $n; chat second
say "send while it works"
n=$(next); vibest send "$ID" -- "WALK_SLOW one"; sleep 6; vibest send "$ID" -- "WALK queued behind it"; screen queued; await_end $((n+1)); chat queued
say "a queue of two, the second takes a while"
n=$(next); vibest send "$ID" -- "WALK_SLOW first of two"; sleep 6; vibest send "$ID" -- "WALK_HOLD second of two"; await_end $((n+1)); screen queue-two; chat queue-two
say "steer"
n=$(next); vibest send "$ID" -- "WALK_SLOW two"; sleep 6; vibest send --steer "$ID" -- "WALK steered in"; await_end $n; sleep 20; screen steer; chat steer
say "stop, and send straight after"
n=$(next); vibest send "$ID" -- "WALK_SLOW three"; sleep 6; vibest interrupt "$ID"; vibest send "$ID" -- "WALK right after the stop"; await_end $((n+1)); screen stop; chat stop
say "a question"
n=$(next); vibest send "$ID" -- "WALK_ASK me"; sleep 10; screen question; chat asking; vibest api experimental.session.form.list --session-id "$ID" | tee "$OUT/forms.json" | head -c 900; echo
FORM=$(jq -r '[.. | objects | .formId? // .id? // empty][0] // empty' "$OUT/forms.json")
KEY=$(jq -r '[.. | objects | .fields? // empty][0] // [] | if type=="array" then .[0].key else keys[0] end' "$OUT/forms.json")
echo "form $FORM field $KEY"
vibest api experimental.session.form.reply --session-id "$ID" --form-id "$FORM" --data "{\"answer\":{\"$KEY\":\"Red\"}}" 2>&1 | head -c 600
sleep 25; screen answered; chat question; row
say "a plan"
n=$(next); vibest send "$ID" -- "WALK_PLAN now"; sleep 12; screen plan; row; vibest api experimental.session.form.list --session-id "$ID" | head -c 600; echo
attach() { python3 "$kit/type.py" "$1" "$2" hc attach "$(row | jq -r .terminal.target.address)"; }
key() { attach key "$1"; }
typed() { attach text "$1"; }
key enter; sleep 10; screen planned; chat plan; row
say "a model error"
n=$(next); vibest send "$ID" -- "WALK_ERROR please"; await_end $n; screen error; row
say "after the error"
n=$(next); vibest send "$ID" -- "WALK after the error"; await_end $n; screen after-error
say "the guard"
n=$(next); vibest send "$ID" -- "WALK_GUARD try"; await_end $n; screen guard; chat guard
say "a message typed in the terminal"
n=$(next); typed "WALK typed by hand"; await_end $n; chat typed
say "Escape in the terminal during a tool"
n=$(next); typed "WALK_SLOW by hand"; sleep 6; key esc; await_end $n; screen esc-tool; row
say "Escape before any answer, a prompt of two lines"
n=$(next); typed $'WALK_HOLD first line\nand a second line'; sleep 6; key esc; await_end $n; screen esc-held; row
say "then an ordinary send, nothing cleared by hand"
n=$(next); vibest send "$ID" -- "WALK after the escape"; await_end $n; screen after-escape; chat after-escape
say "steer before any answer"
n=$(next); vibest send "$ID" -- "WALK_HOLD two"; sleep 6; vibest send --steer "$ID" -- "WALK steered past the hold"; await_end $((n+1)); screen steer-held; chat steer-held
say "close and resume"
vibest stop "$ID"; sleep 3; n=$(next); vibest send "$ID" -- "WALK after closing"; await_end $n; screen resume; chat resume
say "compaction"
vibest send "$ID" -- "/compress"; sleep 20; screen compact; chat compact; row
say "a usage limit"
n=$(next); vibest send "$ID" -- "WALK_LIMIT please"; await_end $n; screen limit; row

say "what was kept"
log > "$OUT/session-log.json"
jq -c '.. | objects | select((.type? // "") | test("^session.execution.(completed|failed|interrupted|unresolved)")) | [.type, .data]' "$OUT/session-log.json" | cut -c1-300
cp -R ~/.qwen/projects "$OUT/projects"
cp ~/.qwen/settings.json "$OUT/config-after.json"
wc -l ~/own-hook.log
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
vibest harness ls | jq -c '.data[] | select(.harnessId=="qwen")'
