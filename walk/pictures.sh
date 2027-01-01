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

echo "== place the window at 0,30"
W=1500
H=800
app=Herdr
to=~/.config/herdr-app
mkdir -p "$to"
cp -R "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/"{layouts,mods,themes} "$to/"
cp "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/keys.json" "$to/" 2>/dev/null || true
echo '{"frame.welcomed":"skipped","layout":"vibest"}' > "$to/shared.json"
echo '{"updates":"off","appearance":"light","theme":{"light":"vibest-light","dark":"vibest-dark"}}' > "$to/settings.json"
open -n --env HERDR_RELEASES_URL=http://127.0.0.1:9 "$HOME/Applications/Herdr.app"
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  sleep 2
  window && break
done
window || { echo "ERROR: Herdr window did not open"; exit 1; }
herdr-app do layout.switch --name vibest > /dev/null || true
sleep 2

place_here() {
  window || { echo "ERROR: no Herdr window"; exit 1; }
  $mac place "$pid" 0 30 "$W" "$H"
  sleep 0.8
  window || { echo "ERROR: Herdr window disappeared"; exit 1; }
  echo "window at $x,$y size ${w}x${h} (wanted 0,30 ${W}x${H})"
  if [ "$x" != 0 ] || [ "$y" != 30 ] || [ "$w" != "$W" ] || [ "$h" != "$H" ]; then
    echo "ERROR: window is not at 0,30 size ${W}x${H}. It is at $x,$y size ${w}x${h}."
    $mac displays | grep ^display
    exit 1
  fi
}
echo "== displays"
$mac displays | grep ^display
place_here
swiftc -O "$kit/cmp.swift" -o cmp

SCALE=2
shot() {
  window || return 1
  $mac move $((x + w + 80)) $((y + h + 40))
  screencapture -x -o -l "$id" "$OUT/$1.png" || { echo "capture failed $1"; return 1; }
  local px
  px=$(sips -g pixelWidth "$OUT/$1.png" | awk '/pixelWidth/{print $2}')
  SCALE=$((px / w))
  [ "$SCALE" -ge 1 ] || SCALE=2
  echo "shot $1 scale $SCALE"
}
# words.swift assumes two pixels per point. Convert to this picture's points.
# Six numbers: middle x y, then the box x y w h, in window points.
# A top hit in the sidebar (x under 400) is ignored; the tab is the rightmost one.
pick_word() {
  local file=$1 word=$2 mode=${3:-top} raw try
  for try in "$mode" right; do
    raw=$(./words "$file" "$word" "$try" box || true)
    [ -n "$raw" ] || continue
    set -- $raw
    local mx=$(( $1 * 2 / SCALE )) my=$(( $2 * 2 / SCALE ))
    local bx=$(( $3 * 2 / SCALE )) by=$(( $4 * 2 / SCALE ))
    local bw=$(( $5 * 2 / SCALE )) bh=$(( $6 * 2 / SCALE ))
    if [ "$mode" = left ] || [ "$bx" -ge 400 ]; then
      echo "$mx $my $bx $by $bw $bh"
      return 0
    fi
    [ "$try" = right ] && break
  done
  return 1
}
words_at() { pick_word "$@" | awk '{print $1, $2}'; }
words_box() { pick_word "$@"; }
same_pic() {
  local out n
  out=$(./cmp "$1" "$2" || true)
  echo "cmp $1 $2 : $out"
  n=$(printf '%s\n' "$out" | awk '/^differ/{print $2}')
  if printf '%s\n' "$out" | grep -q '^size '; then return 1; fi
  [ -n "$n" ] && [ "$n" -lt 500 ]
}
press_word() {
  local word=$1 mode=${2:-top} tag=$3 px py
  shot "before-$tag"
  if ! read -r px py < <(words_at "$OUT/before-$tag.png" "$word" "$mode"); then
    echo "word '$word' not in before-$tag.png"
    return 1
  fi
  echo "press '$word' at $px,$py"
  $mac click $((x + px)) $((y + py))
  sleep 0.8
  shot "after-$tag"
  if same_pic "$OUT/before-$tag.png" "$OUT/after-$tag.png"; then
    echo "no change, press '$word' again at $px,$py"
    $mac click $((x + px)) $((y + py))
    sleep 0.8
    shot "after-$tag-2"
    if same_pic "$OUT/after-$tag.png" "$OUT/after-$tag-2.png"; then
      echo "STILL nothing: picture after-$tag-2.png point $px,$py word $word"
      return 1
    fi
  fi
}
cpu() {
  echo "== cpu $1" | tee -a "$OUT/cpu.txt"
  ps -ax -o pcpu=,time=,rss=,command= | awk 'BEGIN{IGNORECASE=1} /herdr/ && !/awk/' | tee -a "$OUT/cpu.txt"
}

