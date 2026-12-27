#!/usr/bin/env bash
# Every client of binaries.txt, optimised as bundle.sh builds it, with the names of its functions, to cost-bin/<name>.
set -euo pipefail
export CARGO_PROFILE_RELEASE_QUICK_DEBUG=line-tables-only RUSTFLAGS="-C force-frame-pointers=yes"
mkdir -p cost-bin
while read -r name commit; do
  git checkout --quiet "$commit" -- packages/desktop
  (cd packages/desktop && bash scripts/rune.sh > /dev/null && cargo build --locked --quiet --profile release-quick -p vibest-desktop --features rune/frame-profile)
  cp packages/desktop/target/release-quick/vibest-desktop "cost-bin/$name"
  echo "$name of $commit after $SECONDS s"
done < cost/binaries.txt
git checkout --quiet HEAD -- packages/desktop
ls -la cost-bin
