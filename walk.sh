set -uo pipefail
mkdir -p walk-out
pnpm turbo run typecheck --filter=@vibest/core --filter=@vibest/cli --filter=@vibest/plugin --filter=@vibest/plugin-harnesses --filter=@vibest/runtime-herdr-core --filter=@vibest/runtime-herdr --filter=@vibest/runtime-rex > walk-out/typecheck.log 2>&1; t=$?
echo "typecheck $t"; grep -E "error TS|error:" walk-out/typecheck.log | head -40; tail -6 walk-out/typecheck.log
pnpm turbo run test --filter=@vibest/core --filter=@vibest/plugin --filter=@vibest/plugin-harnesses --filter=@vibest/runtime-herdr-core > walk-out/unit.log 2>&1; u=$?
echo "unit $u"; grep -E "FAIL|✗|×|Tests |Test Files" walk-out/unit.log | head -40
(cd packages/cli && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/cli/test/integration/sessions/) > walk-out/cli.log 2>&1; c=$?
echo "cli $c"; grep -E "FAIL|×|Tests |Test Files" walk-out/cli.log | head -40; tail -30 walk-out/cli.log
exit $((t + u + c))