echo "== shop"
press_word "Fast checkout" left shop || press_word shop left shop2 || true
sleep 0.6

echo "== open the panel tabs"
open_tab() {
  local word=$1 ay dx
  shot "seek-$word"
  ay=$(words_at "$OUT/seek-$word.png" Agents top | awk '{print $2}' || true)
  [ -n "${ay:-}" ] || ay=28
  for dx in 100 76 124 148 170; do
    echo "plus for $word, $dx from the right edge"
    $mac click $((x + W - dx)) $((y + ay))
    sleep 0.45
    shot "menu-$word-$dx"
    if words_at "$OUT/menu-$word-$dx.png" "$word" top >/dev/null; then
      press_word "$word" top "add-$word" || true
      return 0
    fi
    $mac key 53
    sleep 0.25
  done
  echo "could not open a menu for $word, pressing the word if it is already there"
  press_word "$word" top "have-$word" || true
}
for word in Notes Library Files Changes PRs Attention; do
  open_tab "$word"
done

reveal() {
  local word=$1 i
  for i in 1 2 3 4 5 6 7 8 9 10; do
    shot "reveal-$word-$i"
    if pick_word "$OUT/reveal-$word-$i.png" "$word" top >/dev/null; then
      return 0
    fi
    if [ $((i % 2)) -eq 1 ]; then
      $mac scroll $((x + W - 320)) $((y + 28)) 0 -200
    else
      $mac scroll $((x + W - 320)) $((y + 28)) 0 200
    fi
    sleep 0.35
  done
  echo "could not bring $word into the strip"
  return 1
}
echo "== choose Issues, Notes, Library, Files, Changes, PRs"
for word in Issues Notes Library Files Changes PRs; do
  reveal "$word" || true
  press_word "$word" top "tab-$word" || true
done

echo "== PRs, pointer on and off"
press_word PRs top prs-choose || true
shot prs-box
if read -r _ _ bx by bw bh < <(words_box "$OUT/prs-box.png" PRs top); then
  $mac move $((x + bx + bw / 2)) $((y + by + bh / 2))
  sleep 0.45
  screencapture -C -x -o -l "$id" "$OUT/prs-pointer-on.png" || echo "no prs-on"
  echo "pointer on PRs at $((bx + bw / 2)),$((by + bh / 2))"
  $mac move $((x + w + 80)) $((y + h + 40))
  sleep 0.3
  screencapture -C -x -o -l "$id" "$OUT/prs-pointer-off.png" || echo "no prs-off"
else
  echo "PRs word not found for the pointer pictures"
fi

echo "== narrow the window until Attention can leave the strip"
attention_top() {
  shot "$1"
  words_box "$OUT/$1.png" Attention top
}
narrowed=0
for W in 1200 1040 900 800 720; do
  place_here
  press_word Agents top "park-$W" || true
  if attention_top "fit-$W" >/dev/null; then
    echo "Attention still readable at width $W"
    narrowed=$W
  else
    echo "Attention not readable at width $W"
    narrowed=$W
    break
  fi
done

