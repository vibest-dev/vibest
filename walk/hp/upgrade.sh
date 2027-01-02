#!/bin/bash
set -u
kit=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
say() { echo; echo "===== $* ($SECONDS s)"; }
site=$RUNNER_TEMP/site
plugins=~/.gemini/config/plugins.json
entry() { vibest harness ls | jq -c '.data[] | select(.harnessId=="agy") | .status'; }
links() { for l in ~/.vibest/harnesses ~/.vibest/harness/plugins; do echo "$l -> $(readlink "$l" || echo none)"; done; }
release() { mkdir -p "$site/latest/download" && echo "$1" > "$site/latest/download/version"; }

say "real Antigravity CLI"
curl -fsSL https://antigravity.google/cli/install.sh | bash 2>&1 | tail -3
export PATH=$HOME/.local/bin:$PATH
agy --version

say "released 0.0.13"
mkdir -p "$site/download/v0.0.13"
for f in install.sh SHA256SUMS version vibest-linux-x64.tar.gz; do
  curl -fsSL -o "$site/download/v0.0.13/$f" "https://github.com/vibest-dev/vibest/releases/download/v0.0.13/$f"
done
release 0.0.13
(cd "$site" && nohup python3 -m http.server 8000 > "$OUT/site.log" 2>&1 < /dev/null &)
sleep 1
sh "$site/download/v0.0.13/install.sh" --releases http://127.0.0.1:8000
mkdir -p ~/.vibest && echo '{"plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
mkdir -p ~/shop && cd ~/shop && git init -q -b main && git config user.name Sam && git config user.email sam@example.com && git commit -qm start --allow-empty
hc server start | head -2
vibest --version; vibest server start; vibest project add | tail -1
mkdir -p "$(dirname $plugins)"; printf '{"entries":[{"path":"/tmp/mine"}]}\n' > $plugins
python3 "$kit/answer.py" y vibest harness setup agy
cat $plugins; entry; links
say "an agy pane open before the upgrade"
vibest run --harness agy --runtime hc --title Open -- "WALK open" 2>&1 | head -5; sleep 10
vibest ls | jq -c '.data[] | {sessionId, harness, state}'
old=$(readlink ~/.vibest/harnesses)

for v in 0.0.14 0.0.15; do
  say "upgrade to $v, this pull request's build"
  mkdir -p "$site/download/v$v"
  cp "$RUNNER_TEMP/builds/$v/vibest-linux-x64.tar.gz" "$kit/../../packages/cli/install.sh" "$site/download/v$v/"
  (cd "$site/download/v$v" && echo "$v" > version && sha256sum vibest-linux-x64.tar.gz install.sh > SHA256SUMS)
  release $v
  vibest upgrade --yes 2>&1
  sleep 3; vibest --version; vibest server start; links; entry; cat $plugins
  say "what the old path still holds"
  [ "$(readlink ~/.vibest/harnesses)" = "$old" ] && echo "old link untouched"
  ls -L ~/.vibest/harnesses/agy
  if [ $v = 0.0.14 ]; then
    say "a start before the question is answered"
    vibest run --harness agy --runtime hc -- "WALK early" 2>&1 | head -5
    say "no terminal"; vibest harness setup agy < /dev/null 2>&1 | cat; cat $plugins
    say "answered no"; python3 "$kit/answer.py" n vibest harness setup agy; cat $plugins
    say "answered yes"; python3 "$kit/answer.py" y vibest harness setup agy; cat $plugins; entry
  else
    say "asked again?"; vibest harness setup agy 2>&1 | cat
  fi
  agy plugin list 2>&1 | head -10
done
ls ~/.vibest/cache/assets ~/.local/share/vibest/versions
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
