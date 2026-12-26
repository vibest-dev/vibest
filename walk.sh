set -uo pipefail
mkdir -p walk-out
code=0
(pnpm --filter @vibest/protocol contract && pnpm exec oxfmt packages/protocol go/cli/testdata) || code=1
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
(cd go && go test ./...) > walk-out/go.txt 2>&1 || code=1
pnpm turbo run typecheck test --continue --output-logs=errors-only --filter=@vibest/schema --filter=@vibest/protocol > walk-out/tests.txt 2>&1 || code=1
exit $code
