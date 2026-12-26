#!/usr/bin/env bash
# The page of a file in the moments after the click that opens it, and the scripts of the repairs.
set -uo pipefail
out=$PWD/walk-out
cp trial/open-tab-stays-in-a-narrower-row.json packages/desktop/features/project/scripts/
cd packages/desktop
bash scripts/play.sh features/files/scripts/tree.json
jq '.events |= .[:5]' features/files/scripts/tree.json > /tmp/opened.json
for at in 2.17 2.20 2.22 2.26 2.30 2.36 2.45 2.60; do
  target/debug/vibest-desktop --fixture captures/files-tree.fixture.json --script /tmp/opened.json --at "$at" --scale 2 --snap "$out/opened-$at.png" 2>&1 | tail -2
done
for each in features/project/scripts/open-tab-stays-in-a-narrower-row.json features/pulls/scripts/{remote-added,not-on-github}.json \
  features/changes/scripts/comments.json features/hub/scripts/attention-answer.json; do
  bash scripts/play.sh "$each" && echo "GREEN $each" || echo "RED $each"
done 2>&1 | tee "$out/plays.txt"
cp captures/{project-open-tab-stays-in-a-narrower-row,pulls-remote-added,changes-comments,hub-attention-answer}.{png,tree.json} "$out/" || true