echo "== clip Attention by about 20 points"
clip=""
dir=-80
prev=""
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14; do
  shot clip
  if box=$(words_box "$OUT/clip.png" Attention top); then
    set -- $box
    right=$(( $3 + $5 ))
    edge=$((W - 120))
    over=$((right - edge))
    echo "Attention x=$3 w=$5 right=$right edge=$edge overflow=$over"
    if [ "$over" -ge 12 ] && [ "$over" -le 32 ]; then
      cp "$OUT/clip.png" "$OUT/attention-part.png"
      echo "partial ${over}pt" | tee "$OUT/partial.txt"
      clip=$over
      break
    fi
    if [ -n "$prev" ]; then
      if [ "$prev" -lt 12 ] && [ "$over" -lt "$prev" ]; then dir=$((-dir)); fi
      if [ "$prev" -gt 32 ] && [ "$over" -gt "$prev" ]; then dir=$((-dir)); fi
    fi
    prev=$over
    $mac scroll $((x + W / 2)) $((y + $4)) 0 "$dir"
  else
    echo "Attention not seen, scroll toward it"
    $mac scroll $((x + W / 2)) $((y + 28)) 0 $((-dir))
  fi
  sleep 0.45
done
[ -n "$clip" ] || echo "partial clip not measured" | tee "$OUT/partial.txt"

echo "== Attention fully out, 30 quiet seconds, then back"
for _ in 1 2 3 4 5 6 7 8; do
  shot out-try
  if words_at "$OUT/out-try.png" Attention top >/dev/null; then
    $mac scroll $((x + W / 2)) $((y + 28)) 0 -160
    sleep 0.4
  else
    echo "Attention word is gone"
    break
  fi
done
shot attention-out
cpu out-1
shot idle-0
sleep 15
shot idle-15
sleep 15
shot idle-30
cpu out-2
./cmp "$OUT/idle-0.png" "$OUT/idle-30.png" | tee "$OUT/flicker.txt" || true
echo "== scroll Attention back into the strip"
for _ in 1 2 3 4 5 6 7 8 9 10; do
  $mac scroll $((x + W / 2)) $((y + 28)) 0 160
  sleep 0.4
  shot back-try
  if words_at "$OUT/back-try.png" Attention top >/dev/null; then
    echo "Attention word is back"
    break
  fi
done
shot scrolled-back

echo "== exactly one question"
W=1500
place_here
for proj in shop api help; do
  (cd "$HOME/Projects/$proj" && vibest attention resolve --all) | tee -a "$OUT/resolve-all.txt" || true
done
sleep 1
(cd "$HOME/Projects/shop" && vibest attention open "Nobody asked about the spare pots") | tee "$OUT/att-one.json" || true
sleep 1
(cd "$HOME/Projects/shop" && vibest attention ls) | tee "$OUT/att-one-ls.txt" || true
press_word "Fast checkout" left back-to-shop || true
reveal Attention || true
press_word Attention top one-open || true
shot one-question

echo "== a comment, then commit that file, then a comment that stays"
press_word "Fast checkout" left comment-shop || true
printf '\nconst carrierDay = "CARRIERDAY"\n' >> "$HOME/Projects/shop/src/checkout.js"
printf '\nconst cartNote = "CARTNOTE"\n' >> "$HOME/Projects/shop/src/cart.js"
reveal Changes || true
press_word Changes top open-changes || true
sleep 1
press_word "checkout.js" top pick-checkout || true
sleep 0.6
press_word CARRIERDAY top carrier-line || true
sleep 0.5
$mac type "Ship the day with the price."
sleep 0.4
press_word Comment top keep-comment || true
sleep 0.5
press_word Send top send-comment || true
sleep 1.2
shot comment-sent
(cd "$HOME/Projects/shop" && git add src/checkout.js && git commit -m "Show the carrier day" && git status --short && git log -1 --oneline) | tee "$OUT/git-after-commit.txt"
sleep 3
shot after-commit
press_word "cart.js" top pick-cart || true
sleep 0.5
press_word CARTNOTE top cart-line || true
sleep 0.4
$mac type "Leave this note on the cart."
sleep 0.3
press_word Comment top keep-cart || true
sleep 0.4
press_word Send top send-cart || true
sleep 1.2
shot other-stays
(cd "$HOME/Projects/shop" && git status --short) | tee "$OUT/git-other.txt"

herdr-app ls > "$OUT/layout-ls.txt" || true
vibest server stop > /dev/null 2>&1 || true
