#!/bin/bash
# Builds the client, vibestd and rune's own command, and runs the walks of the sidebar groups without a screen.
set -uo pipefail
mkdir -p walk-out
# Else the zsh of this machine asks whether its folders are safe, and swallows the first letter that is typed.
echo skip_global_compinit=1 | sudo tee -a /etc/zsh/zshenv > /dev/null
PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
export PATH
(
  set -e
  cd packages/desktop
  bash scripts/rune.sh
  cargo build --locked -p vibest-desktop
  rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
  cargo install --locked --debug --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
) 2>&1 | tail -40 || exit 1
pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout 2>&1 | tail -5
export REPO=$PWD PROGRAM=$PWD/packages/desktop/target/debug/vibest-desktop
for step in world groups; do
  echo "== $step"
  bash mac-walk/walk.sh $step
  cp /tmp/split-client.log walk-out/client-$step.log 2> /dev/null
  cp /tmp/dg/split/work/vibest/desktop/state.json walk-out/state-$step.json 2> /dev/null
done 2>&1 | tee walk-out/walk.txt
rune inspect tree --socket /tmp/split.sock --compact > walk-out/tree-at-the-end.json
cp /tmp/dg/split/work/shots/*.{png,mp4,json} walk-out/
bash mac-walk/walk.sh away
! grep -qE "^FAIL|^rune input|Traceback|[1-9][0-9]* failed" walk-out/walk.txt && [ "$(grep -c "DONE" walk-out/walk.txt)" = 3 ]
