#!/usr/bin/env bash
# Makes the conversation of every agent of world.sh longer than one page of the chat (50 messages).
set -uo pipefail
cd "$HOME/shop" || exit 1
export PATH="$HOME/.local/bin:$PATH"
state() { vibest ls | jq -r --arg id "$1" '.data[] | select(.sessionId == $id) | .state'; }
longer() {
  for n in $(seq 30); do
    vibest send "$1" "Plant number $n" > /dev/null || return 1
    sleep 2
    for _ in $(seq 40); do [ "$(state "$1")" = running ] || break; sleep 1; done
  done
}
for id in $(jq -r '.data[].sessionId' "$OUT/sessions.json"); do longer "$id" & done
wait
