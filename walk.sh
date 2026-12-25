set -uo pipefail
export OUT=$PWD/walk-out REPO=$PWD
mkdir -p "$OUT" "$HOME/.local/bin" "$HOME/pretend"
install -m 755 trial/tailscale "$HOME/.local/bin/tailscale"
echo '{"state":"Running","serve":{}}' > "$HOME/pretend/tailscale.json"
bash trial/world.sh built/vibest-darwin-arm64.tar.gz > "$OUT/world.txt" 2>&1 || { tail -40 "$OUT/world.txt"; exit 1; }
export PATH="$HOME/.local/bin:$PATH"

HOST=mini.tail1.ts.net
echo "127.0.0.1 $HOST" | sudo tee -a /etc/hosts > /dev/null
cd "$HOME/pretend"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Walk CA" -keyout ca.key -out ca.pem 2> /dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=$HOST" -keyout key.pem -out host.csr 2> /dev/null
printf 'subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\n' "$HOST" > host.ext
openssl x509 -req -days 2 -in host.csr -CA ca.pem -CAkey ca.key -CAcreateserial -extfile host.ext -out cert.pem 2> /dev/null
cd "$REPO"
node=$(command -v node)
serve() { sudo env "PRETEND=$HOME/pretend" "$node" trial/https.mjs >> "$OUT/https.txt" 2>&1 & }
unserve() { sudo pkill -f trial/https.mjs; }

bad=0
is() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "WRONG $1: expected <$2>, got <$3>"; bad=$((bad + 1)); fi; }
phone=$(xcrun simctl list devices -j | jq -r '[.devices[][] | select(.name == "iphone")][0].udid')
xcrun simctl bootstatus "$phone" -b
xcrun simctl keychain "$phone" add-root-cert "$HOME/pretend/ca.pem"; is "the phone trusts the certificate" 0 $?
xcrun simctl spawn "$phone" defaults write com.apple.launchservices.schemeapproval 'com.apple.CoreSimulator.CoreSimulatorBridge-->vibest' dev.vibest.mobile
xcrun simctl install "$phone" app/*.app; is "the app is installed" 0 $?
flow() {
  local name=$1; shift
  maestro --device "$phone" test --test-output-dir "$OUT/maestro/$name" "$@" "trial/flows/$name.yaml" > "$OUT/$name.txt" 2>&1
  local code=$?
  mkdir -p "$OUT/pictures"; find "$OUT/maestro/$name" -name '*.png' -exec cp {} "$OUT/pictures/" \;
  [ $code = 0 ] || tail -30 "$OUT/$name.txt"
  is "$name" 0 $code
}
v() { (cd "$HOME/shop" && vibest "$@"); }
new() { v device add 2> /dev/null; }
as_part() { jq -rn --arg text "$1" '$text | @uri'; }

serve
flow start
flow camera
link=$(new); is "a link of the network" "https://$HOST/auth/enter" "${link%%\?code=*}"
xcrun simctl openurl "$phone" "$link"
flow page
v device ls | jq -c '.data[]'
flow used -e "LINK=$(as_part "$link")"
flow computer -e "ID=$(jq -r '.data[0].environmentId' "$OUT/sessions.json")"
echo "== put away for half a minute and taken out again"
flow home; sleep 30; flow again
echo "== the computer is on, the address is not there"
unserve; flow away -e NAME=10-no-address -e "SAYS=.*or this phone was removed there.*"; serve; flow back -e NAME=11-network
echo "== the computer is there, Vibest is not"
v server stop > /dev/null 2>&1; flow away -e NAME=12-no-vibest -e "SAYS=Vibest is not running on.*"; v server start > /dev/null 2>&1; flow back -e NAME=13-vibest
echo "== removed on the computer"
v device remove "$(v device ls | jq -r '.data[0].deviceId')" > /dev/null; is "removed" 0 $?
flow removed
flow paste -e "LINK=$(new)"
is "one phone" 1 "$(v device ls | jq '.data | length')"
echo "== an agent begins to need the person"
# A banner stays six seconds and Maestro needs a minute to begin: one agent after the other asks until it has looked.
(
  sleep 60
  for harness in claude pi opencode grok; do
    session=$(jq -r --arg harness "$harness" '.data[] | select(.harness == $harness).sessionId' "$OUT/sessions.json")
    (cd "$HOME/shop" && VIBEST_SESSION_ID="$session" vibest attention open "Which plant goes on the first page?" | jq -c '[.sessionId, .createdAt]') >> "$OUT/attention.txt" 2>&1
    sleep 2; xcrun simctl io "$phone" screenshot "$OUT/pictures/17-$harness-asks.png" > /dev/null 2>&1
    sleep 28
  done
) &
asking=$!
flow banner
kill "$asking" 2> /dev/null
cat "$OUT/attention.txt"
echo "== a new code of the same computer, then the phone forgets it"
flow repair -e "LINK=$(as_part "$(new)")"; sleep 2; is "one device, not two" 1 "$(v device ls | jq '.data | length')"
flow forget -e "ID=$(jq -r '.data[0].environmentId' "$OUT/sessions.json")"; sleep 2; is "signed out on the computer too" 0 "$(v device ls | jq '.data | length')"
echo "== the phone forgets a computer that does not answer"
flow repair -e "LINK=$(as_part "$(new)")"
unserve; flow forget-away -e "ID=$(jq -r '.data[0].environmentId' "$OUT/sessions.json")"; serve
is "it still lists the phone, as the app said" 1 "$(v device ls | jq '.data | length')"
v device remove "$(v device ls | jq -r '.data[0].deviceId')"
echo "== a trial at 127.0.0.1"
flow trial -e "LINK=$(as_part "$(jq -r --arg id "$(jq -r '.data[0].environmentId' "$OUT/sessions.json")" '.http | "\(.url)/auth/enter?token=\($id).\(.token)"' "$HOME/.vibest/vibestd.json")")"
is "it is no phone of the list" 0 "$(v device ls | jq '.data | length')"
echo "$bad wrong"
[ $bad = 0 ]
