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

sleep 1
cat > "$art_dir/carriers.md" <<'MD'
# Carrier notes

Existing library document kept open before inspecting the question's artifact.
MD

cat > "$RUNNER_TEMP/branch-choice.a2ui" <<'A2UI'
<a2ui>
surface("main")
$/branch = ["main"]
$/keepOld = true
$/note = ""
root = Column([
  Text("The delivery estimate changes both **cart** and **checkout**, replacing the three-day guess with real carrier dates from `artifacts/delivery/prices.md`.\n\nWe checked the carrier table against last month's shipments and verified the fallback window when the carrier endpoint is slow.\n\nSee [README](README.md) and https://github.com/fernway/shop/pull/42 for local run notes and environment variables before cutting the release branch.\n\n- **main**: includes the cart speedup already and passes every checkout test\n- **release/2.1**: cherry-pick only the delivery date without the cart refactor\n- **Rollback**: toggle the estimate flag in checkout config without a new build"),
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
(cd ~/Projects/shop && VIBEST_SESSION_ID="$lead" vibest attention open "Should we keep the legacy checkout redirect?" --issue 1) | tee "$OUT/att-plain.json"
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

echo "== 1. Attention page: form with long words folded + To look at chips (light & dark)"
on "Attention" 100 56; sleep 2
on "Which branch" 520 120; sleep 2
picture attention-form-file-light
look dark
picture attention-form-file-dark

echo "== 1b. Drag across unfolded heading selects without folding; plain click folds"
look light
screencapture -x -o -l "$id" at.png
head_at=$(./words at.png "Which branch")
echo "heading at: ${head_at:-none}"
if [ -n "$head_at" ]; then
  read -r hx hy <<< "$head_at"
  printf '' | pbcopy
  $mac drag $((X + hx - 20)) $((Y + hy)) $((X + hx + 120)) $((Y + hy))
  sleep 1
  $mac cmdc
  sleep 0.5
  pbpaste > "$OUT/copied-heading.txt"
  echo "copied heading: $(cat "$OUT/copied-heading.txt")"
  picture attention-heading-drag-light
  press "$hx" "$hy"
  picture attention-heading-fold-light
fi

echo "== 1c. Agent form does not repeat its first question"
on "Where should" 520 190; sleep 1.5
picture attention-agent-form-light

echo "== 2. Attention page: Show more expands long words"
on "Which branch" 520 120; sleep 1.5
on "Show more" 420 270; sleep 1.5
picture attention-show-more-light

echo "== 3. Attention page: clicking prices.md opens file in place with Back (light & dark)"
on_bottom "prices.md" 455 595; sleep 2
picture attention-file-open-light
look dark
picture attention-file-open-dark

echo "== 4. Attention page: Back returns to the unfolded question"
look light
screencapture -x -o -l "$id" at.png
preview_at=$(./words at.png "Preview")
echo "toolbar Preview at: ${preview_at:-none}"
back_y=58
if [ -n "$preview_at" ]; then
  read -r _ back_y <<< "$preview_at"
fi
press 290 "$back_y"; sleep 1.5
picture attention-back-light

echo "== 4b. Attention page: clicking PR #42 opens pull request without Start an agent"
on_bottom "#42" 415 595; sleep 2.5
picture attention-pr-open-light
press 290 60; sleep 1.5

echo "== 5. Attention page: narrow window with form and file (light & dark)"
W=720 H=775; place; sleep 1.5
picture attention-narrow-light
look dark
picture attention-narrow-dark

echo "== 6. Overview: open carriers.md in Library, then open prices.md artifact from question"
look light
W=1240 H=775; place; sleep 1.5
on "Fast checkout" 100 225; sleep 2
press 1150 26; sleep 1.2
on "Library" 1100 100; sleep 2
on "carriers.md" 900 150; sleep 2
press 820 26; sleep 1.5
on "Which branch" 960 400; sleep 2
picture overview-form-file-light
on_bottom "prices.md" 995 615; sleep 2
picture overview-file-tab-light
on "Library" 1040 26; sleep 1.5
picture overview-library-kept-light

herdr-app ls > "$OUT/layout-ls.txt"
vibest server stop > /dev/null 2>&1 || true
