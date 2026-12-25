set -uo pipefail
mkdir -p walk-out
pnpm --filter @vibest/protocol contract > walk-out/contract.log 2>&1; echo "contract $?" | tee walk-out/summary.txt
cp packages/protocol/openapi.json walk-out/openapi.json
mkdir -p walk-out/go && cp -R go/api go/cli walk-out/go/
git status --short | tee walk-out/changed.txt
pnpm verify --no-cache --leg curl --jobs 2 S95 S95-pi S95-opencode S96 S96-pi S96-opencode S96-grok S97 S97-pi S97-opencode S98 > walk-out/verify.log 2>&1; code=$?; echo "verify $code" | tee -a walk-out/summary.txt; tail -40 walk-out/verify.log
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $code
