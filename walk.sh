set -uo pipefail
mkdir -p walk-out
pnpm verify --no-cache --leg curl --jobs 1 S96-pi S96-opencode S96-grok
code=$?
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $code
