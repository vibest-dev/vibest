#!/bin/sh
set -eu

sh "$(dirname "$0")/start.sh" sh -c '
  vibest server stop
  hc ls --json | jq -r ".terminals[].address" | while read -r terminal; do
    hc kill "$terminal"
  done
  hc server stop
'
cd /
rm -rf /tmp/vibest-folder-trial
echo "Stopped and removed."
