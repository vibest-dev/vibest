set -u
kit=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT" ~/.vibest
say() { echo; echo "===== $* ($SECONDS s)"; }
echo '{"plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
shop() {
  mkdir -p ~/shop && cd ~/shop
  git init -q -b main && git config user.name Sam && git config user.email sam@example.com
  echo 'export const stock = 1' > stock.js
  printf '\x89PNG\r\n\x1a\n' > dot.png
  git add -A && git commit -qm start
  hc server start | head -2
  vibest server start
  vibest project add | tail -1
}
row() { vibest ls | jq -c --arg id "$ID" '.data[] | select(.sessionId==$id)'; }
ends() { vibest api experimental.session.log --session-id "$ID" --after 0 --limit 500 --full | jq '[.. | .type? // empty | select(test("^session.execution.(completed|failed|interrupted|unresolved)"))] | length'; }
await_end() { for _ in $(seq 90); do [ "$(ends)" -ge "$1" ] && break; sleep 1; done; sleep 2; echo "ended: $(ends)"; row | jq -c '{state, needs, outcome: .execution.outcome, summary: .execution.summary, error: .execution.error}'; }
screen() { say "screen: $1"; vibest read "$ID" | grep -v '^ *$' | tail -25; }
entry() { vibest harness ls | jq -c --arg h "$H" '.data[] | select(.harnessId==$h) | .status'; }
session() {
  say "start with a task"
  vibest api session.launch --harness "$H" --runtime hc --title Walk --prompt "WALK_TOOLS look at the stock" | tee "$OUT/run.json"
  ID=$(jq -r .sessionId "$OUT/run.json" | head -1)
  await_end 1; screen start; cat ~/shop/stock.js
  say "a second message"; vibest send "$ID" -- "WALK second message"; await_end 2
  say "close and resume"; vibest stop "$ID"; sleep 3; vibest send "$ID" -- "WALK after closing"; await_end 3; screen resume
}
