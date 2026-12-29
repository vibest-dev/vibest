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
  timeout 40 script -qec 'stty cols 110; vibest ls; vibest ls --stopped; vibest attention ls; vibest automation ls; vibest issue get 1; vibest issue get 2; cat stage.txt poster.txt 2>&1 || true' "$OUT/final.txt" || true
  jq -r '[.at,.last,.text,(.step|tojson)] | @tsv' "$OUT/model.log" > "$OUT/inputs.txt" || true
  timeout 10 hc server stop || true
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
bash trial/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
cd "$HOME/shop"
jq -r '.data[0].sessionId' "$OUT/sessions.json" > /tmp/shop-lead
timeout 40 script -qec 'stty cols 110; time vibest issue create "Set up chairs and mic for the New Year reading"; time vibest issue create "Print door poster and evening hours sheet"; time vibest send "$(cat /tmp/shop-lead)" -- "Split the reading prep between Stage on I-1 and Signage on I-2."' "$OUT/start.txt"
for _ in $(seq 30); do
  if vibest attention ls | jq -e '(.data | length) >= 1' > /dev/null 2>&1; then break; fi
  sleep 2
done
sleep 5
jq -r '[.at,.last,.text,(.step|tojson)] | @tsv' "$OUT/model.log" > "$OUT/inputs-start.txt" || true
timeout 25 script -aqec 'vibest ls; vibest attention ls; vibest issue get 1; vibest issue get 2' "$OUT/start.txt"
