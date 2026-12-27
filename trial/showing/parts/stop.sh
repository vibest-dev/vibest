#!/bin/sh
# Ends what Start and Connect my phone started, and nothing else. It deletes nothing.
set -u
. "$(dirname "$0")/env.sh"

pid=$(client_pid)
if [ -n "$pid" ]; then kill "$pid" && echo "The desktop client has ended."; else echo "The desktop client was not open."; fi

if [ -S "$VIBEST_HOME/vibest.sock" ]; then vibest server stop; else echo "Its Vibest was not running."; fi

# Asked only when its socket is there: a question to a core that is not running would start one.
if [ -n "$(find "$data/run" "$data/state" -type s 2>/dev/null | head -1)" ]; then
  hc ls --json | grep -oE '"address": *"[^"]+"' | cut -d'"' -f4 | while read -r terminal; do hc kill "$terminal" > /dev/null; done
  hc server stop > /dev/null && echo "Its agents and terminals have ended."
else
  echo "Its terminals were not running."
fi

echo "Your own Vibest was not touched. The project and your phone stay for the next start; the agents have ended."
echo "To be rid of the trial, put $trial into the Bin."
