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
pnpm verify --no-cache --leg curl --jobs 1 S95 S95-pi S95-opencode S98 S98-pi S98-opencode
code=$?
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $code
