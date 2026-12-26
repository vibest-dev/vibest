set -uo pipefail
mkdir -p walk-out
code=0
pnpm turbo run typecheck --continue --output-logs=errors-only > walk-out/types.txt 2>&1 || code=1
pnpm turbo run test --continue --output-logs=errors-only --filter=@vibest/core --filter=@vibest/app-api --filter=@vibest/web --filter=@vibest/mobile --filter=@vibest/schema --filter=@vibest/protocol --filter=@vibest/server --filter=@vibest/client --filter=@vibest/harness-pi --filter=@vibest/harness-opencode --filter=@vibest/harness-claude --filter=@vibest/plugin-harnesses > walk-out/tests.txt 2>&1 || code=1
pnpm turbo run build --output-logs=errors-only --filter=@vibest/cli > walk-out/build.txt 2>&1 || code=1
(cd packages/cli && bun --bun x vitest run test/integration/harness-pi test/integration/server/session-chat.test.ts test/integration/server/subscriptions.test.ts test/integration/server/session-messages.test.ts test/integration/server/session-writing.test.ts test/integration/server/session-requests.test.ts test/integration/server/api-access.test.ts test/integration/server/event-relay.test.ts test/integration/server/event-stream.test.ts test/integration/sessions/plan-review.test.ts test/integration/sessions/sessions-handoff.test.ts test/integration/sessions/sessions-carrier.test.ts test/integration/sessions/sessions-take.test.ts) > walk-out/cli.txt 2>&1 || code=1
tail -8 walk-out/types.txt walk-out/tests.txt walk-out/build.txt walk-out/cli.txt
(pnpm --filter @vibest/protocol contract && pnpm exec oxfmt packages/protocol go/cli/testdata) > walk-out/contract.txt 2>&1 || code=1
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
(cd go && go test ./...) > walk-out/go.txt 2>&1 || code=1
git fetch -q --unshallow origin 2>/dev/null; git fetch -q origin main:refs/remotes/origin/main
bun packages/protocol/script/compat.ts > walk-out/compat.txt 2>&1 || code=1
tail -1 walk-out/compat.txt
exit $code
