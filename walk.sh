set -uo pipefail
mkdir -p walk-out
tools="$HOME/.cache/vibest-e2e-tools-newer"; bin="$HOME/.local/bin"; mkdir -p "$tools"
npm install --prefix "$tools" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0 @opencode/cli@2.5.1 @anthropic-ai/claude-code-linux-x64@2.1.358 || exit 1
chmod +x "$tools/node_modules/@anthropic-ai/claude-code-linux-x64/claude"
curl -fsSL https://x.ai/cli/unified/agent-host-2.0.25-linux-x86_64.gz | gzip -dc > "$tools/grok" && chmod +x "$tools/grok" || exit 1
ln -sf "$tools/node_modules/.bin/pi" "$bin/pi"; ln -sf "$tools/node_modules/.bin/opencode" "$bin/opencode"
ln -sf "$tools/node_modules/@anthropic-ai/claude-code-linux-x64/claude" "$bin/claude"; ln -sf "$tools/grok" "$bin/grok"
for b in hc pi claude opencode grok; do printf '%s: ' "$b"; "$b" --version 2>&1 | head -1; done | tee walk-out/versions.txt
pnpm --filter @vibest/protocol contract > walk-out/contract.log 2>&1; echo "contract $?" | tee walk-out/summary.txt
git status --short | tee walk-out/changed.txt
pnpm turbo run build typecheck lint test --continue > walk-out/check.log 2>&1; checked=$?; echo "check $checked" | tee -a walk-out/summary.txt; tail -8 walk-out/check.log
(cd go && go vet ./... && go test ./...) > walk-out/go.log 2>&1; went=$?; echo "go $went" | tee -a walk-out/summary.txt; grep -E "FAIL|vet:" walk-out/go.log | head -20
cp packages/core/src/session/writing.ts /tmp/new.ts; cp old-writing.txt packages/core/src/session/writing.ts
(cd packages/core && bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/core/test/writing.test.ts) > walk-out/old.log 2>&1; echo "test on the old code $? (1 is right)" | tee -a walk-out/summary.txt; cp /tmp/new.ts packages/core/src/session/writing.ts
pnpm verify --no-cache --leg curl --jobs 2 S97 S97-pi S97-opencode > walk-out/verify.log 2>&1; code=$?; echo "verify $code" | tee -a walk-out/summary.txt; tail -40 walk-out/verify.log
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $((code + checked + went))