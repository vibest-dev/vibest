#!/bin/bash
# build.sh: the programs of this folder, the app at the commit that is checked out, vibest, herdr-core, Pi and the Herdr app.
# Run it in the repository, on a new cloud Mac. What it installs is outside the repository.
export PATH=/opt/homebrew/bin:$HOME/.cargo/bin:$PATH REPO=$PWD
K=/tmp/speed; T=/tmp/op-tools; mkdir -p $K $T/bin $T/hc /tmp/zig
swiftc -O -swift-version 5 -o $K/speed $K/speed.swift 2>&1 | grep -A4 "error:" | head -n 80
clang -fobjc-arc -O -framework AppKit -framework CoreGraphics -o $K/hidpi $K/hidpi.m 2>&1 | grep -A6 "error:" | head -n 40
$K/speed access || { echo "FAILED: speed.swift was not compiled"; exit 1; }
[ "$1" = programs ] && exit 0
step() { local name=$1; shift; "$@" > $K/log-$name.txt 2>&1 && echo "ok $name" || { echo "FAILED $name"; tail -n 60 $K/log-$name.txt; exit 1; }; }
need() { command -v "$1" > /dev/null || brew install "$1"; }
zig() {
  local s=b23d70deaa879b5c2d486ed3316f7eaa53e84acf6fc9cc747de152450d401489 i u f
  curl -fsSL -o /tmp/zig.tar.xz https://ziglang.org/download/0.16.0/zig-aarch64-macos-0.16.0.tar.xz && echo "$s  /tmp/zig.tar.xz" | shasum -a 256 -c || return 1
  tar -xf /tmp/zig.tar.xz -C /tmp/zig --strip-components 1
  # Zig's own downloads fail on this network, so curl fetches what it asks for.
  cd packages/desktop/vendor/ghostty
  for i in 1 2 3 4 5 6 7 8; do
    $ZIG build -Demit-lib-vt -Demit-xcframework=false -Doptimize=ReleaseFast -Dtarget=aarch64-macos --prefix /tmp/zig-out --cache-dir /tmp/zig-local > /tmp/fetch.txt 2>&1 && break
    grep -Eo 'https://[^" ]+' /tmp/fetch.txt | sort -u > /tmp/urls.txt
    while read -r u; do f="/tmp/dep-$(basename "$u")"; curl -fsSL -o "$f" "$u" && $ZIG fetch "$f"; done < /tmp/urls.txt
  done
  return 0
}
export ZIG=/tmp/zig/zig
step jq need jq
step mise need mise
step rust bash -c 'cd packages/desktop && rustup toolchain install && rustc --version'
( step zig zig ) || exit 1
cd "$REPO"
# OTHERS="<name>=<commit> …": Vibest at other commits too, for the same measurements; HEAD is the one called vibest.
# FRAME_LOG=1: Rune writes a line for every picture it draws into the file RUNE_FRAME_LOG; not for measuring speed.
bundle() { bash packages/desktop/scripts/bundle.sh || return; [ -n "$FRAME_LOG" ] || return 0
  local target app=packages/desktop/target/bundle/Vibest.app; target=$(rustc -vV | sed -n 's/^host: //p')
  ( cd packages/desktop && cargo build --locked --profile release-quick --target "$target" -p vibest-desktop --features rune/frame-profile ) &&
    cp packages/desktop/target/$target/release-quick/vibest-desktop "$(ls -d $app/Contents/MacOS/* | head -n 1)" && codesign --force --sign - $app; }
# CV_LINK=1: Rune can also be told by VIBEST_CV=1 to take the older clock of the display, which has a thread of its own.
cv_link() { ( cd packages/desktop && bash scripts/rune.sh && cargo fetch --locked ) || return
  local f; f=$(ls ~/.cargo/git/checkouts/rune-*/591bc51/crates/rune-host/src/platform/display_link/backend.rs) || return
  perl -pi -e 's/if let Some\(ca\) = CaDisplayLink::new\(/if std::env::var_os("VIBEST_CV").is_none() && let Some(ca) = CaDisplayLink::new(/' "$f"; grep -c VIBEST_CV "$f"; }
[ -z "$CV_LINK" ] || step cvlink cv_link
start=$(git rev-parse HEAD)
for other in $OTHERS; do name=${other%%=*}
  git switch -q --detach "${other#*=}" && step $name bundle
  mkdir -p $K/app/$name; ditto packages/desktop/target/bundle/Vibest.app $K/app/$name/Vibest.app; git switch -q --detach "$start"
done
time step app bundle
shasum -a 256 packages/desktop/target/bundle/Vibest.app/Contents/MacOS/* $K/app/*/Vibest.app/Contents/MacOS/*
step tools bash -c 'mise trust; mise install; mise ls --current'
export PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.local/share/mise/shims:$PATH"
step install pnpm install --frozen-lockfile
step vibest pnpm exec turbo run build --filter=@vibest/cli --filter=vibest-herdr-app-layout
core() {
  curl -fsSL -o $T/hc.tar.gz https://releases.herdr.dev/core/0.1.22/herdr-core-macos-aarch64.tar.gz &&
    echo "90798daadefa8d126b90ef0bcdbe9c7dda9c6cfbf011a247065ab5da348f350e  $T/hc.tar.gz" | shasum -a 256 -c - && tar -xzf $T/hc.tar.gz -C $T/hc &&
    npm install --prefix $T/npm --no-audit --no-fund @earendil-works/pi-coding-agent@1.8.0
}
step core core
ln -sf $T/hc/herdr-core $T/bin/hc; ln -sf $T/npm/node_modules/.bin/pi $T/bin/pi
step herdr bash -c 'curl -fsSL https://releases.herdr.dev/app/install.sh | sh'
export PATH="$T/bin:$HOME/.local/bin:$PATH"
mkdir -p ~/Library/Fonts
step font curl -fsSL -o "$HOME/Library/Fonts/GeistMono[wght].ttf" "https://raw.githubusercontent.com/google/fonts/main/ofl/geistmono/GeistMono%5Bwght%5D.ttf"
echo "export PATH='$PATH' REPO='$REPO' ZIG='$ZIG'" > $K/where
echo "commit $(git rev-parse HEAD)"; sw_vers -productVersion; sysctl -n machdep.cpu.brand_string hw.ncpu hw.memsize
hc --version; pi --version; herdr-app --version; ls -d "$REPO/packages/desktop/target/bundle/Vibest.app" "$HOME/Applications/Herdr.app"
echo "BUILD DONE"
