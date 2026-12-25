# What the desktop client costs while Pi writes a long answer, word by word: before and after perf.patch, on one machine,
# each with an own session; "reader" as on a Mac where some program reads the windows. Never merged.
set -uo pipefail
export OUT=$PWD/walk-out ROOT=$PWD WHO="pi pi pi pi"
mkdir -p "$OUT"
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target linux-x64 --no-wrapper --archives dist/github > "$OUT/build.txt" 2>&1 || { tail -40 "$OUT/build.txt"; exit 1; }
bash trial/programs.sh
bash trial/world.sh packages/cli/dist/github/vibest-linux-x64.tar.gz
export PATH="$HOME/.local/bin:$PATH" SOCKET=/tmp/desktop.sock SESSIONS="$OUT/sessions.json"
world=$OUT
nth=0
for run in before after before-reader after-reader; do
  export OUT="$world/$run" NTH=$nth
  nth=$((nth + 1))
  mkdir -p "$OUT"
  echo "=== $run"
  reader=()
  case $run in *-reader) reader=(WALK_READER=1) ;; esac
  (cd "$OUT" && env "${reader[@]}" setsid nohup "$RUNNER_TEMP/${run%-reader}/vibest-desktop" --realtime --inspect-socket $SOCKET --size 1280x800 --scale 2 --theme light >> "$OUT/desktop.log" 2>&1 < /dev/null &)
  for _ in $(seq 100); do rune inspect wait --socket $SOCKET --idle --timeout 10 --compact > /dev/null 2>&1 && break; sleep 0.3; done
  node walk.mjs || code=1
  pkill -x vibest-desktop
  sleep 3
  rm -f $SOCKET
  python3 news.py "$OUT/desktop.log" | tee "$OUT/news.txt"
  grep -v '^\(POLL\|STORE\|BUILD\)' "$OUT/desktop.log" | tail -5
  optipng -quiet -o1 "$OUT"/*.png
done
exit ${code:-0}
