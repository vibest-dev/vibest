set -uo pipefail
export OUT=$PWD/walk-out
mkdir -p "$OUT"
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target linux-x64 --no-wrapper --archives dist/github > "$OUT/build.txt" 2>&1 || { tail -40 "$OUT/build.txt"; exit 1; }
bash trial/world.sh packages/cli/dist/github/vibest-linux-x64.tar.gz
export PATH="$HOME/.local/bin:$PATH"
cd "$HOME/shop"
for id in $(jq -r '.data[].sessionId' "$OUT/sessions.json"); do
  echo "== $id"
  vibest api experimental.session.transcript --session-id "$id" > "$OUT/transcript-$id.json" 2>&1
  head -c 1500 "$OUT/transcript-$id.json"; echo
  vibest read "$id" > "$OUT/terminal-$id.txt" 2>&1
  tail -30 "$OUT/terminal-$id.txt"
done
cat "$OUT/harnesses.txt" | head -c 3000
tail -5 "$OUT/model.log" | cut -c1-900
