#!/bin/bash
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=${GITHUB_WORKSPACE:-$(pwd)}
export WALK=$here OUT="$root/walk-out"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 HERDR_RELEASES_URL=http://127.0.0.1:9
unset CI GITHUB_ACTIONS
bin="$HOME/.local/bin" app="$HOME/.config/herdr-app" pkg="$HOME/pkg"
mkdir -p "$OUT" /tmp/walk "$bin" "$pkg" "$app" "$HOME/.pi/agent" "$HOME/shop/docs"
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

git config --global user.name "Sam Fern"
git config --global user.email "sam@fernway.example"

cat > "$HOME/.pi/agent/settings.json" <<'JSON'
{"defaultProvider":"local","defaultModel":"local","quietStartup":true}
JSON
cat > "$HOME/.pi/agent/models.json" <<'JSON'
{"providers":{"local":{"baseUrl":"http://127.0.0.1:8931/v1","apiKey":"none","api":"openai-completions","models":[{"id":"local","contextWindow":200000,"maxTokens":8000}]}}}
JSON
printf '{"%s/shop":true}\n' "$HOME" > "$HOME/.pi/agent/trust.json"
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
cat > README.md <<'MD'
# Shop

Demo store repository.
MD
cat > docs/plan.md <<'MD'
# Checkout v2 Rollout Plan

We switch the cart calculation to the new discount engine behind a flag first, monitor error rates for two hours, and then ramp to 100% of orders.

- Phase 1: enable for internal staff accounts
- Phase 2: roll out to 25% of web checkouts
- Phase 3: full rollout with automatic fallback
MD
cat > docs/checklist.md <<'MD'
# Pre-flight Release Checklist

Verify every item below before enabling the rollout flag in production:

- Unit and integration tests pass on the release branch
- Currency rounding verified for JPY, EUR, and USD
- Rollback toggle verified in staging
MD
git add -A && git commit -q -m "Init shop with rollout docs"

hc server start
vibest server start
vibest config set defaultVibestHarness pi

cd "$HOME/shop" || exit 1
vibest project add
vibest issue create "Checkout v2 rollout"

vibest -d --harness pi --runtime hc -- "Lead agent"
for _ in $(seq 1 25); do
  ready_count=$(vibest api session.list 2>/dev/null | /usr/bin/python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print(sum(1 for x in d if x.get("status") in ("idle","done") or x.get("needs")=="look"))' 2>/dev/null || echo 0)
  [ "$ready_count" -ge 1 ] && break
  sleep 1
done
lead_id=$(vibest api session.list 2>/dev/null | /usr/bin/python3 -c 'import json,sys; print(json.load(sys.stdin)["data"][0]["sessionId"])')
echo "LEAD_ID=$lead_id"

cat > /tmp/walk/ask1.a2ui <<'A2UI'
$/stage = ["canary"]
$/note = ""
root = Column([
  Text("Before flipping the checkout v2 rollout flag on production, please review [plan.md](docs/plan.md) and [checklist.md](docs/checklist.md) so the staged ramp and rollback criteria match what you expect. The discount rounding fixes and currency checks passed in staging across JPY, EUR, and USD, and error rate dashboards are wired up for the canary window. Let me know which rollout stage to start with and whether any extra guardrails should be added before traffic moves over."),
  ChoicePicker(options=[{label: "Start 25% canary", value: "canary"}, {label: "Full rollout now", value: "full"}], value=$/stage),
  Divider(),
  TextField("Note", $/note, placeholder="Optional note for the rollout"),
  Row([
    Button(Text("Approve"), "primary", action=Event("reply", userMessage=formatString("Proceed with ${/stage}. ${/note}"))),
    Button(Text("Wait"), action=Event("reply", userMessage="Hold rollout for now."))
  ])
])
A2UI

cat > /tmp/walk/ask2.a2ui <<'A2UI'
$/note = ""
root = Column([
  Text("Confirm whether the changelog entry should mention the discount rounding fix from [checklist.md](docs/checklist.md)."),
  TextField("Note", $/note, placeholder="Wording tweaks"),
  Row([
    Button(Text("Include"), "primary", action=Event("reply", userMessage=formatString("Include it. ${/note}"))),
    Button(Text("Skip"), action=Event("reply", userMessage="Skip the note."))
  ])
])
A2UI

VIBEST_SESSION_ID="$lead_id" vibest attention open "Ship checkout v2 rollout?" --issue 1 --ui /tmp/walk/ask1.a2ui || exit 1
sleep 1
VIBEST_SESSION_ID="$lead_id" vibest attention open "Confirm release changelog wording" --ui /tmp/walk/ask2.a2ui || exit 1
vibest attention ls

/usr/bin/python3 -u "$here/play.py" 2>&1 | tee "$OUT/walk.log"
status=${PIPESTATUS[0]}
cp "$HOME/.vibest/vibestd.log" "$OUT/vibestd.log" 2>/dev/null || true
pkill -x herdr-app 2>/dev/null || true
vibest server stop 2>/dev/null || true
exit "$status"
