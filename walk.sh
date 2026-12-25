set -uo pipefail
mkdir -p walk-out
new="$HOME/walk-programs"; mkdir -p "$new"
curl -fsSL https://x.ai/cli/unified/agent-host-2.0.25-linux-x86_64.gz | gzip -dc > "$new/grok" && chmod +x "$new/grok" || exit 1
ln -sf "$new/grok" "$HOME/.local/bin/grok"
bash -lc "grok --version"
pnpm verify --no-cache --leg curl --jobs 1 S95-grok
code=$?
cp -R e2e/evidence walk-out/ 2>/dev/null
exit $code
