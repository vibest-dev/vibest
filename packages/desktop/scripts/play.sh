#!/usr/bin/env bash
# Plays scripts without a window and checks what is on the page after them: bash scripts/play.sh [file...], or every
# {apps,crates,features}/*/scripts/*.json and then every story, light and dark. AGENTS.md has their form. The pictures and
# trees go to captures/. Nothing here talks to a vibestd or reads the person's files: a fixture is played for all of it.
set -euo pipefail
shopt -s nullglob
cd "$(dirname "$0")/.."
bash scripts/rune.sh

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
# Texts that run past their box and the like, what a person can click or type into without a key or a name, and buttons that
# Tab passes by, but for the five that the kit makes so. Beside a terminal somebody always has the keyboard.
faults='.warnings + [.accessibility | recurse(.children[]?) | (.actions // []) as $can
  | select($can | any(. == "click" or . == "context-menu" or . == "set-value"))
  | select(.key == null or (.name // "") == "" or (.role == "button" and (.disabled | not)
      and ($can | any(. == "click") and all(. != "focus"))
      and (.key | IN("increment", "decrement", "plus", "toggle", "All") | not)))
  | {role, key, name, can: $can}] + [select(any(.elements[]; (.key // "") | startswith("terminal-t"))
  and all(.elements[]; .focused | not)) | "nobody has the keyboard"]'
faultless() {
  [ "$(jq -c "$faults" "$1")" = "[]" ] || { jq "$faults" "$1"; failed=1; }
}
for file; do
  folder=$(dirname "$(dirname "$file")")
  out=captures/$(basename "$folder")-$(basename "$file" .json)
  echo "$file"
  jq -s '.[0] + {
    settings: ((.[0].settings // {}) + (.[1].settings // {})),
    programs: ((.[1].programs // []) + (.[0].programs // [])),
    answers: ((.[0].answers // {}) + (.[1].answers // {})),
    after: ((.[0].after // {}) + (.[1].after // {})),
    core: (.[0].core + .[1].core),
    terminals: ((.[0].terminals // {}) + (.[1].terminals // {}))
  }' "$(jq -r .fixture "$file")" "$file" > "$out.fixture.json"
  scene=$(jq -r '.scene // empty' "$file")
  "$desktop" --fixture "$out.fixture.json" ${scene:+--scene "$scene"} --script "$file" --settle --scale 2 \
    --snap "$out.png" --tree "$out.tree.json" || { failed=1; continue; }
  while IFS= read -r wanted; do
    jq -e "$wanted" "$out.tree.json" > /dev/null || { echo "  not so: $wanted"; failed=1; }
  done < <(jq -r '.expect[]' "$file")
  faultless "$out.tree.json"
done
for story in $stories; do
  for theme in light dark; do
    out=captures/story-$story-$theme
    echo "$out"
    "$desktop" --fixture "$fixture" --scene "$story" --theme "$theme" --settle --scale 2 \
      --snap "$out.png" --tree "$out.tree.json" || { failed=1; continue; }
    faultless "$out.tree.json"
  done
done
exit $failed