#!/bin/bash
# Makes docs/images/herdr-app.png: the published vibest and its layout in the Herdr app, an invented project, a scripted model.
set -u
here=$(cd "$(dirname "$0")" && pwd)
export WALK=$here OUT="$PWD/picture-out"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 GROK_DISABLE_AUTOUPDATER=1 HERDR_RELEASES_URL=http://127.0.0.1:9
unset CI GITHUB_ACTIONS
bin="$HOME/.local/bin" app="$HOME/.config/herdr-app"
mkdir -p "$OUT" /tmp/picture "$bin" "$app" "$HOME/.pi/agent" "$HOME/.claude" "$HOME/.grok" "$HOME/.config/opencode"
export PATH="$bin:$PATH"

if [ "$(uname -s)" = Darwin ]; then
  cc=darwin-arm64 grok=macos-aarch64 grok_sha=f32e573dfcc432013d72bfba2f185999040760ca2a1609bbae72a63f599921aa
else
  cc=linux-x64 grok=linux-x86_64 grok_sha=1f7bb5405f8f23ccaa306f0333b5f2320edbd36177f6954befb5236f6d59879d
fi
(unset HERDR_RELEASES_URL; curl -fsSL https://releases.herdr.dev/app/install.sh | sh) || exit 1
npm install --prefix /tmp/picture/agents --no-audit --no-fund --loglevel=error @earendil-works/pi-coding-agent@1.12.0 @opencode/cli@2.4.5 "@anthropic-ai/claude-code-$cc@2.1.337" || exit 1
chmod +x "/tmp/picture/agents/node_modules/@anthropic-ai/claude-code-$cc/claude"
curl -fsSL "https://x.ai/cli/unified/agent-host-2.0.13-$grok.gz" | gzip -dc > /tmp/picture/grok
echo "$grok_sha  /tmp/picture/grok" | shasum -a 256 -c - || exit 1
chmod +x /tmp/picture/grok
ln -sf /tmp/picture/agents/node_modules/.bin/pi "$bin/pi"
ln -sf /tmp/picture/agents/node_modules/.bin/opencode "$bin/opencode"
ln -sf "/tmp/picture/agents/node_modules/@anthropic-ai/claude-code-$cc/claude" "$bin/claude"
ln -sf /tmp/picture/grok "$bin/grok"
ln -sf "$(command -v node)" "$bin/node"
ln -sf "$(command -v npm)" "$bin/npm"

/usr/bin/python3 - "$HOME" << 'END'
import json, sys

home, url = sys.argv[1], "http://127.0.0.1:8931"
folders = [f"{home}/{p}" for p in ("shop", "api", "help", ".vibest")]
key = "sk-ant-picture-none-0123456789abcdefghijklmnop"
quiet = {"defaultMode": "default", "disableAutoMode": "disable"}
model = {"id": "local", "contextWindow": 200000, "maxTokens": 8000}


def put(path, value):
    with open(f"{home}/{path}", "w") as f:
        f.write(value if isinstance(value, str) else json.dumps(value))


put(".pi/agent/models.json", {"providers": {"local": {"baseUrl": f"{url}/v1", "apiKey": "none", "api": "openai-completions", "models": [model]}}})
put(".pi/agent/settings.json", {"defaultProvider": "local", "defaultModel": "local", "quietStartup": True})
put(".pi/agent/trust.json", {f: True for f in folders})
put(".config/opencode/opencode.json", {"providers": {"local": {"name": "Local", "package": "@opencode/ai/providers/openai-compatible", "settings": {"baseURL": f"{url}/v1", "apiKey": "none"}, "models": {"local": {"name": "Local"}}}}, "model": "local/local"})
put(".grok/config.toml", f'[models]\ndefault = "local"\n[model.local]\nmodel = "local"\nname = "Local"\nbase_url = "{url}/v1"\napi_key = "none"\napi_backend = "chat_completions"\n')
put(".claude.json", {"theme": "light", "hasCompletedOnboarding": True, "lastOnboardingVersion": "2.1.337", "hasSeenAutoModeEntryWarning": True, "hasResetAutoModeOptInForDefaultOffer": True, "hasSeenAutoModeOutsideReadPrompt": True, "customApiKeyResponses": {"approved": [key[-20:]], "rejected": []}, "projects": {f: {"hasTrustDialogAccepted": True} for f in folders}})
put(".claude/settings.json", {"theme": "light", "env": {"ANTHROPIC_BASE_URL": url, "ANTHROPIC_API_KEY": key, "DISABLE_AUTOUPDATER": "1", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"}, "disableAutoMode": "disable", "permissions": quiet})
END
profile="$HOME/.bash_profile"
for f in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do [ -e "$f" ] && profile=$f && break; done
printf '%s\n' 'export PATH="$HOME/.local/bin:$PATH" PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 GROK_DISABLE_AUTOUPDATER=1' >> "$profile"
echo '{"updates":"off","appearance":"light"}' > "$app/settings.json"
echo '{"frame.welcomed":"skipped"}' > "$app/shared.json"

if [ "$(uname -s)" = Darwin ]; then
  swiftc -O -o /tmp/picture/pt "$here/pt.swift" || exit 1
  swiftc -O -o /tmp/picture/ax "$here/ax.swift" || exit 1
  clang -fobjc-arc -framework AppKit "$here/display.m" -o /tmp/picture/display || exit 1
  /tmp/picture/display 2 > "$OUT/display.txt" 2>&1 &
  for _ in $(seq 30); do grep -q ready "$OUT/display.txt" && break; sleep 1; done
  tail -4 "$OUT/display.txt"
else
  openbox &
  gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled '<true>'
fi
node "$here/model.mjs" > "$OUT/model.out" 2>&1 &
curl -s --retry 30 --retry-connrefused --retry-delay 1 -o /dev/null http://127.0.0.1:8931/
git config --global user.name "Sam Fern"; git config --global user.email sam@fernway.example
cp -R "$here/shop" "$HOME/shop"
for p in api help; do mkdir "$HOME/$p"; echo "# $p" > "$HOME/$p/README.md"; done
for p in shop api help; do
  git init -q -b main "$HOME/$p"
  git -C "$HOME/$p" add -A
  git -C "$HOME/$p" commit -q -m "Start $p"
done
/usr/bin/python3 -u "$here/picture.py"
code=$?
cp "$HOME/.vibest/vibestd.log" /tmp/picture/model.log "$OUT/" 2> /dev/null
vibest server stop
exit $code
