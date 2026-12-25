set -uo pipefail
mkdir -p walk-out
tools="$HOME/.cache/vibest-e2e-tools-newer"; bin="$HOME/.local/bin"; mkdir -p "$tools"
npm install --prefix "$tools" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0 @opencode/cli@2.5.1 @anthropic-ai/claude-code-linux-x64@2.1.358 || exit 1
chmod +x "$tools/node_modules/@anthropic-ai/claude-code-linux-x64/claude"
curl -fsSL https://x.ai/cli/unified/agent-host-2.0.25-linux-x86_64.gz | gzip -dc > "$tools/grok" && chmod +x "$tools/grok" || exit 1
ln -sf "$tools/node_modules/.bin/pi" "$bin/pi"; ln -sf "$tools/node_modules/.bin/opencode" "$bin/opencode"
ln -sf "$tools/node_modules/@anthropic-ai/claude-code-linux-x64/claude" "$bin/claude"; ln -sf "$tools/grok" "$bin/grok"
for b in hc pi claude opencode grok; do printf '%s: ' "$b"; "$b" --version 2>&1 | head -1; done | tee walk-out/versions.txt
pnpm turbo run typecheck test --filter=@vibest/e2e > walk-out/check.log 2>&1; checked=$?; echo "check $checked" | tee walk-out/summary.txt; tail -8 walk-out/check.log
pnpm verify --no-cache --leg curl --jobs 1 S96-opencode S97-opencode > walk-out/verify.log 2>&1; code=$?; echo "verify $code" | tee -a walk-out/summary.txt; tail -40 walk-out/verify.log
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $((code + checked))
