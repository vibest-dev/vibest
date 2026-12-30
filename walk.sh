#!/bin/bash
set -euo pipefail
mkdir -p walk-out ~/tools/bin
export PATH="$HOME/tools/bin:$HOME/rune-cli/bin:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$PATH"
pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout
curl -fsSL -o ~/tools/core.tgz https://releases.herdr.dev/core/0.1.22/herdr-core-macos-x86_64.tar.gz
echo "35144041969e870ddb4edcd2fd08fd26dfe5cee7d18e6b48adb276f90a48aa19  $HOME/tools/core.tgz" | shasum -a 256 -c -
tar -xzf ~/tools/core.tgz -C ~/tools/bin
ln -sf ~/tools/bin/herdr-core ~/tools/bin/hc
# Nothing newer than this day: a version published a minute ago is not on every server of npm.
npm install --no-audit --no-fund --before=2026-12-28 --prefix ~/tools @earendil-works/pi-coding-agent@1.8.0
ln -sf ~/tools/node_modules/.bin/pi ~/tools/bin/pi
git config --global user.name walk && git config --global user.email walk@example.com
swiftc -O -o ~/tools/bin/act acceptance/walk/act.swift
bun acceptance/walk/drive.ts
