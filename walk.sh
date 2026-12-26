set -uo pipefail
mkdir -p walk-out
code=0
pnpm turbo run typecheck --continue --output-logs=errors-only > walk-out/types.txt 2>&1 || code=1
pnpm turbo run test --continue --output-logs=errors-only --filter=@vibest/core --filter=@vibest/server --filter=@vibest/state > walk-out/tests.txt 2>&1 || code=1
exit $code
