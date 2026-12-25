set -uo pipefail
mkdir -p walk-out
pnpm verify --no-cache --leg curl --jobs 1 S97 S97-pi S97-opencode
code=$?
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $code
