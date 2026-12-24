#!/usr/bin/env bash
# Plays scripts without a window and checks what is on the page after them: bash scripts/play.sh [file...], or every
# {apps,crates,features}/*/scripts/*.json. AGENTS.md has their form. The pictures and trees go to captures/.
set -euo pipefail
shopt -s nullglob
cd "$(dirname "$0")/.."

[ $# -gt 0 ] || set -- {apps,crates,features}/*/scripts/*.json
mkdir -p captures
failed=0
for file; do
  folder=$(dirname "$(dirname "$file")")
  out=captures/$(basename "$folder")-$(basename "$file" .json)
  echo "$file"
  cargo run --locked --quiet -- --fixture "$(jq -r .fixture "$file")" --script "$file" --settle --scale 2 \
    --snap "$out.png" --tree "$out.tree.json" || { failed=1; continue; }
  while IFS= read -r wanted; do
    jq -e "$wanted" "$out.tree.json" > /dev/null || { echo "  not so: $wanted"; failed=1; }
  done < <(jq -r '.expect[]' "$file")
done
exit $failed
