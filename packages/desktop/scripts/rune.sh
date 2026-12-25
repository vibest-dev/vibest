#!/usr/bin/env bash
# Puts the one crate of Rune that we change into vendor/rune: the files of the revision that Cargo.toml names, with
# vendor/rune.patch in them. Cargo.toml's [patch] builds with it, so cargo stops until this has run. bundle.sh and play.sh
# run it by themselves; run it once after a clone and again when the revision or the patch changes. A patch that no longer
# fits stops it.
set -euo pipefail
cd "$(dirname "$0")/.."

url=https://github.com/anomalyco/rune
crate=crates/rune-text-raster
rev=$(grep -m1 -oE 'rev = "[0-9a-f]{40}"' Cargo.toml | cut -d'"' -f2)
made="$rev $(cat vendor/rune.patch scripts/rune.sh | git hash-object --stdin)"
[ "$(cat vendor/rune/made 2> /dev/null || true)" != "$made" ] || exit 0

rm -rf vendor/rune
git init --quiet vendor/rune
cd vendor/rune
git sparse-checkout set --no-cone /Cargo.toml /LICENSE "/$crate/"
git fetch --quiet --depth 1 --filter=blob:none "$url" "$rev"
git -c advice.detachedHead=false checkout --quiet FETCH_HEAD
git apply ../rune.patch
# What the crate uses of Rune comes from the same revision as everywhere else.
sed -E "s#\{ path = \"crates/[^\"]+\"#{ git = \"$url\", rev = \"$rev\"#" Cargo.toml > Cargo.toml.new
mv Cargo.toml.new Cargo.toml
echo "$made" > made
echo "vendor/rune: $crate of ${rev:0:9} with vendor/rune.patch"
