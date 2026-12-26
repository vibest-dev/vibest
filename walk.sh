set -uo pipefail
mkdir -p walk-out
pnpm --filter @vibest/protocol contract || exit 1
pnpm exec oxfmt packages/protocol go/cli/testdata || true
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
gofmt -l go
(cd go && go vet ./...) || code=1
for p in schema protocol client core server plugin plugin-harnesses cli app-api; do
  echo "== $p"
  (cd packages/$p && pnpm exec tsrs --noEmit --fast) > walk-out/types-$p.txt 2>&1 || code=1
  tail -c 12000 walk-out/types-$p.txt
done
exit ${code:-0}
