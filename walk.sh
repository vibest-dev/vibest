#!/bin/bash
# Disposable runner only. Lead and helper share the same scripted model throughout.
set -euo pipefail
[ "$CI" = true ]
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
root=$PWD
export OUT=$PWD/walk-out WHO=pi
mkdir -p "$OUT"
if [ "${1:-}" = before ]; then
  . "$HOME/.agents-env"
  python3 train/desk.py before
  exit 0
fi
if [ "${1:-}" = finish ]; then
  . "$HOME/.agents-env"
  cd "$HOME/shop"
  export GIT_PAGER=cat
  timeout 30 script -qec 'vibest ls | jq -r ".data[] | [.title,.harness,.state,.needs,.execution.outcome] | @tsv"; vibest issue get 1; vibest attention ls; vibest automation ls; cat till.txt handbook.txt; if grep -qx 30 till.txt && grep -qx "Stay signed in for 30 days." handbook.txt; then vibest issue update 1 --status done; fi' "$OUT/final.txt"
  jq -r '[.at,.last,.text,(.step|tojson)] | @tsv' "$OUT/model.log" > "$OUT/inputs.txt"
  timeout 8 hc server stop || true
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
sed 's/--prompt "Read the project"/--prompt "Lead the shop opening"/g' trial/world.sh > train/world.sh
sed '/^const ASKS = \[$/r train/answers.txt' trial/model.mjs > train/model.mjs
bash train/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
cd "$HOME/shop"
jq -r '.data[0].sessionId' "$OUT/sessions.json" > /tmp/shop-lead
timeout 30 script -qec 'vibest issue create "Make sign-in consistent on the till and in the handbook"; time vibest send "$(cat /tmp/shop-lead)" -- "Divide the sign-in job between Handbook and Till on I-1. Ask me for the duration and check the two agree."' "$OUT/start.txt"
sleep 18
vibest ls | jq -c '.data[] | [.title,.harness,.state,.needs,.execution.outcome]' > "$OUT/team.txt"
vibest issue get 1 >> "$OUT/team.txt"
vibest attention ls >> "$OUT/team.txt"
