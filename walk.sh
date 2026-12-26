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
  RUNNING=300 bun walk-every.ts make $h 6
  bun walk-every.ts looks $h first
  bun walk-every.ts looks $h nothing-new
  rm -rf /tmp/walk-every
  RUNNING=301 bun walk-every.ts make $h 6
  bun walk-every.ts looks $h one-step-new
  bun walk-every.ts looks $h nothing-new
done
} 2>&1 | tee walk-out/log.txt
true
