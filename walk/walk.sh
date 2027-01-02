#!/bin/bash
# The oh-my-pi walk: the real program in herdr-core against the scripted model in model.mjs, used as a person would.
set -u
kit=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
say() { echo; echo "===== $* ($SECONDS s)"; }

say "the programs"
npm install -g --no-audit --no-fund @oh-my-pi/pi-coding-agent@19.9.2 | tail -1
ln -sf "$(command -v omp)" ~/.local/bin/omp
bun --version; omp --version; hc --version; vibest --version
mkdir -p ~/.omp/agent ~/.vibest
cat > ~/.omp/agent/models.yml <<END
providers:
  walk:
    baseUrl: http://127.0.0.1:8931/v1
    apiKey: walk-no-key
    api: openai-completions
    models:
      - id: m
        name: Walk Model
        reasoning: true
        input: [text, image]
        contextWindow: 128000
        maxTokens: 4096
END
cat > ~/.omp/agent/config.yml <<END
modelRoles:
  default: walk/m
startup:
  setupWizard: false
  checkUpdate: false
retry:
  enabled: false
END
cp ~/.omp/agent/config.yml "$OUT/config-before.yml"
echo '{"plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
MODEL_LOG=$OUT/model.log nohup node "$kit/model.mjs" > "$OUT/model.out" 2>&1 < /dev/null &

mkdir -p ~/shop && cd ~/shop
git init -q -b main && git config user.name Sam && git config user.email sam@example.com
echo 'export const stock = 1' > stock.js
echo 'export const kept = 1' > kept.js
mkdir -p ~/.vibest/plugins
cat > ~/.vibest/plugins/keeps.js <<'END'
import { Plugin, ToolRefused } from "@vibest/plugin"
export default Plugin.define({
  id: "walk.keeps",
  setup: async (ctx) => {
    await ctx.tool.hook("experimental.execute.before", async (e) => {
      if (e.tool === "edit" && String(e.input.path).endsWith("kept.js")) throw new ToolRefused({ reason: "kept.js is kept" })
    })
  },
})
END
node -e 'const z=require("zlib"),fs=require("fs"),c=require("crypto");const W=48;const raw=Buffer.concat(Array.from({length:W},()=>Buffer.concat([Buffer.from([0]),c.randomBytes(W*3)])));const chunk=(t,d)=>{const b=Buffer.concat([Buffer.from(t),d]);const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const k=Buffer.alloc(4);k.writeUInt32BE(z.crc32(b));return Buffer.concat([l,b,k])};const h=Buffer.alloc(13);h.writeUInt32BE(W,0);h.writeUInt32BE(W,4);h[8]=8;h[9]=2;fs.writeFileSync("noise.png",Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",h),chunk("IDAT",z.deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]))'
git add -A && git commit -qm start

hc server start | head -2
vibest server start
vibest project add | tail -1
say "harness ls, models, doctor"
vibest harness ls | tee "$OUT/harness-ls.json" | jq -c '.data[] | select(.harnessId=="omp")'
vibest harness models omp | tee "$OUT/models.json" | head -c 900; echo
vibest doctor 2>&1 | grep -i omp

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

say "start with a task"
vibest api session.launch --harness omp --runtime hc --title Walk --prompt "WALK_TOOLS look at the stock" | tee "$OUT/run.json"
ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
[ -n "$ID" ] && [ "$ID" != null ] || exit 1
await_end 1; screen start; chat start
say "a second message"
n=$(next); vibest send "$ID" -- "WALK second message"; await_end $n; chat second
say "send while it works"
n=$(next); vibest send "$ID" -- "WALK_SLOW one"; sleep 6; vibest send "$ID" -- "WALK queued behind it"; screen queued; await_end $((n+1)); chat queued
say "steer"
n=$(next); vibest send "$ID" -- "WALK_SLOW two"; sleep 6; vibest send --steer "$ID" -- "WALK steered in"; await_end $n; sleep 20; screen steer; chat steer
say "stop, and send straight after"
n=$(next); vibest send "$ID" -- "WALK_SLOW three"; sleep 6; vibest interrupt "$ID"; vibest send "$ID" -- "WALK right after the stop"; await_end $((n+1)); screen stop; chat stop
say "a question"
n=$(next); vibest send "$ID" -- "WALK_ASK me"; sleep 8; screen question; vibest api experimental.session.form.list --session-id "$ID" | tee "$OUT/forms.json" | head -c 900; echo
FORM=$(jq -r '[.. | objects | .formId? // .id? // empty][0] // empty' "$OUT/forms.json"); KEY=$(jq -r '[.. | objects | .key? // empty][0] // empty' "$OUT/forms.json")
[ -n "$FORM" ] && vibest api experimental.session.form.reply --session-id "$ID" --form-id "$FORM" --data "{\"answer\":{\"$KEY\":\"Red\"}}" | head -c 600
await_end $n; screen answered; chat question
say "a model error"
n=$(next); vibest send "$ID" -- "WALK_ERROR please"; await_end $n; screen error
say "after the error"
n=$(next); vibest send "$ID" -- "WALK after the error"; await_end $n
say "a message typed in the terminal"
typed() { python3 "$kit/type.py" "$1" hc attach "$(row | jq -r .terminal.target.address)"; }
n=$(next); typed "WALK typed by hand"; await_end $n; chat typed
say "close and resume"
vibest stop "$ID"; sleep 3; n=$(next); vibest send "$ID" -- "WALK after closing"; await_end $n; screen resume; chat resume
say "compaction"
vibest send "$ID" -- "/compact"; sleep 15; screen compact; chat compact; row
say "a usage limit"
n=$(next); vibest send "$ID" -- "WALK_LIMIT please"; await_end $n; screen limit; row
say "/new in the terminal"
typed "/new"; sleep 5; screen new; n=$(next); vibest send "$ID" -- "WALK in the new conversation"; await_end $n; chat new

say "an edit over two files, one of them kept"
n=$(next); vibest send "$ID" -- "WALK_TWO please"; await_end $n; chat two; head stock.js kept.js; grep -h "kept.js is kept" -r ~/.omp/agent/sessions | head -c 300; echo
# $1: what is typed by hand; then an ordinary send, which has to arrive
then_send() {
  before=$(ends); typed "$1"; sleep 15; echo "ended: $before -> $(ends)"; row | jq -c '{state, needs}'
  n=$(next); vibest send "$ID" -- "WALK after $2"; await_end $n; screen "after-$2"; chat "after-$2"
}
say "!git status typed"
then_send "!git status" shell
say "/compact typed"
then_send "/compact" compact-typed
say "/plan with a task typed"
then_send "/plan WALK_PLAN please" plan
vibest api experimental.session.form.list --session-id "$ID"

say "what was kept"
python3 -c "import PIL" 2>/dev/null || pip install -q --break-system-packages pillow
python3 "$kit/shot.py" "$OUT"/screen-start.txt "$OUT"/screen-question.txt "$OUT"/screen-limit.txt
log > "$OUT/session-log.json"
jq -c '.. | objects | select((.type? // "") | test("^session.execution.(completed|failed|interrupted|unresolved)")) | [.type, .data]' "$OUT/session-log.json" | cut -c1-300
cp -R ~/.omp/agent/sessions "$OUT/sessions"; cp -R ~/.omp/agent/blobs "$OUT/blobs"
cp ~/.omp/agent/config.yml "$OUT/config-after.yml"
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
cp ~/.omp/logs/*.log "$OUT/" 2>/dev/null
vibest harness ls | jq -c '.data[] | select(.harnessId=="omp")'
