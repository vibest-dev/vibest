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

# Pane counts: [terminal panes, panel panes], counting a zoomed split as at least 2.
pane_counts='def panes:
  ([ ([.elements[] | select((.key // "") | startswith("terminal-panel-"))] | length),
     (if any(.elements[]; (.key // "") | startswith("pane-zoom-")) then 2 else 0 end) ] | max) as $t |
  ([ ([.elements[] | select((.key // "") | startswith("panel-place-"))] | length),
     (if any(.elements[]; (.key // "") | test("^panel-zoom($|-)")) then 2 else 0 end) ] | max) as $p |
  [$t, $p];'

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
  unsplit() {
    local file=$1 start_tree=$2 end_tree=$3
    local err
    err=$(jq -r -n --slurpfile a "$start_tree" --slurpfile b "$end_tree" --slurpfile script "$file" "$pane_counts"'
      ($script[0].splits // "") as $allow |
      ($a[0] | panes) as $s | ($b[0] | panes) as $e |
      def ok($side; $from; $to):
        ($allow == $side or $allow == "both") or $to <= (if $from > 1 then $from else 1 end);
      if ($allow | IN("", "terminal", "panel", "both") | not) then
        "  bad splits value: \($allow)"
      elif (ok("terminal"; $s[0]; $e[0]) | not) or (ok("panel"; $s[1]; $e[1]) | not) then
        "  panes split without asking: terminal \($s[0]) -> \($e[0]), panel \($s[1]) -> \($e[1])"
      else empty end
    ')
    if [ -n "$err" ]; then
      printf '%s\n' "$err"
      fail
    fi
  }
  stayed() {
    local file=$1 times_json=$2
    jq -e '(.stay.pairs // []) | length > 0' "$file" > /dev/null || return 0
    local n i errs
    local tree_files=("$out.tree.json")
    n=$(jq 'length' <<< "$times_json")
    for ((i = 0; i < n; i++)); do
      tree_files+=("$out.tree.$i.json")
    done
    errs=$(jq -r -s --slurpfile script "$file" --argjson times "$times_json" '
      map(reduce .elements[] as $e ({}; if $e.key != null then .[$e.key] += [$e.rect] else . end)) as $trees |
      def tree($t):
        if $t == null then $trees[0]
        else $trees[($times | index($t | tostring)) + 1] end;
      def same($r1; $r2):
        ($r1 | length) == ($r2 | length)
        and all(range($r1 | length); . as $i | all(range(4); (($r1[$i][.] - $r2[$i][.]) | fabs) <= 0.1));
      ($script[0].stay.keys // []) as $shared |
      ($script[0].stay.pairs // [])[] as $p |
      ($p.from | tostring) as $from |
      (if $p.to == null then "end" else ($p.to | tostring) end) as $to |
      tree($p.from) as $a |
      tree($p.to) as $b |
      ($shared + ($p.keys // []))[] as $k |
      ($a[$k] // []) as $r1 |
      ($b[$k] // []) as $r2 |
      if ($r1 | length) == 0 then
        "  stay (\($from) -> \($to)): \($k) missing at \($from)"
      elif ($r2 | length) == 0 then
        "  stay (\($from) -> \($to)): \($k) disappeared at \($to) (was \($r1))"
      elif (same($r1; $r2) | not) then
        "  stay (\($from) -> \($to)): \($k) moved \($r1) -> \($r2)"
      else empty end
    ' "${tree_files[@]}")
    if [ -n "$errs" ]; then
      printf '%s\n' "$errs"
      fail
    fi
  }

  local log="$tmpdir/log.$$.$RANDOM"
  {
    case "$kind" in
      script)
        local file=$arg1 folder scene at times_json tree_at start_tree
        folder=$(dirname "$(dirname "$file")")
        out=captures/$(basename "$folder")-$(basename "$file" .json)
        echo "$file"
        rm -rf "$out.state.json" "$out.state.pictures" "$out.tree."[0-9]*.json
        if ! make_fixture "$file" "$out.state.json" "$out.fixture.json"; then
          fail
        else
          scene=$(jq -r '.scene // empty' "$file")
          at=$(jq -r '.at // empty' "$file")
          times_json=$(jq -c '["0"] + ([(.stay.pairs // [])[] | .from, (.to // empty) | tostring] | unique - ["0"])' "$file")
          tree_at=$(jq -r 'join(",")' <<< "$times_json")
          if drawn --fixture "$out.fixture.json" ${scene:+--scene "$scene"} ${at:+--at "$at"} --tree-at "$tree_at" --script "$file"; then
            if jq -e .restart "$file" > /dev/null; then
              start_tree="$tmpdir/$(basename "$out").start.tree.json"
              cp "$out.tree.0.json" "$start_tree"
              unsplit "$file" "$start_tree" "$out.tree.json"
              stayed "$file" "$times_json"
              rm -f "$out.tree."[0-9]*.json
              jq '{ events: .restart }' "$file" > "$out.restart.json"
              if drawn --fixture "$out.fixture.json" --script "$out.restart.json"; then
                expected "$out.tree.json" < <(jq -r '(.expect // [])[]' "$file")
                unsplit "$file" "$start_tree" "$out.tree.json"
                faultless "$out.tree.json"
              else
                fail
              fi
              rm -f "$start_tree"
            else
              expected "$out.tree.json" < <(jq -r '(.expect // [])[]' "$file")
              stayed "$file" "$times_json"
              unsplit "$file" "$out.tree.0.json" "$out.tree.json"
              faultless "$out.tree.json"
              rm -f "$out.tree."[0-9]*.json
            fi
          else
            rm -f "$out.tree."[0-9]*.json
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
          if drawn --fixture "$tmp_fixture" ${scene:+--scene "$scene"} --at "$frame" --tree-at 0 --theme "$theme" --script "$file"; then
            expected "$out.tree.json" < <(jq -r --arg frame "$frame" '.frames[$frame][]' "$file")
            unsplit "$file" "$out.tree.0.json" "$out.tree.json"
            faultless "$out.tree.json"
          else
            fail
          fi
          rm -f "$out.tree."[0-9]*.json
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
