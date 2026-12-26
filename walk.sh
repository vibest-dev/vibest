set -uo pipefail
export OUT=$PWD/walk-out ROOT=$PWD
mkdir -p "$OUT"
(cd packages/protocol && bun script/contract.ts) || exit 1
[ "$(uname -s)" = Darwin ] && target=darwin-arm64 || target=linux-x64
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target $target --no-wrapper --archives dist/github > "$OUT/build.txt" 2>&1 || { tail -40 "$OUT/build.txt"; exit 1; }
bash trial/world.sh packages/cli/dist/github/vibest-$target.tar.gz
export PATH="$HOME/.local/bin:$PATH" SOCKET=/tmp/desktop.sock
cp apps/vibest-web/public/icon-192.png "$OUT/plant.png"
mkdir -p "$HOME/.vibest/agents"
printf -- '---\ndescription: looks after the plants\nharness: pi\nprovider: local\nmodel: local-large\n---\n\nYou look after the plants of the shop.\n' > "$HOME/.vibest/agents/gardener.md"
# The client finds vibestd through a socket that counts what goes over it.
export VIBEST_WINDOW=$HOME/window
mkdir -p "$VIBEST_WINDOW" "$HOME/.vibest/desktop"
for each in "$HOME"/.vibest/*; do [ "$each" = "$HOME/.vibest/vibest.sock" ] || ln -s "$each" "$VIBEST_WINDOW/"; done
node trial/count.mjs "$VIBEST_WINDOW/vibest.sock" "$HOME/.vibest/vibest.sock" "$OUT/line.jsonl" > "$OUT/line.txt" 2>&1 &
line=$!
for _ in $(seq 50); do [ ! -S "$VIBEST_WINDOW/vibest.sock" ] || break; sleep 0.2; done
# On a Mac the client stands in a real window, on Linux there is no screen.
[ $target = darwin-arm64 ] && export DETACH= LOOK= || export DETACH=setsid LOOK="--realtime --scale 2"
export CLIENT='(cd "$OUT" && VIBEST_HOME=$VIBEST_WINDOW $DETACH nohup "$ROOT/packages/desktop/target/debug/vibest-desktop" $LOOK --inspect-socket $SOCKET --size ${SIZE:-1800x1000} --theme light >> "$OUT/desktop.log" 2>&1 < /dev/null &)
for _ in $(seq 100); do rune inspect wait --socket $SOCKET --idle --timeout 10 --compact > /dev/null 2>&1 && break; sleep 0.3; done'
[ $target != darwin-arm64 ] || swiftc -O -o /tmp/mac trial/mac.swift 2>&1 | grep error
eval "$CLIENT"
code=0
for each in "$@"; do FROM=$((${FROM:-0} + 200)) node "$each.mjs" || code=$?; export FROM=$((${FROM:-0} + 200)); done
kill "$line"
tail -20 "$OUT/desktop.log"
if [ $target = darwin-arm64 ]; then screencapture -x "$OUT/99-screen.png"; else optipng -quiet -o1 "$OUT"/*.png; fi
exit $code
