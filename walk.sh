set -uo pipefail
mkdir -p walk-out
pnpm --filter @vibest/protocol contract || exit 1
pnpm exec oxfmt packages/protocol go/cli/testdata || true
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
gofmt -l go
(cd go && go vet ./...) || code=1
pnpm typecheck || code=1
pnpm --filter @vibest/core exec vitest run test/transcript-turns.test.ts test/transcript.test.ts || code=1
pnpm --filter @vibest/plugin-harnesses exec vitest run || code=1
exit ${code:-0}
