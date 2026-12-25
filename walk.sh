#!/bin/bash
# Disposable runner only. Shop and help share the same scripted model throughout.
set -euo pipefail
[ "$CI" = true ]
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
root=$PWD
export OUT=$PWD/walk-out WHO=pi
mkdir -p "$OUT"
if [ "${1:-}" = finish ]; then
  . "$HOME/.agents-env"
  cd "$HOME/shop"
  python3 "$root/round2/desk.py" finish
  export GIT_PAGER=cat
  timeout 20 script -qec 'git log -2 --oneline; git status --short; git show --stat --oneline HEAD; vibest ls | jq -r ".data[] | [.title,.harness,.state,.needs,.execution.outcome] | @tsv"' "$OUT/final.txt"
  cd "$HOME/help"
  timeout 20 script -qec 'vibest ls | jq -r ".data[] | [.title,.harness,.state,.needs,.execution.outcome] | @tsv"' "$OUT/help.txt"
  if [ -e "$root/round2/github/asked.log" ]; then cp "$root/round2/github/asked.log" "$OUT/finish/"; fi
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
mkdir -p "$HOME/.local/bin" "$HOME/hc" "$root/round2/github"
npm install --prefix "$HOME/agents" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0
ln -s "$HOME/agents/node_modules/.bin/pi" "$HOME/.local/bin/pi"
curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar -xz -C "$HOME/hc"
ln -s "$HOME/hc/herdr-core" "$HOME/.local/bin/hc"
ln -s "$HOME/hc/herdr-core" "$HOME/.local/bin/herdr-core"
printf '#!/bin/sh\nexec %s %s "$@"\n' "$(mise which bun)" "$root/round2/bin/gh.ts" > "$HOME/.local/bin/gh"
chmod +x "$HOME/.local/bin/gh"
git config --global user.name Shop
git config --global user.email shop@example.com
sed -e '/commit -qm "The shop"/a git remote add origin https://github.com/acme/shop.git' -e 's/--prompt "Read the project"/--prompt "Start a helper to check the cart"/g' trial/world.sh > round2/world.sh
sed 's/vibest run --title/vibest run --harness pi --title/' trial/model.mjs > round2/model.mjs
bash round2/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
cd "$HOME/shop"
git switch -qc feat/cart
printf '\nexport const delivery = (cart) => total(cart) >= 25 ? 0 : 4\n' >> src/cart.js
git add src/cart.js
git commit -qm 'Show the delivery charge'
git clone -q --bare . "$root/round2/github/shop.git"
printf '[{"number":14,"title":"Show the delivery charge","body":"No delivery fee on orders of **25** or more. Check the boundary before merging.","head":"feat/cart","state":"OPEN","isDraft":false,"at":"%s"}]\n' "$(date -u +%FT%TZ)" > "$root/round2/github/pulls.json"
printf '\nimport { delivery } from "../src/cart.js"\nconsole.assert(delivery([{price: 25}]) === 0)\n' >> test/cart.test.js
git add test/cart.test.js
printf '\nDraft: holiday delivery times.\n' >> README.md
mkdir "$HOME/help"; cd "$HOME/help"; git init -qb main
printf '# Shop help\n\nWhere does the delivery date belong?\n' > README.md
git add README.md && git commit -qm 'Help pages'
vibest project add
vibest api session.launch --harness pi --runtime hc --prompt 'Ask me a question about delivery' > "$OUT/help-launch.json"
sleep 8
vibest ls | jq -r '.data[0] | "vibest://agent/\(.environmentId)/\(.projectId)/\(.sessionId)"' > "$RUNNER_TEMP/chat"
cd "$HOME/shop"
vibest ls | jq -c '.data[] | [.title,.harness,.state,.needs,.execution.outcome]'
timeout 180 python3 "$root/round2/desk.py" finish
if [ -e "$root/round2/github/asked.log" ]; then cp "$root/round2/github/asked.log" "$OUT/finish/"; fi
