# What the desktop client costs while Pi writes a long answer, word by word; never merged.
set -uo pipefail
export OUT=$PWD/walk-out ROOT=$PWD WHO=pi
mkdir -p "$OUT"
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target linux-x64 --no-wrapper --archives dist/github > "$OUT/build.txt" 2>&1 || { tail -40 "$OUT/build.txt"; exit 1; }
bash trial/programs.sh
bash trial/world.sh packages/cli/dist/github/vibest-linux-x64.tar.gz
export PATH="$HOME/.local/bin:$PATH" SOCKET=/tmp/desktop.sock
(cd "$OUT" && RUNE_FRAME_LOG="$OUT/frames.jsonl" setsid nohup "$ROOT/packages/desktop/target/release-quick/vibest-desktop" --realtime --inspect-socket $SOCKET --size 1280x800 --scale 2 --theme light >> "$OUT/desktop.log" 2>&1 < /dev/null &)
for _ in $(seq 100); do rune inspect wait --socket $SOCKET --idle --timeout 10 --compact > /dev/null 2>&1 && break; sleep 0.3; done
node walk.mjs
code=$?
python3 frames.py "$OUT/frames.jsonl" "$OUT/desktop.log" | tee "$OUT/frames.txt"
grep -v '^\(POLL\|STORE\) ' "$OUT/desktop.log" | tail -20
optipng -quiet -o1 "$OUT"/*.png
exit $code
