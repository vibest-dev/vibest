set -uo pipefail
mkdir -p walk-out
code=0
(pnpm --filter @vibest/protocol contract && pnpm exec oxfmt packages/protocol go/cli/testdata) || code=1
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
gofmt -l go
(cd go && go vet ./...) || code=1
for p in schema protocol client core server plugin plugin-harnesses cli app-api; do
  (cd packages/$p && pnpm exec tsrs --noEmit --fast) > walk-out/types-$p.txt 2>&1 || { code=1; echo "types of $p fail"; }
done
(cd packages/protocol && pnpm exec tsrs --noEmit --fast -p tsconfig.check.json) > walk-out/types-protocol-check.txt 2>&1 || code=1
(cd packages/desktop && cargo test -p vibest-api) > walk-out/cargo.txt 2>&1 || { code=1; echo "cargo fails"; }
exit ${code:-0}
