set -uo pipefail
mkdir -p walk-out
code=0
(pnpm --filter @vibest/protocol contract && pnpm exec oxfmt packages/protocol go/cli/testdata) || code=1
git diff --binary > walk-out/contract.patch
wc -c walk-out/contract.patch
gofmt -l go
(cd go && go vet ./...) || code=1
for p in schema protocol client core server plugin plugin-harnesses harness-claude harness-pi harness-opencode cli app-api; do
  (cd packages/$p && pnpm exec tsrs --noEmit --fast) > walk-out/types-$p.txt 2>&1 || { code=1; echo "types of $p fail"; }
done
(cd packages/protocol && pnpm exec tsrs --noEmit --fast -p tsconfig.check.json) > walk-out/types-protocol-check.txt 2>&1 || code=1
(cd packages/core && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/core/) > walk-out/test-core.txt 2>&1 || { code=1; echo "core tests fail"; }
(cd packages/protocol && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/protocol) > walk-out/test-protocol.txt 2>&1 || { code=1; echo "protocol tests fail"; }
for p in schema plugin-harnesses harness-claude harness-opencode harness-pi server; do (cd packages/$p && pnpm test) > walk-out/test-$p.txt 2>&1 || { code=1; echo "$p tests fail"; }; done
(cd packages/desktop && bash scripts/rune.sh && cargo test --locked -p vibest-api) > walk-out/cargo.txt 2>&1 || { code=1; echo "cargo fails"; }
(cd packages/cli && timeout 1500 pnpm test) > walk-out/test-cli.txt 2>&1 || { code=1; echo "cli tests fail"; }
exit ${code:-0}
