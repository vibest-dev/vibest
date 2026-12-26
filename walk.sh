set -uo pipefail
mkdir -p walk-out
new="$HOME/walk-programs"
npm install --prefix "$new" --no-audit --no-fund \
  @earendil-works/pi-coding-agent@1.10.0 @anthropic-ai/claude-code-linux-x64@2.1.358 @opencode/cli@2.5.1 || exit 1
claude="$new/node_modules/@anthropic-ai/claude-code-linux-x64/claude"
chmod +x "$claude"
ln -sf "$claude" "$HOME/.local/bin/claude"
ln -sf "$new/node_modules/.bin/pi" "$HOME/.local/bin/pi"
ln -sf "$new/node_modules/.bin/opencode" "$HOME/.local/bin/opencode"
for each in claude pi opencode hc; do printf '%s: ' "$each"; bash -lc "$each --version"; done
curl -fsSL https://x.ai/cli/unified/agent-host-2.0.25-linux-x86_64.gz | gzip -dc > "$HOME/walk-programs/grok" && chmod +x "$HOME/walk-programs/grok" || exit 1
ln -sf "$HOME/walk-programs/grok" "$HOME/.local/bin/grok"
bash -lc "grok --version"
code=0
pnpm verify --no-cache --leg curl --jobs 1 S95-grok S95 S95-pi S95-opencode S98 S98-pi S98-opencode || code=1
for round in 1 2 3; do pnpm verify --no-cache --leg curl --jobs 1 S95 S95-pi S95-opencode || code=1; done
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $code
