set -u
mkdir -p walk-out
{
echo "== tests"
t() { (cd $1 && bun ./node_modules/vitest/vitest.mjs run --config ${3:-@vibest/vitest/config} $2) > /tmp/t.txt 2>&1; sed 's/\x1b\[[0-9;]*m//g' /tmp/t.txt | grep -nE "^ *(FAIL|×)|Error:|AssertionError|Test Files|Tests " | head -60; sed 's/\x1b\[[0-9;]*m//g' /tmp/t.txt | sed -n '/Failed Tests/,$p' | head -260; }
t packages/core packages/core/test/
t packages/plugin-harnesses packages/plugin-harnesses/
t packages/cli packages/cli/test/integration/server/
t packages/cli packages/cli/test/integration/sessions/
t packages/app-api packages/app-api
t apps/vibest-web apps/vibest-web vitest.config.ts
echo "== types"
pnpm turbo run typecheck --continue 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "error TS|Tasks|Failed" | cut -c1-400 | head -120
echo "== lint"
pnpm exec oxlint 2>&1 | tail -20
echo "== the new tests on the code before"
cp walk/sends-before.ts packages/core/src/session/sends.ts
cp walk/turns-before.ts packages/core/src/session/transcript-turns.ts
t packages/core "packages/core/test/sends.test.ts packages/core/test/transcript-turns.test.ts"
} 2>&1 | tee walk-out/log.txt
true
