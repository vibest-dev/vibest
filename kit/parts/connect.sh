#!/bin/sh
# Shows the code that signs a phone in to the Vibest of this folder, through Tailscale. Every double-click makes a new one.
set -eu
/bin/sh "$(dirname "$0")/prepare.sh"
. "$(dirname "$0")/env.sh"

# The Tailscale app answers as a command only with this, and vibest asks it.
export TAILSCALE_BE_CLI=1
cd "$trial/shop"
hc server start > /dev/null
serve > /dev/null
vibest project add > /dev/null 2>&1 || true

# Room for the whole code, and nothing above it.
printf '\033[8;48;110t\033[H\033[2J\033[3J'
refused=$data/tmp/connect.txt
for port in "" 8443 10000; do
  if vibest device add ${port:+--https-port "$port"} 2> "$refused"; then
    cat "$refused"
    echo
    echo "In the Vibest app: Connect, and hold the phone to the code. Tailscale must be on, on the phone too."
    echo "Used or too old? Double-click Connect my phone.command again. This window can be closed."
    exit 0
  fi
  grep -q "already serves something else" "$refused" || break
done
cat "$refused"
echo "Then double-click Connect my phone.command again."
exit 1
