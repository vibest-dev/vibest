#!/bin/bash
set -u
kit=$(cd "$(dirname "$0")" && pwd)
. "$HOME/.zshenv"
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
on_bottom() { local at; screencapture -x -o -l "$id" at.png; at=$(./words at.png "$1" bottom); echo "on_bottom $1: ${at:-not found, so $2 $3}"; press ${at:-$2 $3}; }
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

echo "== the Vibest layout in the Herdr app"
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
herdr-app do layout.resize --id right-panel --px 440 > /dev/null
press 1204 $((H - 33))

echo "== 1. Attention page: wide list beside the question (light)"
on "Attention" 100 56; sleep 2.5
picture 01-wide-list-and-question-light

echo "== 2. Attention page: click prices.md link -> file open in place + thumbnail strip + folded bottom card"
on "prices.md" 660 175; sleep 2.5
picture 02-file-open-light

echo "== 3. Attention page: unfold bottom question card over the file"
on_bottom "The delivery estimate" 820 735; sleep 2
picture 03-card-unfolded-light

echo "== 4. Attention page: click PR #42 link inside unfolded card -> PR opens in place and folds card"
on_bottom "PR #42" 780 420; sleep 3
picture 04-pr-open-light

echo "== 5. Attention page: click I-4 in agent line -> issue opens in place"
on "I-4" 815 56; sleep 2.5
picture 05-issue-open-light

echo "== 6. Attention page: dark mode (closed and file open)"
look dark
key 53; sleep 1.5
picture 06-wide-dark
on "prices.md" 660 175; sleep 2.5
picture 07-file-open-dark
key 53; sleep 1

echo "== 7. Attention page: plain question with link, linkless plain question, and subagent permission"
look light
on "Should we keep" 360 220; sleep 2
picture 08-plain-own-field-light
on "Confirm the v2" 360 440; sleep 1.5
picture 08b-plain-no-link-light
on "Run a command" 360 320; sleep 2
picture 08c-subagent-permission-light

echo "== 8. Attention page: 600 wide (list behind N of M + up/down, and flyout open)"
on "Which branch" 360 120; sleep 1.5
herdr-app do layout.hide --id sidebar > /dev/null; sleep 1
W=600 H=775; place; sleep 1.5
picture 09-narrow-600-light
on "1 of " 148 24; sleep 1.5
picture 10-narrow-600-flyout-light
key 53; sleep 1

echo "== 9. Inside a project: Overview landing -> project Attention view (< Overview) -> file open"
herdr-app do layout.show --id sidebar > /dev/null; sleep 1
W=1240 H=775; place; sleep 1.5
on "Fast checkout" 100 225; sleep 2.5
press 820 26; sleep 1.5
picture 11-overview-landing-light
on "Which branch" 960 440; sleep 2
picture 12-overview-attention-narrow-light
on "prices.md" 960 200; sleep 2.5
picture 13-overview-file-open-light
key 53; sleep 1
herdr-app do layout.hide --id sidebar > /dev/null; sleep 1
herdr-app do layout.resize --id right-panel --px 900 > /dev/null; sleep 1.5
picture 14-overview-attention-wide-light

herdr-app ls > "$OUT/layout-ls.txt"
vibest server stop > /dev/null 2>&1 || true
