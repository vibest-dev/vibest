#!/bin/bash
set -euo pipefail
[ "$CI" = true ]
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
root=$PWD
export OUT=$PWD/walk-out WHO=pi GIT_PAGER=cat
mkdir -p "$OUT"
if [ -n "${1:-}" ]; then
  . "$HOME/.agents-env"
  cd "$HOME/shop"
  timeout 40 script -qec 'stty cols 110; vibest ls; git status -s; git diff --stat; vibest result "$(cat /tmp/shop-lead)"' "$OUT/final.txt" || true
  jq -r '[.at,.last,.text,(.step|tojson)] | @tsv' "$OUT/model.log" > "$OUT/inputs.txt" || true
  timeout 10 hc server stop || true
  exit 0
fi
mkdir -p "$HOME/.local/bin" "$HOME/hc"
npm install --prefix "$HOME/agents" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0
ln -s "$HOME/agents/node_modules/.bin/pi" "$HOME/.local/bin/pi"
curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar -xz -C "$HOME/hc"
ln -s "$HOME/hc/herdr-core" "$HOME/.local/bin/hc"
ln -s "$HOME/hc/herdr-core" "$HOME/.local/bin/herdr-core"
git config --global user.name "Mara Baker"
git config --global user.email "mara@bakery.example"
bash trial/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
cd "$HOME/shop"

mkdir -p docs
cat > menu.md <<'EOF'
# Saturday Bakery Menu

Opening: 08:00 to 16:00

## Breads & Pastries

- Country sourdough: £4.00
- Rye loaf: £4.50
- Cinnamon bun: £3.20
EOF
cat > allergens.txt <<'EOF'
All breads contain wheat gluten.
Pantry note: almond croissants are baked on tray B.
Check counter board before opening.
EOF
cat > notes.txt <<'EOF'
Oven check every Friday evening.
EOF
cat > docs/hours.txt <<'EOF'
Bakery open Saturday 08:00 to 16:00.
EOF
git add menu.md allergens.txt notes.txt docs/hours.txt
git commit -m "Initial Saturday bakery menu"

ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i color=c=0xfef3c7:s=640x160 -frames:v 1 \
  -vf "drawbox=x=12:y=12:w=616:h=136:color=0x78350f:t=4,drawtext=text='SATURDAY OPEN 07\:30  |  SOURDOUGH 4.50':fontsize=24:fontcolor=0x1c1917:x=(w-tw)/2:y=(h-th)/2" \
  "$OUT/poster.png"

jq -r '.data[0].sessionId' "$OUT/sessions.json" > /tmp/shop-lead
timeout 40 script -qec 'stty cols 110; vibest send "$(cat /tmp/shop-lead)" -- "Update Saturday bakery menu"' "$OUT/start.txt"
for _ in $(seq 30); do
  if grep -q '07:30' menu.md 2>/dev/null && grep -q 'Nut-free' allergens.txt 2>/dev/null; then break; fi
  sleep 1
done
sleep 2
printf "Private: check oven thermostat before Friday.\n" >> notes.txt
cat > /tmp/form-paper.a2ui <<'EOF'
<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("Should we print the weekend flyers on matte cream or gloss white?"),
  TextField("Optional note", $/note, placeholder="e.g. 200 copies for Saturday", variant="longText"),
  Row([
    Button(Text("Matte cream"), action=Event("reply", userMessage=formatString("Matte cream. Note: ${/note}"))),
    Button(Text("Gloss white"), "primary", action=Event("reply", userMessage=formatString("Gloss white. Note: ${/note}")))
  ])
])
</a2ui>
EOF
LEAD_ID="$(cat /tmp/shop-lead)"
vibest issue create "Print counter flyers" --status in_progress || true
vibest issue create "Drop legacy API" --status done || true
vibest attention open "Which paper for weekend flyers?" --issue 1 --ui /tmp/form-paper.a2ui || true
vibest automation create "Quick ink check" --at "in 3 seconds" --send-to "$LEAD_ID" -- "Check ink level." || true
vibest automation create "Saturday door sign" --at "in 30 minutes" --send-to "$LEAD_ID" -- "Tape up the door sign." || true
sleep 5
jq -r '[.at,.last,.text,(.step|tojson)] | @tsv' "$OUT/model.log" > "$OUT/inputs-start.txt" || true
timeout 25 script -aqec 'vibest ls; git status -s; git diff --stat' "$OUT/start.txt"
