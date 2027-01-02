#!/bin/bash
# The Kilo walk: the real program in herdr-core against the scripted model in model.mjs, used as a person would.
set -u
kit=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
say() { echo; echo "===== $* ($SECONDS s)"; }

say "the programs"
sudo apt-get install -y -qq imagemagick fonts-dejavu-core > /dev/null
npm install -g --no-audit --no-fund @kilocode/cli@7.11.3 | tail -1
kilo --version; hc --version; vibest --version
export KILO_DISABLE_AUTOUPDATE=1
mkdir -p ~/.config/kilo ~/.vibest
cat > ~/.config/kilo/kilo.json <<'END'
{
  "model": "fake/m",
  "provider": {
    "fake": {
      "npm": "@ai-sdk/openai-compatible",
      "options": { "baseURL": "http://127.0.0.1:8931/v1", "apiKey": "test" },
      "models": { "m2": { "name": "m2", "tool_call": true, "limit": { "context": 100000, "output": 2000 } }, "m": { "name": "m", "tool_call": true, "reasoning": true, "attachment": true, "modalities": { "input": ["text", "image"], "output": ["text"] }, "interleaved": "reasoning_content", "limit": { "context": 100000, "output": 2000 } } }
    }
  }
}
END
cp ~/.config/kilo/kilo.json "$OUT/config.json"
echo '{"plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
MODEL_LOG=$OUT/model.log nohup node "$kit/model.mjs" > "$OUT/model.out" 2>&1 < /dev/null &

mkdir -p ~/shop && cd ~/shop
git init -q -b main && git config user.name Sam && git config user.email sam@example.com
echo 'export const stock = 1' > stock.js
echo iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg== | base64 -d > dot.png
git add -A && git commit -qm start

hc server start | head -2
mkdir -p ~/.vibest/plugins && cp "$kit/guard.mjs" ~/.vibest/plugins/walk-guard.mjs
vibest server start
vibest doctor | grep -i plugins
vibest project add | tail -1
say "harness ls, models"
vibest harness ls | tee "$OUT/harness-ls.json" | jq -c '.data[] | select(.harnessId=="kilo")'
vibest harness models kilo | tee "$OUT/models.json" | head -c 600
sleep 5; cmp "$OUT/config.json" ~/.config/kilo/kilo.json && echo "kilo.json after start-up and listing: byte for byte the same"

row() { vibest ls | jq -c --arg id "$ID" '.data[] | select(.sessionId==$id)'; }
log() { vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full; }
ends() { log | jq '[.. | .type? // empty | select(test("^session.execution.(completed|failed|interrupted|unresolved)"))] | length'; }
await_end() { # $1: how many more turns must end
  want=$((seen + ${1:-1}))
  for _ in $(seq 60); do [ "$(ends)" -ge "$want" ] && break; sleep 1; done
  sleep 3; seen=$(ends); echo "ended turns: $seen (wanted $want)"
  row | jq -c '{state, needs, outcome: .execution.outcome, summary: .execution.summary, error: .execution.error}'
}
screen() {
  say "screen: $1"; vibest read "$ID" | tee "$OUT/screen-$1.txt" | grep -v '^ *$' | tail -30
  convert -background '#101010' -fill '#e8e8e8' -font DejaVu-Sans-Mono -pointsize 14 label:"$(sed 's/\\/\\\\/g; s/%/%%/g' "$OUT/screen-$1.txt")" "$OUT/screen-$1.png" || echo "no picture of $1"
}
chat() { vibest api experimental.session.message.list --session-id "$ID" > "$OUT/chat-$1.json"; say "chat: $1"; jq -c '.. | objects | select(has("role") and has("parts")) | [.role, (.parts[] | if .type=="text" then .text[0:100] elif .type=="dynamic-tool" then "\(.toolName) \(.state) \(.callProviderMetadata.vibest.title[0:60]) \(.callProviderMetadata.vibest.endedAt - .callProviderMetadata.vibest.startedAt)ms" else "\(.type) \(.data // .mediaType // "" | tostring | .[0:100]) \(.filename // "") \(.providerMetadata.vibest.size // "")" end)]' "$OUT/chat-$1.json"; }
seen=0

