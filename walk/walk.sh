#!/bin/bash
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=${GITHUB_WORKSPACE:-$(pwd)}
kind=${WALK_KIND:-library}
export WALK=$here OUT="$root/walk-out"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 GROK_DISABLE_AUTOUPDATER=1 HERDR_RELEASES_URL=http://127.0.0.1:9
unset CI GITHUB_ACTIONS
bin="$HOME/.local/bin" app="$HOME/.config/herdr-app"
mkdir -p "$OUT" /tmp/walk "$bin" "$app"
export PATH="$root/packages/cli/dist:$bin:$PATH"

if [ "$(uname -s)" = Darwin ]; then
  swiftc -O -o /tmp/walk/pt "$here/pt.swift" || exit 1
  swiftc -O -o /tmp/walk/ax "$here/ax.swift" || exit 1
  /tmp/walk/pt mode
else
  openbox >/dev/null 2>&1 &
  gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled '<true>' >/dev/null
fi

(unset HERDR_RELEASES_URL; curl -fsSL https://releases.herdr.dev/app/install.sh | sh) || exit 1
export PATH="$HOME/.local/bin:$PATH"
command -v hc >/dev/null || { echo "hc not on PATH"; exit 1; }
command -v herdr-core >/dev/null || ln -sf "$(command -v hc)" "$HOME/.local/bin/herdr-core"
echo "hc $(command -v hc)"
hc --version || exit 1
echo "herdr-core $(command -v herdr-core)"
herdr-core --version || exit 1
echo '{"updates":"off","appearance":"light"}' > "$app/settings.json"
echo '{"frame.welcomed":"skipped","layout":"vibest"}' > "$app/shared.json"
git config --global user.name Sam
git config --global user.email sam@fernway.example

# herdr-app ships the folder arrows and panel icons as SVG files, not as fonts.
# Start it once so those files land, then keep them when the Vibest layout is copied in.
seed_chrome() {
  mkdir -p "$app/mods"
  if [ -f "$app/mods/workspace-chrome/folder.svg" ] && [ -f "$app/mods/workspace-chrome/chevron-right.svg" ] && [ -f "$app/mods/workspace-chrome/panel-right.svg" ]; then
    echo "workspace-chrome already present"
    return 0
  fi
  herdr-app >/tmp/walk/herdr-seed.log 2>&1 &
  local pid=$!
  local n=0
  while [ "$n" -lt 20 ]; do
    if [ -f "$app/mods/workspace-chrome/folder.svg" ]; then
      break
    fi
    n=$((n + 1))
    sleep 1
  done
  herdr-app do app.quit >/dev/null 2>&1 || true
  kill "$pid" >/dev/null 2>&1 || true
  wait "$pid" >/dev/null 2>&1 || true
  if [ ! -f "$app/mods/workspace-chrome/folder.svg" ]; then
    echo "workspace-chrome icons missing after herdr-app start" | tee "$OUT/chrome-missing.txt"
    find "$HOME" /usr /opt /tmp -type d -name workspace-chrome 2>/dev/null | tee -a "$OUT/chrome-missing.txt" || true
    return 1
  fi
  echo "workspace-chrome ready"
}

case "$kind" in
  library) head=2d2fb8cb9c8a792e7bdaca2c51d5f66040aaf546; script=walk.py; phase=after; files=60000 ;;
  files) head=891e5d02181a27c56c349e41549a225bc64562cf; script=files-walk.py; phase=files; files=5000 ;;
  attention) head=0ea9a297050cda912177606b69c7cd170bc68bdf; script=attention-walk.py; phase=attention; files=0 ;;
  tabs) head=ee33e64fd71fa5d04c460e7426b84cccdd85706b; extra=9af921901442913f7efd863c4bcde38738308a2c; script=panel-tabs-walk.py; phase=tabs; files=0 ;;
  *) echo "unknown walk $kind"; exit 1 ;;
esac

echo "== fetch $head"
git -C "$root" fetch --no-tags origin "$head" || exit 1
git -C "$root" checkout -f "$head" || exit 1
if [ -n "${extra:-}" ]; then
  echo "== merge $extra"
  git -C "$root" fetch --no-tags origin "$extra" || exit 1
  git -C "$root" merge --no-edit "$extra" || exit 1
fi
git -C "$root" log -1 --oneline
(cd "$root" && pnpm install --frozen-lockfile --prefer-offline && pnpm build) || exit 1
test -x "$root/packages/cli/dist/vibest" || exit 1
test -d "$root/apps/vibest-herdr-app-layout/dist/mods" || exit 1
export PATH="$root/packages/cli/dist:$bin:$PATH"
vibest --version

seed_chrome || exit 1

stop_all() {
  herdr-app do app.quit >/dev/null 2>&1 || true
  vibest server stop >/dev/null 2>&1 || true
  hc server stop >/dev/null 2>&1 || true
  sleep 2
}

stop_all
rm -rf "$HOME/.vibest" "$HOME/shop" "$HOME/garden" "$app/layouts" "$app/themes"
mkdir -p "$HOME/.vibest" "$app/mods" "$OUT"
echo '{"updates":"off","appearance":"light"}' > "$app/settings.json"
echo '{"frame.welcomed":"skipped","layout":"vibest"}' > "$app/shared.json"

PHASE=$phase TARGET=$head FILES=$files OUT="$OUT" /usr/bin/python3 -u "$here/$script"
status=$?
stop_all
cp "$HOME/.vibest/vibestd.log" "$OUT/" 2>/dev/null || true
ls "$app/mods/workspace-chrome" > "$OUT/chrome-files.txt" 2>/dev/null || true
if [ "$status" != 0 ]; then
  echo "walk failed with $status"
  exit "$status"
fi
if [ -f "$OUT/${phase}-failed.txt" ] && grep -q '[^[:space:]]' "$OUT/${phase}-failed.txt"; then
  echo "walk recorded failed steps"
  exit 1
fi
exit 0
