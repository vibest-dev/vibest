#!/bin/sh
set -eu

trial=/tmp/vibest-folder-trial

if [ $# -ne 0 ] || [ -L "$trial" ] || [ ! -x "$trial/app/bin/vibest" ]; then
  echo "Nothing was removed: there is no trial in $trial." >&2
  exit 1
fi

sh "$(dirname "$0")/try.sh" sh -c '
  vibest server stop
  hc ls --json | jq -r ".terminals[].address" | while read -r terminal; do
    hc kill "$terminal" > /dev/null
  done
  hc server stop > /dev/null
'
cd /
rm -rf /tmp/vibest-folder-trial
echo "Stopped and removed."
