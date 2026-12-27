#!/usr/bin/env bash
# Pi, herdr-core and the vibest of the archive on a machine that is thrown away, with the model of model.mjs.
set -euo pipefail
[ "$CI" = true ]
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$PATH" OUT="$PWD/cost-out" WHO=pi
tools="$HOME/agents" bin="$HOME/.local/bin"
mkdir -p "$OUT" "$tools/hc" "$bin"
npm install --prefix "$tools" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0
curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar -xz -C "$tools/hc"
ln -sf "$tools/node_modules/.bin/pi" "$bin/"
ln -sf "$tools/hc/herdr-core" "$bin/hc"
ln -sf "$tools/hc/herdr-core" "$bin/herdr-core"
ln -sf "$(command -v node)" "$bin/node"
bash cost/world.sh kit/vibest-linux-x64.tar.gz
