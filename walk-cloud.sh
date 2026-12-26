#!/usr/bin/env bash
# The walk on a rented Mac of the Grok Build cloud, the second way when GitHub has no Mac: walk-cloud.sh tools | build |
# start flow chat | wait | pictures. That machine has a screen of 1280 x 800 and gives back only what its agent reads.
set -uo pipefail
[ "${CI:-}" = true ] && [ "$(uname -sm)" = "Darwin arm64" ] || { echo "Only on a Mac that is thrown away (CI=true)."; exit 1; }
export PATH=/tmp/zig:$HOME/rune-cli/bin:/opt/homebrew/bin:$HOME/.cargo/bin:$PATH ZIG=/tmp/zig/zig OUT=$PWD/walk-out
command -v mise > /dev/null && export PATH="$HOME/.local/share/mise/shims:$PATH"
mkdir -p "$OUT"
failed() { echo "FAILED: $1"; exit 1; }
case $1 in
tools)
  [ ! -e "$HOME/.vibest" ] || failed "there is a ~/.vibest already"
  (cd packages/desktop && rustup toolchain install && rustc --version) || failed rust
  command -v jq || brew install jq || failed jq
  zig=zig-aarch64-macos-0.16.0
  curl -fsSL -o /tmp/zig.tar.xz "https://ziglang.org/download/0.16.0/$zig.tar.xz" || failed "the download of zig"
  echo "b23d70deaa879b5c2d486ed3316f7eaa53e84acf6fc9cc747de152450d401489  /tmp/zig.tar.xz" | shasum -a 256 -c || failed "the sum of zig"
  mkdir -p /tmp/zig && tar -xf /tmp/zig.tar.xz -C /tmp/zig --strip-components 1
  zig version
  # Zig's own downloads fail in this network: curl fetches what it asks for.
  cd packages/desktop/vendor/ghostty || failed "the submodule ghostty"
  for i in $(seq 8); do
    zig build -Demit-lib-vt -Demit-xcframework=false -Doptimize=ReleaseFast -Dtarget=aarch64-macos --prefix /tmp/zig-out --cache-dir /tmp/zig-local > /tmp/fetch.txt 2>&1 && echo "fetched after $i" && break
    grep -Eo 'https://[^" ]+' /tmp/fetch.txt | sort -u | while read -r url; do
      curl -fsSL -o "/tmp/dep-$(basename "$url")" "$url" && zig fetch "/tmp/dep-$(basename "$url")"
    done
  done
  tail -5 /tmp/fetch.txt
  cd "$OLDPWD" || exit 1
  command -v mise || brew install mise || failed mise
  mise trust && mise install && mise ls --current || failed "the tools of mise.toml"
  export PATH="$HOME/.local/share/mise/shims:$PATH"
  pnpm install --frozen-lockfile 2>&1 | tail -5
  bash trial/programs.sh || failed "the five programs"
  ;;
build)
  cd packages/desktop || exit 1
  bash scripts/rune.sh && cargo build --locked -p vibest-desktop 2>&1 | tail -30 || failed "the client"
  rev=$(grep -m1 -oE 'rev = "[0-9a-f]+"' Cargo.toml | cut -d'"' -f2)
  cargo install --locked --quiet --debug --root "$HOME/rune-cli" --git https://github.com/anomalyco/rune --rev "$rev" rune-cli 2>&1 | tail -30 || failed "rune"
  ls -l target/debug/vibest-desktop "$HOME/rune-cli/bin"
  ;;
start)
  export SIZE=1270x740
  shift
  perl -MPOSIX -e 'fork and exit; POSIX::setsid(); exec @ARGV' bash -c 'bash walk.sh "$@"; echo "THE WALK IS OVER, exit $?"' walk "$@" > "$OUT/walk.txt" 2>&1 < /dev/null
  ;;
wait)
  for _ in $(seq 16); do grep -q "THE WALK IS OVER" "$OUT/walk.txt" && break; sleep 15; done
  grep -E '^####|>>|OVER|FAILED|rror:' "$OUT/walk.txt" | tail -6
  ;;
pictures)
  cat "$OUT"/table*.md
  grep -vE '^## |^rune:' "$OUT/walk.txt" | cut -c1-260 > /tmp/walk-log.txt
  mkdir -p /tmp/log && split -b 9000 /tmp/walk-log.txt /tmp/log/part- && ls /tmp/log
  mkdir -p /tmp/pic /tmp/b64
  for name in ${PICTURES:-claude-writes claude-reads-further-up claude-back-at-the-end claude-writes-after-the-terminal claude-written claude-turn-failed claude-file-with-plus claude-pinyin claude-skill pi-writes pi-reads-further-up pi-back-at-the-end pi-writes-after-the-terminal pi-written pi-turn-failed pi-file-with-plus pi-pinyin pi-skill opencode-writes opencode-reads-further-up opencode-back-at-the-end opencode-writes-after-the-terminal opencode-written opencode-turn-failed opencode-file-with-plus opencode-pinyin opencode-skill grok-asks-narrow grok-permission-in-terminal grok-turn-failed grok-file-with-plus-sent grok-send-now-at-the-end-4 grok-named agy-asks-narrow agy-permission-in-terminal agy-turn-failed agy-file-with-plus-sent agy-send-now-at-the-end-4 agy-named screen-claude-files-path screen-claude-pinyin screen-opencode-files-path screen-opencode-pinyin 99-screen}; do
    file=$(find "$OUT" -name "*$name.png" | head -1)
    [ -n "$file" ] || { echo "no picture $name"; continue; }
    sips -Z 1200 -s format heic -s formatOptions 16 "$file" --out "/tmp/pic/$name.heic" > /dev/null
    base64 -b 76 -i "/tmp/pic/$name.heic" | split -l 100 - "/tmp/b64/$name.part-"
  done
  for part in /tmp/b64/*; do mv "$part" "$part.txt"; done
  (cd /tmp/pic && shasum -a 256 -- *.heic)
  ls /tmp/b64 | wc -l
  ls /tmp/b64
  ;;
esac
