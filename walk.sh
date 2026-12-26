#!/bin/bash
set -euo pipefail
[ "$CI" = true ]
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
root=$PWD
export OUT=$PWD/walk-out WHO=pi GIT_PAGER=cat
mkdir -p "$OUT"
if [ -n "${1:-}" ]; then
  . "$HOME/.agents-env"
  cd "$HOME/shop"
  if [ "$1" = before ]; then
    timeout 120 python3 "$root/pickup/desk.py" before
  else
    timeout 30 script -qec 'stty cols 96; time vibest attention ls; time vibest issue get 1; time vibest automation ls; cat till.txt handbook.txt; time vibest ls' "$OUT/final.txt"
    timeout 95 python3 "$root/pickup/help.py"
    jq -r '[.at,.last,.text,(.step|tojson)] | @tsv' "$OUT/model.log" > "$OUT/inputs.txt"
    timeout 10 hc server stop || true
  fi
  exit 0
fi
mkdir -p "$HOME/.local/bin" "$HOME/hc"
npm install --prefix "$HOME/agents" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0
ln -s "$HOME/agents/node_modules/.bin/pi" "$HOME/.local/bin/pi"
curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar -xz -C "$HOME/hc"
ln -s "$HOME/hc/herdr-core" "$HOME/.local/bin/hc"
ln -s "$HOME/hc/herdr-core" "$HOME/.local/bin/herdr-core"
git config --global user.name Shop
git config --global user.email shop@example.com
sed 's/--prompt "Read the project"/--prompt "Lead the shop opening"/g' trial/world.sh > pickup/world.sh
sed '/^const ASKS = \[$/r pickup/answers.js' trial/model.mjs | sed -e 's/How many days should somebody stay signed in?/How many days should we hold a pickup order?/' -e 's/The sign-in page/The pickup page/' -e 's/Keep people signed in/Hold pickup orders/g' -e 's/30 days/2 days/g' > pickup/model.mjs
bash pickup/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
cd "$HOME/shop"
jq -r '.data[0].sessionId' "$OUT/sessions.json" > /tmp/shop-lead
timeout 30 script -qec 'vibest issue create "Agree on pickup instructions for staff and till"; time vibest send "$(cat /tmp/shop-lead)" -- "Divide the pickup job between Handbook and Till on I-1. Ask me for the duration and check the two agree."; vibest automation create "Opening check" --at "in 1 hour" --send-to "$(cat /tmp/shop-lead)" -- "Opening cross-check: read the till and staff wording together."' "$OUT/start.txt"
sleep 18
