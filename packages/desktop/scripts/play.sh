#!/usr/bin/env bash
# Plays scripts without a window and checks what is on the page after them: bash scripts/play.sh [file...], or every
# {apps,crates,features}/*/scripts/*.json and then every story, light and dark. AGENTS.md has their form. The pictures and
# trees go to captures/. Nothing here talks to a vibestd or reads the person's files: a fixture is played for all of it.
set -euo pipefail
shopt -s nullglob
cd "$(dirname "$0")/.."

cargo build --locked --quiet
desktop=${CARGO_TARGET_DIR:-target}/debug/vibest-desktop
fixture=../state/fixtures/focus.json
stories=
if [ $# -eq 0 ]; then
  set -- {apps,crates,features}/*/scripts/*.json
  stories=$("$desktop" --fixture "$fixture" --list-scenes)
fi
mkdir -p captures
failed=0
for file; do
  folder=$(dirname "$(dirname "$file")")
  out=captures/$(basename "$folder")-$(basename "$file" .json)
  echo "$file"
  jq -s '.[0] + {
    settings: ((.[0].settings // {}) + (.[1].settings // {})),
    programs: ((.[1].programs // []) + (.[0].programs // [])),
    answers: ((.[0].answers // {}) + (.[1].answers // {})),
    terminals: ((.[0].terminals // {}) + (.[1].terminals // {}))
  }' "$(jq -r .fixture "$file")" "$file" > "$out.fixture.json"
  scene=$(jq -r '.scene // empty' "$file")
  "$desktop" --fixture "$out.fixture.json" ${scene:+--scene "$scene"} --script "$file" --settle --scale 2 \
    --snap "$out.png" --tree "$out.tree.json" || { failed=1; continue; }
  while IFS= read -r wanted; do
    jq -e "$wanted" "$out.tree.json" > /dev/null || { echo "  not so: $wanted"; failed=1; }
  done < <(jq -r '.expect[], ".warnings == []"' "$file")
done
for story in $stories; do
  for theme in light dark; do
    out=captures/story-$story-$theme
    echo "$out"
    "$desktop" --fixture "$fixture" --scene "$story" --theme "$theme" --settle --scale 2 \
      --snap "$out.png" --tree "$out.tree.json" || { failed=1; continue; }
    jq -e '.warnings == []' "$out.tree.json" > /dev/null || { jq .warnings "$out.tree.json"; failed=1; }
  done
done
exit $failed