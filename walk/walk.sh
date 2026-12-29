#!/bin/bash
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=${GITHUB_WORKSPACE:-$(pwd)}
export WALK=$here OUT="$root/walk-out"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 HERDR_RELEASES_URL=http://127.0.0.1:9
unset CI GITHUB_ACTIONS
bin="$HOME/.local/bin" app="$HOME/.config/herdr-app" pkg="$HOME/pkg"
mkdir -p "$OUT" /tmp/walk "$bin" "$pkg" "$app" "$HOME/.pi/agent" "$HOME/shop/src"
export PATH="$bin:$PATH"
export PI_CODING_AGENT_DIR="$HOME/.pi/agent"

cd "$root" || exit 1
git log -4 --oneline
pnpm --filter @vibest/state typecheck || exit 1
pnpm --filter @vibest/state test || exit 1
pnpm --filter vibest-herdr-app-layout typecheck || exit 1
pnpm --filter vibest-herdr-app-layout test || exit 1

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
# Shop Cards

A deck of cards for two players.

Check pricing before shipping.
MD
cat > build.log <<'LOG'
09:41:10  info   starting build
09:41:10  info   reading pricing.json
09:41:11  info   rendering /
09:41:11  info   rendering /docs
09:41:12  error  /pricing: Team price missing
09:41:12  error  1 page was left out
09:41:12  info   writing sitemap
09:41:12  info   copying assets
09:41:12  info   done
LOG
printf 'export const charge = (cents: number) => cents > 0\n' > src/checkout.ts
git add -A && git commit -q -m "Init shop"

hc server start
vibest server start
vibest config set defaultVibestHarness pi

cd "$HOME/shop" || exit 1
vibest project add >/dev/null
vibest -d --harness pi --runtime hc -- "Lead agent"
for _ in $(seq 1 30); do
  lead_id=$(vibest api session.list 2>/dev/null | /usr/bin/python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; s=[x for x in d if "Lead" in x.get("title","") and (x.get("status") in ("idle","done") or x.get("needs")=="look")]; print(s[0]["sessionId"] if s else "")' 2>/dev/null || true)
  [ -n "$lead_id" ] && break
  sleep 1
done
echo "LEAD=${lead_id:-none}"

/usr/bin/python3 -u "$here/play.py" 2>&1 | tee "$OUT/walk.log"
status=${PIPESTATUS[0]}
cp "$HOME/.vibest/vibestd.log" "$OUT/vibestd.log" 2>/dev/null || true
pkill -x herdr-app 2>/dev/null || true
vibest server stop 2>/dev/null || true
exit "$status"
