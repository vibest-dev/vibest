set -uo pipefail
mkdir -p walk-out
pnpm --filter @vibest/protocol contract > walk-out/contract.log 2>&1; echo "contract $?" | tee walk-out/summary.txt
pnpm turbo run build typecheck test --continue > walk-out/check.log 2>&1; code=$?; echo "check $code" | tee -a walk-out/summary.txt
grep -E "error|FAIL|Failed|✗|×" walk-out/check.log | head -80
tail -30 walk-out/check.log
exit $code
