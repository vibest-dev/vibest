#!/bin/bash
set -u
kit=$(cd "$(dirname "$0")" && pwd)
. "$HOME/.zshenv"
MODE=${MODE:-after}
W=${WIDTH:-1240} H=${HEIGHT:-775}
cd "$RUNNER_TEMP"
swiftc -O "$kit/mac.swift" -o mac && clang -fobjc-arc -framework Cocoa "$kit/screen.m" -o screen || exit 1
mac=$PWD/mac
swiftc -O "$kit/words.swift" -o words

nohup ./screen > screen.txt 2>&1 < /dev/null &
sleep 3; cat screen.txt
display=$(sed -n 's/^display \([0-9]*\).*/\1/p' screen.txt)
number=$($mac displays | awk -v d="$display" '$1 == "mode" && $2 == d && $4 == "1440x900" && $5 == "2880x1800" { print $3; exit }')
$mac mode "$display" "$number"; sleep 2
$mac displays | grep ^display
read -r _ _ X Y _ < <($mac displays | grep "^display $display ")
X=$((X + 60)) Y=$((Y + 32))

app=
window() { read -r id pid x y w h < <($mac window "$app"); }
place() { window; $mac place "$pid" $X $Y $W $H; sleep 1; window; echo "$app: window $id at $x $y, $w x $h"; }
press() { $mac click $((X + $1)) $((Y + $2)); sleep 1.5; }
key() { $mac key "$1"; sleep 1.2; }
on() { local at; screencapture -x -o -l "$id" at.png; at=$(./words at.png "$1"); echo "on $1: ${at:-not found, so $2 $3}"; press ${at:-$2 $3}; }
picture() { $mac move $((X + W + 40)) $((Y + H + 20)); sleep 2; screencapture -x -o -l "$id" "$OUT/$1.png"; echo "$1 $(sips -g pixelWidth "$OUT/$1.png" | tail -1 | xargs)"; }

echo "== stub gh for PR #42 and create sample artifacts and open attention items"
cat > "$HOME/.local/bin/gh" <<'GH'
#!/bin/bash
query="$*"
if [[ "$query" == *"pullRequest(number: 42)"* ]]; then
  if [[ "$query" == *"statusCheckRollup"* ]]; then
    cat <<'JSON'
{"data":{"r0":{"pullRequest":{"number":42,"title":"Use real carrier delivery estimates in checkout","url":"https://github.com/fernway/shop/pull/42","state":"OPEN","isDraft":false,"body":"Replaces the three-day guess with real carrier dates from `artifacts/delivery/prices.md`.","author":{"login":"sam"},"headRefName":"feat/carrier-dates","baseRefName":"main","additions":48,"deletions":12,"files":{"totalCount":1,"nodes":[{"path":"src/checkout.js","additions":48,"deletions":12}]},"commits":{"totalCount":1,"nodes":[{"commit":{"abbreviatedOid":"a1b2c3d","messageHeadline":"Use carrier delivery table","committedDate":"2026-12-30T09:00:00Z","author":{"name":"Sam Fern","user":{"login":"sam"}}}}]},"tip":{"nodes":[{"commit":{"statusCheckRollup":{"contexts":{"totalCount":1,"nodes":[{"__typename":"CheckRun","name":"checkout-tests","conclusion":"SUCCESS"}]}}}}]},"reviews":{"totalCount":0,"nodes":[]}}}}}
JSON
    exit 0
  fi
  exit 1
fi
echo '{"data":{"r0":{"pullRequests":{"totalCount":0,"nodes":[]}}}}'
GH
chmod +x "$HOME/.local/bin/gh"

lead=$(jq -r .sessionId "$OUT/lead.json")
art_dir=$(cd ~/Projects/shop && vibest api project.current | jq -r .artifacts)
echo "artifacts dir: $art_dir"
mkdir -p "$art_dir/delivery"
cat > "$art_dir/delivery/prices.md" <<'MD'
# Delivery price check

Updated carrier fees for the checkout estimate.

## Summary

- **Berlin & Hamburg**: 3.80 EUR standard, 1-2 business days
- **Munich & Frankfurt**: 4.20 EUR standard, 2 business days
- **Fallback estimate**: 4.90 EUR when the carrier API times out

## Notes

Verified against the carrier sandbox on both storefront and mobile checkout.
MD

