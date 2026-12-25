set -euo pipefail
pnpm --filter @vibest/protocol contract
mkdir -p walk-out
git diff -- go/api/types.gen.go > walk-out/contract.patch
git diff --stat
