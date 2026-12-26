set -u
mkdir -p walk-out
{
echo "== tests"
t() { (cd $1 && bun ./node_modules/vitest/vitest.mjs run --config ${3:-@vibest/vitest/config} $2) > /tmp/t.txt 2>&1; sed 's/\x1b\[[0-9;]*m//g' /tmp/t.txt | grep -nE "^ *(FAIL|×)|Error:|AssertionError|Test Files|Tests " | head -60; sed 's/\x1b\[[0-9;]*m//g' /tmp/t.txt | sed -n '/Failed Tests/,$p' | head -260; }
t packages/core packages/core/test/
t packages/plugin-harnesses packages/plugin-harnesses/
t packages/cli packages/cli/test/integration/server/
t packages/app-api packages/app-api
t apps/vibest-web apps/vibest-web vitest.config.ts
echo "== types"
pnpm turbo run typecheck --continue 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "error TS|Tasks|Failed" | cut -c1-400 | head -120
echo "== lint"
pnpm exec oxlint 2>&1 | tail -20
echo "== recorded agy"
(cd packages/plugin-harnesses && bun walk-agy.ts)
echo "== pictures"
cd packages/cli
for n in 1 10 40; do rm -rf /tmp/walk-every; bun walk-every.ts pictures claude $n; done
} 2>&1 | tee walk-out/log.txt
true
