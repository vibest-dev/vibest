#!/bin/bash
# Builds the client, vibestd and rune's own command, and walks through projects beside each other in the running client.
set -euo pipefail
mkdir -p walk-out
# Else the zsh of this machine asks whether its folders are safe, and swallows the first letter that is typed.
echo skip_global_compinit=1 | sudo tee -a /etc/zsh/zshenv > /dev/null
export PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
(
  cd packages/desktop
  bash scripts/rune.sh
  cargo build --locked -p vibest-desktop
  rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
  cargo install --locked --debug --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
) 2>&1 | tail -15
pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout 2>&1 | tail -5
bun walk.ts 2>&1 | tee walk-out/walk.txt
