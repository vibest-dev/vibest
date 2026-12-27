#!/usr/bin/env bash
# tried.sh <files>: the folder of trial/showing with its programs is tried on a rented Mac as a person would (tried.mjs).
# Next to it runs a Vibest of the Mac's own, which it must not touch.
set -euo pipefail
export CI=true FILES=$1 OUT=$RUNNER_TEMP/tried
mkdir -p "$OUT/pictures" "$OUT/private" "$HOME/.claude" "$HOME/.pi/agent" "$HOME/own"
bash trial/programs.sh
export PATH="$HOME/.local/bin:$PATH"
key=sk-ant-e2e-fake-0123456789abcdefghijklmnop
cat > "$HOME/.claude/settings.json" <<EOF
{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8931","ANTHROPIC_API_KEY":"$key","DISABLE_AUTOUPDATER":"1","CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":"1"},"disableAutoMode":"disable","permissions":{"defaultMode":"default","disableAutoMode":"disable"}}
EOF
cat > "$HOME/.claude.json" <<EOF
{"hasCompletedOnboarding":true,"customApiKeyResponses":{"approved":["${key: -20}"],"rejected":[]}}
EOF
PROJECT="$HOME/Vibest-phone/shop" MODEL_LOG="$OUT/private/model.log" nohup node trial/model.mjs > "$OUT/model.txt" 2>&1 &

tar -xzf "$FILES/vibest-darwin-arm64.tar.gz" -C "$HOME/own"
ln -sf "$HOME/own/bin/vibest" "$HOME/.local/bin/vibest"
env -u CI -u GITHUB_ACTIONS sh -c 'hc server start && vibest server start' > /dev/null

brew install --quiet zbar || true
swiftc -O trial/mac.swift -o "$RUNNER_TEMP/mac"
export MAC=$RUNNER_TEMP/mac
export DEVICE=$(xcrun simctl list devices -j | jq -r '[.devices[][] | select(.name == "iphone")][-1].udid')
xcrun simctl bootstatus "$DEVICE" -b
xcrun simctl spawn "$DEVICE" defaults write com.apple.launchservices.schemeapproval \
  'com.apple.CoreSimulator.CoreSimulatorBridge-->vibest' dev.vibest.mobile
xcrun simctl install "$DEVICE" app/vibest.app
env -u CI -u GITHUB_ACTIONS node trial/tried.mjs
