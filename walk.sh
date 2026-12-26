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
    timeout 120 python3 "$root/returns/desk.py" before
  else
    timeout 20 script -qec 'git status -sb; git grep -n "14 days"; git diff; vibest ls | jq -r ".data[]|[.title,.state,.harness]|@tsv"' "$OUT/final.txt"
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
sed -e '/^git init -q/i cp "$here"/*.txt .' -e '/commit -qm "The shop"/a git switch -qc returns' -e 's/--prompt "Read the project"/--prompt "Prepare the returns policy for review"/g' trial/world.sh > returns/world.sh
sed '/^const ASKS = \[$/r returns/answers.js' trial/model.mjs > returns/model.mjs
bash returns/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
cd "$HOME/shop"
timeout 20 script -qec 'git status -sb; git diff' "$OUT/start.txt"
