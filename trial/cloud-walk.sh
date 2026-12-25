#!/bin/bash
set -uo pipefail
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
if [ "$(cat /tmp/walk/harness)" = pi ]; then
  bun=$(mise which bun)
  nohup "$bun" trial/model.ts > /tmp/walk/50-scripted-model.txt 2>&1 &
  sleep 3
fi
exec /tmp/walk-py/bin/python -u trial/walk.py
