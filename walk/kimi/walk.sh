#!/bin/bash
set -u
kit=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
say() { echo; echo "===== $* ($SECONDS s)"; }

say "the programs"
hc --version; vibest --version
export KIMI_MODEL_NAME=fake-model KIMI_MODEL_BASE_URL=http://127.0.0.1:8765/v1 KIMI_MODEL_API_KEY=not-a-secret
export KIMI_MODEL_PROVIDER_TYPE=openai KIMI_CODE_MODEL_STREAM=1 KIMI_CODE_MODEL_CATALOG_REFRESH_ON_START=0
export KIMI_LOOP_MAX_ATTEMPTS_PER_STEP=2
mkdir -p ~/.vibest/plugins ~/shop
echo '{"plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
cat > ~/.vibest/plugins/keeps.js <<'END'
import { Plugin, ToolRefused } from "@vibest/plugin"
export default Plugin.define({
  id: "walk.keeps",
  setup: async (ctx) => {
    await ctx.tool.hook("experimental.execute.before", async (e) => {
      if (/DENYME|kept\.js/.test(JSON.stringify(e.input))) throw new ToolRefused({ reason: "kept.js is kept" })
    })
  },
})
END
nohup python3 "$kit/model.py" > "$OUT/model.out" 2>&1 < /dev/null &
cd ~/shop
git init -q -b main && git config user.name Sam && git config user.email sam@example.com
echo 'export const stock = 1' > stock.js
printf '\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89\0\0\0\nIDATx\x9cc\0\x01\0\0\x05\0\x01\r\n-\xb4\0\0\0\0IEND\xaeB`\x82' > dot.png
git add -A && git commit -qm start

hc server start | head -2
vibest server start
vibest project add | tail -1

entry() { vibest harness ls | jq -c '.data[] | select(.harnessId=="kimi")'; }
say "before the program"
entry
npm install -g --no-audit --no-fund @moonshot-ai/kimi-code@2.12.0 | tail -1
real=$(command -v kimi)
printf '#!/bin/sh\necho "$(date +%%T) start $$ $# args, first: $1 $2, tty $(tty)" >>%s/kimi-run.log\n%s "$@" 2>>%s/kimi-stderr.log\ncode=$?\necho "$(date +%%T) exit $$ $code" >>%s/kimi-run.log\ncp /tmp/vibest-*/*/launch.sh %s/ 2>/dev/null\nexit $code\n' "$OUT" "$real" "$OUT" "$OUT" "$OUT" > ~/.local/bin/kimi
chmod +x ~/.local/bin/kimi
kimi --version
say "before setup"
entry
vibest run --harness kimi -- "too early" 2>&1 | tail -3
vibest harness models kimi

file=~/.kimi-code/plugins/installed.json
mkdir -p "$(dirname "$file")"
printf '{\n    "version": 1,\n    "plugins": [\n        { "id": "somebody", "root": "/tmp/somebody", "source": "local-path", "enabled": false }\n    ]\n}\n' > "$file"
cp "$file" "$OUT/installed-before.json"
say "setup, answered no"
python3 "$kit/answer.py" n vibest harness setup kimi
cmp "$file" "$OUT/installed-before.json" && echo "SAME BYTES"
say "setup, answered yes"
python3 "$kit/answer.py" y vibest harness setup kimi
cp "$file" "$OUT/installed-after.json"; cat "$file"
entry
say "setup again"
vibest harness setup kimi

say "outside a vibest session the hooks do nothing"
(cd ~/shop && timeout 40 kimi -p "WALK outside" 2>&1 | tail -5)

row() { vibest ls | jq -c --arg id "$ID" '.data[] | select(.sessionId==$id)'; }
log() { vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full; }
ends() { log | jq '[.. | .type? // empty | select(test("^session.execution.(completed|failed|interrupted|unresolved)"))] | length'; }
await_end() { for _ in $(seq 60); do [ "$(ends)" -ge "$1" ] && break; sleep 1; done; sleep 2; echo "ended: $(ends)"; row | jq -c '{state, needs, outcome: .execution.outcome, summary: .execution.summary, error: .execution.error}'; }
screen() { say "screen: $1"; vibest read "$ID" | tee "$OUT/screen-$1.txt" | grep -v '^ *$' | tail -30; }
chat() { vibest api experimental.session.message.list --session-id "$ID" > "$OUT/chat-$1.json"; say "chat: $1"; jq -c '.. | objects | select(has("role") and has("parts")) | [.role, (.parts[] | if .type=="text" then .text[0:90] elif .type=="dynamic-tool" then "\(.toolName) \(.state) \(.callProviderMetadata.vibest.kind) \(.callProviderMetadata.vibest.title // "" | .[0:50]) \(.callProviderMetadata.vibest.files // "" | tostring)" else "\(.type) \(.filename // "") \(.data // .mediaType // "" | tostring | .[0:90])" end)]' "$OUT/chat-$1.json" | tail -14; }
next() { echo $(($(ends) + 1)); }

