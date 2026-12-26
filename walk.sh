set -u
mkdir -p walk-out
{
echo "== tests"
(cd packages/core && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/core/test/) 2>&1 | tail -150
(cd packages/plugin-harnesses && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/plugin-harnesses/) 2>&1 | tail -120
(cd packages/cli && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/cli/test/integration/server/event-stream packages/cli/test/integration/server/environment-routing) 2>&1 | tail -150
pnpm turbo run typecheck --continue --filter=@vibest/schema --filter=@vibest/protocol --filter=@vibest/core --filter=@vibest/plugin-harnesses --filter=@vibest/plugin --filter=@vibest/plugin-builtins --filter=@vibest/server --filter=@vibest/mcp --filter=@vibest/cli 2>&1 | grep -E "error|Tasks|Failed|rror TS" | head -120
cd packages/cli
for h in claude pi agy opencode grok; do
  echo "== $h"
  rm -rf /tmp/walk-every
  bun walk-every.ts make $h 4
  bun walk-every.ts whole $h
  rm -rf /tmp/walk-every
  RUNNING=300 bun walk-every.ts make $h 6
  bun walk-every.ts looks $h first
  bun walk-every.ts looks $h nothing-new
  rm -rf /tmp/walk-every
  RUNNING=301 bun walk-every.ts make $h 6
  bun walk-every.ts looks $h one-step-new
  bun walk-every.ts looks $h nothing-new
  rm -rf /tmp/walk-every
  bun walk-every.ts make $h 600
  for w in none first older middle get refresh quiet; do bun walk-every.ts run $h $w; done
done
} 2>&1 | tee walk-out/log.txt
true
