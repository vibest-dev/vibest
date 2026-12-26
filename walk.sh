set -uo pipefail
mkdir -p walk-out
code=0
pnpm turbo run build --output-logs=errors-only --filter=@vibest/cli > walk-out/build.txt 2>&1 || code=1
pnpm turbo run typecheck --output-logs=errors-only --filter=@vibest/cli > walk-out/types.txt 2>&1 || code=1
(cd packages/cli && bun --bun x vitest run test/integration/server/event-relay.test.ts test/integration/server/session-writing.test.ts) > walk-out/tests.txt 2>&1 || code=1
tail -15 walk-out/tests.txt
exit $code
