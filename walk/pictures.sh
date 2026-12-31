#!/bin/bash
set -u
kit=$(cd "$(dirname "$0")" && pwd)
. "$HOME/.zshenv"
MODE=${MODE:-after}
W=${WIDTH:-1240} H=${HEIGHT:-775} PANEL_W=${PANEL_W:-560}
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

echo "== the Vibest layout in the Herdr app (mode: $MODE)"
app=Herdr
to=~/.config/herdr-app
mkdir -p "$to"
cp -R "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/"{layouts,mods,themes} "$to/"
cp "$GITHUB_WORKSPACE/apps/vibest-herdr-app-layout/dist/keys.json" "$to/" 2>/dev/null
echo '{"frame.welcomed":"skipped","layout":"vibest"}' > "$to/shared.json"
look() { echo "{\"updates\":\"off\",\"appearance\":\"$1\",\"theme\":{\"light\":\"vibest-light\",\"dark\":\"vibest-dark\"}}" > "$to/settings.json"; sleep 3; }
look light
open -n --env HERDR_RELEASES_URL=http://127.0.0.1:9 "$HOME/Applications/Herdr.app"; sleep 10; place
herdr-app do layout.switch --name vibest > /dev/null; sleep 4
herdr-app do layout.resize --id right-panel --px "$PANEL_W" > /dev/null; sleep 1
press 1204 $((H - 33))

echo "== select shop project and open the question from Overview"
on "Fast checkout" 100 225; sleep 2.5
herdr-app do layout.resize --id right-panel --px "$PANEL_W" > /dev/null; sleep 1
press $((W - PANEL_W + 20)) 26; sleep 1.5
on "Which branch" $((W - PANEL_W / 2)) 440; sleep 2

if [ "$MODE" = "before" ]; then
  echo "== before: ordinary panel width, question open (light)"
  picture before-panel-question-light

  echo "== before: document open with folded card (light)"
  on "prices.md" $((W - PANEL_W / 2)) 210; sleep 2.5
  picture before-panel-doc-folded-light

  echo "== before: document open with folded card (dark)"
  look dark
  picture before-panel-doc-folded-dark

  echo "== before: ordinary panel width, question open (dark)"
  key 53; sleep 1.5
  picture before-panel-question-dark
else
  echo "== 1. Ordinary panel width with Attention tab, question open (light)"
  picture after-panel-question-light

  echo "== 2. Document open with folded card (light)"
  on "prices.md" $((W - PANEL_W / 2)) 195; sleep 2.5
  picture after-panel-doc-folded-light

  echo "== 2b. Document open with folded card (dark)"
  look dark
  picture after-panel-doc-folded-dark

  echo "== 1b. Ordinary panel width with Attention tab, question open (dark)"
  key 53; sleep 1.5
  picture after-panel-question-dark

  echo "== 3b. 1 of N with floating list (dark)"
  on "1 of " $((W - 164)) 67; sleep 1.5
  picture after-panel-flyout-dark
  key 53; sleep 1

  echo "== 3. 1 of N with floating list (light)"
  look light
  on "1 of " $((W - 164)) 67; sleep 1.5
  picture after-panel-flyout-light
  key 53; sleep 1

  echo "== 4. Panel at full width (light & dark)"
  herdr-app do layout.hide --id workspace-main > /dev/null; sleep 1.5
  picture after-panel-full-light
  look dark
  picture after-panel-full-dark
  herdr-app do layout.show --id workspace-main > /dev/null; sleep 1

  echo "== 5. Whole Attention page with its list (dark & light)"
  on "Attention" 100 56; sleep 2.5
  picture after-page-dark
  look light
  picture after-page-light
fi

herdr-app ls > "$OUT/layout-ls.txt"
vibest server stop > /dev/null 2>&1 || true
