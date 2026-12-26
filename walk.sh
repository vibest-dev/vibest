set -uo pipefail
mkdir -p walk-out
code=0
(pnpm --filter @vibest/protocol contract && pnpm exec oxfmt packages/protocol go/cli/testdata) || code=1
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
gofmt -l go
(cd go && go vet ./... && go test ./...) > walk-out/go.txt 2>&1 || { code=1; echo "go fails"; }
pnpm turbo run typecheck --continue --output-logs=errors-only > walk-out/types.txt 2>&1 || { code=1; echo "types fail"; }
(cd packages/desktop && bash scripts/rune.sh && cargo test --locked -p vibest-api) > walk-out/cargo.txt 2>&1 || { code=1; echo "cargo fails"; }
pnpm turbo run test --continue --output-logs=errors-only --filter=@vibest/schema --filter=@vibest/protocol --filter=@vibest/client --filter=@vibest/harness-pi > walk-out/tests.txt 2>&1 || { code=1; echo "tests fail"; }
exit ${code:-0}
