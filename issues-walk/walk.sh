#!/bin/bash
# Builds the client, vibestd and rune's own command, makes an invented shop, and walks through Issues without a screen.
set -uo pipefail
mkdir -p walk-out
echo skip_global_compinit=1 | sudo tee -a /etc/zsh/zshenv > /dev/null
PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
export PATH
(
  set -e
  cd packages/desktop
  bash scripts/rune.sh
  cargo build --locked -p vibest-desktop
  cp target/debug/vibest-desktop /tmp/vibest-desktop-new
  rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
  cargo install --locked --debug --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
) 2>&1 | tail -40 || exit 1
[ -x /tmp/vibest-desktop-new ] || exit 1
# The client before the change, for the first picture.
(
  set -e
  git fetch -q --depth 1 origin 96d3cc921408c474afb6b72a91e23f4148cd358d
  git worktree add -q /tmp/before FETCH_HEAD
  rm -rf /tmp/before/packages/desktop/vendor/ghostty && ln -s "$PWD/packages/desktop/vendor/ghostty" /tmp/before/packages/desktop/vendor/ghostty
  export CARGO_TARGET_DIR=$PWD/packages/desktop/target
  cd /tmp/before/packages/desktop
  bash scripts/rune.sh
  cargo build --locked -p vibest-desktop
  cp $CARGO_TARGET_DIR/debug/vibest-desktop /tmp/vibest-desktop-old
) 2>&1 | tail -20
pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout 2>&1 | tail -5
python3 -m venv /tmp/probe; /tmp/probe/bin/pip install pillow -q || exit 1
jq '[.programs[] | select(.words[0] == "gh")]' packages/desktop/features/project/scripts/issue-pull.json | sed 's/vibest/market/g' > /tmp/issues-gh.json
(setsid nohup bun acceptance/src/issues-world.ts > walk-out/world.txt 2>&1 < /dev/null &)
for _ in $(seq 900); do grep -q "WORLD DONE\|error:" walk-out/world.txt && break; sleep 0.5; done
cat walk-out/world.txt
grep -q "WORLD DONE" walk-out/world.txt || exit 1
/tmp/probe/bin/python3 -u issues-walk/walk.py 2>&1 | tee walk-out/walk.txt
cp /tmp/dg/issues/work/shots/*.png walk-out/
cp /tmp/issues-client.log walk-out/client.txt
grep -q "WALK DONE" walk-out/walk.txt && ! grep -qE "^FAIL|Traceback" walk-out/walk.txt
