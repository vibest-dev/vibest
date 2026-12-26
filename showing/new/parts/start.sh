#!/bin/sh
# Starts the Vibest and the desktop client of this folder beside the installed ones.
set -eu
/bin/sh "$(dirname "$0")/prepare.sh"
. "$(dirname "$0")/env.sh"

cd "$trial/shop"
hc server start > /dev/null
serve
vibest project add > /dev/null 2>&1 || true

open "$client"
sleep 4
if [ -z "$(client_pid)" ]; then
  echo "The desktop client did not open: $client" >&2
  exit 1
fi
echo "Vibest Trial is open. This window can be closed. To end it all: Stop.command"
