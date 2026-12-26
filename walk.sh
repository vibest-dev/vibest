set -u
mkdir -p walk-out
{
echo "== tests"
t() { (cd $1 && bun ./node_modules/vitest/vitest.mjs run --config ${3:-@vibest/vitest/config} $2) > /tmp/t.txt 2>&1; sed 's/\x1b\[[0-9;]*m//g' /tmp/t.txt | grep -nE "^ *(FAIL|×)|Error:|AssertionError|Test Files|Tests " | head -60; sed 's/\x1b\[[0-9;]*m//g' /tmp/t.txt | sed -n '/Failed Tests/,$p' | head -260; }
t packages/core packages/core/test/
t packages/plugin-harnesses packages/plugin-harnesses/
t packages/harness-opencode packages/harness-opencode
t packages/protocol packages/protocol
[ -e packages/harness-claude ] && t packages/harness-claude packages/harness-claude
t packages/cli packages/cli/test/integration/server/
t packages/cli packages/cli/test/integration/sessions/
t packages/app-api packages/app-api
t apps/vibest-web apps/vibest-web vitest.config.ts
echo "== types"
pnpm turbo run typecheck --continue 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "error TS|Tasks|Failed" | cut -c1-400 | head -120
echo "== lint"
pnpm exec oxlint 2>&1 | tail -20
echo "== the new tests on the code before"
cp walk/live-before.txt packages/core/src/session/live.ts
cp walk/typed-before.txt packages/core/src/session/typed.ts
cp walk/infos-before.txt packages/core/src/session/infos.ts
cp walk/plan-review-before.txt packages/core/src/session/plan-review.ts
cp walk/reconcile-before.txt packages/core/src/session/reconcile.ts
cp walk/harnesses-before.txt packages/core/fakes/harnesses.ts
t packages/cli packages/cli/test/integration/sessions/typed-pickup.test.ts
} 2>&1 | tee walk-out/log.txt
true
