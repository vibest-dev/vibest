#!/bin/sh
# Starts the Vibest and the desktop client of this folder beside the installed ones.
set -eu
. "$(dirname "$0")/env.sh"

mkdir -p "$VIBEST_HOME" "$data/tmp" "$data/state" "$data/run" "$data/config" "$data/zsh" "$data/tools"
for tool in hc claude pi grok; do
  found=$(PATH=$theirs command -v "$tool" || true)
  if [ -n "$found" ]; then ln -sfn "$found" "$data/tools/$tool"; else echo "$tool is not on this Mac: left out"; fi
done
[ -x "$data/tools/hc" ] || { echo "Without hc (herdr-core) there are no terminals. Nothing was started." >&2; exit 1; }
if [ -d "$HOME/.config/git" ]; then ln -sfn "$HOME/.config/git" "$data/config/git"; fi
[ -f "$data/zsh/.zshrc" ] || printf 'export PATH="%s"\nPROMPT="%%1~ %%# "\n' "$PATH" > "$data/zsh/.zshrc"

# Only herdr-core for the terminals. Antigravity would need a change of a file of yours, OpenCode is older than this Vibest needs.
[ -f "$VIBEST_HOME/vibest.json" ] || cat > "$VIBEST_HOME/vibest.json" <<'EOF'
{
  "plugins": ["-vibest.runtime-rex", "-vibest.runtime-herdr", "-vibest.harness-agy", "-vibest.harness-opencode"],
  "defaultVibestRuntime": "hc"
}
EOF

shop="$trial/shop"
if [ ! -d "$shop/.git" ]; then
  mkdir -p "$shop/src" "$shop/test"
  printf '# Shop\n\nPlants, a cart and a checkout.\n' > "$shop/README.md"
  printf '{ "name": "shop", "type": "module", "scripts": { "test": "node test/cart.test.js" } }\n' > "$shop/package.json"
  cat > "$shop/src/cart.js" <<'EOF'
export const total = (cart) => cart.reduce((sum, plant) => sum + plant.price, 0)
EOF
  cat > "$shop/src/checkout.js" <<'EOF'
import { total } from "./cart.js"

const stockOf = async (plant) => plant.stock

export const checkout = async (cart) => {
  for (const plant of cart) {
    if ((await stockOf(plant)) === 0) throw new Error(`${plant.name} is sold out`)
  }
  return { price: total(cart) }
}
EOF
  cat > "$shop/test/cart.test.js" <<'EOF'
import { total } from "../src/cart.js"

console.assert(total([{ price: 2 }, { price: 3 }]) === 5)
EOF
  git -C "$shop" init -q -b main
  git -C "$shop" add README.md package.json src test
  git -C "$shop" -c user.name=Shop -c user.email=shop@example.com commit -qm "The shop"
fi

cd "$shop"
hc server start > /dev/null
vibest server start
vibest project add > /dev/null 2>&1 || true

open "$client"
sleep 4
if [ -z "$(client_pid)" ]; then
  echo "The desktop client did not open. Try a double-click on Vibest Trial in $trial." >&2
  exit 1
fi
echo "Vibest Trial is open. This window can be closed. To end it all: Stop.command"
