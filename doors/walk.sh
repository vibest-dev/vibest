set -euo pipefail
[ "$CI" = true ]
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$HOME/.cargo/bin:$PATH" OUT="$PWD/walk-out" WHO='grok agy'
mkdir -p "$OUT"
sed -e '/^npm install/d' -e '/^chmod .*node_modules/d' -e '/^ln -sf .*node_modules/c\ln -sf "$tools/grok" "$bin/"' -e 's/for name in pi opencode claude grok agy hc/for name in grok agy hc/' trial/programs.sh > doors/agents.sh
bash doors/agents.sh
sed 's/Where should the delivery day show/Where should the door time show/g; s/Delivery day/Door time/g; s/The cart asks for plant/The old sign says 7. Section/g' trial/model.mjs > doors/model.mjs
sed 's/150000/20000/g' trial/world.sh > doors/world.sh
bash doors/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
ffmpeg -hide_banner -loglevel error -f lavfi -i color=c=0x143e36:s=640x240 -frames:v 1 -vf "drawtext=text='DOORS AT 6 PM':fontsize=48:fontcolor=white:x=(w-tw)/2:y=(h-th)/2" "$OUT/doors.png"
python3 doors/desk.py chat
cd "$HOME/shop"
script -qec 'vibest ls | jq -r ".data[] | [.sessionId,.title,.harness,.state,.needs,.execution.outcome] | @tsv"; for id in $(vibest ls | jq -r ".data[].sessionId"); do vibest read "$id" | tail -c 1600; done' "$OUT/terminal.txt"
jq -r '[.at,.last,(.text|split("\n")|last),(.step|tojson|.[0:120])]|@tsv' "$OUT/model.log" > "$OUT/inputs.txt"
hc server stop
