#!/usr/bin/env bash
# Plays scripts without a window and checks what is on the page after them: bash scripts/play.sh [file...], or every
# {apps,crates,features}/*/scripts/*.json and then every story, light and dark. AGENTS.md has their form. The pictures and
# trees go to captures/. Nothing here talks to a vibestd or reads the person's files: a fixture is played for all of it.
set -euo pipefail
shopt -s nullglob
cd "$(dirname "$0")/.."

stories=
if [ $# -eq 0 ]; then
  set -- {apps,crates,features}/*/scripts/*.json
  stories=$(cargo run --locked --quiet -- --list-scenes)
fi
mkdir -p captures
failed=0
for file; do
  folder=$(dirname "$(dirname "$file")")
  out=captures/$(basename "$folder")-$(basename "$file" .json)
  echo "$file"
  jq -s '.[0] + {
    programs: ((.[1].programs // []) + (.[0].programs // [])),
    answers: ((.[0].answers // {}) + (.[1].answers // {}))
  }' "$(jq -r .fixture "$file")" "$file" > "$out.fixture.json"
  cargo run --locked --quiet -- --fixture "$out.fixture.json" --script "$file" --settle --scale 2 \
    --snap "$out.png" --tree "$out.tree.json" || { failed=1; continue; }
  while IFS= read -r wanted; do
    jq -e "$wanted" "$out.tree.json" > /dev/null || { echo "  not so: $wanted"; failed=1; }
  done < <(jq -r '.expect[], ".warnings == []"' "$file")
done
for story in $stories; do
  for theme in light dark; do
    out=captures/story-$story-$theme
    echo "$out"
    cargo run --locked --quiet -- --fixture ../state/fixtures/focus.json --scene "$story" --theme "$theme" \
      --settle --scale 2 \
      --snap "$out.png" --tree "$out.tree.json" || { failed=1; continue; }
    jq -e '.warnings == []' "$out.tree.json" > /dev/null || { jq .warnings "$out.tree.json"; failed=1; }
  done
done
exit $failed