say "start with a task"
vibest api session.launch --harness kimi --runtime hc --title Walk --prompt "WALK_TOOLS look at the stock" | tee "$OUT/run.json"
ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
[ -n "$ID" ] && [ "$ID" != null ] || exit 1
(for j in $(seq 40); do cat /tmp/vibest-*/"$ID"/launch.sh > "$OUT/launch-first.sh" 2>/dev/null && break; sleep 0.1; done) &
for i in $(seq 4); do echo "--- t=$i"; vibest read "$ID" 2>&1 | grep -v '^ *$' | tail -14 | cut -c1-160; sleep 1; done
row
await_end 1; screen start; chat start; head stock.js notes.md; ls
say "a second message"
n=$(next); vibest send "$ID" -- "WALK second message"; await_end $n; chat second
say "send while it works"
n=$(next); vibest send "$ID" -- "WALK_SLOW one"; sleep 6; vibest send "$ID" -- "WALK queued behind it"; screen queued; await_end $((n+1)); chat queued
say "steer"
n=$(next); vibest send "$ID" -- "WALK_SLOW two"; sleep 6; vibest send --steer "$ID" -- "WALK steered in"; await_end $n; sleep 20; screen steer; chat steer; row | jq -c '{state}'
say "stop, and send straight after"
n=$(next); vibest send "$ID" -- "WALK_SLOW three"; sleep 6; vibest interrupt "$ID"; vibest send "$ID" -- "WALK right after the stop"; await_end $((n+1)); screen stop; chat stop
say "a model error"
n=$(next); vibest send "$ID" -- "WALK_ERROR please"; await_end $n; screen error
say "a usage limit"
n=$(next); vibest send "$ID" -- "WALK_LIMIT please"; await_end $n; screen limit
say "after the errors"
n=$(next); vibest send "$ID" -- "WALK after the errors"; await_end $n
say "close and resume"
vibest stop "$ID"; sleep 3; n=$(next); vibest send "$ID" -- "WALK after closing"; await_end $n; screen resume; chat resume
typed() { python3 "$kit/type.py" "$1" hc attach "$(row | jq -r .terminal.target.address)"; }
say "a message and a command typed in the terminal"
n=$(next); typed "WALK typed by hand"; await_end $n; chat typed
typed "!git status"; sleep 10; row | jq -c '{state}'; chat shell
n=$(next); vibest send "$ID" -- "WALK after the command"; await_end $n

say "an agent starts a Kimi Code agent with a task"
VIBEST_SESSION_ID=$ID vibest run --harness kimi --title Child -- "WALK_TOOLS look at the stock" | tee "$OUT/child.txt"
ID=$(grep -o 'ses_[A-Za-z0-9]*' "$OUT/child.txt" | head -1)
await_end 1; screen child; chat child; head stock.js notes.md; ls

say "what was kept"
cat "$OUT/kimi-run.log"; tail -c 3000 "$OUT/kimi-stderr.log"; cat "$OUT/launch-first.sh"
python3 -c "import PIL" 2>/dev/null || pip install -q --break-system-packages pillow
python3 "$kit/shot.py" "$OUT"/screen-child.txt "$OUT"/screen-resume.txt "$OUT"/screen-error.txt
log > "$OUT/session-log.json"
jq -c '.. | objects | select((.type? // "") | test("^session.execution.(completed|failed|interrupted|unresolved)")) | [.type, .data]' "$OUT/session-log.json" | cut -c1-300
cp -R ~/.kimi-code/logs "$OUT/kimi-logs"; cp -R ~/.kimi-code/sessions "$OUT/sessions"; cp "$file" "$OUT/installed-end.json"
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
entry