say "start with a task"
vibest api session.launch --harness kilo --runtime hc --title Walk --prompt "MODE-TOOLS look at the stock" | tee "$OUT/run.json"
ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
await_end; screen start; chat start
say "a second message"
vibest send "$ID" -- "MODE-REPLY second message"; await_end; chat second
say "send while it works"
vibest send "$ID" -- "MODE-SLOW one"; sleep 6; vibest send "$ID" -- "MODE-REPLY queued behind it"; screen queued; await_end 2; chat queued
say "steer"
vibest send "$ID" -- "MODE-SLOW two"; sleep 6; vibest send --steer "$ID" -- "MODE-REPLY steered in"; await_end; screen steer; chat steer
say "stop, and send straight after"
vibest send "$ID" -- "MODE-SLOW three"; sleep 6; vibest interrupt "$ID"; vibest send "$ID" -- "MODE-REPLY right after the stop"; await_end 2; screen stop; chat stop
say "a refused tool call"
vibest send "$ID" -- "MODE-REFUSE please"; await_end; screen refused; chat refused; ls; grep 'walk-guard asked' ~/.vibest/vibestd.log | cut -c1-300
say "a question"
vibest send "$ID" -- "MODE-ASK ask me"; sleep 10; screen question; row | jq -c '{state, needs}'
vibest api experimental.session.form.list --session-id "$ID" | tee "$OUT/forms.json"; echo
FORM=$(jq -r '[.. | .id? // empty][0]' "$OUT/forms.json")
vibest api experimental.session.form.reply --session-id "$ID" --form-id "$FORM" --data '{"answer":{"q0":"Blue"}}'; echo
await_end; screen answered; chat answered
say "a model error"
vibest send "$ID" -- "MODE-400 fail"; await_end; screen error
say "a usage limit"
vibest send "$ID" -- "MODE-429 limit"; await_end; screen limit; row; vibest harness ls | jq -c '.data[] | select(.harnessId=="kilo")'
say "after the errors"
vibest send "$ID" -- "MODE-REPLY after the errors"; await_end
say "close and resume"
vibest stop "$ID"; sleep 3; vibest send "$ID" -- "MODE-REPLY after closing"; await_end; screen resume; chat resume
launch() { # $1: title, rest: extra flags
  t=$1; shift
  vibest api session.launch --harness kilo --runtime hc --title "$t" "$@" | tee "$OUT/run-$t.json"
  ID=$(jq -r .sessionId "$OUT/run-$t.json" | head -1); seen=0
}
term() { row | jq -r .terminal.target.address; }
type_line() { hc send "$(term)" "$1"; sleep "${2:-6}"; }
asked() { grep -c "$1" "$OUT/model.log"; }

say "with a kilo daemon running, the tool is still refused"
kilo daemon start; kilo daemon status
launch Daemon --model fake/m --prompt "MODE-REFUSE under the daemon"
await_end; screen daemon; chat daemon; ls; grep -c 'walk-guard asked write' ~/.vibest/vibestd.log
kilo daemon stop

say "opened empty with the second model, first written to from the chat"
launch Empty --model fake/m2
sleep 10; vibest send "$ID" -- "MODE-REPLY hello second model"; await_end; screen empty
grep 'hello second model' "$OUT/model.log" | jq -c '{model, title}'

say "undo with the chat open"
vibest send "$ID" -- "MODE-UNDO to be undone"; await_end
vibest api experimental.session.message.list --session-id "$ID" > "$OUT/undo-before.json"; chat before-undo
type_line /undo; screen undone; chat undone
CURSOR=$(jq -r '.cursor.previous // empty' "$OUT/undo-before.json")
vibest api experimental.session.message.list --session-id "$ID" --cursor "$CURSOR" | head -c 1500; echo
vibest api experimental.session.message.list --session-id "$ID" > "$OUT/undo-after.json"; chat read-again
CURSOR=$(jq -r '.cursor.previous // empty' "$OUT/undo-after.json"); echo "cursor: ${#CURSOR} characters: $CURSOR"; echo "lines with the file's content: $(echo "$CURSOR" | grep -c UNDONE-CONTENT) $(echo "$CURSOR" | grep -c 'diff --git')"
ls; type_line /redo; chat redone

say "/new after a resume runs nothing again"
vibest stop "$ID"; sleep 3; vibest send "$ID" -- "MODE-REPLY the resumed task"
for _ in $(seq 60); do [ "$(asked 'the resumed task')" -ge 1 ] && break; sleep 1; done
sleep 10; screen resumed-task
before=$(asked 'the resumed task'); type_line /new 12; screen new-after-resume
echo "requests with the task: $before before /new, $(asked 'the resumed task') after"

say "a compaction that succeeds"
launch Compact --model fake/m --prompt "MODE-REPLY before the overflow"; await_end
vibest send "$ID" -- "MODE-OVERFLOW too long"; await_end; sleep 5; screen compacted; chat compacted; row | jq -c '{state, outcome: .execution.outcome, error: .execution.error}'

say "a plan in Plan mode"
echo '{"default_agent":"plan"}' > kilo.json
launch Planmode --model fake/m --prompt "MODE-REPLY plan start"; await_end; screen plan-mode
type_line "MODE-PLAN plan it" 20; screen plan; chat plan
vibest api experimental.session.form.list --session-id "$ID"; echo

say "what was kept"
log > "$OUT/session-log.json"
cp ~/.local/share/kilo/log/*.log "$OUT/" 2>/dev/null
diff "$OUT/config.json" ~/.config/kilo/kilo.json
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
