set -uo pipefail
mkdir -p walk-out
pnpm verify --no-cache --stage e2e --leg curl --jobs 1 "$@" S95 S95-pi S95-opencode S98 S98-pi S98-opencode
code=$?
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $code
