#!/usr/bin/env bash
# Installs the agents a person may have, in the versions of today, and herdr-core into ~/.local/bin of a machine that is
# thrown away. Needs node and npm.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "Only on a machine that is thrown away (CI=true)." >&2; exit 1; }
case "$(uname -sm)" in
  "Linux x86_64") hc=linux-x86_64 claude=@anthropic-ai/claude-code-linux-x64 agy=linux_x64 ;;
  "Darwin arm64") hc=macos-aarch64 claude=@anthropic-ai/claude-code-darwin-arm64 agy=mac_arm64 ;;
  *) echo "No agents for $(uname -sm)" >&2; exit 1 ;;
esac
tools="$HOME/agents" bin="$HOME/.local/bin"
mkdir -p "$tools/agy" "$tools/hc" "$bin"
npm install --prefix "$tools" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0 @opencode/cli@2.5.1 "$claude@2.1.358"
chmod +x "$tools/node_modules/$claude/claude"
curl -fsSL "https://releases.herdr.dev/core/0.1.22/herdr-core-$hc.tar.gz" | tar -xz -C "$tools/hc"
curl -fsSL "https://x.ai/cli/unified/agent-host-2.0.25-$hc.gz" | gzip -dc > "$tools/grok"
chmod +x "$tools/grok"
curl -fsSL "https://github.com/google-antigravity/antigravity-cli/releases/download/1.6.4/agy_cli_$agy.tar.gz" | tar -xz -C "$tools/agy" || echo "No Antigravity"
antigravity=$(find "$tools/agy" -type f \( -name agy -o -name antigravity \) | head -1)
if [ -n "$antigravity" ]; then chmod +x "$antigravity"; ln -sf "$antigravity" "$bin/agy"; fi
ln -sf "$tools/node_modules/.bin/pi" "$tools/node_modules/.bin/opencode" "$tools/node_modules/$claude/claude" "$tools/grok" "$bin/"
ln -sf "$tools/hc/herdr-core" "$bin/hc"
ln -sf "$tools/hc/herdr-core" "$bin/herdr-core"
ln -sf "$(command -v node)" "$bin/node"
if [ "$(uname -s)" = Linux ] && ! command -v lsof > /dev/null; then sudo apt-get update -qq; sudo apt-get install -y -qq lsof; fi
for name in pi opencode claude grok agy hc; do echo "$name: $("$bin/$name" --version 2>&1 | head -1)"; done
