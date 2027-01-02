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

vibest api session.launch --harness copilot --runtime hc --title Probe --prompt "WALK first" | tee "$OUT/run.json"
ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
for i in $(seq 1 10); do sleep 2; say "t$i"; vibest read "$ID" | grep -E "trust|❯|Answer|Working" | head -5; done
vibest api experimental.session.log --session-id "$ID" --after 0 --limit 100 --full > "$OUT/session-log.json"
cp ~/.vibest/vibestd.log "$OUT/"
cp /tmp/walkdbg "$OUT/"; cut -c1-200 /tmp/walkdbg | head -40
ls -la ~/vibest ~/vibest/bin ~/.vibest
grep -rlac WALKDBG ~/vibest | head; grep -rhao "WALKDBG[^\"\x60]\{0,40\}" ~/vibest | sort | uniq -c
ps aux | grep -i "[v]ibestd" | cut -c1-250
grep -r -c . ~/.vibest/logs 2>/dev/null | head
grep -h WALKDBG ~/.vibest/vibestd.log | cut -c1-200 | head -40
jq -c '.. | objects | select((.type? // "")|test("session\\.execution")) | [.createdAt, .type, .data.executionId]' "$OUT/session-log.json"
