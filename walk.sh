set -uo pipefail
mkdir -p walk-out
pnpm --filter @vibest/protocol contract || exit 1
pnpm exec oxfmt packages/protocol go/cli/testdata || true
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
gofmt -l go
(cd go && go vet ./...) || code=1
pnpm --filter @vibest/schema --filter @vibest/protocol exec tsc --noEmit || code=1
exit ${code:-0}
