#!/usr/bin/env bash
# Plays scripts without a window and checks what is on the page after them: bash scripts/play.sh [file...], or every
# {apps,crates,features}/*/scripts/*.json and then every story, light and dark. AGENTS.md has their form. The pictures and
# trees go to captures/. Nothing here talks to a vibestd or reads the person's files: a fixture is played for all of it.
# Set DESKTOP_BIN to use an already built binary, PLAY_JOBS to set concurrency, PLAY_SHARD=i/n to run one shard.
set -euo pipefail
shopt -s nullglob

script_path="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
if [ -n "${DESKTOP_BIN:-}" ] && [[ "$DESKTOP_BIN" != /* ]]; then
  DESKTOP_BIN="$PWD/$DESKTOP_BIN"
fi
cd "$(dirname "$0")/.."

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

make_fixture() {
  local file=$1 kept=$2 dest=$3
  jq -s --arg kept "$kept" '.[0] + (if .[1].restart then { kept: $kept } else {} end) + {
    settings: ((.[0].settings // {}) + (.[1].settings // {})),
    programs: ((.[1].programs // []) + (.[0].programs // [])),
    answers: ((.[0].answers // {}) + (.[1].answers // {})),
    after: ((.[0].after // {}) + (.[1].after // {})),
    core: (.[0].core + .[1].core),
    terminals: ((.[0].terminals // {}) + (.[1].terminals // {})),
    state: (.[1].state // .[0].state)
  }' "$(jq -r .fixture "$file")" "$file" > "$dest"
}

run_task() {
  local spec=$1
  local kind arg1 arg2 arg3
  IFS=$'\t' read -r kind arg1 arg2 arg3 <<< "$spec"
  local desktop=$PLAY_DESKTOP fixture=$PLAY_FIXTURE tmpdir=$PLAY_TMPDIR
  local out=""

  fail() {
    printf '%s\n' "$out" > "$tmpdir/fail.$(basename "$out")"
  }
  faultless() {
    [ "$(jq -c "$faults" "$1")" = "[]" ] || { jq "$faults" "$1"; fail; }
  }
  # A debug build draws a change that its handler kept from being drawn (Tx::live_only) all the same, and only says so.
  drawn() {
    "$desktop" "$@" --settle --scale 2 --snap "$out.png" --tree "$out.tree.json" > "$out.txt" 2>&1 || {
      cat "$out.txt"
      return 1
    }
    [ ! -s "$out.txt" ] || cat "$out.txt"
    ! grep -q 'called Tx::live_only, but' "$out.txt" || fail
  }
  expected() {
    local rc=0
    while IFS= read -r wanted; do
      rc=0
      jq -e "$wanted" "$1" > /dev/null || rc=$?
      if [ "$rc" -eq 1 ] || [ "$rc" -eq 4 ]; then
        echo "  not so: $wanted"
        fail
      elif [ "$rc" -ne 0 ]; then
        fail
      fi
    done
  }

  local log="$tmpdir/log.$$.$RANDOM"
  {
    case "$kind" in
      script)
        local file=$arg1 folder scene at
        folder=$(dirname "$(dirname "$file")")
        out=captures/$(basename "$folder")-$(basename "$file" .json)
        echo "$file"
        rm -rf "$out.state.json" "$out.state.pictures"
        if ! make_fixture "$file" "$out.state.json" "$out.fixture.json"; then
          fail
        else
          scene=$(jq -r '.scene // empty' "$file")
          at=$(jq -r '.at // empty' "$file")
          if drawn --fixture "$out.fixture.json" ${scene:+--scene "$scene"} ${at:+--at "$at"} --script "$file"; then
            if jq -e .restart "$file" > /dev/null; then
              jq '{ events: .restart }' "$file" > "$out.restart.json"
              if drawn --fixture "$out.fixture.json" --script "$out.restart.json"; then
                expected "$out.tree.json" < <(jq -r '(.expect // [])[]' "$file")
                faultless "$out.tree.json"
              else
                fail
              fi
            else
              expected "$out.tree.json" < <(jq -r '(.expect // [])[]' "$file")
              faultless "$out.tree.json"
            fi
          else
            fail
          fi
        fi
        ;;
      frame)
        local file=$arg1 frame=$arg2 theme=$arg3 folder whole scene tmp_fixture
        folder=$(dirname "$(dirname "$file")")
        whole=captures/$(basename "$folder")-$(basename "$file" .json)
        out=$whole-$frame-$theme
        echo "$out"
        tmp_fixture="$tmpdir/$(basename "$out").fixture.json"
        if ! make_fixture "$file" "$tmpdir/$(basename "$out").state.json" "$tmp_fixture"; then
          fail
        else
          scene=$(jq -r '.scene // empty' "$file")
          if drawn --fixture "$tmp_fixture" ${scene:+--scene "$scene"} --at "$frame" --theme "$theme" --script "$file"; then
            expected "$out.tree.json" < <(jq -r --arg frame "$frame" '.frames[$frame][]' "$file")
            faultless "$out.tree.json"
          else
            fail
          fi
        fi
        ;;
      story)
        local story=$arg1 theme=$arg2
        out=captures/story-$story-$theme
        echo "$out"
        if drawn --fixture "$fixture" --scene "$story" --theme "$theme"; then
          faultless "$out.tree.json"
        else
          fail
        fi
        ;;
    esac
  } > "$log" 2>&1
  cat "$log"
  rm -f "$log"
}

if [ "${1:-}" = "--run-task" ]; then
  run_task "$2"
  exit 0
fi

if [ -n "${DESKTOP_BIN:-}" ]; then
  desktop=$DESKTOP_BIN
else
  cargo build --locked --quiet
  desktop=${CARGO_TARGET_DIR:-target}/debug/vibest-desktop
fi
fixture=../state/fixtures/focus.json
stories=
if [ $# -eq 0 ]; then
  set -- {apps,crates,features}/*/scripts/*.json
  stories=$("$desktop" --fixture "$fixture" --list-scenes)
fi
mkdir -p captures
tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT

tasks_all="$tmpdir/tasks.all"
: > "$tasks_all"
if [ $# -gt 0 ]; then
  jq -r '
    input_filename as $file |
    "script\t\($file)",
    ((.frames // {}) | keys_unsorted[] | "frame\t\($file)\t\(.)\tlight", "frame\t\($file)\t\(.)\tdark")
  ' "$@" >> "$tasks_all"
fi
for story in $stories; do
  printf 'story\t%s\tlight\nstory\t%s\tdark\n' "$story" "$story" >> "$tasks_all"
done

shard=${PLAY_SHARD:-1/1}
shard_index=${shard%/*}
shard_total=${shard#*/}
tasks="$tmpdir/tasks"
awk -v idx="$shard_index" -v total="$shard_total" '(NR - 1) % total == idx - 1' "$tasks_all" > "$tasks"

count=$(wc -l < "$tasks" | tr -d ' ')
default_jobs=$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)
jobs=${PLAY_JOBS:-$default_jobs}
if [ "$count" -lt "$jobs" ]; then
  jobs=$count
fi
if [ "$jobs" -lt 1 ]; then
  jobs=1
fi
if [ "$jobs" -gt 1 ]; then
  export LP_NUM_THREADS="${LP_NUM_THREADS:-1}"
fi

export PLAY_DESKTOP="$desktop"
export PLAY_FIXTURE="$fixture"
export PLAY_TMPDIR="$tmpdir"

if [ "$count" -gt 0 ]; then
  tr '\n' '\0' < "$tasks" | xargs -0 -P "$jobs" -n 1 bash "$script_path" --run-task
fi

bad=()
for f in "$tmpdir"/fail.*; do
  bad+=("$(cat "$f")")
done
if [ ${#bad[@]} -gt 0 ]; then
  printf 'failed: %s\n' "${bad[@]}" | sort -u
  exit 1
fi
