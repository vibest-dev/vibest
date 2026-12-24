#!/usr/bin/env bash
# A machine without a screen on which the client of this checkout runs, uncommitted changes included, with a vibestd, a
# herdr-core, projects and a Pi with a made-up model of its own: bash scripts/operate.sh up. It says how to reach the
# window. bash scripts/operate.sh down takes the machine away; until then it costs. It needs crabbox and daytona-v0, signed
# in, and the Daytona snapshot vibest-desktop. The skill operate-desktop has what to do in between.
set -euo pipefail
cd "$(dirname "$0")/../../.."

name=desktop-op
box() { crabbox list --provider daytona --json | jq -r ".[] | select(.labels.slug == \"$name\") | .CloudID"; }

case ${1:-} in
  up)
    test -z "$(box)" || { echo "$name is up already, take it down first"; exit 1; }
    trap 'echo "It did not come up. Look at it, then: bash packages/desktop/scripts/operate.sh down"' ERR
    crabbox run --provider daytona --daytona-snapshot vibest-desktop --slug $name --keep --ttl 4h --idle-timeout 4h \
      --script packages/desktop/scripts/operate-machine.sh
    echo "Up after $SECONDS s. To reach the window:"
    echo "  daytona-v0 exec $(box) -- '. ~/op; rune inspect tree --socket \$S'"
    ;;
  down)
    test -z "$(box)" || crabbox stop --provider daytona --id $name
    while daytona-v0 list | grep -q DESTROYING; do sleep 2; done
    daytona-v0 list
    ;;
  *)
    echo "usage: bash scripts/operate.sh up|down"
    exit 2
    ;;
esac
