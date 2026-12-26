set -u
mkdir -p walk-out
{
echo "== tests"
(cd packages/core && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/core/test/transcript) 2>&1 | tail -70
(cd packages/plugin-harnesses && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/plugin-harnesses/) 2>&1 | tail -120
pnpm turbo run typecheck --filter=@vibest/core --filter=@vibest/plugin-harnesses --filter=@vibest/plugin --filter=@vibest/plugin-builtins --filter=@vibest/server 2>&1 | tail -40
cd packages/cli
for h in claude pi agy opencode grok; do
  rm -rf /tmp/walk-every
  bun walk-every.ts make $h 6
  timeout 600 bun walk-every.ts answers $h > ../../walk-out/answers-$h.txt 2>&1
  tail -2 ../../walk-out/answers-$h.txt | cut -c1-300
  for size in ${SIZES:-600}; do
    rm -rf /tmp/walk-every
    bun walk-every.ts make $h $size
    for what in none first older middle part refresh; do
      /usr/bin/time -f "   peak %M KB, %e s, exit %x" timeout 300 bun walk-every.ts run $h $what 2>&1 | tail -5
    done
  done
done
} 2>&1 | tee walk-out/log.txt
true
