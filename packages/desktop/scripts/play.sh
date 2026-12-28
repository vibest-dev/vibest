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
# A debug build draws a change that its handler kept from being drawn (Tx::live_only) all the same, and only says so.
drawn() {
  "$desktop" "$@" --settle --scale 2 --snap "$out.png" --tree "$out.tree.json" 2>&1 | tee "$out.txt" || return 1
  ! grep -q 'called Tx::live_only, but' "$out.txt" || failed=1
}
expected() {
  while IFS= read -r wanted; do
    jq -e "$wanted" "$1" > /dev/null || { echo "  not so: $wanted"; failed=1; }
  done
}
for file; do
  folder=$(dirname "$(dirname "$file")")
  out=captures/$(basename "$folder")-$(basename "$file" .json)
  echo "$file"
  rm -f "$out.state.json"
  jq -s --arg kept "$out.state.json" '.[0] + (if .[1].restart then { kept: $kept } else {} end) + {
    settings: ((.[0].settings // {}) + (.[1].settings // {})),
    programs: ((.[1].programs // []) + (.[0].programs // [])),
    answers: ((.[0].answers // {}) + (.[1].answers // {})),
    after: ((.[0].after // {}) + (.[1].after // {})),
    core: (.[0].core + .[1].core),
    terminals: ((.[0].terminals // {}) + (.[1].terminals // {})),
    state: (.[1].state // .[0].state)
  }' "$(jq -r .fixture "$file")" "$file" > "$out.fixture.json"
  scene=$(jq -r '.scene // empty' "$file")
  at=$(jq -r '.at // empty' "$file")
  drawn --fixture "$out.fixture.json" ${scene:+--scene "$scene"} ${at:+--at "$at"} --script "$file" || { failed=1; continue; }
  if jq -e .restart "$file" > /dev/null; then
    jq '{ events: .restart }' "$file" > "$out.restart.json"
    drawn --fixture "$out.fixture.json" --script "$out.restart.json" || { failed=1; continue; }
  fi
  expected "$out.tree.json" < <(jq -r '.expect[]' "$file")
  faultless "$out.tree.json"
  whole=$out
  for frame in $(jq -r '.frames // {} | keys_unsorted[]' "$file"); do
    for theme in light dark; do
      out=$whole-$frame-$theme
      echo "$out"
      drawn --fixture "$whole.fixture.json" ${scene:+--scene "$scene"} --at "$frame" --theme "$theme" --script "$file" || { failed=1; continue; }
      expected "$out.tree.json" < <(jq -r --arg frame "$frame" '.frames[$frame][]' "$file")
      faultless "$out.tree.json"
    done
  done
done
for story in $stories; do
  for theme in light dark; do
    out=captures/story-$story-$theme
    echo "$out"
    drawn --fixture "$fixture" --scene "$story" --theme "$theme" || { failed=1; continue; }
    faultless "$out.tree.json"
  done
done
exit $failed