#!/bin/bash
# Sessions of the real agy 1.6.4 that Vibest starts while the feature flags of agy come late, without the repair and with it; results in walk-out/
export SHELL=/bin/bash
REPO=$PWD
TOOLS=$PATH
mkdir -p /tmp/out ~/.local/bin ~/tools "$REPO/walk-out"
exec > >(tee /tmp/out/trial.log) 2>&1
finish() { cp ~/.vibest/vibestd.log /tmp/out/ 2>/dev/null; cp -R /tmp/out/. "$REPO/walk-out/"; exit 0; }
trap finish EXIT
command -v lsof strace tmux > /dev/null || { sudo apt-get update -qq; sudo apt-get install -y -qq lsof strace tmux; }
build() { (cd "$REPO" && PATH="$TOOLS" pnpm exec turbo run build --filter=@vibest/cli) > /tmp/out/build-$1.log 2>&1 || { tail -40 /tmp/out/build-$1.log; exit 1; }; echo "built $1 after $SECONDS s"; }
git apply -R walk/fix.patch
build before
NODE=$(dirname "$(command -v node)"); BUN=$(dirname "$(command -v bun)")
unset CI GITHUB_ACTIONS GITHUB_TOKEN XDG_CONFIG_HOME XDG_DATA_HOME
export PATH="$NODE:$BUN:$HOME/.local/bin:$PATH"
( cd ~/tools
  curl -fsSL https://releases.herdr.dev/core/0.1.22/herdr-core-linux-x86_64.tar.gz | tar xz && ln -sf ~/tools/herdr-core ~/.local/bin/hc && ln -sf ~/tools/herdr-core ~/.local/bin/herdr-core
  curl -fsSL https://github.com/google-antigravity/antigravity-cli/releases/download/1.6.4/agy_cli_linux_x64.tar.gz | tar xz )
AGY=$(find ~/tools -maxdepth 3 \( -name agy -o -name antigravity \) -type f | head -1); chmod +x "$AGY"
export AGY_REAL=$AGY
# /tmp/slow holds the arguments of strace that make the disk slow for one file, or nothing.
printf '#!/bin/sh\nif [ -s /tmp/slow ]; then exec strace $(cat /tmp/slow) "%s" "$@"; fi\nexec "%s" "$@"\n' "$AGY" "$AGY" > ~/.local/bin/agy; chmod +x ~/.local/bin/agy
cat > ~/.bash_profile <<END
export PATH="$REPO/packages/cli/dist:$NODE:$BUN:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
export GEMINI_API_KEY=none GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8931
END
cp ~/.bash_profile ~/.bashrc; . ~/.bash_profile
export XDG_RUNTIME_DIR=/tmp/run; mkdir -p -m 700 /tmp/run
mkdir -p ~/.vibest ~/.gemini/antigravity-cli ~/shop/src
echo '{"modelProvider":"gemini"}' > ~/.gemini/antigravity-cli/settings.json
echo '{"defaultVibestHarness":"agy","plugins":["-vibest.runtime-herdr","-vibest.runtime-rex"]}' > ~/.vibest/vibest.json
cd ~/shop
printf '# Shop\n' > README.md; echo '{ "name": "shop", "type": "module" }' > package.json; echo 'export const total = 1' > src/cart.js; mkdir test; echo '1' > test/cart.test.js
git init -q -b main; git config --global user.name "Sam Fern"; git config --global user.email sam@fernway.example; git add -A; git commit -qm "Start shop"
(cd /tmp && PROJECT=$HOME/shop MODEL_LOG=/tmp/out/model.log setsid node "$REPO/walk/model.mjs" > /tmp/out/model.out 2>&1 < /dev/null &)
sleep 1
for c in agy hc vibest strace; do echo "$c: $($c --version 2>&1 | head -1)"; done
hc server start | head -c 300; vibest server start
script -qec "vibest harness setup agy" /dev/null <<< $'y\n' | tail -3
log_hooks() { HOOK=$(readlink -f ~/.vibest/harnesses/agy/vibest/hook.sh); grep -q hooks.log "$HOOK" || sed -i '2i echo "$(date +%s%3N) ${1:-} ${VIBEST_SESSION_ID:-none} ${VIBEST_PROCESS_ID:-none}" >>/tmp/out/hooks.log' "$HOOK"; head -3 "$HOOK"; }
log_hooks
vibest project add | tail -1
vibest run --help | head -40
nproc; echo "ready after $SECONDS s"
# A person sets agy up once, with the API key; then nothing of Google is reached any more.
hc run --bg --keep --name agy0 > /dev/null; hc send agy0 "cd ~/shop && agy" > /dev/null
for _ in $(seq 14); do
  sleep 3; seen=$(hc read agy0)
  if grep -qi '? for shortcuts' <<< "$seen"; then break; fi
  key=enter; if grep -qi 'enter Toggle' <<< "$seen"; then key=down; elif grep -Eq '>[[:space:]]+Previous' <<< "$seen"; then key=right; fi
  hc keys agy0 "$key" > /dev/null
done
hc send --force agy0 /exit > /dev/null
mkdir -p /tmp/ca; cd /tmp/ca
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca.pem -subj "/CN=Walk" 2> /dev/null
openssl req -newkey rsa:2048 -nodes -keyout key.pem -out req.pem -subj "/CN=googleapis.com" 2> /dev/null
printf 'subjectAltName=DNS:*.googleapis.com,DNS:*.sandbox.googleapis.com,DNS:*.google.com,DNS:*.mtls.googleapis.com' > ext
openssl x509 -req -in req.pem -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile ext -out cert.pem 2> /dev/null
sudo cp ca.pem /usr/local/share/ca-certificates/walk.crt; sudo update-ca-certificates > /dev/null 2>&1
for host in cloudcode-pa daily-cloudcode-pa aicode businessaicode aiplatform oauth2 www play sts iamcredentials cloudresourcemanager people discoveryengine generativelanguage firebaseinstallations aicode-webchannel; do echo "127.0.0.1 $host.googleapis.com"; done | sudo tee -a /etc/hosts > /dev/null
for host in cloudcode-pa autopush-cloudcode-pa preprod-daily-cloudcode-pa; do echo "127.0.0.1 $host.sandbox.googleapis.com"; done | sudo tee -a /etc/hosts > /dev/null
echo "127.0.0.1 accounts.google.com" | sudo tee -a /etc/hosts > /dev/null
sudo sysctl -q net.ipv4.ip_unprivileged_port_start=443
python3 "$REPO/walk/flags.py" "$AGY_REAL" /tmp/flags.json
(cd /tmp && setsid node "$REPO/walk/google.mjs" > /tmp/out/google.out 2>&1 < /dev/null &)
sleep 1; cat /tmp/out/google.out; curl -sS https://cloudcode-pa.googleapis.com/v1internal:fetchAdminControls -d '{}' -H 'content-type: application/json'; echo
# From here on agy is signed in to the stand-in, for Vibest too.
printf 'unset GEMINI_API_KEY GOOGLE_GEMINI_BASE_URL\nexport AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true\n' >> ~/.bash_profile; cp ~/.bash_profile ~/.bashrc; . ~/.bash_profile
echo '{}' > ~/.gemini/antigravity-cli/settings.json
printf '%s' '{"token":{"access_token":"scripted","token_type":"Bearer","refresh_token":"scripted","expiry":"2099-01-01T00:00:00Z"},"auth_method":"consumer"}' > ~/.gemini/antigravity-cli/antigravity-oauth-token; chmod 600 ~/.gemini/antigravity-cli/antigravity-oauth-token
vibest server stop; vibest server start; sleep 2
(cd ~/shop && timeout 1500 bun "$REPO/walk/first.mjs" before)
vibest server stop
(cd "$REPO" && git apply walk/fix.patch)
build after
vibest server start; sleep 2; log_hooks
(cd ~/shop && timeout 2400 bun "$REPO/walk/first.mjs" after)
echo "tried after $SECONDS s"
exit 0
