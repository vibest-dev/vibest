set -euo pipefail
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_OS" == Linux ]]
here=$RUNNER_TEMP/walk
export OUT=$PWD/walk-out
mkdir "$OUT"
git rev-parse HEAD > "$OUT/head.txt"
sha256sum packages/cli/dist/{vibest,vibestd} >> "$OUT/head.txt"
node=$(mise which node)
export HOME=$(mktemp -d /tmp/desk.XXXXXX)
export PROJECT=$HOME/shop TERM=xterm-256color SHELL=/bin/bash
bin=$HOME/.local/bin
mkdir -p "$bin" "$HOME/.claude" "$PROJECT"
cp packages/cli/dist/{vibest,vibestd} "$bin/"
ln -s "$node" "$bin/node"
npm install --prefix "$HOME/agents" --no-audit --no-fund @anthropic-ai/claude-code-linux-x64@2.1.358
install -m755 "$HOME/agents/node_modules/@anthropic-ai/claude-code-linux-x64/claude" "$bin/claude"
curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz -o "$HOME/core.tar.gz"
echo "3054ec3992ce80c5715d721caa9dcefa6056721d15dc113f4750afce763ba5df  $HOME/core.tar.gz" | sha256sum -c -
tar xzf "$HOME/core.tar.gz" -C "$bin"
ln -s "$bin/herdr-core" "$bin/hc"
export PATH="$bin:$PATH"
echo 'export PATH="$HOME/.local/bin:$PATH"' > "$HOME/.bash_profile"
curl -fsSL https://raw.githubusercontent.com/vibest-dev/vibest/74834a2890a553dc63172af7fc5a69bddec79104/trial/model.mjs -o "$here/model.mjs"
echo "8f75587b94da00d98198ef15eb0dd7e114d3f6f588578a8c86e1d6ffe3d5fe5a  $here/model.mjs" | sha256sum -c -
sed -i 's/: next(messages)$/: order(messages.at(-1))/' "$here/model.mjs"
cat "$here/orders.mjs" >> "$here/model.mjs"
cd "$PROJECT"
git init -q -b main
printf '# Plant shop\n' > README.md
git add README.md
git -c user.name=Shop -c user.email=shop@example.com commit -qm 'Start the shop'
key=sk-ant-e2e-fake-0123456789abcdefghijklmnop
cat > "$HOME/.claude/settings.json" <<EOF
{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8931","ANTHROPIC_API_KEY":"$key","DISABLE_AUTOUPDATER":"1","CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":"1"},"disableAutoMode":"disable","permissions":{"defaultMode":"default","disableAutoMode":"disable"}}
EOF
cat > "$HOME/.claude.json" <<EOF
{"hasCompletedOnboarding":true,"lastOnboardingVersion":"2.1.358","hasSeenAutoModeEntryWarning":true,"hasResetAutoModeOptInForDefaultOffer":true,"hasSeenAutoModeOutsideReadPrompt":true,"customApiKeyResponses":{"approved":["${key: -20}"],"rejected":[]},"projects":{"$HOME":{"hasTrustDialogAccepted":true},"$PROJECT":{"hasTrustDialogAccepted":true}}}
EOF
unset CI GITHUB_ACTIONS GITHUB_TOKEN
claude --version >> "$OUT/head.txt"
MODEL_LOG=$HOME/model.log node "$here/model.mjs" > "$OUT/server.txt" 2>&1 &
server=$!
pids=()
trap 'kill "$server" "${pids[@]}" 2>/dev/null || true' EXIT
for n in 1 2 3; do yes > /dev/null & pids+=("$!"); done
nproc >> "$OUT/head.txt"
vibest server start
python3 -u "$here/desk.py"
ps -o pid,pcpu,time,comm -p "${pids[@]}" >> "$OUT/head.txt"
