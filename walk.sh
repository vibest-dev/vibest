set -uo pipefail
mkdir -p walk-out
timeout 2100 pnpm turbo run test --continue --output-logs=errors-only --filter=@vibest/core --filter=@vibest/protocol --filter=@vibest/state --filter=@vibest/harness-opencode --filter=@vibest/app-api > walk-out/tests.txt 2>&1
code=$?
exit $code
