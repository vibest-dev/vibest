set -uo pipefail
cd packages/desktop
mkdir -p captures
bash scripts/rune.sh > /dev/null 2>&1
cargo build --locked --quiet || exit 1
for file in ../../walk-samples/*.json; do
  name=$(basename "$file" .json); out=captures/$name
  jq -s '.[0] + { answers: ((.[0].answers // {}) + (.[1].answers // {})) }' crates/state/fixtures/chat.json "$file" > "$out.fixture.json"
  size=1000x2000; case $name in *-open) size=1000x3400;; *-waiting) size=1000x1100;; esac
  for theme in dark light; do
    target/debug/vibest-desktop --fixture "$out.fixture.json" --script "$file" --settle --theme $theme --size $size --scale 1.5 \
      --snap "$out-$theme.png" --tree "$out-$theme.tree.json" || echo "failed: $name $theme"
  done
done
