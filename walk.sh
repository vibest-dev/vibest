set -uo pipefail
mkdir -p walk-out
code=0
(pnpm --filter @vibest/protocol contract && pnpm exec oxfmt packages/protocol go/cli/testdata) || code=1
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
git fetch -q --unshallow origin 2>/dev/null; git fetch -q origin main:refs/remotes/origin/main
bun packages/protocol/script/compat.ts > walk-out/compat.txt 2>&1 || code=1
cat walk-out/compat.txt
pnpm turbo run typecheck --continue --output-logs=errors-only --filter=@vibest/schema --filter=@vibest/protocol --filter=@vibest/server --filter=@vibest/core > walk-out/types.txt 2>&1 || code=1
exit $code
