#!/usr/bin/env bash
# The open tab of a row that gets narrower, whichever it is.
set -uo pipefail
out=$PWD/walk-out
mkdir -p "$out"
cp trial/tabs/*.json packages/desktop/features/project/scripts/
cd packages/desktop
for each in features/project/scripts/narrow-{prs,prs-steps,notes,notes-steps,library-steps,agents}.json; do
  bash scripts/play.sh "$each" && echo "GREEN $each" || echo "RED $each"
done 2>&1 | grep -E "GREEN|RED|not so" | tee "$out/plays.txt"
cp captures/project-narrow-*.{png,tree.json} "$out/"
