set -euo pipefail
pnpm --filter @vibest/protocol contract
pnpm exec oxfmt packages/protocol go/cli/testdata || true
rm -f walk.sh.tmp
mkdir -p walk-out
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
