# Measures the conversation with a thousand messages, now and at the head before the review; never merged.
set -uo pipefail
mkdir -p packages/desktop/captures
report=$PWD/packages/desktop/captures/measure.txt
for turns in 5 500 2000; do
  python3 measure/fixture.py packages/desktop/crates/state/fixtures/chat.json $turns > "$RUNNER_TEMP/measure-$turns.json"
done
nproc | sed 's/^/processors: /' > "$report"
git fetch -q --depth 1 origin feb6947d9a74d5d5691eef543cf794da55469608 || exit 1
failed=0
for which in after; do
  if [ $which = before ]; then
    git checkout -q feb6947d9a74d5d5691eef543cf794da55469608 -- packages/desktop || exit 1
  fi
  mkdir -p packages/desktop/features/chat/tests
  cp measure/measure.rs packages/desktop/features/chat/tests/measure.rs
  printf '\n[dev-dependencies]\ntokio.workspace = true\n' >> packages/desktop/features/chat/Cargo.toml
  cd packages/desktop
  bash scripts/rune.sh > /dev/null 2>&1
  measure() { cargo test --quiet --profile release-quick -p vibest-feature-chat -p vibest-desktop --test measure "$@"; }
  measure --no-run || { failed=1; cd ../..; continue; }
  for turns in 5 500 2000 5 500 2000; do
    echo "$which, $turns turns" | tee -a "$report"
    MEASURE="$RUNNER_TEMP/measure-$turns.json" measure -- --nocapture 2>&1 | tee -a "captures/$which-$turns.log" | grep -E 'MEASURE|panicked|FAILED|error' | tee -a "$report"
  done
  cd ../..
done
exit $failed
