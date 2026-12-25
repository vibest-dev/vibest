#!/bin/bash
# Disposable runner only. Lead and helper share the same scripted model throughout.
set -euo pipefail
[ "$CI" = true ]
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
root=$PWD
export OUT=$PWD/walk-out WHO=pi
mkdir -p "$OUT"
if [ "${1:-}" = finish ]; then
  . "$HOME/.agents-env"
  cd "$HOME/shop"
  export GIT_PAGER=cat
  timeout 20 script -qec 'vibest ls | jq -r ".data[] | [.title,.harness,.state,.needs,.execution.outcome] | @tsv"; vibest issue get 1' "$OUT/final.txt"
  jq -r '[.at, .last, (.text|split("\n")|last), (.step|tojson)] | @tsv' "$OUT/model.log" > "$OUT/inputs.txt"
  timeout 8 hc server stop || true
  exit 0
fi
(
  cd packages/desktop
  bash scripts/rune.sh
  cargo build --locked -p vibest-desktop
  rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
  cargo install --locked --debug --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
) 2>&1 | tail -24
mkdir -p "$HOME/.local/bin" "$HOME/hc"
npm install --prefix "$HOME/agents" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0
ln -s "$HOME/agents/node_modules/.bin/pi" "$HOME/.local/bin/pi"
curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar -xz -C "$HOME/hc"
ln -s "$HOME/hc/herdr-core" "$HOME/.local/bin/hc"
ln -s "$HOME/hc/herdr-core" "$HOME/.local/bin/herdr-core"
git config --global user.name Shop
git config --global user.email shop@example.com
sed -e 's/Where should the delivery day show/Where should the pickup time show/g' -e 's/--prompt "Read the project"/--prompt "Start a helper to check pickup times"/g' trial/world.sh > train/world.sh
sed -e "s/vibest run --title 'Read the project' -- 'Read the project'/vibest run --harness pi --title 'Pickup time' -- 'Ask me a question about pickup time'/" -e 's/Where should the delivery day show/Where should the pickup time show/g' -e 's/A helper reads the project now./A helper is checking pickup times./' trial/model.mjs > train/model.mjs
bash train/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
cd "$HOME/shop"
vibest issue create 'Confirm the pickup time at checkout'
sleep 8
vibest ls | jq -c '.data[] | [.title,.harness,.state,.needs,.execution.outcome]'
python3 "$root/train/desk.py" start
