#!/bin/bash
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=${GITHUB_WORKSPACE:-$(pwd)}
export WALK=$here OUT="$root/walk-out"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 HERDR_RELEASES_URL=http://127.0.0.1:9
unset CI GITHUB_ACTIONS
bin="$HOME/.local/bin" app="$HOME/.config/herdr-app" pkg="$HOME/pkg"
mkdir -p "$OUT" /tmp/walk "$bin" "$pkg" "$app" "$HOME/.pi/agent" "$HOME/repo" "$HOME/repo-2"
export PATH="$bin:$PATH"
export PI_CODING_AGENT_DIR="$HOME/.pi/agent"
export MODEL_LOG="$OUT/model.log"

if [ "$(uname -s)" = Darwin ]; then
  swiftc -O -o /tmp/walk/pt "$here/pt.swift" || exit 1
  swiftc -O -o /tmp/walk/ax "$here/ax.swift" || exit 1
  /tmp/walk/pt mode
  target=darwin-arm64
else
  openbox >/dev/null 2>&1 &
  gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled '<true>' >/dev/null
  mkdir -p "$HOME/.config/xdg-desktop-portal"
  printf '[preferred]\ndefault=gtk\n' > "$HOME/.config/xdg-desktop-portal/portals.conf"
  dbus-update-activation-environment DISPLAY XAUTHORITY
  /usr/libexec/xdg-desktop-portal-gtk >"$OUT/portal-gtk.log" 2>&1 &
  sleep 1
  /usr/libexec/xdg-desktop-portal -v >"$OUT/portal.log" 2>&1 &
  target=linux-x64
fi

(unset HERDR_RELEASES_URL; curl -fsSL https://releases.herdr.dev/app/install.sh | sh) || exit 1
herdr-app --version
npm install --prefix "$HOME/.local" --no-audit --no-fund @earendil-works/pi-coding-agent@1.8.0 || exit 1
ln -sf "$HOME/.local/node_modules/.bin/pi" "$bin/pi"
pi --version
git config --global user.name Sam
git config --global user.email sam@fernway.example
echo '{"updates":"off","appearance":"light"}' > "$app/settings.json"

cat > "$HOME/.pi/agent/settings.json" <<'JSON'
{"defaultProvider":"local","defaultModel":"local","quietStartup":true}
JSON
cat > "$HOME/.pi/agent/models.json" <<'JSON'
{"providers":{"local":{"baseUrl":"http://127.0.0.1:8931/v1","apiKey":"none","api":"openai-completions","models":[{"id":"local","contextWindow":200000,"maxTokens":8000}]}}}
JSON

for name in repo repo-2; do
  cd "$HOME/$name" || exit 1
  git init -q -b main
  echo "# $name" > README.md
  git add README.md
  git commit -q -m init
  git remote add origin https://github.com/example/repo.git
done

# A coding agent that needs an update, only for the terminal above the card.
if [ "$SCENE" = mac ]; then
  old="$HOME/.local/share/claude/versions"
  mkdir -p "$old"
  cat > "$old/2.0.0" <<'SH'
#!/bin/sh
if [ "$1" = "--version" ]; then echo "2.0.0 (Claude Code)"; exit 0; fi
printf 'Update of the walk. Type a word: '
read -r word
echo "Got $word"
sleep 60
SH
  install -m 755 "$old/2.0.0" "$old/2.0.0.run"
  mv "$old/2.0.0.run" "$old/2.0.0"
  ln -sf "$old/2.0.0" "$bin/claude"
fi

cd "$root" || exit 1
git log -1 --oneline
pnpm --filter @vibest/cli build:archive "$target" "$pkg" || exit 1
pnpm --filter vibest-herdr-app-layout build || exit 1
mkdir -p "$pkg/vibest"
tar -xzf "$pkg/vibest-$target.tar.gz" -C "$pkg/vibest"
"$pkg/vibest/bin/vibest" --version || exit 1
ln -sf "$pkg/vibest/bin/vibest" "$bin/vibest"
cp -R apps/vibest-herdr-app-layout/dist/layouts apps/vibest-herdr-app-layout/dist/mods apps/vibest-herdr-app-layout/dist/themes "$app/"

node "$here/model.mjs" > "$OUT/model.out" 2>&1 &
sleep 1

/usr/bin/python3 -u "$here/play.py" 2>&1 | tee "$OUT/walk.log"
status=${PIPESTATUS[0]}
cp "$HOME/.vibest/vibestd.log" "$OUT/" 2>/dev/null
exit "$status"
