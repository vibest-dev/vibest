#!/usr/bin/env bash
set -euo pipefail
mkdir -p walk-out ~/tools/bin
export PATH="$HOME/tools/bin:$HOME/rune-cli/bin:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$PATH"
swiftc -O -o ~/tools/bin/act acceptance/walk/act.swift
swiftc -O -o ~/tools/bin/desk acceptance/walk/desk.swift \
  -framework AppKit -framework CoreGraphics -framework ApplicationServices -framework ImageIO -framework UniformTypeIdentifiers
bun acceptance/walk/drive.ts
