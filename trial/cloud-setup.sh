#!/bin/bash
set -uo pipefail
mkdir -p /tmp/walk "$HOME/.local/bin"
log=/tmp/walk/00-machine.txt
say() { echo "$*" | tee -a "$log"; }

export PATH="/opt/homebrew/bin:$HOME/.local/bin:$PATH"
say "$(sw_vers | tr '\n' ' ') $(uname -m)"
say "commit $(git rev-parse HEAD)"
say "vibest before: $(command -v vibest || echo none); ~/.vibest: $(ls -d "$HOME/.vibest" 2>/dev/null || echo none)"
say "grok: $(command -v grok || ls "$HOME/.grok/bin/grok" 2>/dev/null || echo none)"
harness=pi
if command -v grok > /dev/null; then
  say "grok version: $(grok --version 2>&1 | head -1)"
  answer=$(perl -e 'alarm 120; exec @ARGV' grok -p 'Reply with exactly one word: ready' 2>&1 | tail -5)
  say "grok answered: $answer"
  case "$answer" in *[Rr]eady*) harness=grok ;; esac
fi
say "harness of the walk: $harness"
echo "$harness" > /tmp/walk/harness

set -e
command -v mise || brew install mise
mise trust; mise install 2>&1 | tail -3
export PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.local/share/mise/shims:$PATH"
pnpm install --frozen-lockfile 2>&1 | tail -3
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target darwin-arm64 --no-wrapper --archives dist/github 2>&1 | tail -8
curl -fsSL https://releases.herdr.dev/core/install.sh | HC_VERSION=0.1.23 sh
npm install --prefix "$HOME/pi-1.10.0" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0 2>&1 | tail -2
ln -sf "$HOME/pi-1.10.0/node_modules/.bin/pi" "$HOME/.local/bin/pi"
ln -sf "$(mise which node)" "$HOME/.local/bin/node"
mise use -g node@26.13.0 2>&1 | tail -1
python3 -m venv /tmp/walk-py && /tmp/walk-py/bin/pip install -q pyte

archive=$PWD/packages/cli/dist/github/vibest-darwin-arm64.tar.gz
mkdir -p "$HOME/vibest-app" "$HOME/trial" /tmp/vibest-folder-trial/download
tar -xzf "$archive" -C "$HOME/vibest-app"
cp "$archive" /tmp/vibest-folder-trial/download/
cp trial/steps.md trial/stop.sh trial/try.sh "$HOME/trial/"
sed -i '' -e "s/^sum=.*/sum=$(shasum -a 256 "$archive" | cut -d' ' -f1)/" "$HOME/trial/try.sh"
sed -i '' -e "s#sh /[^ ;]*/folder-projects-trial/#sh $HOME/trial/#" "$HOME/trial/steps.md"
if [ "$harness" = grok ]; then
  sed -i '' -e 's/--harness pi --provider tcpa --model glm-5.4/--harness grok/' "$HOME/trial/try.sh"
  mkdir -p /tmp/vibest-folder-trial/tools
  ln -sf "$(command -v grok)" /tmp/vibest-folder-trial/tools/grok
else
  mkdir -p "$HOME/.pi/agent"
  echo '{"providers":{"tcpa":{"baseUrl":"http://127.0.0.1:8787/v1","apiKey":"fake","api":"openai-completions","models":[{"id":"glm-5.4","contextWindow":100000,"maxTokens":1000}]}}}' > "$HOME/.pi/agent/models.json"
fi
echo "export PATH=\"$HOME/vibest-app/bin:$HOME/.local/bin:$PATH\"" > "$HOME/.zshenv"
echo "PS1='person %1~ %# '" > "$HOME/.zshrc"
say "hc $("$HOME/.local/bin/hc" --version); pi $("$HOME/.local/bin/pi" --version 2>&1 | tail -1); vibest $("$HOME/vibest-app/bin/vibest" --version)"
say "line 1 runs: $(grep -- '--runtime hc' "$HOME/trial/try.sh")"
echo "SETUP DONE"
