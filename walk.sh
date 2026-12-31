#!/usr/bin/env bash
set -uo pipefail
mkdir -p walk-out
new="$HOME/walk-programs"
npm install --prefix "$new" --no-audit --no-fund @anthropic-ai/claude-code-linux-x64@2.1.358 || exit 1
claude="$new/node_modules/@anthropic-ai/claude-code-linux-x64/claude"
chmod +x "$claude"
ln -sf "$claude" "$HOME/.local/bin/claude"
export PATH="$HOME/.local/bin:$PATH"
claude --version | tee walk-out/versions.txt
hc --version | tee -a walk-out/versions.txt
bun run walk-capture.ts 2>&1 | tee walk-out/capture.log
exit "${PIPESTATUS[0]}"