swift - "$art_dir/delivery/preview.png" <<'SWIFT'
import Cocoa
let out = CommandLine.arguments[1]
let img = NSImage(size: NSSize(width: 480, height: 300))
img.lockFocus()
NSColor(red: 0.96, green: 0.95, blue: 0.93, alpha: 1.0).setFill()
NSRect(x: 0, y: 0, width: 480, height: 300).fill()
NSColor(red: 0.16, green: 0.45, blue: 0.34, alpha: 1.0).setFill()
NSBezierPath(roundedRect: NSRect(x: 32, y: 120, width: 416, height: 140), xRadius: 14, yRadius: 14).fill()
NSColor(red: 0.90, green: 0.87, blue: 0.82, alpha: 1.0).setFill()
NSBezierPath(roundedRect: NSRect(x: 32, y: 36, width: 200, height: 64), xRadius: 10, yRadius: 10).fill()
NSBezierPath(roundedRect: NSRect(x: 248, y: 36, width: 200, height: 64), xRadius: 10, yRadius: 10).fill()
img.unlockFocus()
if let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
  try png.write(to: URL(fileURLWithPath: out))
}
SWIFT

cat > "$RUNNER_TEMP/branch-choice.a2ui" <<'A2UI'
<a2ui>
surface("main")
$/branch = ["main"]
$/keepOld = true
$/note = ""
root = Column([
  Text("The delivery estimate changes both **cart** and **checkout**, replacing the three-day guess with real carrier dates from [prices.md](artifacts/delivery/prices.md) and the checkout mock [preview.png](artifacts/delivery/preview.png).\n\nSee [README.md](README.md) and [PR #42](https://github.com/fernway/shop/pull/42) for local run notes and diff review before cutting the release branch."),
  ChoicePicker("Target branch", options=[{label: "main — includes the cart speedup", value: "main"}, {label: "release/2.1 — cherry-pick only", value: "release/2.1"}], value=$/branch),
  CheckBox("Keep the fallback estimate in checkout", $/keepOld),
  TextField("Extra note", $/note, placeholder="Optional note for the release agent"),
  Row([
    Button(Text("Confirm branch"), "primary", action=Event("reply", userMessage=formatString("Cut from ${/branch}; keepOld=${/keepOld}. ${/note}"))),
    Button(Text("Hold off"), action=Event("reply", userMessage="Hold off for now."))
  ]),
  Text("Applies to storefront and mobile checkout.", "caption")
])
</a2ui>
A2UI

(cd ~/Projects/api && vibest attention open "Confirm the v2 stock cache TTL before launch") | tee "$OUT/att-api.json"
sleep 1
(cd ~/Projects/shop && VIBEST_SESSION_ID="$lead" vibest attention open "Should we keep the legacy checkout redirect? Check [README.md](README.md) before deciding." --issue 1) | tee "$OUT/att-plain.json"
sleep 1
(cd ~/Projects/shop && VIBEST_SESSION_ID="$lead" vibest attention open "Which branch should carry the delivery estimate?" --issue 4 --ui "$RUNNER_TEMP/branch-choice.a2ui") | tee "$OUT/att-form.json"
sleep 2

(cd ~/Projects/shop && vibest attention open "Nobody asked about the spare pots") | tee "$OUT/att-none.json"
sleep 1

echo "== four layout checks (mode: $MODE)"
if [ "$MODE" = "before" ]; then
  echo "this walk looks at the branch head, not main"
  exit 0
fi

W=920
q=$kit/axq.py
swiftc -O "$kit/cmp.swift" -o cmp
app=Herdr
to=~/.config/herdr-app
mkdir -p "$to"
cp -R "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/"{layouts,mods,themes} "$to/"
cp "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/keys.json" "$to/" 2>/dev/null || true
echo '{"frame.welcomed":"skipped","layout":"vibest"}' > "$to/shared.json"
echo '{"updates":"off","appearance":"light","theme":{"light":"vibest-light","dark":"vibest-dark"}}' > "$to/settings.json"
open -n --env HERDR_RELEASES_URL=http://127.0.0.1:9 "$HOME/Applications/Herdr.app"
for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
  sleep 2
  window && break
done
window || { echo "Herdr window did not open"; exit 1; }
place
herdr-app do layout.switch --name vibest > /dev/null || true
sleep 3
press $((W - 36)) $((H - 30)) || true

