#!/bin/bash
# The Apple silicon half of the walk on a cloud Mac that is thrown away, one act after another: what walk.yml does on
# runners. WALK_THROWAWAY=yes bash walk/cloud.sh look | pack | act <name> | parts <file name> <act> …
set -uo pipefail
[ "${WALK_THROWAWAY:-}" = yes ] && [ "$(uname -sm)" = "Darwin arm64" ] || { echo "only on a Mac that is thrown away"; exit 1; }
cd "$(dirname "$0")/.." || exit 1
ROOT=$PWD OUT=/private/tmp/walk-cloud OLD=/Users/Shared/walk-old SRC=/private/tmp/pack-src PACKED=$(sed -n 's/^  PACKED: //p' .github/workflows/walk.yml)
mkdir -p "$OUT"
tools() { export PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$(dirname "$(mise which go)"):$(dirname "$(mise which pnpm)"):$PATH"; }
programs() { ( cd "$1" && shasum -a 256 bin/vibest libexec/vibestd ); }

# Every act wants a new computer: what the one before started is ended, what it wrote is moved aside.
again() {
  local d s p l f
  d=$OLD/$(date +%s); mkdir -p "$d"
  for s in TERM KILL; do
    for p in $( { ps -axo pid=,command= | awk '/\/Users\/sam\/|\/tmp\/run-sam|\/tmp\/walk-www/ { print $1 }'; lsof -a -u "$(id -un)" -d cwd -Fpn 2> /dev/null | awk '/^p/ { p = substr($0, 2) } /^n\/Users\/sam/ { print p }'; } | sort -u); do kill -$s "$p" 2> /dev/null; done
    sleep 3
  done
  for l in $(launchctl list | awk 'tolower($3) ~ /herdr|vibest/ { print $3 }'); do echo "was started by launchd: $l"; launchctl bootout "gui/$(id -u)/$l"; done
  if [ -e /Users/sam ]; then sudo mv /Users/sam "$d/"; fi
  for f in run-sam walk-www unpacked walk-release real.jsonl walk-ssh "vibest-$(id -u)"; do if [ -e "/tmp/$f" ]; then mv "/tmp/$f" "$d/"; fi; done
}

case "${1:-}" in
look)
  uname -sm; sw_vers; id -un; echo "memory $(( $(sysctl -n hw.memsize) / 1048576 )) MB, $(sysctl -n hw.ncpu) processors"; df -h / | tail -1
  sudo -n true && echo "sudo without a password" || { echo "no sudo without a password"; exit 1; }
  for c in mise brew node npm jq python3 cc curl git tmux vibest hc pi claude opencode grok agy; do echo "$c: $(command -v $c || echo not found)"; done
  [ -d "/Applications/Google Chrome.app" ] || brew install -q --cask google-chrome
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version || exit 1
  if [ -e /Users/sam ]; then echo "/Users/sam is there already"; exit 1; fi ;;
pack)
  # The commands of release.yml; only the version is raised, in a commit that stays in a folder of its own on this machine.
  set -e
  command -v mise > /dev/null || brew install -q mise
  mise trust -q; mise install > "$OUT/mise.log" 2>&1; tools; node --version; bun --version; go version; pnpm --version
  git worktree add --detach "$SRC" $PACKED
  cd "$SRC"; git log --oneline -1; [ "$(git rev-parse HEAD)" = $PACKED ]
  mise trust -q; pnpm install --frozen-lockfile > "$OUT/install.log" 2>&1 || { tail -40 "$OUT/install.log"; exit 1; }
  for p in cli plugin schema; do jq '.version = "0.0.8"' "packages/$p/package.json" > "$OUT/m"; mv "$OUT/m" "packages/$p/package.json"; done
  git -c user.name=walk -c user.email=walk@example.com commit -qam "0.0.8 on this machine only"
  TURBO_FORCE=true pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target darwin-arm64 --no-wrapper --archives dist/github > "$OUT/pack.log" 2>&1 || { tail -60 "$OUT/pack.log"; exit 1; }
  mkdir -p "$ROOT/pack"; cp packages/cli/dist/github/vibest-darwin-arm64.tar.gz packages/cli/install.sh "$ROOT/pack/"
  echo "main at $PACKED, packed as 0.0.8 for darwin-arm64" > "$ROOT/pack/built.txt"
  mkdir -p "$OUT/packed"; tar -xzf "$ROOT/pack/vibest-darwin-arm64.tar.gz" -C "$OUT/packed"
  shasum -a 256 "$ROOT/pack/vibest-darwin-arm64.tar.gz"; programs "$OUT/packed" | tee "$OUT/packed.txt" ;;
