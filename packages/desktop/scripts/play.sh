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
# Texts that run past their box and the like, and what a person can click or type into without a key or a name.
faults='.warnings + [.accessibility | recurse(.children[]?)
  | select((.actions // []) | any(. == "click" or . == "context-menu" or . == "set-value"))
  | select(.key == null or (.name // "") == "") | {role, key, name}]'
faultless() {
  [ "$(jq -c "$faults" "$1")" = "[]" ] || { jq "$faults" "$1"; failed=1; }
}
# Who has the keyboard after each step of a script and after two more Escapes, at once and when the page is still. A line
# for each step goes to captures/keyboard.tsv.
has='[.elements[] | select(.focused) | "\(.role) \(.key)"] | if . == [] then "nothing" else join(", ") end'
page='[.elements[] | select(.role == ("terminal", "dialog", "menu", "listbox")) | "\(.role) \(.key)"] | join(", ")'
walk() {
  local out=$1 scene=$2 times i
  jq '.events |= (. + [(.[-1].t + (1, 2)) as $t | { t: $t, type: "key", name: "Escape" }])' "$file" > "$out.walk.json"
  times=$(jq -r '[.events[].t] as $t | [range($t | length) as $i | $t[$i] + 0.05, ($t[$i + 1] // $t[$i] + 1) - 0.02]
    | map(tostring) | join(",")' "$out.walk.json")
  "$desktop" --fixture "$out.fixture.json" ${scene:+--scene "$scene"} --script "$out.walk.json" --settle \
    --tree "$out.walk.tree.json" --tree-at "$times" || { echo "  no walk"; return; }
  for i in $(jq -r '.events | keys[]' "$out.walk.json"); do
    printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$(basename "$out")" "$i" "$(jq -c ".events[$i] | del(.t)" "$out.walk.json")" \
      "$(jq -r "$has" "$out.walk.tree.$((2 * i)).json")" "$(jq -r "$has" "$out.walk.tree.$((2 * i + 1)).json")" \
      "$(jq -r "$page" "$out.walk.tree.$((2 * i + 1)).json")" >> captures/keyboard.tsv
  done
  rm -f "$out".walk.*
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
  walk "$out" "$scene"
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