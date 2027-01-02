#!/bin/bash
# The Codex walk: the real program in herdr-core against the scripted model in model.mjs, used as a person would.
set -u
kit=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
say() { echo; echo "===== $* ($SECONDS s)"; }

say "the programs"
npm install -g --no-audit --no-fund @openai/codex@0.180.0 | tail -1
codex --version; hc --version; vibest --version
mkdir -p ~/.codex ~/.vibest
cat > ~/.codex/config.toml <<END
model = "$(codex debug models | node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>console.log(JSON.parse(s).models.find((m)=>m.visibility==="list").slug))')"
model_provider = "walk"

[model_providers.walk]
name = "walk"
base_url = "http://127.0.0.1:8931/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0

[tui]
screen_reader_detection_done = true
END
cp ~/.codex/config.toml "$OUT/config.toml"
echo '{"plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
MODEL_LOG=$OUT/model.log nohup node "$kit/model.mjs" > "$OUT/model.out" 2>&1 < /dev/null &

mkdir -p ~/shop && cd ~/shop
git init -q -b main && git config user.name Sam && git config user.email sam@example.com
echo 'export const stock = 1' > stock.js
node -e 'const z=require("zlib"),f=require("fs");const c=(t,d)=>{const b=Buffer.concat([Buffer.from(t),d]),l=Buffer.alloc(4),r=Buffer.alloc(4);l.writeUInt32BE(d.length);r.writeUInt32BE(z.crc32(b));return Buffer.concat([l,b,r])};const h=Buffer.alloc(13);h.writeUInt32BE(32,0);h.writeUInt32BE(32,4);h[8]=8;h[9]=2;f.writeFileSync("dot.png",Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),c("IHDR",h),c("IDAT",z.deflateSync(Buffer.alloc(32*97))),c("IEND",Buffer.alloc(0))]))'
git add -A && git commit -qm start

hc server start | head -2
mkdir -p ~/.vibest/plugins && cp "$kit/guard.mjs" ~/.vibest/plugins/walk-guard.mjs
vibest server start
vibest doctor | grep -i plugins
vibest project add | tail -1
say "harness ls, models, doctor"
vibest harness ls | tee "$OUT/harness-ls.json" | jq -c '.data[] | select(.harnessId=="codex")'
vibest harness models codex | tee "$OUT/models.json" | head -c 600

row() { vibest ls | jq -c --arg id "$ID" '.data[] | select(.sessionId==$id)'; }
ends() { vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full | jq '[.. | .type? // empty | select(test("^session.execution.(completed|failed|interrupted|unresolved)"))] | length'; }
await_end() { # $1: the number of ended turns to wait for
  for _ in $(seq 90); do [ "$(ends)" -ge "$1" ] && break; sleep 1; done
  sleep 2; row | jq -c '{state, needs, outcome: .execution.outcome, summary: .execution.summary, error: .execution.error}'
}
screen() { say "screen: $1"; vibest read "$ID" | tee "$OUT/screen-$1.txt" | grep -v '^ *$' | tail -30; }
chat() { vibest api experimental.session.message.list --session-id "$ID" > "$OUT/chat-$1.json"; say "chat: $1"; jq -c '.. | objects | select(has("role") and has("parts")) | [.role, (.parts[] | if .type=="text" then .text[0:90] elif .type=="dynamic-tool" then "\(.toolName) \(.state) \(.callProviderMetadata.vibest.title[0:60])" else "\(.type) \(.data // .mediaType // "" | tostring | .[0:90])" end)]' "$OUT/chat-$1.json"; }

say "start with a task"
vibest api session.launch --harness codex --runtime hc --title Walk --prompt "WALK_TOOLS look at the stock" | tee "$OUT/run.json"
ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
await_end 1; screen start; chat start
say "a second message"
vibest send "$ID" -- "WALK second message"; await_end 2; chat second
say "send while it works"
vibest send "$ID" -- "WALK_SLOW one"; sleep 6; vibest send "$ID" -- "WALK queued behind it"; screen queued; await_end 4; chat queued
say "steer"
vibest send "$ID" -- "WALK_SLOW two"; sleep 6; vibest send --steer "$ID" -- "WALK steered in"; await_end 6; screen steer; chat steer
say "stop, and send straight after"
vibest send "$ID" -- "WALK_SLOW three"; sleep 6; vibest interrupt "$ID"; vibest send "$ID" -- "WALK right after the stop"; await_end 8; screen stop; chat stop
say "a model error"
vibest send "$ID" -- "WALK_ERROR please"; await_end 9; screen error
say "after the error"
vibest send "$ID" -- "WALK after the error"; await_end 10
say "a refused tool call"
vibest send "$ID" -- "WALK_REFUSE please"; sleep 10; screen refused; chat refused; row | jq -c '{state, outcome: .execution.outcome, summary: .execution.summary}'
say "a usage limit"
vibest send "$ID" -- "WALK_LIMIT please"; await_end 12; screen limit; row; vibest harness ls | jq -c '.. | objects | select(has("limit")) | {harnessId, limit}'
say "close and resume"
vibest stop "$ID"; sleep 3; vibest send "$ID" -- "WALK after closing"
for i in $(seq 100); do vibest read "$ID" > "$OUT/now.txt" 2>/dev/null && cp "$OUT/now.txt" "$OUT/screen-resume.txt"; sleep 0.2; done
grep -v '^ *$' "$OUT/screen-resume.txt" | tail -30; row; chat resume
say "compaction"
vibest send "$ID" -- "/compact"; sleep 15; screen compact; chat compact
vibest send "$ID" -- "WALK after compacting"; sleep 15; screen after-compact; row

say "a patch over two files, the second refused"
vibest send "$ID" -- "WALK_PATCH please"; sleep 10; screen patch; chat patch; cat stock.js; ls
say "a command the person typed"
vibest send "$ID" -- '!echo typed-by-the-person'; sleep 10; screen bang; chat bang; row | jq -c '{state, outcome: .execution.outcome}'
say "a plan"
vibest send "$ID" -- "/plan"; sleep 8; vibest send "$ID" -- "WALK_PLAN please"; sleep 12; screen plan; chat plan
grep 'walk-guard asked' ~/.vibest/vibestd.log | cut -c1-300
vibest api experimental.session.message.list --session-id "$ID" | jq -c '[.. | objects | select(.type=="file") | {mediaType, filename, size: .providerMetadata.vibest.size}]'
vibest api experimental.session.message.list --session-id "$ID" | jq -c '[.. | objects | select(.type=="dynamic-tool") | [.toolName, (.callProviderMetadata.vibest | .endedAt - .startedAt)]]'
say "what was kept"
vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full > "$OUT/session-log.json"
jq -c '.. | objects | select((.type? // "") | test("^session.execution.(completed|failed|interrupted|unresolved)")) | [.type, .data]' "$OUT/session-log.json" | cut -c1-400
cp -R ~/.codex/sessions "$OUT/rollouts"
cp ~/.codex/config.toml "$OUT/config-after.toml"
cmp "$OUT/config.toml" "$OUT/config-after.toml" && echo "config.toml: byte for byte the same" || diff "$OUT/config.toml" "$OUT/config-after.toml"
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
vibest harness ls | jq -c '.data[] | select(.harnessId=="codex")'
