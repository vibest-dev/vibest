#!/usr/bin/env bash
# An issue nobody works on, and an agent that was stopped after its answer.
set -euo pipefail
. "$HOME/.agents-env"
unset CI GITHUB_ACTIONS GITHUB_TOKEN
cd "$HOME/shop"
vibest issue create "Sign-in page" | tee "$OUT/issue.json"
vibest api session.launch --harness "$WHO" --runtime hc --prompt "Show me everything" | tee "$OUT/stopped.json"
id=$(jq -r .sessionId "$OUT/stopped.json")
sleep 40
vibest ls | jq -c '.data[] | [.title, .state, .harness, .model]'
vibest stop "$id"
sleep 3
vibest ls | jq -c '.data[] | [.title, .state]'
