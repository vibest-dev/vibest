set -u
mkdir -p walk-out
{
nproc; free -m
echo "== tests"
for t in core/test/transcript.test.ts core/test/transcript-turns.test.ts plugin-harnesses/test/transcript-paging.test.ts plugin-harnesses/test/transcript.test.ts plugin-harnesses/test/agy-reply.test.ts; do
  p=${t%%/*}
  (cd packages/$p && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/$t) 2>&1 | tail -60
done
for p in core plugin-harnesses plugin; do (cd packages/$p && ./node_modules/.bin/tsrs --noEmit --fast && ./node_modules/.bin/tsrs --noEmit --fast -p tsconfig.check.json; echo "types $p $?") 2>&1 | tail -40; done
cd packages/cli
echo "== the same answers"
bun walk-chat.ts make 12
timeout 900 bun walk-chat.ts same
for size in ${SIZES:-600 2080}; do
  echo "== $size MB"
  rm -f /tmp/walk-home/first.json
  bun walk-chat.ts make $size
  for version in after before; do
    for what in none first older middle part refresh; do
      /usr/bin/time -f "   peak %M KB, %e s, exit %x" timeout 300 bun walk-chat.ts run $version $what 2>&1 | tail -5
    done
  done
done
} 2>&1 | tee walk-out/log.txt
true
