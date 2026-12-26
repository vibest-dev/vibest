set -uo pipefail
mkdir -p walk-out
code=0
pnpm turbo run typecheck test --continue --output-logs=errors-only --filter=@vibest/core > walk-out/tests.txt 2>&1 || code=1
tail -8 walk-out/tests.txt
exit $code
