#!/usr/bin/env bash
. "$HOME/.agents-env"
cd "$HOME/shop"
echo "agents:"
vibest ls --all | tee "$OUT/after-agents.json" | jq -c '.data[] | [.title, .state, .harness, .provider, .model, .sessionId]'
echo "issue:"
vibest issue ls | tee "$OUT/after-issues.json" | jq -c '.data[] | [.number, .title, .sessions]'
