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
    timeout 10 hc server stop || true
  else
    timeout 35 script -qec 'stty cols 100; time vibest attention ls; time vibest issue get 1; time vibest ls; cat closing.txt' "$OUT/final.txt" || true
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
bash trial/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
cd "$HOME/shop"
jq -r '.data[0].sessionId' "$OUT/sessions.json" > /tmp/shop-lead
timeout 30 script -qec 'vibest issue create "Check the station pickup page against the sign"; time vibest send "$(cat /tmp/shop-lead)" -- "Give the closing time check to the counter helper on I-1 and ask me to confirm the sign."' "$OUT/start.txt"
sleep 18
jq -r '[.at,.last,.text,(.step|tojson)] | @tsv' "$OUT/model.log" > "$OUT/inputs.txt"
timeout 20 script -aqec 'vibest attention ls; vibest issue get 1' "$OUT/start.txt"
