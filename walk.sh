#!/bin/bash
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
  rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
  cargo install --locked --debug --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
) 2>&1 | tee walk-out/build.log | tail -60 || exit 1
export PATH="$PWD/packages/desktop/target/rune-cli/debug:$PATH"
pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout 2>&1 | tail -5
python3 walk.py 2>&1 | tee walk-out/walk.txt
