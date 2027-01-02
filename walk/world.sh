#!/bin/bash
# The world of the pictures on a fresh Mac: five real coding agents without an account, Vibest, three projects of a plant
# shop, a second computer linux-box, and the conversations. Everything the programs show comes from here and model.mjs.
set -u
kit=$(cd "$(dirname "$0")" && pwd)
bin=$HOME/.local/bin box=$HOME/linux-box tools=$HOME/tools
mkdir -p "$bin" "$tools" "$OUT" "$box/r" "$box/tmp"
say() { echo "== $* ($SECONDS s)"; }

# It is some time after ten in the morning here, whenever this runs.
behind=$((10#$(date -u +%H) - 10)); [ $behind -gt 12 ] && behind=$((behind - 24))
sudo ln -sf "/var/db/timezone/zoneinfo/$(printf 'Etc/GMT%+d' $behind)" /etc/localtime; date

say programs
npm install --prefix "$tools" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0 @opencode/cli@2.5.1 @anthropic-ai/claude-code-darwin-arm64@2.1.358 2>&1 | tail -2
chmod +x "$tools/node_modules/@anthropic-ai/claude-code-darwin-arm64/claude"
ln -sf "$tools/node_modules/.bin/pi" "$tools/node_modules/.bin/opencode" "$tools/node_modules/@anthropic-ai/claude-code-darwin-arm64/claude" "$bin/"
curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-macos-aarch64.tar.gz | tar xz -C "$tools"
ln -sf "$tools/herdr-core" "$bin/hc"; ln -sf "$tools/herdr-core" "$bin/herdr-core"
curl -fsSL https://x.ai/cli/unified/agent-host-2.0.25-macos-aarch64.gz | gzip -dc > "$bin/grok"; chmod +x "$bin/grok"
mkdir -p "$tools/agy"
curl -fsSL https://github.com/google-antigravity/antigravity-cli/releases/download/1.6.4/agy_cli_mac_arm64.tar.gz | tar xz -C "$tools/agy"
agy=$(find "$tools/agy" \( -name agy -o -name antigravity \) -type f | head -1); chmod +x "$agy"; ln -sf "$agy" "$bin/agy"

# What every shell of this person has.
cat > "$HOME/.zshenv" <<END
export PATH="$bin:$(dirname "$(command -v node)"):/usr/bin:/bin:/usr/sbin:/sbin"
export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 GROK_DISABLE_AUTOUPDATER=1 DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 OPENCODE_DISABLE_AUTOUPDATE=1
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost HERDR_RELEASES_URL=http://127.0.0.1:9
export GEMINI_API_KEY=none GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8931
END
cp "$HOME/.zshenv" "$HOME/.bash_profile"; cp "$HOME/.zshenv" "$HOME/.bashrc"
. "$HOME/.zshenv"

say "the scripted model"
mkdir -p ~/.pi/agent ~/.config/opencode ~/.claude ~/.grok ~/.vibest ~/.gemini/antigravity-cli "$box/.vibest" "$box/.pi/agent"
echo '{"providers":{"local":{"baseUrl":"http://127.0.0.1:8931/v1","apiKey":"none","api":"openai-completions","models":[{"id":"local","contextWindow":200000,"maxTokens":8000}]}}}' > ~/.pi/agent/models.json
echo '{"defaultProvider":"local","defaultModel":"local","quietStartup":true}' > ~/.pi/agent/settings.json
cp ~/.pi/agent/*.json "$box/.pi/agent/"
echo '{"providers":{"local":{"name":"Local","package":"@opencode/ai/providers/openai-compatible","settings":{"baseURL":"http://127.0.0.1:8931/v1","apiKey":"none"},"models":{"local":{"name":"Local"}}}},"model":"local/local"}' > ~/.config/opencode/opencode.json
echo '{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8931","ANTHROPIC_API_KEY":"sk-ant-e2e-fake-0123456789abcdefghijklmnop"},"theme":"auto","awaySummaryEnabled":false,"promptSuggestionEnabled":false,"disableAutoMode":"disable","permissions":{"allow":["Bash","Read","Edit","Write"],"defaultMode":"default","disableAutoMode":"disable"}}' > ~/.claude/settings.json
echo "{\"hasCompletedOnboarding\":true,\"theme\":\"auto\",\"customApiKeyResponses\":{\"approved\":[\"6789abcdefghijklmnop\"],\"rejected\":[]},\"projects\":{\"$HOME\":{\"hasTrustDialogAccepted\":true},\"$HOME/.vibest\":{\"hasTrustDialogAccepted\":true},\"$HOME/Projects/shop\":{\"hasTrustDialogAccepted\":true}}}" > ~/.claude.json
printf '[models]\ndefault = "local"\n[model.local]\nmodel = "local"\nname = "Local"\nbase_url = "http://127.0.0.1:8931/v1"\napi_key = "none"\napi_backend = "chat_completions"\n' > ~/.grok/config.toml
echo '{"modelProvider":"gemini"}' > ~/.gemini/antigravity-cli/settings.json
echo '{"defaultVibestHarness":"claude","plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' | tee ~/.vibest/vibest.json > "$box/.vibest/vibest.json"
MODEL_LOG=$OUT/model.log nohup node "$kit/model.mjs" > "$OUT/model.out" 2>&1 < /dev/null &
sleep 1; cat "$OUT/model.out"

say "the projects"
for p in shop api help; do
  mkdir -p ~/Projects/$p
  [ $p = shop ] && cp -R "$kit/shop/." ~/Projects/shop/ || echo "# $p" > ~/Projects/$p/README.md
  remote="https://git.fernway.example/$p.git"
  [ $p = shop ] && remote="https://github.com/fernway/shop.git"
  (cd ~/Projects/$p && git init -q -b main && git config user.name "Sam Fern" && git config user.email sam@fernway.example && git add -A && git commit -q -m "Start $p" && git remote add origin "$remote")
done

say linux-box
# The second computer is a second home on this Mac; ssh leads there.
mkdir -p "$box/Projects"
git clone -q ~/Projects/shop "$box/Projects/shop"
git -C "$box/Projects/shop" remote set-url origin https://github.com/fernway/shop.git
git -C "$box/Projects/shop" config user.name "Sam Fern"; git -C "$box/Projects/shop" config user.email sam@fernway.example
there="env HOME='$box' VIBEST_HOME='$box/.vibest' HC_SOCKET='$box/hc.sock' XDG_RUNTIME_DIR='$box/r' XDG_STATE_HOME='$box/s' TMPDIR='$box/tmp' PI_CODING_AGENT_DIR='$box/.pi/agent' ZDOTDIR='$box' PATH='$PATH'"
cp "$HOME/.zshenv" "$box/.zshenv"; cp "$HOME/.zshenv" "$box/.bash_profile"
cat > "$bin/ssh" <<END
#!/bin/bash
[ "\$1" = -G ] && { echo "hostname linux-box"; exit 0; }
host=
while [ \$# -gt 0 ]; do
  case "\$1" in
    -O) exit 0;;
    -[bcDEeFIiJLlmopQRSWw]) shift 2;;
    --) shift; [ -z "\$host" ] && { host=\$1; shift; }; break;;
    -*) shift;;
    *) [ -n "\$host" ] && break; host=\$1; shift;;
  esac
done
cd '$box'
exec $there bash -c "\$*"
END
chmod +x "$bin/ssh"
on_box() { (cd "$box/Projects/shop" && eval "$there" '"$@"'); }

say "the programs answer"
for c in pi opencode claude grok agy hc vibest node; do echo "$c: $($c --version 2>&1 | head -1)"; done
hc server start | head -2
on_box hc server start | head -2
vibest server start
on_box vibest server start
on_box vibest project add | tail -1
expect -c 'set timeout 30; spawn vibest harness setup agy; expect "Y/n"; send "y\r"; expect eof' | tail -2

# Antigravity asks a few things once. That happens on the other computer's terminals, so that no trace of it shows here.
hc_box() { HC_SOCKET="$box/hc.sock" hc "$@"; }
hc_box run --bg --keep --name agy0 | head -2
hc_box send agy0 "export HOME=$HOME; cd $HOME/Projects/help && agy"
for n in $(seq 16); do
  sleep 3.5
  seen=$(hc_box read agy0); echo "$seen" > "$OUT/agy-$n.txt"
  grep -qi '? for shortcuts' <<< "$seen" && break
  if grep -qi 'enter Toggle' <<< "$seen"; then hc_box keys agy0 down; elif grep -qE '> +Previous' <<< "$seen"; then hc_box keys agy0 right; else hc_box keys agy0 enter; fi
done
echo "agy asked $n times"; hc_box send --force agy0 "/exit"

say vibest
vibest doctor
for p in shop api help; do (cd ~/Projects/$p && vibest project add | tail -1); done
cd ~/Projects/shop
for i in 'Ask for all stock at once' 'Keep the payment session' 'Show the progress' 'Show the delivery day earlier' 'Send the emails later' 'Fail above a second'; do vibest issue create "$i" --status in_progress > /dev/null; done
for i in 'Keep the catalog in memory' 'Ten orders at once' 'Checkout on a slow phone'; do vibest issue create "$i" > /dev/null; done
vibest environment add linux-box --ssh me@linux-box < /dev/null
vibest environment ls

say conversations
opens() { (cd ~/Projects/$1 && vibest api session.launch --harness "$2" --runtime hc --title "$3" --prompt "$4"); sleep 4; }
opens help agy Returns 'Write the help page for returns.'
opens api pi 'Stock levels' 'The stock is wrong after a refund.'
opens api grok 'Price list' 'Put the new prices in.'
opens shop claude 'Fast checkout' 'Checkout takes 5 seconds. Make it fast.' | tee "$OUT/lead.json"
opens shop opencode 'Plant photos' 'Make the plant photos smaller.'
# Cart reports after CART_AFTER seconds, and the other agents grow a little older than its message. The pictures must be
# done five minutes after Delivery day has asked: then Vibest tells the conversation too, and one more turn stands in it.
sleep $((${CART_AFTER:-75} + 45))
# Each project is pushed, as one with a remote mostly is. Only now, so that no agent's start asks a server that is not there.
for p in shop api help; do git -C ~/Projects/$p update-ref refs/remotes/origin/main main; git -C ~/Projects/$p branch -q -u origin/main main; done
vibest ls | tee "$OUT/ls.json" | jq -r '.data[] | [.title, .harness, .state, .needs, .execution.outcome, .execution.summary] | @tsv'
for t in $(jq -r '.data[] | select(.environmentId == .to[0].environmentId or .parentSessionId == null) | .terminal.target.address' "$OUT/ls.json"); do hc read "$t" > "$OUT/screen-$t.txt"; done
vibest api experimental.session.inbox.list --session-id "$(jq -r .sessionId "$OUT/lead.json")" > "$OUT/inbox.json" 2>&1
say "a branch with its pull request"
# A gh that knows one pull request: the runner's has no account.
cat > "$bin/gh" <<'END'
#!/bin/bash
case "$*" in
  *headRefName*) echo '{"data":{"r0":{"pullRequests":{"nodes":[{"number":48,"title":"Ask for all stock at once","url":"https://github.com/fernway/shop/pull/48","state":"OPEN","isDraft":false,"headRefOid":"0","isCrossRepository":false}]}}}}' ;;
  *) exit 1 ;;
esac
END
chmod +x "$bin/gh"
(cd ~/Projects/shop && git switch -q -c feat/fast-checkout && echo "// stock in one request" >> src/stock.js && git commit -q -am "Ask for all stock at once" && echo "// timing" >> src/checkout.js)
say "the world stands"
