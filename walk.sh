#!/bin/bash
set -euo pipefail
mkdir -p walk-out ~/tools/bin
export PATH="$HOME/tools/bin:$HOME/rune-cli/bin:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$PATH"
pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout
curl -fsSL -o ~/tools/core.tgz https://releases.herdr.dev/core/0.1.22/herdr-core-macos-aarch64.tar.gz
echo "90798daadefa8d126b90ef0bcdbe9c7dda9c6cfbf011a247065ab5da348f350e  $HOME/tools/core.tgz" | shasum -a 256 -c -
tar -xzf ~/tools/core.tgz -C ~/tools/bin
ln -sf ~/tools/bin/herdr-core ~/tools/bin/hc
# Nothing newer than this day: a version published a minute ago is not on every server of npm.
npm install --no-audit --no-fund --before=2026-12-28 --prefix ~/tools @earendil-works/pi-coding-agent@1.8.0
ln -sf ~/tools/node_modules/.bin/pi ~/tools/bin/pi
git config --global user.name walk && git config --global user.email walk@example.com
swiftc -O -o ~/tools/bin/act acceptance/walk/act.swift
bun acceptance/walk/drive.ts
