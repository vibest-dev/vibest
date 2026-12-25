#!/usr/bin/env bash
# What operate.sh runs on the new machine, in the copy of the checkout. The snapshot has a compiled checkout in ~/vibest.
# That becomes the same as this one, file by file, so that only what differs is compiled. ~/op is for whoever operates the
# client.
set -euo pipefail

step() { echo "$1: ${SECONDS} s"; }

rsync -rlpc --delete --filter=':- .gitignore' --exclude=/.git --exclude=/.crabbox --exclude=/packages/desktop/vendor/ghostty \
  ./ ~/vibest/
cd ~/vibest
step files
{ pnpm install --frozen-lockfile --prefer-offline \
  && pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout \
  && (cd packages/desktop && bash scripts/rune.sh && cargo build --locked -p vibest-desktop); } > ~/build.log 2>&1 || { tail -40 ~/build.log; exit 1; }
step programs

# A slot has a home of its own, where the shims of mise find no version: the real folders of node and bun go on PATH.
cat > ~/op << END
export PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):\$PATH"
S=/tmp/desktop.sock
cd /tmp/dg/op/work 2> /dev/null || true
# Runs a program where the client's own vibestd and herdr-core are: slot repos/shop vibest issue ls
slot() { bun ~/vibest/acceptance/src/main.ts exec op "\$@"; }
# Opens the window, and comes back when it is drawn: client --theme light
client() {
  (setsid nohup bun ~/vibest/acceptance/src/main.ts exec op . ~/vibest/packages/desktop/target/debug/vibest-desktop \
    --realtime --inspect-socket \$S --size 1280x800 --scale 2 "\$@" > /tmp/desktop.log 2>&1 < /dev/null &)
  for _ in \$(seq 100); do
    rune inspect wait --socket \$S --idle --timeout 10 --compact 2> /dev/null && return
    sleep 0.1
  done
  cat /tmp/desktop.log
  return 1
}
END
. ~/op
bun acceptance/src/main.ts seed op
setsid nohup bun -e 'import { Slot } from "./acceptance/src/slot.ts"
const slot = new Slot("op")
await slot.liveModel()
await slot.start()
console.log("ready")
setInterval(() => {}, 1e9)' > ~/slot.log 2>&1 < /dev/null &
for _ in $(seq 100); do grep -q ready ~/slot.log && break; sleep 0.2; done
grep -q ready ~/slot.log || { cat ~/slot.log; exit 1; }
# The machine's name is a long id, with which the prompt alone fills two lines of a narrow terminal.
echo "PS1='%1~ %# '" >> /tmp/dg/op/work/home/.zshrc
. ~/op
client --theme dark
step window
