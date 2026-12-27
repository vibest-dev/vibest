#!/bin/sh
# Shows the code that lets a phone in to the Vibest of this folder. Every double-click makes a new one.
set -eu
/bin/sh "$(dirname "$0")/prepare.sh"
. "$(dirname "$0")/env.sh"

cd "$trial/shop"
hc server start > /dev/null
serve > /dev/null
vibest project add > /dev/null 2>&1 || true

# Room for the whole code, and nothing above it.
printf '\033[8;52;120t\033[H\033[2J\033[3J'
vibest environment invite
echo
echo "In the Vibest app: Scan the code. It works once, within ten minutes."
echo "Used or too old? Double-click Connect my phone.command again. This window can be closed."
