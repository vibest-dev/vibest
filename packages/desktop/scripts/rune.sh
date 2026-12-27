#!/usr/bin/env bash
# Puts the crates of Rune that we change into vendor/rune: the files of the revision that Cargo.toml names, with
# vendor/rune.patch in them. Cargo.toml's [patch] builds with it: cargo stops until this has run, and again when the patch
# changes. bundle.sh and play.sh run it by themselves; otherwise run it after a clone and when the patch or the revision
# changes. A patch that no longer fits stops it.
set -euo pipefail
cd "$(dirname "$0")/.."

url=https://github.com/anomalyco/rune
crates=(crates/rune-text-raster crates/rune-host)
rev=$(grep -m1 -oE 'rev = "[0-9a-f]{40}"' Cargo.toml | cut -d'"' -f2)
made="$rev $(cat vendor/rune.patch scripts/rune.sh | git hash-object --stdin)"
if [ "$(cat vendor/rune/made 2> /dev/null || true)" = "$made" ]; then
  # A new checkout gives the patch a new time, for which cargo would compile everything above the crate again.
  touch -r vendor/rune/made vendor/rune.patch
  exit 0
fi

rm -rf vendor/rune
git init --quiet vendor/rune
cd vendor/rune
git sparse-checkout set --no-cone /Cargo.toml /LICENSE "${crates[@]}"
git fetch --quiet --depth 1 --filter=blob:none "$url" "$rev"
git -c advice.detachedHead=false checkout --quiet FETCH_HEAD
git apply ../rune.patch
# Cargo would read this repository for the list of files, and most of its files are not here.
rm -rf .git
# What the crate uses of Rune comes from the same revision as everywhere else.
sed -E "s#\{ path = \"crates/[^\"]+\"#{ git = \"$url\", rev = \"$rev\"#" Cargo.toml > Cargo.toml.new
mv Cargo.toml.new Cargo.toml
# These are never published, so cargo deny takes their dependencies without a version.
for crate in "${crates[@]}"; do
  sed 's/^\[package\]$/&\npublish = false/' "$crate/Cargo.toml" > Cargo.toml.new
  mv Cargo.toml.new "$crate/Cargo.toml"
done
cp ../rune.patch .
cat > crates/rune-text-raster/build.rs << 'END'
fn main() {
    let read = |path: &str| std::fs::read_to_string(path).expect(path);
    println!("cargo::rerun-if-changed=../../../rune.patch");
    let is_new = read("../../rune.patch") == read("../../../rune.patch");
    assert!(is_new, "vendor/rune.patch has changed: run bash scripts/rune.sh");
}
END
echo "$made" > made
echo "vendor/rune: ${crates[*]} of ${rev:0:9} with vendor/rune.patch"
