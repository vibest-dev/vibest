#!/bin/bash
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=${GITHUB_WORKSPACE:-$(pwd)}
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
echo '{"updates":"off","appearance":"light"}' > "$app/settings.json"
echo '{"frame.welcomed":"skipped","layout":"vibest"}' > "$app/shared.json"
git config --global user.name Sam
git config --global user.email sam@fernway.example

before=6ebd9955d
head=9a7808502e605d47f56d6cbcf1a60fb96e87b728
if [ "$(uname -s)" = Darwin ]; then
  counts=${FILES:-60000}
else
  counts="${FILES:-30005} 60000"
fi

build() {
  local target=$1
  echo "== build $target"
  git -C "$root" checkout -f "$target" || return 1
  git -C "$root" log -1 --oneline
  (cd "$root" && pnpm install --frozen-lockfile --prefer-offline && pnpm build) || return 1
  test -x "$root/packages/cli/dist/vibest" || return 1
  test -d "$root/apps/vibest-herdr-app-layout/dist/mods" || return 1
  export PATH="$root/packages/cli/dist:$bin:$PATH"
  vibest --version
}

stop_all() {
  herdr-app do app.quit >/dev/null 2>&1 || true
  vibest server stop >/dev/null 2>&1 || true
  hc server stop >/dev/null 2>&1 || true
  sleep 2
}

run_phase() {
  local phase=$1 target=$2 count=$3
  stop_all
  rm -rf "$HOME/.vibest" "$HOME/shop" "$HOME/garden" "$app/mods" "$app/layouts" "$app/themes"
  mkdir -p "$HOME/.vibest" "$app" "$root/walk-out/${phase}-${count}"
  echo '{"updates":"off","appearance":"light"}' > "$app/settings.json"
  echo '{"frame.welcomed":"skipped","layout":"vibest"}' > "$app/shared.json"
  build "$target" || return 1
  PHASE=$phase TARGET=$target FILES=$count OUT="$root/walk-out/${phase}-${count}" /usr/bin/python3 -u "$here/walk.py"
  status=$?
  cat "$root/walk-out/${phase}-${count}/times.txt" >> "$root/walk-out/times.txt" 2>/dev/null || true
  if [ "$phase" = before ]; then
    cp "$root/walk-out/${phase}-${count}/before-fault.txt" "$root/walk-out/before-fault.txt" 2>/dev/null || true
  fi
  return $status
}

fault=0
shown=60000
for count in $counts; do
  echo "== before with $count files"
  if run_phase before "$before" "$count"; then
    if grep -q '^fault yes' "$root/walk-out/before-fault.txt" 2>/dev/null; then
      echo "before showed the fault with $count files"
      fault=1
      shown=$count
      break
    fi
    echo "before did not show the fault with $count files"
  else
    echo "before walk failed with $count files"
    break
  fi
done

if [ "$fault" != 1 ]; then
  echo "before never showed the fault" | tee "$root/walk-out/before-missing.txt"
fi

after_files=${AFTER_FILES:-$shown}
echo "== after with $after_files files"
run_phase after "$head" "$after_files"
after=$?

stop_all
cp "$HOME/.vibest/vibestd.log" "$root/walk-out/" 2>/dev/null || true
cp "$root/walk-out/after-${after_files}/after-failed.txt" "$root/walk-out/after-failed.txt" 2>/dev/null || true
if [ "$fault" = 1 ] && [ "$after" = 0 ]; then
  exit 0
fi
exit 1
