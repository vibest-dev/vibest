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
bad=()
# What did not pass, for the last lines.
fail() { failed=1; bad+=("$out"); }
# Texts that run past their box and the like, what a person can click or type into without a key or a name, and buttons that
# Tab passes by, but for the five that the kit makes so. Beside a terminal somebody always has the keyboard.
faults='.warnings + [.accessibility | recurse(.children[]?) | (.actions // []) as $can
  | select($can | any(. == "click" or . == "context-menu" or . == "set-value"))
  | select(.key == null or (.name // "") == "" or (.role == "button" and (.disabled | not)
      and ($can | any(. == "click") and all(. != "focus"))
      and (.key | IN("increment", "decrement", "plus", "toggle", "All") | not)))
  | {role, key, name, can: $can}] + [select(any(.elements[]; (.key // "") | startswith("terminal-t"))
  and all(.elements[]; .focused | not)) | "nobody has the keyboard"]'
# Open menus whose words begin on several lines, or with more room at one end of a row than at the other.
faults+=' + [.elements as $all | $all[] | select(.key == "rows") | .path as $menu
  | [$all[] | select((.role | test("^(option|menuitem)")) and (.path | startswith($menu + "/")))
    | .rect as $row | (.path + "/") as $path | [$all[] | select(.path | startswith($path))]
    | [.[] | select(.path[$path | length:] | contains("/") | not) | .rect] as $parts
    | { words: (map(select(.key == "label" or .key == "text") | .rect[0]) | min),
        before: (($parts | map(.[0]) | min) - $row[0]),
        after: ($row[0] + $row[2] - ($parts | map(.[0] + .[2]) | max)), filled: ($parts | length > 1) }]
  | select(([.[].words | numbers] | (max // 0) - (min // 0) > 0.5)
      or any(.[]; .after < .before - 0.5 or (.filled and .after > .before + 0.5)))
  | { menu: $menu, rows: . }]'
faultless() {
  [ "$(jq -c "$faults" "$1")" = "[]" ] || { jq "$faults" "$1"; fail; }
}
# A debug build draws a change that its handler kept from being drawn (Tx::live_only) all the same, and only says so.
drawn() {
  "$desktop" "$@" --settle --scale 2 --snap "$out.png" --tree "$out.tree.json" 2>&1 | tee "$out.txt" || return 1
  ! grep -q 'called Tx::live_only, but' "$out.txt" || fail
}
expected() {
  while IFS= read -r wanted; do
    jq -e "$wanted" "$1" > /dev/null || { echo "  not so: $wanted"; fail; }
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
  drawn --fixture "$out.fixture.json" ${scene:+--scene "$scene"} ${at:+--at "$at"} --script "$file" || { fail; continue; }
  if jq -e .restart "$file" > /dev/null; then
    jq '{ events: .restart }' "$file" > "$out.restart.json"
    drawn --fixture "$out.fixture.json" --script "$out.restart.json" || { fail; continue; }
  fi
  expected "$out.tree.json" < <(jq -r '.expect[]' "$file")
  faultless "$out.tree.json"
  whole=$out
  for frame in $(jq -r '.frames // {} | keys_unsorted[]' "$file"); do
    for theme in light dark; do
      out=$whole-$frame-$theme
      echo "$out"
      drawn --fixture "$whole.fixture.json" ${scene:+--scene "$scene"} --at "$frame" --theme "$theme" --script "$file" || { fail; continue; }
      expected "$out.tree.json" < <(jq -r --arg frame "$frame" '.frames[$frame][]' "$file")
      faultless "$out.tree.json"
    done
  done
done
for story in $stories; do
  for theme in light dark; do
    out=captures/story-$story-$theme
    echo "$out"
    drawn --fixture "$fixture" --scene "$story" --theme "$theme" || { fail; continue; }
    faultless "$out.tree.json"
  done
done
[ $failed = 0 ] || printf 'failed: %s\n' "${bad[@]}" | sort -u
exit $failed