snap() { $mac tree "$pid" > "$OUT/ax-last.jsonl" 2>>"$OUT/ax.err" || true; cp "$OUT/ax-last.jsonl" "$OUT/ax-$1.jsonl"; }
shot() { window || true; $mac move $((x + w + 40)) $((y + h + 30)); screencapture -x -o -l "$id" "$OUT/$1.png" || echo "no capture $1"; echo "shot $1"; }
shot_at() { window || true; $mac move "$2" "$3"; sleep 0.4; screencapture -C -x -o -l "$id" "$OUT/$1.png" || echo "no capture $1"; echo "shot $1 at $2 $3"; }
cpu() { echo "== cpu $1" | tee -a "$OUT/cpu.txt"; ps -ax -o pid=,ppid=,%cpu=,time=,rss=,comm= | awk 'BEGIN{IGNORECASE=1} /herdr|vibestd/ && !/awk/' | tee -a "$OUT/cpu.txt"; }
go() {
  local name=$1 tag=$2 ymin=${3:--} ymax=${4:--} xmin=${5:--} xmax=${6:--} role=${7:--} how=${8:-eq} xy at
  snap "$tag"
  if xy=$(python3 "$q" "$OUT/ax-last.jsonl" click "$name" "$ymin" "$ymax" "$xmin" "$xmax" "$role" "$how"); then
    echo "click $name at $xy"
    $mac click $xy
    sleep 0.8
    return 0
  fi
  screencapture -x -o -l "$id" "$OUT/find.png" || true
  at=$(./words "$OUT/find.png" "$name" || true)
  if [ -n "$at" ]; then
    echo "ocr $name $at"
    press $at
    return 0
  fi
  echo "miss $name"
  return 1
}
measure() {
  snap "m-$1"
  {
    echo "## $1"
    python3 "$q" "$OUT/ax-last.jsonl" band "$y" "$((y + 58))" "$((x + 180))" || true
  } >> "$OUT/measure.txt"
  echo >> "$OUT/measure.txt"
}
strip_right() {
  local box left
  snap "edge"
  if box=$(python3 "$q" "$OUT/ax-last.jsonl" box "Add panel tab" "$y" "$((y + 70))" "$((x + 160))" "$((x + w))"); then
    left=${box%% *}
    echo "${left%.*}"
  else
    echo $((x + w - 80))
  fi
}
in_strip() {
  local right
  right=$(strip_right)
  snap "in-$1"
  python3 "$q" "$OUT/ax-last.jsonl" inside "$1" "$y" "$((y + 58))" "$((x + 230))" "$right"
}
bring() {
  local name=$1 i line tx right before
  for i in 1 2 3 4 5 6 7 8; do
    right=$(strip_right)
    snap "bring-$name-$i"
    if python3 "$q" "$OUT/ax-last.jsonl" inside "$name" "$y" "$((y + 58))" "$((x + 230))" "$right"; then
      echo "$name in the strip"
      return 0
    fi
    line=$(python3 "$q" "$OUT/ax-last.jsonl" inside "$name" "$y" "$((y + 58))" "0" "99999" || true)
    tx=${line%% *}
    tx=${tx%.*}
    echo "$name at [$line] strip ends $right"
    [ -n "$tx" ] || { echo "no element $name"; return 1; }
    before=$tx
    if [ "$tx" -gt "$right" ]; then $mac scroll "$((x + w / 2))" "$((y + 22))" 0 -700
    else $mac scroll "$((x + w / 2))" "$((y + 22))" 0 700; fi
    sleep 0.45
    snap "moved-$name-$i"
    line=$(python3 "$q" "$OUT/ax-last.jsonl" inside "$name" "$y" "$((y + 58))" "0" "99999" || true)
    tx=${line%% *}
    tx=${tx%.*}
    echo "moved to [$line]"
    if [ -n "$tx" ] && [ "$tx" = "$before" ]; then
      $mac scroll "$((x + w / 2))" "$((y + 22))" -700 0
      sleep 0.45
      echo "wheel was ignored, tried the other axis"
    fi
  done
  echo "$name stayed out of the strip"
  return 1
}
overflow() {
  local right line x w
  right=$(strip_right)
  snap "ov-${1:-x}"
  line=$(python3 "$q" "$OUT/ax-last.jsonl" inside "Attention" "$y" "$((y + 58))" "0" "99999" || true)
  set -- $line
  x=${1%.*}
  w=${2%.*}
  if [ -z "${x:-}" ] || [ -z "${w:-}" ]; then echo 999; return; fi
  echo $((x + w - right))
}
partial() {
  local i over next step
  over=$(overflow start)
  echo "partial start $over" | tee "$OUT/partial.txt"
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do
    if [ "$over" -ge 14 ] && [ "$over" -le 32 ]; then
      echo "partial ${over}px" | tee -a "$OUT/partial.txt"
      return 0
    fi
    if [ "$over" -gt 32 ]; then step=-70; else step=70; fi
    $mac scroll "$((x + w / 2))" "$((y + 22))" 0 "$step"
    sleep 0.35
    next=$(overflow "s$i")
    echo "step $i wheel $step : $over -> $next" | tee -a "$OUT/partial.txt"
    if [ "$next" = "$over" ]; then
      $mac scroll "$((x + w / 2))" "$((y + 22))" "$step" 0
      sleep 0.35
      next=$(overflow "v$i")
      echo "other axis $over -> $next" | tee -a "$OUT/partial.txt"
    fi
    if [ "$over" -lt 14 ] && [ "$next" -lt "$over" ]; then
      $mac scroll "$((x + w / 2))" "$((y + 22))" 0 $((-step * 2))
      sleep 0.35
      next=$(overflow "r$i")
      echo "reversed $over -> $next" | tee -a "$OUT/partial.txt"
    elif [ "$over" -gt 32 ] && [ "$next" -gt "$over" ]; then
      $mac scroll "$((x + w / 2))" "$((y + 22))" 0 $((-step * 2))
      sleep 0.35
      next=$(overflow "r$i")
      echo "reversed $over -> $next" | tee -a "$OUT/partial.txt"
    fi
    over=$next
  done
  echo "partial ended at $over" | tee -a "$OUT/partial.txt"
  return 1
}