act)
  N=$2 A=$2
  export MAIN= HELPERS="pi opencode" HOLD= FIRST=claude
  case $N in
    upgrade-claude) A=upgrade MAIN=claude ;;
    upgrade-pi) A=upgrade MAIN=pi HELPERS="grok agy" HOLD=1 ;;
    clean-claude) A=clean ;;
    clean-grok) A=clean FIRST=grok ;;
    clean-agy) A=clean FIRST=agy ;;
    chat | behaviour | rollback | ssh) ;;
    *) echo "no act $N"; exit 2 ;;
  esac
  export SIZES=1100 LIMIT=4
  if [ "$(sysctl -n hw.memsize)" -gt 14000000000 ]; then LIMIT=6; fi
  tools; again
  FROM=$(date +%s)
  bash walk/run.sh "$A" > "$OUT/$N.out" 2>&1; CODE=$?
  mv "walk-out/$A" "$OUT/$N"
  L=$OUT/$N/log.txt
  echo "act $N: exit $CODE, $(( $(date +%s) - FROM )) s, $(grep -c '^OK' "$L") OK, $(grep -c '^WRONG' "$L") WRONG, log $(wc -c < "$L") letters, $(ls "$OUT/$N" | grep -c png) pictures"
  grep -A 3 '^WRONG' "$L" | cut -c 1-300 | head -60; grep '^======== end' "$L" || { echo "it did not come to its end"; tail -40 "$L"; }
  H=/Users/sam; if [ "$N" = ssh ]; then H=$HOME; fi
  I=$H/.local/share/vibest/versions/0.0.8
  if [ -d "$I" ]; then programs "$I" | diff - "$OUT/packed.txt" && echo "the installed 0.0.8 is the packed one"; else echo "no 0.0.8 is installed at the end"; fi ;;
parts)
  # Small text files, because the conversation keeps a file only when it has less than 10,000 letters.
  F=$2; shift 2; cd "$OUT" && mkdir -p b64 pic
  tar -czf "$F.tgz" $(for a in "$@"; do ls "$a"/log.txt "$a"/model.jsonl "$a"/vibestd*.log 2> /dev/null; done)
  base64 -b 76 -i "$F.tgz" | split -l 100 - "b64/$F.part-"
  if [ "$F" = logs ]; then
    for p in chat/web-0.0.7-1100-3-conversation chat/web-0.0.8-0-3-conversation chat/web-0.0.8-1100-3-conversation chat/web-0.0.8-1100-4-back-2 upgrade-claude/*-upgrade-done clean-claude/*-first-answer; do
      p=${p%.png}; p=$(ls $p.png 2> /dev/null | head -1); [ -n "$p" ] || continue
      n=$(echo "${p%.png}" | tr / -); sips -Z 1300 -s format heic -s formatOptions 25 "$p" --out "pic/$n.heic" > /dev/null && base64 -b 76 -i "pic/$n.heic" | split -l 100 - "b64/$n.part-"
    done
  fi
  for p in b64/*; do case $p in *.txt) ;; *) mv "$p" "$p.txt" ;; esac; done
  shasum -a 256 "$F.tgz" pic/*.heic; echo "$(ls b64 | wc -l) files"; ls b64 ;;
*) echo "look, pack, act <name> or parts"; exit 2 ;;
esac
