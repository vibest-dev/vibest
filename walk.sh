set -uo pipefail
mkdir -p walk-out
timeout 2100 pnpm turbo run test --continue --output-logs=errors-only > walk-out/tests.txt 2>&1
code=$?
exit $code
