#!/bin/bash
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=${GITHUB_WORKSPACE:-$(pwd)}
export WALK=$here OUT="$root/walk-out"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 HERDR_RELEASES_URL=http://127.0.0.1:9
unset CI GITHUB_ACTIONS
bin="$HOME/.local/bin" app="$HOME/.config/herdr-app" pkg="$HOME/pkg"
mkdir -p "$OUT" /tmp/walk "$bin" "$pkg" "$app" "$HOME/.pi/agent" "$HOME/shop/src" "$HOME/solo-app" "$HOME/empty-app"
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
DIFF
  exit 0
fi
if echo "$args" | grep -q "viewerPermission"; then
  printf '%s\n' '{"data":{"r0":{"viewerPermission":"ADMIN","squashMergeAllowed":true,"mergeCommitAllowed":false,"rebaseMergeAllowed":false,"pullRequest":{"id":"PR_31","headRefOid":"abc1234","isCrossRepository":false,"mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","reviewDecision":"CHANGES_REQUESTED"}}}}'
  exit 0
fi
if echo "$args" | grep -q "states: OPEN"; then
  printf '%s\n' '{"data":{"r0":{"pullRequests":{"totalCount":1,"nodes":[{"number":31,"title":"Include discounts in the cart total","url":"https://github.com/acme/shop/pull/31","state":"OPEN","isDraft":false,"additions":4,"deletions":1,"updatedAt":"2026-12-29T12:00:00Z","headRefName":"feat/checkout","mergeable":"MERGEABLE","reviewDecision":"CHANGES_REQUESTED","commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"FAILURE"}}}]}}]}}}}'
  exit 0
fi
if echo "$args" | grep -q "states: MERGED\|states: CLOSED"; then
  printf '%s\n' '{"data":{"r0":{"pullRequests":{"totalCount":0,"nodes":[]}}}}'
  exit 0
fi
if echo "$args" | grep -q "pullRequest(number: 31)"; then
  printf '%s\n' '{"data":{"r0":{"pullRequest":{"number":31,"title":"Include discounts in the cart total","url":"https://github.com/acme/shop/pull/31","state":"OPEN","isDraft":false,"body":"The total of a cart left discounts out.","author":{"login":"sam"},"headRefName":"feat/checkout","baseRefName":"main","additions":4,"deletions":1,"files":{"totalCount":1,"nodes":[{"path":"app/cart.go","additions":2,"deletions":1}]},"commits":{"totalCount":1,"nodes":[{"commit":{"abbreviatedOid":"abc1234","messageHeadline":"Count the discounts","committedDate":"2026-12-29T11:00:00Z","author":{"name":"Sam","user":null}}}]},"tip":{"nodes":[{"commit":{"statusCheckRollup":{"contexts":{"totalCount":3,"nodes":[{"__typename":"CheckRun","name":"lint","status":"COMPLETED","conclusion":"SUCCESS","detailsUrl":"https://github.com/acme/shop/runs/1"},{"__typename":"CheckRun","name":"unit-tests","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://github.com/acme/shop/runs/2"},{"__typename":"CheckRun","name":"e2e","status":"IN_PROGRESS","conclusion":null,"detailsUrl":"https://github.com/acme/shop/runs/3"}]}}}}]},"reviews":{"totalCount":0,"nodes":[]}}}}}'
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
printf '{"%s/shop":true,"%s/solo-app":true,"%s/empty-app":true}\n' "$HOME" "$HOME" "$HOME" > "$HOME/.pi/agent/trust.json"
printf '%s\n' 'export PATH="$HOME/.local/bin:$PATH" PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1' >> "$HOME/.zshenv"

cd "$root" || exit 1
git log -4 --oneline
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
printf '# Shop Cards\n\nA deck of cards for two players.\n' > README.md
printf 'export const charge = (cents: number) => cents > 0\n' > src/checkout.ts
git add -A && git commit -q -m "Init shop"
git switch -q -c feat/checkout
printf '# Shop Cards\n\nA deck of cards for two players in every round.\n' > README.md
printf 'export const charge = (cents: number) => cents > 0\nexport const retries = 3\n' > src/checkout.ts

cd "$HOME/solo-app" || exit 1
git init -q -b main
printf '# Solo\n' > README.md
git add -A && git commit -q -m "Init solo"

cd "$HOME/empty-app" || exit 1
git init -q -b main
touch .gitkeep
git add -A && git commit -q -m "Init empty"

hc server start
vibest server start
vibest config set defaultVibestHarness pi

cd "$HOME/shop" || exit 1
vibest project add >/dev/null

cd "$HOME/solo-app" || exit 1
vibest project add >/dev/null
vibest -d --harness pi --runtime hc -- "Solo worker"

cd "$HOME/empty-app" || exit 1
vibest project add >/dev/null

cd "$HOME/shop" || exit 1
vibest issue create "Ship checkout v2" --status in_review --artifact https://github.com/acme/shop/pull/31 >/dev/null
for i in $(seq 1 22); do
  vibest issue create "Checklist step $i for checkout verification" --status todo >/dev/null
done

vibest -d --harness pi --runtime hc -- "Lead agent"
vibest -d --harness pi --runtime hc -- "Review agent"
for _ in $(seq 1 30); do
  lead_id=$(vibest api session.list 2>/dev/null | /usr/bin/python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; s=[x for x in d if "Lead" in x.get("title","") and (x.get("status") in ("idle","done") or x.get("needs")=="look")]; print(s[0]["sessionId"] if s else "")' 2>/dev/null || true)
  rev_id=$(vibest api session.list 2>/dev/null | /usr/bin/python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; s=[x for x in d if "Review" in x.get("title","") and (x.get("status") in ("idle","done") or x.get("needs")=="look")]; print(s[0]["sessionId"] if s else "")' 2>/dev/null || true)
  solo_id=$(vibest api session.list 2>/dev/null | /usr/bin/python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; s=[x for x in d if "Solo" in x.get("title","") and (x.get("status") in ("idle","done") or x.get("needs")=="look")]; print(s[0]["sessionId"] if s else "")' 2>/dev/null || true)
  [ -n "$lead_id" ] && [ -n "$rev_id" ] && [ -n "$solo_id" ] && break
  sleep 1
done
echo "LEAD=${lead_id:-none} REV=${rev_id:-none} SOLO=${solo_id:-none}"

cat > /tmp/walk/form.a2ui <<'A2UI'
<a2ui>
root = Column([
  Text("Ready to ship checkout v2 with coss ui tokens?"),
  Row([
    Button(Text("Approve"), "primary", action=Event("reply", userMessage="Approved")),
    Button(Text("Hold off"), action=Event("reply", userMessage="Hold off"))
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
