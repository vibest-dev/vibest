# What asks for the frames while Pi writes a long answer: one build, its parts switched off one by one, on one machine,
# each run with an own session. Never merged.
set -uo pipefail
export OUT=$PWD/walk-out ROOT=$PWD WHO="pi pi pi pi pi pi pi pi"
mkdir -p "$OUT"
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target linux-x64 --no-wrapper --archives dist/github > "$OUT/build.txt" 2>&1 || { tail -40 "$OUT/build.txt"; exit 1; }
bash trial/programs.sh
bash trial/world.sh packages/cli/dist/github/vibest-linux-x64.tar.gz
export PATH="$HOME/.local/bin:$PATH" SOCKET=/tmp/desktop.sock SESSIONS="$OUT/sessions.json"
world=$OUT
nth=0
run() {
  name=$1
  shift
  export OUT="$world/$name" NTH=$nth RUN=$name
  nth=$((nth + 1))
  mkdir -p "$OUT"
  echo "=== $name $*"
  (cd "$OUT" && env "$@" setsid nohup "$RUNNER_TEMP/vibest-desktop" --realtime --inspect-socket $SOCKET --size 1280x800 --scale 2 --theme light >> "$OUT/desktop.log" 2>&1 < /dev/null &)
  for _ in $(seq 100); do rune inspect wait --socket $SOCKET --idle --timeout 10 --compact > /dev/null 2>&1 && break; sleep 0.3; done
  node walk.mjs || code=1
  pkill -x vibest-desktop
  sleep 3
  rm -f $SOCKET
  python3 news.py "$OUT/desktop.log" | tee "$OUT/news.txt"
  grep -v '^\(POLL\|STORE\|BUILD\)' "$OUT/desktop.log" | tail -5
  optipng -quiet -o1 "$OUT"/*.png
}
run now-1 A=1
run fade30-1 WALK_FADE_FPS=30
run no-fade WALK_NO_FADE=1
run no-growth WALK_NO_GROWTH=1
run neither WALK_NO_FADE=1 WALK_NO_GROWTH=1
run now-2 A=1
run fade30-2 WALK_FADE_FPS=30
run marks A=1
exit ${code:-0}