echo "== shop, then every panel tab"
go "Fast checkout" shop "$y" "$((y + h))" "$x" "$((x + 280))" || go shop shop2 "$y" "$((y + h))" "$x" "$((x + 280))" || true
sleep 1
for tab in Notes Library Files Changes PRs Attention; do
  echo "== add $tab"
  go "Add panel tab" "add-$tab" "$y" "$((y + 64))" "$((x + 160))" "$((x + w))" || true
  sleep 0.35
  go "$tab" "item-$tab" "$((y + 40))" "$((y + h))" "$((x + 80))" "$((x + w))" || \
    go "$tab" "item-b-$tab" "$y" "$((y + h))" "$((x + 80))" "$((x + w))" || true
  sleep 0.4
done
shot tabs-before
measure tabs-before

echo "== 1. choose each tab"
for tab in Agents Issues Notes Library Files Changes PRs Attention; do
  echo "== press $tab"
  bring "$tab" || true
  shot "before-$tab"
  measure "before-$tab"
  go "$tab" "pick-$tab" "$y" "$((y + 58))" "$((x + 160))" "$((x + w))" || true
  sleep 0.4
  shot "after-$tab"
  measure "after-$tab"
done

echo "== PRs chosen, pointer on the tab and off it"
bring PRs || true
go PRs "prs-chosen" "$y" "$((y + 58))" "$((x + 140))" "$((x + w))" || true
sleep 0.3
snap prs-box
box=$(python3 "$q" "$OUT/ax-last.jsonl" box "PRs" "$y" "$((y + 58))" "$((x + 140))" "$((x + w))" || true)
set -- $box
if [ -n "${1:-}" ]; then
  cx=$(python3 -c "print(int(float('$1') + float('$3') / 2))")
  cy=$(python3 -c "print(int(float('$2') + float('$4') / 2))")
  shot_at prs-pointer-on "$cx" "$cy"
  measure prs-pointer-on
  shot_at prs-pointer-off $((x + w + 40)) $((y + h + 30))
  measure prs-pointer-off
else
  echo "PRs tab not found"
fi

echo "== 2. count while Attention is in view, then scrolled out"
cpu in-view-1
sleep 2
cpu in-view-2
shot attention-in-view
measure attention-in-view
go Agents back-agents "$y" "$((y + 58))" "$((x + 160))" "$((x + w))" || true
sleep 0.6
for _ in 1 2 3 4; do
  if ! in_strip Attention; then echo "Attention is out of the strip"; break; fi
  W=$((W - 80))
  echo "narrow window to $W"
  place
  go Agents "narrow-agents" "$y" "$((y + 58))" "$((x + 140))" "$((x + w))" || true
  sleep 0.4
