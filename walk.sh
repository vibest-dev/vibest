#!/bin/bash
# Builds the client, vibestd and rune's own command, and walks through projects beside each other in the running client.
set -euo pipefail
mkdir -p walk-out
export PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
(
  cd packages/desktop
  bash scripts/rune.sh
  cargo build --locked --profile release-quick -p vibest-desktop
  mkdir -p target/debug && cp target/release-quick/vibest-desktop target/debug/vibest-desktop
  rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
  cargo install --locked --debug --target-dir target/rune-cli --git https://github.com/anomalyco/rune --rev "$rev" rune-cli
) 2>&1 | tail -15
pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout 2>&1 | tail -5
mkdir -p /tmp/speed
cp speed/* /tmp/speed/
swiftc -O -swift-version 5 -o /tmp/speed/speed /tmp/speed/speed.swift
/tmp/speed/speed access
system_profiler SPDisplaysDataType | grep -i resolution || true
WALK_AFTER=$PWD/walk-speed.ts WALK_SIZE=1600x900 bun walk.ts
