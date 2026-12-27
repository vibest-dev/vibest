#!/bin/sh
if [ -n "${VIBEST_SESSION_ID:-}" ]; then
  echo "Open this by a double-click, or in a terminal window of your own, not from an agent." >&2
  exit 1
fi
exec /bin/sh "$(cd "$(dirname "$0")" && pwd -P)/parts/commands.sh"
