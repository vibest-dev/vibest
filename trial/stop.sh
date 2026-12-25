#!/bin/sh
set -eu

sh "$(dirname "$0")/start.sh" sh -c '
  vibest server stop
  hc ls --json | node -p "JSON.parse(require(\"fs\").readFileSync(0, \"utf8\")).terminals.map((t) => t.address).join(\"\\n\")" | while read -r terminal; do
    [ -z "$terminal" ] || hc kill "$terminal"
  done
  hc server stop
'
echo "Stopped. The trial is all in /tmp/vibest-folder-trial."