done
shot attention-out
measure attention-out
echo "== leave it for 30 seconds"
shot idle-0
cpu out-1
sleep 15
shot idle-15
sleep 15
shot idle-30
cpu out-2
./cmp "$OUT/idle-0.png" "$OUT/idle-30.png" | tee "$OUT/flicker.txt" || true
./cmp "$OUT/idle-0.png" "$OUT/idle-15.png" | tee -a "$OUT/flicker.txt" || true
echo "== scroll Attention back without choosing it"
bring Attention || true
shot scrolled-back
measure scrolled-back
echo "== Attention clipped by about 20 px"
partial || true
shot attention-part
measure attention-part

echo "== 3. exactly one question, and one nobody asked"
go Attention "open-attention" "$y" "$((y + 58))" "$((x + 140))" "$((x + w))" || true
sleep 1
shot questions-many
snap questions-many
python3 "$q" "$OUT/ax-last.jsonl" has " of " | tee "$OUT/questions-many.txt" || true
python3 "$q" "$OUT/ax-last.jsonl" has "question" | tee -a "$OUT/questions-many.txt" || true
for n in 1 2 3 4 5 6; do
  snap "ask-$n"
  if ! python3 "$q" "$OUT/ax-last.jsonl" has " of " > "$OUT/ask-$n.txt"; then
    echo "counter gone at $n"
    break
  fi
  if python3 "$q" "$OUT/ax-last.jsonl" has "Should we keep" >/dev/null || python3 "$q" "$OUT/ax-last.jsonl" has "Which branch" >/dev/null; then
    shot "before-dismiss-$n"
    go Dismiss "dismiss-$n" "$((y + 40))" "$((y + 160))" "$((x + 200))" "$((x + w))" || true
  else
    go "Next question" "next-$n" "$((y + 40))" "$((y + 160))" "$((x + 200))" "$((x + w))" || true
  fi
  sleep 0.7
done
shot one-question
snap one-question
{
  echo "-- 1 of 1"
  python3 "$q" "$OUT/ax-last.jsonl" has "1 of 1" || echo "no 1 of 1"
  echo "-- arrows"
  python3 "$q" "$OUT/ax-last.jsonl" has "Previous question" || echo "no previous"
  python3 "$q" "$OUT/ax-last.jsonl" has "Next question" || echo "no next"
  echo "-- Attention below the tab strip"
  python3 "$q" "$OUT/ax-last.jsonl" has "Attention" || true
  echo "-- nobody asked"
  python3 "$q" "$OUT/ax-last.jsonl" has "Nobody asked" || echo "nobody-asked title not found"
} | tee "$OUT/one-question.txt"

echo "== 4. a sent comment leaves when its file is committed, and stays when it is not"
W=1280
place
printf '\n// show the carrier day\n' >> "$HOME/Projects/shop/src/checkout.js"
printf '\n// keep the cart note\n' >> "$HOME/Projects/shop/src/cart.js"
(cd "$HOME/Projects/shop" && git add src/checkout.js && git status --short) | tee "$OUT/git-staged.txt"
go Changes "changes" "$y" "$((y + 58))" "$((x + 140))" "$((x + w))" || true
for _ in 1 2 3 4 5 6 7 8; do
  snap wait-diff
  python3 "$q" "$OUT/ax-last.jsonl" has "checkout.js" && break
  sleep 1
done
shot changes-open
go "checkout.js" "pick-checkout" "$((y + 70))" "$((y + h - 20))" "$((x + 180))" "$((x + w))" - in || true
sleep 0.8
ov=$(python3 "$q" "$OUT/ax-last.jsonl" box "Overview" "$y" "$((y + 58))" "$((x + 140))" "$((x + w))" || true)
left=${ov%% *}
left=${left%.*}
[ -n "$left" ] || left=$((x + 400))
echo "diff clicks from x $((left + 50))"
for dy in 150 170 190 210 230 250 270 290 310 330 130; do
  $mac click $((left + 50)) $((y + dy))
  sleep 0.45
  snap "line-$dy"
  if python3 "$q" "$OUT/ax-last.jsonl" has "Cancel" >/dev/null; then echo "editor at $dy"; break; fi
