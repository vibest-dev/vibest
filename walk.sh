set -u
mkdir -p walk-out
{
echo "== tests"
(cd packages/core && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/core/test/) 2>&1 | tail -150
(cd packages/plugin-harnesses && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/plugin-harnesses/) 2>&1 | tail -120
(cd packages/cli && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/cli/test/integration/server/event-stream packages/cli/test/integration/server/environment-routing) 2>&1 | tail -150
pnpm turbo run typecheck --continue --filter=@vibest/schema --filter=@vibest/protocol --filter=@vibest/core --filter=@vibest/plugin-harnesses --filter=@vibest/plugin --filter=@vibest/plugin-builtins --filter=@vibest/server --filter=@vibest/mcp --filter=@vibest/cli 2>&1 | grep -E "error|Tasks|Failed|rror TS" | head -120
} 2>&1 | tee walk-out/log.txt
true
