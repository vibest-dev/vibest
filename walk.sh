set -euo pipefail
pnpm --filter @vibest/protocol contract
mkdir -p walk-out
git diff -- go packages/protocol > walk-out/contract.patch
git diff --stat
