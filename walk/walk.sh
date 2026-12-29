#!/bin/bash
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=${GITHUB_WORKSPACE:-$(pwd)}
export WALK=$here OUT="$root/walk-out"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 HERDR_RELEASES_URL=http://127.0.0.1:9
unset CI GITHUB_ACTIONS
bin="$HOME/.local/bin" app="$HOME/.config/herdr-app" pkg="$HOME/pkg"
mkdir -p "$OUT" /tmp/walk "$bin" "$pkg" "$app" "$HOME/.pi/agent" "$HOME/shop/src" "$HOME/empty-app"
export PATH="$bin:$PATH"
export PI_CODING_AGENT_DIR="$HOME/.pi/agent"

openbox >/dev/null 2>&1 &
gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled '<true>' >/dev/null || true
target=linux-x64
hc_arch=linux-x86_64

(unset HERDR_RELEASES_URL; curl -fsSL https://releases.herdr.dev/app/install.sh | sh) || exit 1
herdr-app --version

if ! command -v hc >/dev/null 2>&1; then
  hc_ver=$(sed -n 's/^[[:space:]]*hcInstallVersion[[:space:]]*= "\(.*\)"$/\1/p' "$root/go/cli/runtimes.go")
  curl -fsSL "https://releases.herdr.dev/core/$hc_ver/herdr-core-$hc_arch.tar.gz" | tar -xz -C /tmp/walk || exit 1
  ln -sf /tmp/walk/herdr-core "$bin/hc"
fi
hc --version

npm install --prefix "$HOME/.local" --no-audit --no-fund --loglevel=error @earendil-works/pi-coding-agent@1.12.0 || exit 1
ln -sf "$HOME/.local/node_modules/.bin/pi" "$bin/pi"
pi --version

cat > "$bin/gh" <<'GH'
#!/bin/bash
args="$*"
printf '%s\n' "$args" >> "$OUT/gh.log"
if echo "$args" | grep -q "repos/acme/shop/pulls/31"; then
  cat <<'DIFF'
diff --git a/app/cart.go b/app/cart.go
index 1111111..2222222 100644
--- a/app/cart.go
+++ b/app/cart.go
@@ -1,3 +1,4 @@
 package app
 
-var total = sum(items)
+var total = sum(items) - sum(discounts)
+var freeDelivery = subtotalAfterDiscounts(items, discounts) >= 25
diff --git a/app/cart_test.go b/app/cart_test.go
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/app/cart_test.go
@@ -0,0 +1,2 @@
+package app
+var expected = 25
DIFF
  exit 0
fi
if echo "$args" | grep -q "viewerPermission"; then
  printf '%s\n' '{"data":{"r0":{"viewerPermission":"ADMIN","squashMergeAllowed":true,"mergeCommitAllowed":false,"rebaseMergeAllowed":false,"pullRequest":{"id":"PR_31","headRefOid":"abc1234","isCrossRepository":false,"mergeable":"CONFLICTING","mergeStateStatus":"DIRTY","reviewDecision":"CHANGES_REQUESTED"}}}}'
  exit 0
fi
if echo "$args" | grep -q "states: OPEN"; then
  printf '%s\n' '{"data":{"r0":{"pullRequests":{"totalCount":2,"nodes":[{"number":31,"title":"Include discounts in the cart total","url":"https://github.com/acme/shop/pull/31","state":"OPEN","isDraft":false,"additions":4,"deletions":1,"updatedAt":"2026-12-29T12:00:00Z","headRefName":"feat/checkout","mergeable":"CONFLICTING","reviewDecision":"CHANGES_REQUESTED","commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"FAILURE"}}}]}},{"number":32,"title":"Draft shipping estimator","url":"https://github.com/acme/shop/pull/32","state":"OPEN","isDraft":true,"additions":18,"deletions":2,"updatedAt":"2026-12-29T10:00:00Z","headRefName":"feat/shipping","mergeable":"MERGEABLE","reviewDecision":"REVIEW_REQUIRED","commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"SUCCESS"}}}]}}]}}}}'
  exit 0
fi
if echo "$args" | grep -q "states: MERGED\|states: CLOSED"; then
  printf '%s\n' '{"data":{"r0":{"pullRequests":{"totalCount":0,"nodes":[]}}}}'
  exit 0
fi
if echo "$args" | grep -q "pullRequest(number: 31)"; then
  printf '%s\n' '{"data":{"r0":{"pullRequest":{"number":31,"title":"Include discounts in the cart total","url":"https://github.com/acme/shop/pull/31","state":"OPEN","isDraft":false,"body":"The total of a cart left discounts out.\n\n- Subtract active promo codes\n- Keep free delivery threshold at 25","author":{"login":"sam"},"headRefName":"feat/checkout","baseRefName":"main","additions":4,"deletions":1,"files":{"totalCount":2,"nodes":[{"path":"app/cart.go","additions":2,"deletions":1},{"path":"app/cart_test.go","additions":2,"deletions":0}]},"commits":{"totalCount":1,"nodes":[{"commit":{"abbreviatedOid":"abc1234","messageHeadline":"Count the discounts","committedDate":"2026-12-29T11:00:00Z","author":{"name":"Sam","user":null}}}]},"tip":{"nodes":[{"commit":{"statusCheckRollup":{"contexts":{"totalCount":2,"nodes":[{"__typename":"CheckRun","name":"lint","status":"COMPLETED","conclusion":"SUCCESS","detailsUrl":"https://github.com/acme/shop/runs/1"},{"__typename":"CheckRun","name":"unit-tests","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://github.com/acme/shop/runs/2"}]}}}}]},"reviews":{"totalCount":0,"nodes":[]}}}}}'
  exit 0
fi
printf '%s\n' '{"data":{"r0":{"pullRequests":{"totalCount":0,"nodes":[]}}}}'
GH
chmod +x "$bin/gh"

git config --global user.name "Sam Fern"
git config --global user.email "sam@fernway.example"

cat > "$HOME/.pi/agent/settings.json" <<'JSON'
{"defaultProvider":"local","defaultModel":"local","quietStartup":true}
JSON
cat > "$HOME/.pi/agent/models.json" <<'JSON'
{"providers":{"local":{"baseUrl":"http://127.0.0.1:8931/v1","apiKey":"none","api":"openai-completions","models":[{"id":"local","contextWindow":200000,"maxTokens":8000}]}}}
JSON
printf '{"%s/shop":true,"%s/empty-app":true}\n' "$HOME" "$HOME" > "$HOME/.pi/agent/trust.json"
printf '%s\n' 'export PATH="$HOME/.local/bin:$PATH" PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1' >> "$HOME/.zshenv"

cd "$root" || exit 1
git log -3 --oneline
pnpm --filter @vibest/cli build:archive "$target" "$pkg" || exit 1
pnpm --filter vibest-herdr-app-layout build || exit 1
(cd apps/vibest-herdr-app-layout && bun run check) || exit 1

mkdir -p "$pkg/vibest"
tar -xzf "$pkg/vibest-$target.tar.gz" -C "$pkg/vibest"
"$pkg/vibest/bin/vibest" --version || exit 1
ln -sf "$pkg/vibest/bin/vibest" "$bin/vibest"

cp -R apps/vibest-herdr-app-layout/dist/layouts apps/vibest-herdr-app-layout/dist/mods apps/vibest-herdr-app-layout/dist/themes "$app/"
echo '{"updates":"off","appearance":"light"}' > "$app/settings.json"
echo '{"layout":"vibest","frame.welcomed":"skipped"}' > "$app/shared.json"

/usr/bin/python3 -u "$here/model.py" > "$OUT/model.log" 2>&1 &
curl -sf --retry 15 --retry-connrefused --retry-delay 1 http://127.0.0.1:8931/health >/dev/null || true

cd "$HOME/shop" || exit 1
git init -q -b main
git remote add origin https://github.com/acme/shop.git
cat > README.md <<'MD'
# Shop Cards

A deck of cards for two players.

- Shuffle the deck carefully
- Deal five cards to each player
MD
cat > src/checkout.ts <<'TS'
export const charge = (cents: number) => cents > 0
export const legacyTax = 0.08
export const currency = "USD"
TS
cat > src/old.ts <<'TS'
export const deprecatedDiscount = () => 0
TS
git add -A && git commit -q -m "Init shop"
git switch -q -c feat/checkout

cat > src/checkout.ts <<'TS'
export const charge = (cents: number) => cents > 0
export const maxRetries = 3
export const backoffMs = 250
export const currency = "USD"
TS
rm src/old.ts
cat > README.md <<'MD'
# Shop Cards

A deck of cards for two players in every round.

- Shuffle the deck carefully before dealing
- Deal five cards to each player
MD

cd "$HOME/empty-app" || exit 1
git init -q -b main
touch .gitkeep
git add -A && git commit -q -m "Init empty"

hc server start
vibest server start
vibest config set defaultVibestHarness pi

cd "$HOME/shop" || exit 1
proj_json=$(vibest project add)
echo "$proj_json"
proj_id=$(printf '%s' "$proj_json" | /usr/bin/python3 -c 'import json,sys; print(json.load(sys.stdin)["projectId"])')
proj_dir="$HOME/.vibest/projects/$proj_id"
mkdir -p "$proj_dir/artifacts/guides"
cat > "$proj_dir/notes.md" <<'MD'
# Shop Notes

Launch checklist for checkout v2 and promo discounts.
MD
cat > "$proj_dir/artifacts/guides/retry-policy.md" <<'MD'
# Retry Policy

Cap payment retry attempts at 3 per checkout with bounded exponential backoff.
MD

cd "$HOME/empty-app" || exit 1
vibest project add >/dev/null

cd "$HOME/shop" || exit 1
vibest issue create "Ship checkout v2" --status in_review --artifact artifacts/guides/retry-policy.md --artifact https://github.com/acme/shop/pull/31 --artifact https://docs.fernway.example/checkout >/dev/null
vibest issue create "Fix cart discount rounding" --status in_progress >/dev/null
vibest issue create "Document retry limits" --status todo >/dev/null
vibest issue create "Audit refund webhook" --status backlog >/dev/null
vibest issue create "Legacy checkout cleanup" --status done >/dev/null

vibest -d --harness pi --runtime hc -- "Lead agent"
for _ in $(seq 1 25); do
  lead_id=$(vibest api session.list 2>/dev/null | /usr/bin/python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; s=[x for x in d if "Lead" in x.get("title","") and (x.get("status") in ("idle","done") or x.get("needs")=="look")]; print(s[0]["sessionId"] if s else "")' 2>/dev/null || true)
  [ -n "$lead_id" ] && break
  sleep 1
done

vibest -d --harness pi --runtime hc -- "Review agent"
for _ in $(seq 1 25); do
  rev_id=$(vibest api session.list 2>/dev/null | /usr/bin/python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; s=[x for x in d if "Review" in x.get("title","") and (x.get("status") in ("idle","done") or x.get("needs")=="look")]; print(s[0]["sessionId"] if s else "")' 2>/dev/null || true)
  [ -n "$rev_id" ] && break
  sleep 1
done
echo "LEAD=${lead_id:-none} REV=${rev_id:-none}"
if [ -n "${lead_id:-}" ]; then
  vibest issue update I-1 --add-session "$lead_id" >/dev/null
fi

cat > /tmp/walk/form.a2ui <<'A2UI'
<a2ui>
root = Column([
  Text("Ready to ship checkout v2 with discount rounding?"),
  Row([
    Button(Text("Approve"), "primary", action=Event("reply", userMessage="Approved checkout v2")),
    Button(Text("Hold off"), action=Event("reply", userMessage="Hold off on checkout v2"))
  ])
])
</a2ui>
A2UI

export LEAD_ID="${lead_id:-}"
export REV_ID="${rev_id:-}"
VIBEST_SESSION_ID="$lead_id" vibest attention open "Approve checkout v2 rollout?" --issue 1 --ui /tmp/walk/form.a2ui >/dev/null
VIBEST_SESSION_ID="$rev_id" vibest attention open "Confirm production traffic cap" >/dev/null

/usr/bin/python3 -u "$here/play.py" 2>&1 | tee "$OUT/walk.log"
status=${PIPESTATUS[0]}
cp "$HOME/.vibest/vibestd.log" "$OUT/vibestd.log" 2>/dev/null || true
pkill -x herdr-app 2>/dev/null || true
vibest server stop 2>/dev/null || true
exit "$status"