done
shot comment-editor
go Comment "comment-field" "$((y + 80))" "$((y + h))" "$((x + 140))" "$((x + w))" wide || true
$mac type "Ship the day with the price."
sleep 0.4
go Comment "comment-keep" "$((y + 80))" "$((y + h))" "$((x + 140))" "$((x + w))" Button || true
sleep 0.6
shot comment-kept
snap before-send
if ! python3 "$q" "$OUT/ax-last.jsonl" has "1 comment" | tee "$OUT/comment-kept.txt"; then echo "bar did not say 1 comment"; fi
python3 "$q" "$OUT/ax-last.jsonl" click "Send" "$((y + 80))" "$((y + h))" "$((x + 140))" "$((x + w))" >/dev/null || {
  go "Send to" "picker" "$((y + 80))" "$((y + h))" "$((x + 140))" "$((x + w))" - in || true
  sleep 0.4
  go "Fast checkout" "pick-agent" "$((y + 40))" "$((y + h))" "$((x + 140))" "$((x + w))" || true
}
go Send "send" "$((y + 80))" "$((y + h))" "$((x + 140))" "$((x + w))" || true
sleep 1.5
shot comment-sent
snap comment-sent
python3 "$q" "$OUT/ax-last.jsonl" has "comment sent" | tee "$OUT/comment-sent.txt" || echo "no sent line"
for _ in 1 2 3 4 5 6; do
  snap stage
  python3 "$q" "$OUT/ax-last.jsonl" has "Commit 1 staged" && break
  sleep 1
done
shot before-commit
go "Commit message" "commit-field" "$((y + h - 160))" "$((y + h))" "$((x + 140))" "$((x + w))" || true
$mac type "Show the carrier day"
sleep 0.3
go "Commit 1 staged" "commit" "$((y + h - 160))" "$((y + h))" "$((x + 140))" "$((x + w))" || echo "did not press Commit 1 staged"
sleep 2
shot after-commit
snap after-commit
python3 "$q" "$OUT/ax-last.jsonl" has "comment" | tee "$OUT/after-commit.txt" || echo "no comment text"
(cd "$HOME/Projects/shop" && git status --short && git log -1 --oneline) | tee "$OUT/git-after-commit.txt"
go "cart.js" "pick-cart" "$((y + 70))" "$((y + h - 20))" "$((x + 180))" "$((x + w))" - in || true
sleep 0.7
for dy in 150 170 190 210 230 250 270 290 310 130; do
  $mac click $((left + 50)) $((y + dy))
  sleep 0.45
  snap "cart-line-$dy"
  if python3 "$q" "$OUT/ax-last.jsonl" has "Cancel" >/dev/null; then echo "cart editor at $dy"; break; fi
done
go Comment "cart-field" "$((y + 80))" "$((y + h))" "$((x + 140))" "$((x + w))" wide || true
$mac type "Leave this note on the cart."
sleep 0.3
go Comment "cart-keep" "$((y + 80))" "$((y + h))" "$((x + 140))" "$((x + w))" Button || true
sleep 0.5
go Send "cart-send" "$((y + 80))" "$((y + h))" "$((x + 140))" "$((x + w))" || true
sleep 1.5
shot other-stays
snap other-stays
python3 "$q" "$OUT/ax-last.jsonl" has "comment" | tee "$OUT/other-stays.txt" || true
(cd "$HOME/Projects/shop" && git status --short) | tee "$OUT/git-other.txt"

python3 - "$OUT/measure.txt" << 'PY' | tee "$OUT/widths.txt"
import sys
sections = []
cur = None
rows = []
for line in open(sys.argv[1], encoding="utf-8", errors="replace"):
    if line.startswith("## "):
        if cur:
            sections.append((cur, rows))
        cur = line[3:].strip()
        rows = []
        continue
    parts = line.rstrip("\n").split("\t")
    if len(parts) >= 5 and cur:
        rows.append((parts[0], parts[1], parts[4]))
if cur:
    sections.append((cur, rows))
picked = [name for name, _ in sections if name.startswith("after-")]
base = None
for name, rows in sections:
    if name.startswith("after-"):
        base = {label: (x, w) for x, w, label in rows}
        break
print("selection\tlabel\tx\tw\tdx\tdw")
for name, rows in sections:
    if not name.startswith("after-") and name not in ("attention-out", "scrolled-back", "attention-in-view"):
        continue
    if base is None:
        base = {label: (x, w) for x, w, label in rows}
    for x, w, label in rows:
        bx, bw = base.get(label, (x, w))
        print(f"{name}\t{label}\t{x}\t{w}\t{round(float(x)-float(bx),1)}\t{round(float(w)-float(bw),1)}")
PY

herdr-app ls > "$OUT/layout-ls.txt" || true
vibest server stop > /dev/null 2>&1 || true
